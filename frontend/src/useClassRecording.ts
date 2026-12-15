import { useCallback, useEffect, useRef, useState } from "react";
import { RoomEvent, Track, type Room } from "livekit-client";
import { createRecordingVideo } from "./recordingVideo";

interface Capture {
  recorder: MediaRecorder;
  context: AudioContext;
  mixer: DynamicsCompressorNode;
  sources: Map<MediaStreamTrack, MediaStreamAudioSourceNode>;
  queue: Promise<void>;
  done: Promise<void>;
  failed: boolean;
  video?: ReturnType<typeof createRecordingVideo>;
  videoFailed: boolean;
}

async function retryChunk(url: string, token: string, chunk: Blob, headers?: Record<string, string>) {
  const deadline = performance.now() + 70000;
  for (let attempt = 0; performance.now() < deadline; attempt++) {
    try {
      const reply = await fetch(url, {
        method: "POST", headers: { ...headers, Authorization: `Bearer ${token}`, "Content-Type": "application/octet-stream" },
        body: chunk, keepalive: !headers && chunk.size <= 50 * 1024, signal: AbortSignal.timeout(12000),
      });
      if (reply.ok) return;
      const pendingParticipant = reply.status === 409 && headers &&
        (await reply.json().catch(() => null))?.error === "video_participant_pending";
      if (reply.status < 500 && ![408, 425, 429].includes(reply.status) && !pendingParticipant) break;
    } catch {
      // A short network failure should not lose an already captured chunk.
    }
    await new Promise((resolve) => window.setTimeout(resolve, Math.min(5000, 650 * 2 ** attempt)));
  }
  throw new Error("upload_failed");
}

