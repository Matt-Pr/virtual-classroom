import { useState } from "react";
import { ConnectionQuality } from "livekit-client";

const levels = {
  [ConnectionQuality.Excellent]: { count: 4, label: "عالی" },
  [ConnectionQuality.Good]: { count: 3, label: "خوب" },
  [ConnectionQuality.Poor]: { count: 1, label: "ضعیف" },
  [ConnectionQuality.Lost]: { count: 0, label: "قطع" },
  [ConnectionQuality.Unknown]: { count: 0, label: "نامشخص" },
};

export function ConnectionIndicator({ quality }: { quality: ConnectionQuality }) {
  const [open, setOpen] = useState(false);
  const { count, label } = levels[quality];
  return <button type="button" className="connection-indicator" data-quality={quality} data-open={open || undefined}
    aria-label={`کیفیت اتصال کلاس، ${label}`} aria-expanded={open}
    onClick={() => setOpen((value) => !value)} onBlur={() => setOpen(false)}
    onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}>
    <svg viewBox="0 0 24 24" width="21" height="21" fill="currentColor" aria-hidden="true">
      {quality === ConnectionQuality.Lost
        ? <path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
        : [5, 9, 13, 17].map((height, index) => <rect key={height} x={2 + index * 5.5} y={21 - height}
          width="3.5" height={height} rx="1.35" opacity={index < count ? 1 : .25} />)}
    </svg>
    <span className="connection-detail" aria-hidden="true">کیفیت اتصال {label}</span>
  </button>;
}
