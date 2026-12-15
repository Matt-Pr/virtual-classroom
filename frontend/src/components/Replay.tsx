import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ACADEMY_URL } from "../api";
import { eventIndex, frameAt, replayInk, videosAt, type Recording, type ReplayChat, type ReplayVideo as Clip } from "../replayModel";
import { roleName } from "../roles";
import { Icon } from "./Icon";
import { initials } from "./VideoTile";
import { ReplayVideo } from "./ReplayVideo";
import { GestureView } from "./GestureView";
import { BoardObjectMark } from "./BoardObjectMark";
import { RoomDialog } from "./RoomDialog";

const Slide = lazy(() => import("./SlidePage"));
const timeLabel = (seconds: number) => `${Math.floor(seconds / 60).toLocaleString("fa-IR", { useGrouping: false })}:${Math.floor(seconds % 60).toLocaleString("fa-IR", { minimumIntegerDigits: 2 })}`;

export default function Replay() {
  const id = new URLSearchParams(window.location.search).get("id") ?? "";
  const token = window.location.hash.slice(1);
  const api = `/api/v1/recordings/${encodeURIComponent(id)}`;
  const audioRef = useRef<HTMLAudioElement>(null);
  const chatList = useRef<HTMLOListElement>(null);
  const followChat = useRef(true);
  const nextVideos = useRef(new Map<string, { request: Promise<Blob | undefined>; controller: AbortController }>());
  const [recording, setRecording] = useState<Recording | null>(null);
  const [audio, setAudio] = useState<{ url: string; blob: Blob } | null>(null);
  const [error, setError] = useState("");
  const [fileError, setFileError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [view, setView] = useState<"stage" | "people" | "chat">("stage");
  const [speed, setSpeed] = useState(1);
  const [paper, setPaper] = useState({ id: "", page: 0, ratio: 4 / 3 });

  const fetchPart = useCallback(async (part: string, signal?: AbortSignal, page?: number) => {
    const res = await fetch(`${api}/${encodeURIComponent(part)}${page === undefined ? "" : `/pages/${page}`}`, { headers: { Authorization: `Bearer ${token}` }, signal });
    if (!res.ok) throw new Error("recording_unavailable");
    return res.blob();
  }, [api, token]);
  const loadVideo = useCallback(async (clip: string, signal: AbortSignal) => {
    const ready = await nextVideos.current.get(clip)?.request;
    return ready ?? fetchPart(`video-${clip}`, signal);
  }, [fetchPart]);

  useEffect(() => {
    const cache = nextVideos.current;
    return () => {
      for (const { controller } of cache.values()) controller.abort();
      cache.clear();
    };
  }, [fetchPart]);

  useEffect(() => {
    const now = time * 1000;
    const ahead = now + 15000 * speed;
    const cache = nextVideos.current;
    const clips = recording?.videos ?? [];
    const candidates = new Set<string>();
    for (const clip of clips) {
      if (clip.start <= ahead && clip.start + clip.duration > now) candidates.add(clip.id);
    }
    for (const [id, { controller }] of cache) {
      if (!candidates.has(id)) { controller.abort(); cache.delete(id); }
    }
    if (!playing) return;
    for (const clip of clips) {
      if (cache.size >= 8) break;
      if (clip.start <= now || !candidates.has(clip.id) || cache.has(clip.id)) continue;
      const controller = new AbortController();
      const request = fetchPart(`video-${clip.id}`, controller.signal).catch(() => undefined);
      cache.set(clip.id, { request, controller });
    }
  }, [fetchPart, playing, recording, speed, time]);

  useEffect(() => {
    if (!id || !token) { setError("برای بازپخش، جلسه ضبط‌شده را از پنل آکادمی باز کنید."); return; }
    const controller = new AbortController();
    let objectUrl: string | undefined;
    void (async () => {
      try {
        const [manifest, blob] = await Promise.all([fetchPart("manifest", controller.signal), fetchPart("audio", controller.signal)]);
        const data = JSON.parse(await manifest.text()) as Recording;
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setRecording(data);
        setAudio({ url: objectUrl, blob });
      } catch {
        if (!controller.signal.aborted) setError("بازپخش در دسترس نیست. دوباره از پنل آکادمی وارد شوید.");
      }
    })();
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [id, token, fetchPart]);

  const cursor = recording ? eventIndex(recording.timeline, time * 1000) : -1;
  const frame = useMemo(() => frameAt(recording?.timeline ?? [], cursor), [recording, cursor]);
  const messages = useMemo(() => (recording?.timeline ?? []).slice(0, cursor + 1)
    .filter((entry): entry is { at: number; payload: ReplayChat } => entry.payload.type === "chat"), [recording, cursor]);
  useEffect(() => {
    if (chatList.current && followChat.current) chatList.current.scrollTop = chatList.current.scrollHeight;
  }, [messages]);
  const file = recording?.assets.find((asset) => asset.id === frame.assetId);
  const paperId = file?.id ?? "";
  const ready = useCallback((page: number, _count: number, ratio: number) => setPaper({ id: paperId, page, ratio }), [paperId]);
  const title = recording?.title || (recording ? new Date(recording.startedAt).toLocaleDateString("fa-IR") : "بازپخش کلاس");
  const ink = useMemo(() => replayInk(frame.strokes, frame.mode === "board"), [frame.strokes, frame.mode]);
  const ratio = frame.mode === "document" && paperId === paper.id && paper.page === frame.page ? paper.ratio : ink.ratio;
  const showInk = frame.mode === "board" || (Boolean(paperId) && paper.id === paperId && paper.page === frame.page);

  function seek(seconds: number) {
    const control = audioRef.current;
    if (!control || !Number.isFinite(control.duration)) return;
    control.currentTime = Math.min(control.duration, Math.max(0, seconds));
    setTime(control.currentTime);
  }
  async function download(includeVideo = true) {
    if (!recording || !audio || exporting) return;
    setDownloadOpen(false);
    setExporting(true);
    setFileError("");
    try {
      const { downloadReplay } = await import("../exportReplay");
      await downloadReplay(recording, title, audio.blob, (part, page) => fetchPart(part, undefined, page), includeVideo);
    } catch {
      setFileError("فایل دانلود آماده نشد. دوباره تلاش کنید.");
    } finally { setExporting(false); }
  }
  const participants = recording?.participants ?? [];
  const teachers = participants.filter((member) => member.role === "teacher");
  const visibleVideos = videosAt(recording?.videos ?? [], time * 1000);
  const screens = visibleVideos.filter((clip) => clip.kind === "screen");
  const cameras = visibleVideos.filter((clip) => clip.kind === "camera");
  const teacherCameras = cameras.filter((clip) => (clip.role ?? "teacher") === "teacher");
  const otherCameras = cameras.filter((clip) => (clip.role ?? "teacher") !== "teacher");
  const cameraOwner = (clip: Clip) => clip.userId ?? recording?.ownerId;
  const teacherAvatars = teachers.filter((member) => !teacherCameras.some((clip) => cameraOwner(clip) === member.id));
  const clipName = (clip: Clip) => clip.name || participants.find((member) => member.id === cameraOwner(clip))?.name || "مدرس";
  const playVideo = (clip: Clip) => <ReplayVideo key={clip.id} clip={clip} time={time} speed={speed} playing={playing} load={loadVideo} />;
  const cameraTile = (clip: Clip) => <figure key={clip.identity ?? clip.id} className="tile">
    <div className="tile-media">{playVideo(clip)}</div>
    <figcaption className="tile-name"><span className="tile-name-text">{clipName(clip)}</span></figcaption>
  </figure>;
  const present = (intervals: [number, number][]) => intervals.some(([start, end]) => time * 1000 >= start && time * 1000 < end);
  const count = participants.filter((member) => present(member.intervals)).length;
  const updateDuration = (element: HTMLAudioElement) => { if (Number.isFinite(element.duration)) setDuration(element.duration); };

  return (
    <main className="room fixed-room replay-room">
      <header className="room-bar">
        <div className="room-title">
          <span className="star-motif" aria-hidden="true" />
          <h1>{title}</h1><span className="room-status">بازپخش</span>
        </div>
        <div className="room-meta">
          {recording && audio && <button className="presentation-button" type="button" disabled={exporting}
            aria-haspopup={recording.videos?.length ? "dialog" : undefined}
            onClick={() => { if (recording.videos?.length) setDownloadOpen(true); else void download(); }}>
            {exporting ? "در حال ساخت…" : "دانلود بازپخش"}
          </button>}
          <a className="presentation-button" href={ACADEMY_URL}>بازگشت</a>
        </div>
      </header>
      {downloadOpen && <RoomDialog title="دانلود بازپخش" sheet onClose={() => setDownloadOpen(false)}>
        <div className="class-action-list">
          <button type="button" onClick={() => void download()}><Icon name="video" size={18} /> کامل، با دوربین و اشتراک صفحه</button>
          <button type="button" onClick={() => void download(false)}><Icon name="download" size={18} /> کم‌حجم، صدا، تخته، اسلاید و چت</button>
        </div>
      </RoomDialog>}
      {!recording && <p className="replay-loading" role={error ? "alert" : "status"}>{error || "در حال آماده‌سازی بازپخش…"}</p>}
      {recording && audio && <>
        <div className="class-workspace" data-view={view}>
          <section className="teacher-dock" aria-label="مدرسان">
            <header><Icon name="video" size={16} /><h2>مدرس</h2></header>
            {teachers.length || teacherCameras.length ? <div className="teacher-feed">
              {teacherCameras.map(cameraTile)}
              {teacherAvatars.map((member) => <figure className="tile replay-avatar" data-away={!present(member.intervals) || undefined} key={member.id}>
                <div className="tile-media"><div className="tile-avatar" aria-hidden="true"><span>{initials(member.name)}</span></div></div>
                <figcaption className="tile-name"><span className="tile-name-text">{member.name}</span><span className="replay-member-state">{present(member.intervals) ? "حاضر" : "خارج"}</span></figcaption>
              </figure>)}
            </div> : <p className="teacher-empty">نام مدرسی در گزارش حضور ثبت نشده است.</p>}
          </section>
          <nav className="mobile-class-nav" aria-label="بخش‌های بازپخش">
            <button type="button" aria-pressed={view === "stage"} onClick={() => setView("stage")}><Icon name="slide" size={17} /> صحنه</button>
            <button type="button" aria-pressed={view === "people"} onClick={() => setView("people")}><Icon name="people" size={17} /> افراد</button>
            <button type="button" aria-pressed={view === "chat"} onClick={() => setView("chat")}><Icon name="chat" size={17} /> گفت‌وگو</button>
          </nav>
          <section className="stage fixed-stage" aria-label="صحنه بازپخش">
            <div className="stage-toolbar replay-stage-title">
              <Icon name={frame.mode === "board" ? "pen" : "slide"} size={17} />
              <h2>{screens.length ? "اشتراک صفحه" : frame.mode === "board" ? "تخته سفید" : frame.mode === "document" ? `اسلاید · صفحه ${frame.page.toLocaleString("fa-IR")}` : "صحنه کلاس"}</h2>
            </div>
          {screens.length > 0 && <div className="replay-shares" data-mixed={screens.some((clip) => clip.role === "teacher") && screens.some((clip) => clip.role !== "teacher") || undefined}>
            {screens.map((clip) => <figure className="replay-share" key={clip.identity ?? clip.id} data-teacher={clip.role === "teacher" || undefined}>
              <div className="replay-screen"><GestureView key={clip.id} label="اشتراک صفحهٔ ضبط‌شده">{playVideo(clip)}</GestureView></div>
              <figcaption>{clipName(clip)}</figcaption>
            </figure>)}
          </div>}
          {frame.mode === "hidden" ? !screens.length && !otherCameras.length && <p className="stage-empty">در این لحظه ارائه‌ای روی صحنه نیست.</p> : (
            <div className="presentation-well">
              <div className="presentation-paper" data-board={frame.mode === "board" || undefined} style={{ "--paper-ratio": ratio } as CSSProperties}>
                {file && <Suspense fallback={<p className="presentation-loading">در حال باز کردن اسلاید…</p>}>
                  <Slide key={paperId} url={`${api}/${file.id}`} token={token} mime={file.mime} page={frame.page} onReady={ready} />
                </Suspense>}
                {showInk && <svg viewBox={ink.viewBox} preserveAspectRatio="none" className="presentation-ink" aria-hidden="true">
                  {ink.lines.map((stroke) => stroke.element ? <BoardObjectMark key={stroke.id} element={stroke.element} transform="scale(1.302083333 1.736111111)" />
                    : <polyline key={stroke.id} points={stroke.path} fill="none" stroke={stroke.color} strokeWidth={stroke.width}
                      strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />)}
                </svg>}
              </div>
            </div>
          )}
          {otherCameras.length > 0 && <div className="student-grid replay-students">{otherCameras.map(cameraTile)}</div>}
          </section>
          <div className="people-dock"><section className="panel" aria-label="شرکت‌کنندگان">
            <header className="panel-head"><h2><Icon name="people" size={18} /> شرکت‌کنندگان</h2><span>{count.toLocaleString("fa-IR")} حاضر</span></header>
            <div className="people-scroll">
              {participants.length === 0 && <p className="panel-empty">گزارش حضور این ضبط در دسترس نیست.</p>}
              <ul className="people-list">{participants.map((member) => (
                <li key={member.id} className="person" data-away={!present(member.intervals) || undefined}>
                  <span className="person-avatar" aria-hidden="true">{initials(member.name)}</span>
                  <span className="person-name">{member.name}</span>
                  <span className="person-role">{roleName[member.role]}</span>
                  <span className="replay-member-state">{present(member.intervals) ? "حاضر" : "خارج"}</span>
                </li>
              ))}</ul>
            </div>
          </section></div>
          <div className="chat-dock"><section className="panel" aria-label="گفت‌وگو">
            <header className="panel-head"><h2><Icon name="chat" size={18} /> گفت‌وگو</h2></header>
            <ol className="chat-list replay-chat-list" ref={chatList} onScroll={(event) => {
              const list = event.currentTarget;
              followChat.current = list.scrollHeight - list.scrollTop - list.clientHeight < 50;
            }}>
              {messages.length === 0 && <li className="panel-empty">تا این لحظه پیامی نیست.</li>}
              {messages.map(({ payload, at }) => <li className="chat-item" key={payload.id}>
                <div className="chat-meta"><span className="chat-author">{payload.name}</span><time>{timeLabel(at / 1000)}</time></div>
                <p className="chat-body">{payload.body}</p>
              </li>)}
            </ol>
          </section></div>
        </div>
        <footer className="replay-transport" aria-label="کنترل بازپخش">
          <audio hidden autoPlay preload="metadata" src={audio.url} ref={audioRef}
            onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
            onSeeked={(event) => setTime(event.currentTarget.currentTime)}
            onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
            onDurationChange={(event) => updateDuration(event.currentTarget)}
            onLoadedMetadata={(event) => { updateDuration(event.currentTarget); event.currentTarget.playbackRate = speed; }} />
          <div className="replay-timeline">
            <bdi dir="ltr">{timeLabel(time)}</bdi>
            <input type="range" min={0} max={duration || 1} step={.05} value={Math.min(time, duration)}
              aria-label="زمان بازپخش" aria-valuetext={timeLabel(time)} disabled={!duration} dir="ltr"
              onChange={(event) => seek(Number(event.target.value))} />
            <bdi dir="ltr">{timeLabel(duration)}</bdi>
          </div>
          <div className="replay-actions">
            <button className="presentation-button" type="button" aria-label={playing ? "مکث" : "پخش"} onClick={() => {
              if (playing) audioRef.current?.pause();
              else void audioRef.current?.play().catch(() => setFileError("پخش شروع نشد. دوباره دکمهٔ پخش را بزنید."));
            }}><Icon name={playing ? "pause" : "play"} size={15} /> {playing ? "مکث" : "پخش"}</button>
            <button className="presentation-button" type="button" onClick={() => seek(time - 10)}>۱۰ ثانیه عقب</button>
            <button className="presentation-button" type="button" onClick={() => { audioRef.current?.pause(); seek(0); }}>توقف</button>
            <button className="presentation-button" type="button" onClick={() => seek(time + 10)}>۱۰ ثانیه جلو</button>
            <label>سرعت
              <select value={speed} onChange={(event) => {
                const value = Number(event.target.value);
                setSpeed(value);
                if (audioRef.current) audioRef.current.playbackRate = value;
              }}>
                {[0.75, 1, 1.25, 1.5, 1.75, 2].map((rate) => <option key={rate} value={rate}>{rate.toLocaleString("fa-IR")}×</option>)}
              </select>
            </label>
          </div>
          {fileError && <p className="presentation-error" role="alert">{fileError}</p>}
          {recording.videoIncomplete && <p className="replay-recording-note">بخشی از تصویر این ضبط در دسترس نیست.</p>}
        </footer>
      </>}
    </main>
  );
}