export function useClassRecording({ room, token, sid, canStart }: { room: Room | null; token: string; sid: string; canStart: boolean }) {
  const api = `/api/v1/sessions/${encodeURIComponent(sid)}/recording`;
  const [active, setActive] = useState(false);
  const [mine, setMine] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const capture = useRef<Capture | null>(null);
  const starting = useRef(false);
  const mounted = useRef(true);
  const refresh = useCallback(async () => {
    try {
      const res = await fetch(api, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
      if (res.ok && mounted.current) {
        const data = await res.json() as { active: boolean };
        if (mounted.current) setActive(data.active || Boolean(capture.current));
      }
    } catch {
      // The next room event or poll restores the indicator.
    }
  }, [api, token]);

  const connectMic = useCallback(() => {
    const current = capture.current;
    if (!current || !room) return;
    current.video?.sync();
    const participants = [room.localParticipant, ...room.remoteParticipants.values()];
    const tracks = new Set<MediaStreamTrack>();
    for (const member of participants) {
      const mic = member.getTrackPublication(Track.Source.Microphone);
      const track = mic?.isMuted ? undefined : mic?.track?.mediaStreamTrack;
      if (track?.readyState === "live" && (member.isLocal || mic?.isSubscribed)) tracks.add(track);
    }
    for (const [track, source] of current.sources) {
      if (tracks.has(track)) continue;
      source.disconnect();
      current.sources.delete(track);
    }
    for (const track of tracks) {
      if (current.sources.has(track)) continue;
      const source = current.context.createMediaStreamSource(new MediaStream([track]));
      source.connect(current.mixer);
      current.sources.set(track, source);
    }
  }, [room]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const current = capture.current;
      if (current?.recorder.state === "recording") current.recorder.stop();
    };
  }, []);

  useEffect(() => {
    if (!room) return;
    const status = (_data: Uint8Array, participant?: unknown, _kind?: unknown, topic?: string) => {
      if (!participant && topic === "recording") void refresh();
    };
    const sync = () => { void refresh(); connectMic(); };
    room.on(RoomEvent.DataReceived, status);
    room.on(RoomEvent.Reconnected, sync);
    room.on(RoomEvent.LocalTrackPublished, connectMic);
    room.on(RoomEvent.ActiveDeviceChanged, connectMic);
    room.on(RoomEvent.LocalTrackUnpublished, connectMic);
    room.on(RoomEvent.TrackMuted, connectMic);
    room.on(RoomEvent.TrackUnmuted, connectMic);
    room.on(RoomEvent.TrackSubscribed, connectMic);
    room.on(RoomEvent.TrackPublished, connectMic);
    room.on(RoomEvent.TrackUnpublished, connectMic);
    room.on(RoomEvent.TrackUnsubscribed, connectMic);
    room.on(RoomEvent.ParticipantDisconnected, connectMic);
    room.on(RoomEvent.Connected, sync);
    const pulse = window.setInterval(sync, 15000);
    void refresh();
    return () => {
      window.clearInterval(pulse);
      room.off(RoomEvent.DataReceived, status);
      room.off(RoomEvent.Reconnected, sync);
      room.off(RoomEvent.LocalTrackPublished, connectMic);
      room.off(RoomEvent.ActiveDeviceChanged, connectMic);
      room.off(RoomEvent.LocalTrackUnpublished, connectMic);
      room.off(RoomEvent.TrackMuted, connectMic);
      room.off(RoomEvent.TrackUnmuted, connectMic);
      room.off(RoomEvent.TrackSubscribed, connectMic);
      room.off(RoomEvent.TrackPublished, connectMic);
      room.off(RoomEvent.TrackUnpublished, connectMic);
      room.off(RoomEvent.TrackUnsubscribed, connectMic);
      room.off(RoomEvent.ParticipantDisconnected, connectMic);
      room.off(RoomEvent.Connected, sync);
    };
  }, [room, refresh, connectMic]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (capture.current || starting.current) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  async function start() {
    if (!room || !canStart || starting.current || capture.current || active) return;
    if (typeof MediaRecorder === "undefined" || typeof AudioContext === "undefined") {
      setMessage("این مرورگر ضبط صدا را پشتیبانی نمی‌کند.");
      return;
    }
    const mimeType = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"].find((mime) => MediaRecorder.isTypeSupported(mime));
    if (!mimeType) { setMessage("فرمت ضبط صوت در این مرورگر پشتیبانی نمی‌شود."); return; }
    starting.current = true;
    setBusy(true);
    setMessage("");
    let context: AudioContext | undefined;
    let id: string | undefined;
    async function signalBackend(action: "cut" | "stop") {
      if (!id) return;
      const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
      const body = JSON.stringify({ videoIncomplete: capture.current?.videoFailed === true });
      const attempts = action === "stop" ? 3 : 1;
      for (let attempt = 0; attempt < attempts; attempt++) {
        const result = await fetch(`${api}/${id}/${action}`, {
          method: "POST", headers, body, keepalive: true, signal: AbortSignal.timeout(8000),
        }).catch(() => null);
        if (result?.ok) return;
      }
    }
    try {
      context = new AudioContext();
      const input = context.createMediaStreamDestination();
      input.channelCount = 1;
      const mixer = context.createDynamicsCompressor();
      mixer.threshold.value = -18;
      mixer.ratio.value = 5;
      mixer.connect(input);
      await context.resume();
      const recorder = new MediaRecorder(input.stream, { mimeType, audioBitsPerSecond: 32000 });
      const res = await fetch(api, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ mime: recorder.mimeType || mimeType }),
      });
      if (!res.ok) throw new Error("ضبط شروع نشد. بررسی کنید دبیر دیگری در حال ضبط نباشد.");
      id = (await res.json() as { id: string }).id;
      if (!mounted.current) throw new Error("کلاس بسته شد.");
      let resolve = () => {};
      const done = new Promise<void>((finish) => { resolve = finish; });
      const current: Capture = { context, mixer, sources: new Map(), recorder, queue: Promise.resolve(), done, failed: false, videoFailed: false };
      capture.current = current;
      let sequence = 0;
      let buffered = 0;
      recorder.ondataavailable = ({ data }) => {
        if (!data.size || current.failed) return;
        const index = sequence++;
        buffered += data.size;
        current.queue = current.queue.then(async () => {
          if (!current.failed) await retryChunk(`${api}/${id}/chunks/${index}`, token, data);
        }).catch(() => {
          current.failed = true;
          if (recorder.state === "recording") recorder.stop();
        }).finally(() => { buffered -= data.size; });
        if (buffered > 2 * 1024 * 1024 && recorder.state === "recording") recorder.stop();
      };
      recorder.onerror = () => {
        current.failed = true;
        if (recorder.state === "recording") recorder.stop();
      };
      const maxDuration = window.setTimeout(() => {
        if (recorder.state === "recording") recorder.stop();
      }, 4 * 60 * 60 * 1000);
      recorder.onstop = () => void (async () => {
        window.clearTimeout(maxDuration);
        const cut = signalBackend("cut");
        await Promise.all([current.queue, cut, current.video?.stop()]);
        await signalBackend("stop");
        await current.context.close().catch(() => undefined);
        capture.current = null;
        if (mounted.current) {
          setMine(false);
          setBusy(false);
          setActive(false);
          setMessage(current.failed ? "ارتباط ضبط قطع شد. بخش ارسال‌شده برای پردازش ذخیره شد."
            : current.videoFailed ? "ضبط متوقف شد. بخشی از تصویر ممکن است وقفه داشته باشد. بازپخش در حال آماده‌سازی است."
              : "ضبط متوقف شد و در حال آماده‌سازی برای بازپخش است.");
          void refresh();
        }
        resolve();
      })();
      connectMic();
      const started = performance.now();
      recorder.start(5000);
      current.video = createRecordingVideo(room, started,
        (clip, index, data, headers) => retryChunk(`${api}/${id}/video/${clip}/${index}`, token, data, headers),
        () => {
          if (current.videoFailed) return;
          current.videoFailed = true;
          if (mounted.current) setMessage("ضبط یکی از تصویرها وقفه دارد. بازیابی خودکار در جریان است.");
        },
      );
      current.video.sync();
      setMine(true);
      setActive(true);
    } catch (error) {
      capture.current = null;
      await signalBackend("stop");
      await context?.close().catch(() => undefined);
      if (mounted.current) setMessage(error instanceof Error ? error.message : "ضبط شروع نشد.");
    } finally {
      starting.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function stop() {
    const current = capture.current;
    if (!current) return;
    if (mounted.current) setBusy(true);
    if (current.recorder.state === "recording") current.recorder.stop();
    await current.done;
  }

  return { active, mine, busy, message, clearMessage: () => setMessage(""), start, stop };
}
