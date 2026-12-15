import { RemoteTrackPublication, Track, type Room } from "livekit-client";

const sources = { camera: Track.Source.Camera, screen: Track.Source.ScreenShare } as const;
type Kind = keyof typeof sources;
type Segment = { track: MediaStreamTrack; stop: () => void; lastData: () => number };
type Upload = (clip: string, index: number | "finish", data: Blob, headers: Record<string, string>) => Promise<void>;
const bytesPerRequest = 384 * 1024;
const segmentMs = 120000;
const retryMs = 5000;
const durationMs = 14400000;

export function createRecordingVideo(room: Room, started: number, upload: Upload, onFailure: () => void) {
  const active = new Map<string, Segment>();
  const finishing = new Set<Promise<void>>();
  const retry = new Map<string, { track: MediaStreamTrack; at: number; format: number }>();
  const requested = new Map<string, number>();
  const missing = new Map<string, number>();
  let stopped = false;
  let buffered = 0;
  let segments = 0;
  const formats = ["video/webm;codecs=vp8", "video/mp4;codecs=avc1", "video/webm", "video/mp4"]
    .filter((type) => MediaRecorder.isTypeSupported(type));

  function retryLater(key: string, track: MediaStreamTrack, format: number) {
    retry.set(key, { track, at: performance.now() + retryMs, format });
    onFailure();
  }

  function start(key: string, kind: Kind, identity: string, track: MediaStreamTrack, format: number) {
    const mime = formats[format % formats.length];
    if (!mime || segments >= 2048) { retryLater(key, track, format); return; }
    const id = crypto.randomUUID();
    let recorder: MediaRecorder;
    try {
      const bitrate = kind === "camera" ? 160000 : 320000;
      recorder = new MediaRecorder(new MediaStream([track]), { mimeType: mime, videoBitsPerSecond: bitrate });
    } catch {
      retryLater(key, track, format + 1);
      return;
    }
    const startMs = Math.round(performance.now() - started);
    if (startMs >= durationMs) return;
    const headers = {
      "X-Video-Kind": kind,
      "X-Video-Participant": encodeURIComponent(identity),
      "X-Video-Start-Ms": String(startMs),
      "X-Video-Mime": (recorder.mimeType || mime).split(";")[0],
    };
    let sequence = 0;
    let endMs = 0;
    let uploadFailed = false;
    let lastDataAt = performance.now();
    let uploadedUntil = startMs;
    let pending = 0;
    let truncated = false;
    let finalized = false;
    let stopTimer: number | undefined;
    let queue = Promise.resolve();
    let resolve!: () => void;
    const done = new Promise<void>((complete) => { resolve = complete; });
    const timer = window.setTimeout(() => {
      close();
      sync();
    }, segmentMs);
    function close() {
      if (endMs) return;
      endMs = Math.min(durationMs, startMs + 192000, Math.max(startMs + 1, Math.round(performance.now() - started)));
      window.clearTimeout(timer);
      track.removeEventListener("ended", close);
      if (active.get(key)?.stop === close) active.delete(key);
      stopTimer = window.setTimeout(() => { onFailure(); finalize(); }, 5000);
      if (recorder.state !== "inactive") {
        try { recorder.stop(); } catch { onFailure(); finalize(); }
      }
    }
    function interrupt(nextFormat: number) {
      // Uploads can finish after the next segment starts on the same track.
      if (active.get(key)?.stop === close) {
        retryLater(key, track, nextFormat);
        close();
      } else onFailure();
    }
    recorder.ondataavailable = ({ data }) => {
      if (!data.size || uploadFailed || truncated || finalized) return;
      lastDataAt = performance.now();
      if (pending + data.size > 12 * 1024 * 1024 || buffered + data.size > 48 * 1024 * 1024) {
        truncated = true;
        interrupt(format);
        return;
      }
      const capturedAt = Math.round(lastDataAt - started);
      buffered += data.size;
      pending += data.size;
      queue = queue.then(async () => {
        if (uploadFailed) return;
        for (let offset = 0; offset < data.size; offset += bytesPerRequest) {
          await upload(id, sequence, data.slice(offset, offset + bytesPerRequest), headers);
          sequence += 1;
        }
        uploadedUntil = capturedAt;
      }).catch(() => {
        uploadFailed = true;
        interrupt(format);
      }).finally(() => { buffered -= data.size; pending -= data.size; });
    };
    recorder.onerror = () => interrupt(format + 1);
    function finalize() {
      if (finalized) return;
      finalized = true;
      close();
      window.clearTimeout(stopTimer);
      void queue.then(async () => {
        if (!sequence) { onFailure(); return; }
        const end = uploadFailed || truncated ? Math.min(endMs, Math.max(startMs + 1, uploadedUntil)) : endMs;
        await upload(id, "finish", new Blob(["1"]), { ...headers, "X-Video-End-Ms": String(end) });
      }).catch(onFailure).finally(() => { finishing.delete(done); resolve(); });
    }
    recorder.onstop = () => {
      if (!endMs) retryLater(key, track, format + 1);
      finalize();
    };
    try {
      recorder.start(4000);
    } catch {
      window.clearTimeout(timer);
      retryLater(key, track, format + 1);
      return;
    }
    segments += 1;
    retry.set(key, { track, at: 0, format });
    finishing.add(done);
    active.set(key, { track, stop: close, lastData: () => lastDataAt });
    track.addEventListener("ended", close, { once: true });
  }

  function sync() {
    if (stopped || performance.now() - started >= durationMs) return;
    const now = performance.now();
    const current = new Set<string>();
    for (const participant of [room.localParticipant, ...room.remoteParticipants.values()]) {
      for (const kind of ["camera", "screen"] as const) {
        const publication = participant.getTrackPublication(sources[kind]);
        if (!publication || publication.isMuted) continue;
        const track = publication.track?.mediaStreamTrack;
        const key = `${kind}:${participant.identity}`;
        current.add(key);
        const segment = active.get(key);
        if (track?.readyState !== "live" || track.muted) {
          const first = missing.get(key) ?? now;
          missing.set(key, first);
          if (room.state === "connected" && publication instanceof RemoteTrackPublication &&
              now - (requested.get(publication.trackSid) ?? -Infinity) >= retryMs) {
            requested.set(publication.trackSid, now);
            publication.setSubscribed(true);
            publication.setEnabled(true);
          }
          if (now - first >= retryMs * 2) onFailure();
          if (track?.readyState !== "live") segment?.stop();
          continue;
        }
        missing.delete(key);
        if (segment && segment.track !== track) segment.stop();
        else if (segment && now - segment.lastData() >= 24000) {
          retryLater(key, track, (retry.get(key)?.format ?? 0) + 1);
          segment.stop();
        }
        const attempt = retry.get(key);
        const sameTrack = attempt?.track === track;
        if (!active.has(key) && (!sameTrack || now >= attempt.at)) start(key, kind, participant.identity, track, sameTrack ? attempt.format : 0);
      }
    }
    for (const [key, segment] of active) if (!current.has(key)) segment.stop();
    for (const key of retry.keys()) if (!current.has(key)) retry.delete(key);
    for (const key of missing.keys()) if (!current.has(key)) missing.delete(key);
    for (const [sid, since] of requested) if (now - since > retryMs * 2) requested.delete(sid);
  }

  const pulse = window.setInterval(sync, retryMs);
  window.addEventListener("online", sync);
  document.addEventListener("visibilitychange", sync);
  async function stop() {
    stopped = true;
    window.clearInterval(pulse);
    window.removeEventListener("online", sync);
    document.removeEventListener("visibilitychange", sync);
    for (const segment of active.values()) segment.stop();
    await Promise.all(finishing);
  }

  return { sync, stop };
}
