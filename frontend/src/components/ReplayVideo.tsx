import { useEffect, useRef, useState } from "react";
import type { ReplayVideo as Clip } from "../replayModel";

export function ReplayVideo({ clip, time, playing, speed, load }: {
  clip: Clip; time: number; playing: boolean; speed: number;
  load: (clip: string, signal: AbortSignal) => Promise<Blob>;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [source, setSource] = useState<{ id: string; url: string } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    setFailed(false);
    void load(clip.id, controller.signal).then((blob) => {
      if (!controller.signal.aborted) {
        url = URL.createObjectURL(blob);
        setSource({ id: clip.id, url });
      }
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [clip.id, load]);

  const src = source?.id === clip.id ? source.url : undefined;
  function sync(video: HTMLVideoElement) {
    if (!src || !Number.isFinite(video.duration)) return;
    const target = Math.max(0, Math.min(video.duration, time - clip.start / 1000));
    if (!video.seeking && Math.abs(video.currentTime - target) > (playing ? .35 : .04)) video.currentTime = target;
    video.playbackRate = speed;
    if (playing && video.paused && !video.ended) void video.play().catch(() => undefined);
    else if (!playing && !video.paused) video.pause();
  }
  useEffect(() => {
    if (ref.current) sync(ref.current);
  });

  return failed ? <p className="replay-video-message" role="status">تصویر این بخش باز نشد.</p>
    : <video ref={ref} src={src} playsInline muted preload="auto"
        aria-label={clip.kind === "camera" ? "دوربین ضبط‌شده" : "اشتراک صفحهٔ ضبط‌شده"}
        onLoadedMetadata={(event) => sync(event.currentTarget)} onError={() => setFailed(true)} />;
}
