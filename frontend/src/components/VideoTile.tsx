import { useEffect, useRef } from "react";
import type { Participant, Track, TrackPublication } from "livekit-client";
import { Icon } from "./Icon";
import { GestureView, ImmersiveView } from "./GestureView";

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "؟";
  if (parts.length === 1) return parts[0].slice(0, 2);
  return `${parts[0][0]}${parts[1][0]}`;
}

export function VideoTile({
  participant,
  publication,
  mirror = false,
  onStage = false,
  label,
  nameColor,
  action,
  focus,
  onExpand,
  zoomable = false,
}: {
  participant: Participant;
  publication: TrackPublication | undefined;
  mirror?: boolean;
  onStage?: boolean;
  label?: string;
  nameColor?: string;
  action?: { label: string; onClick: () => void };
  focus?: { active: boolean; onToggle: () => void };
  onExpand?: () => void;
  zoomable?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const track = publication?.track;
  const muted = publication?.isMuted ?? true;
  const showVideo = Boolean(track) && !muted;

  useEffect(() => {
    const element = videoRef.current;
    if (!element || !track || muted) return;
    track.attach(element);
    return () => {
      track.detach(element);
    };
  }, [track, muted]);

  const micMuted = !participant.isMicrophoneEnabled;
  const handUp = participant.attributes.hand === "1";
  const speaking = participant.isSpeaking && !micMuted;

  const video = track && <video ref={videoRef} autoPlay playsInline muted className={`${mirror ? "mirrored" : ""} ${showVideo ? "" : "video-hidden"}`} />;
  return (
    <figure className="tile" data-speaking={speaking || undefined} data-stage={onStage || undefined} data-focused={focus?.active || undefined}>
      <div className="tile-media">
        {zoomable && showVideo ? <GestureView label="تصویر اشتراک صفحه">{video}</GestureView> : video}
        {!showVideo && (
          <div className="tile-avatar" aria-hidden="true">
            <span>{initials(participant.name || participant.identity)}</span>
          </div>
        )}

        <div className="tile-flags">
          {handUp && (
            <span className="flag flag-hand" title="دست بلند کرده">
              <Icon name="hand" size={14} />
            </span>
          )}
          {micMuted && (
            <span className="flag flag-muted" title="میکروفن بسته">
              <Icon name="mic-off" size={14} />
            </span>
          )}
        </div>

        {action && (
          <button type="button" className="tile-mod" onClick={action.onClick}>
            {action.label}
          </button>
        )}
      </div>

      <figcaption className="tile-name">
        <span className="tile-name-text" style={{ color: nameColor }}>
          {participant.name || participant.identity}
          {participant.isLocal && <span className="tile-you"> (شما)</span>}
        </span>
        {label && <span className="tile-role">{label}</span>}
        {onExpand && (
          <button type="button" className="tile-focus" aria-haspopup="dialog" aria-label={`تمام‌صفحه · ${participant.name || participant.identity}`} onClick={onExpand}>
            <Icon name="expand" size={17} />
          </button>
        )}
        {focus && (
          <button
            type="button"
            className="tile-focus"
            aria-label={`${focus.active ? "اندازه عادی" : "بزرگ کردن"}: ${participant.name || participant.identity}`}
            aria-pressed={focus.active}
            onClick={focus.onToggle}
          >
            <Icon name={focus.active ? "shrink" : "expand"} size={17} />
          </button>
        )}
      </figcaption>
    </figure>
  );
}

export function ImmersiveVideo({ track, name, mirror, onClose }: { track: Track; name: string; mirror?: boolean; onClose: () => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    track.attach(element);
    return () => { track.detach(element); };
  }, [track]);
  return <ImmersiveView label={name} onClose={onClose}>
    <GestureView label={name}><video ref={ref} className={mirror ? "mirrored" : undefined} playsInline muted autoPlay /></GestureView>
  </ImmersiveView>;
}
