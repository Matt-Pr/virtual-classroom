import { useEffect, useRef } from "react";
import type { Participant, TrackPublication } from "livekit-client";
import { Icon } from "./Icon";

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
  action,
}: {
  participant: Participant;
  publication: TrackPublication | undefined;
  mirror?: boolean;
  onStage?: boolean;
  label?: string;
  action?: { label: string; onClick: () => void };
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const track = publication?.track;
  const muted = publication?.isMuted ?? true;
  const showVideo = Boolean(track) && !muted;

  useEffect(() => {
    const element = videoRef.current;
    if (!element || !track) return;
    track.attach(element);
    return () => {
      track.detach(element);
    };
  }, [track]);

  const micMuted = !participant.isMicrophoneEnabled;
  const handUp = participant.attributes.hand === "1";
  const speaking = participant.isSpeaking && !muted;

  return (
    <figure className="tile" data-speaking={speaking || undefined} data-stage={onStage || undefined}>
      <div className="tile-media">
        {showVideo ? (
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted={participant.isLocal}
            className={mirror ? "mirrored" : undefined}
          />
        ) : (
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
        <span className="tile-name-text">
          {participant.name || participant.identity}
          {participant.isLocal && <span className="tile-you"> (شما)</span>}
        </span>
        {label && <span className="tile-role">{label}</span>}
      </figcaption>
    </figure>
  );
}
