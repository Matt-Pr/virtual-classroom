import type { ReactNode } from "react";

const paths: Record<string, ReactNode> = {
  dock: <path d="M4 5h16v14H4zM4 9h16M8 9v10" />,
  headphones: <path d="M4 14v-2a8 8 0 0 1 16 0v2M4 13h3v7H5a1 1 0 0 1-1-1zm16 0h-3v7h2a1 1 0 0 0 1-1z" />,
  signal: <path d="M5 19v-4m5 4v-7m5 7V9m5 10V5" />,
  font: <path d="m4 18 5-12 5 12m-8-4h6m2 4 3-8 3 8m-5-3h4" />,
  textSize: <path d="M3 6V4h12v2M9 4v16m-3 0h6m6-12v10m-2-2 2 2 2-2m-4-6 2-2 2 2" />,
  align: <path d="M4 6h16M8 10h12M4 14h16M8 18h12" />,
  direction: <path d="M4 7h16m-4-4 4 4-4 4M20 17H4m4-4-4 4 4 4" />,
  check: <path d="m5 12 4 4 10-10" />,
  groups: <path d="M3 4h7v6H3zM14 4h7v6h-7zM8.5 15h7v5h-7zM6.5 10v2h11v-2M12 12v3" />,
  select: <path d="m5 3 14 10-7 1-3 7Z" />,
  text: <path d="M4 6V4h16v2M12 4v16m-4 0h8" />,
  rectangle: <rect x="4" y="5" width="16" height="14" rx="1" />,
  ellipse: <ellipse cx="12" cy="12" rx="8" ry="7" />,
  triangle: <path d="M12 4 21 20H3Z" />,
  line: <path d="m4 20 16-16" />,
  arrow: <path d="m4 20 16-16m-7 0h7v7" />,
  undo: <path d="m9 5-5 5 5 5M4 10h10a5 5 0 0 1 5 5v3" />,
  redo: <path d="m15 5 5 5-5 5m5-5H10a5 5 0 0 0-5 5v3" />,
  trash: <path d="M4 7h16m-13 0 1 13h8l1-13m-7 3v7m4-7v7M9 7V4h6v3" />,
  menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  poll: <path d="M4 19h16M7 15v-4m5 4V5m5 10V8" />,
  target: <><circle cx="12" cy="12" r="7" /><circle cx="12" cy="12" r="2" /><path d="M12 2v3m0 14v3M2 12h3m14 0h3" /></>,
  "tab-away": <path d="M5 4h14a2 2 0 0 1 2 2v4M3 10h18M3 6v12a2 2 0 0 0 2 2h7m3-4h7m-3-3 3 3-3 3" />,
  mic: (
    <>
      <path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6" />
    </>
  ),
  "mic-off": (
    <>
      <path d="M9 9v3a3 3 0 0 0 4.6 2.5M15 10.5V6a3 3 0 0 0-5.6-1.5" />
      <path d="M5 11a7 7 0 0 0 10.6 6M19 11v.5M12 18v3M9 21h6M3 3l18 18" />
    </>
  ),
  video: (
    <>
      <rect x="2.5" y="6" width="13" height="12" rx="2.5" />
      <path d="M15.5 10.5 21 7.5v9l-5.5-3" />
    </>
  ),
  "video-off": (
    <>
      <path d="M15.5 10.5 21 7.5v9l-3-1.6M15.5 17.5a2.5 2.5 0 0 1-2.5 2.5H5a2.5 2.5 0 0 1-2.5-2.5V8.5A2.5 2.5 0 0 1 5 6h1" />
      <path d="M3 3l18 18" />
    </>
  ),
  screen: (
    <>
      <rect x="2.5" y="4" width="19" height="13" rx="2.5" />
      <path d="M8 21h8M12 17v4M9 10.5l3-3 3 3M12 7.5V13" />
    </>
  ),
  "screen-off": (
    <>
      <rect x="2.5" y="4" width="19" height="13" rx="2.5" />
      <path d="M8 21h8M12 17v4M3 3l18 18" />
    </>
  ),
  hand: (
    <>
      <path d="M8 12V6.5a1.5 1.5 0 0 1 3 0V11" />
      <path d="M11 11V5.5a1.5 1.5 0 0 1 3 0V11" />
      <path d="M14 11V7a1.5 1.5 0 0 1 3 0v7.5c0 3.6-2.4 6.5-6 6.5s-6-2.5-6-6V11a1.5 1.5 0 0 1 3 0" />
    </>
  ),
  chat: <path d="M21 12a8 8 0 0 1-8 8H8l-4 2v-4.2A8 8 0 1 1 21 12Z" />,
  people: (
    <>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M2.8 20a6.2 6.2 0 0 1 12.4 0" />
      <path d="M16 5.2a3.2 3.2 0 0 1 0 5.6M17.6 14.3A6.2 6.2 0 0 1 21.2 20" />
    </>
  ),
  leave: (
    <>
      <path d="M15 4h3.5A2.5 2.5 0 0 1 21 6.5v11a2.5 2.5 0 0 1-2.5 2.5H15" />
      <path d="M10 8l-4 4 4 4M6 12h9" />
    </>
  ),
  send: <path d="M4 12l16-8-6 16-3.2-6.4L4 12Z" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  expand: <path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5" />,
  zoom: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4 4m-9.5-13v7m-3.5-3.5h7" /></>,
  file: <path d="M6 3h8l4 4v14H6zm8 0v5h4M9 12h6m-6 4h6" />,
  erase: <path d="m4 13 8-8a2 2 0 0 1 3 0l5 5a2 2 0 0 1 0 3l-7 7H9l-5-5a1.5 1.5 0 0 1 0-2Zm5-5 8 8M13 20h8" />,
  next: <path d="m15 5-7 7 7 7" />,
  previous: <path d="m9 5 7 7-7 7" />,
  play: <path d="m7 4 14 8-14 8Z" />,
  pause: <path d="M9 5v14m6-14v14" />,
  shrink: <path d="M4 9h5V4m11 5h-5V4M9 20v-5H4m11 5v-5h5" />,
  settings: <path d="M4 7h16M4 17h16M8 4v6m8 4v6" />,
  more: <path d="M5 12h.01m7 0h.01m7 0h.01" strokeWidth={3} />,
  pen: <path d="m4 16-.7 4.7L8 20l11-11a2.8 2.8 0 0 0-4-4L4 16Zm9-9 4 4" />,
  slide: <path d="M4 4h16v13H4zM12 17v4M8 21h8M8 8h8m-8 4h5" />,
  upload: <path d="M4 15v5h16v-5M12 15V4m-4 4 4-4 4 4" />,
  download: <path d="M4 16v4h16v-4M12 4v12m-4-4 4 4 4-4" />,
  star: <path d="M12 3l2.2 6.1L20 11l-5.8 1.9L12 19l-2.2-6.1L4 11l5.8-1.9L12 3Z" />,
  alert: (
    <>
      <path d="M12 4 2.8 20h18.4L12 4Z" />
      <path d="M12 10v4M12 17h.01" />
    </>
  ),
};

export function Icon({
  name,
  size = 20,
  filled = false,
}: {
  name: keyof typeof paths | string;
  size?: number;
  filled?: boolean;
}) {
  const node = paths[name];
  if (!node) return null;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke={filled ? "none" : "currentColor"}
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {node}
    </svg>
  );
}
