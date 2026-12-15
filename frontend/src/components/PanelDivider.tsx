import { useRef } from "react";

export function PanelDivider({ axis, label, controls, value, min, max, step = 16, reverse = false, onResize }: {
  axis: "width" | "height"; label: string; controls: string; value: number; min: number; max: number;
  step?: number; reverse?: boolean; onResize: (size: number) => void;
}) {
  const drag = useRef<{ id: number; position: number; value: number } | null>(null);
  const width = axis === "width";
  const sign = reverse ? -1 : 1;
  const change = (size: number) => onResize(Math.round(Math.min(max, Math.max(min, size))));
  return <div className="room-divider" data-axis={axis} role="separator" tabIndex={0}
    aria-orientation={width ? "vertical" : "horizontal"} aria-label={label} aria-controls={controls}
    aria-valuemin={min} aria-valuemax={max} aria-valuenow={value}
    onPointerDown={(event) => {
      if (event.button !== 0 || drag.current) return;
      drag.current = { id: event.pointerId, position: width ? event.clientX : event.clientY, value };
      event.currentTarget.setPointerCapture(event.pointerId);
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.dataset.dragging = "";
    }}
    onPointerMove={(event) => {
      const start = drag.current;
      if (start?.id === event.pointerId) change(start.value + sign * ((width ? event.clientX : event.clientY) - start.position));
    }}
    onLostPointerCapture={(event) => {
      drag.current = null;
      delete event.currentTarget.dataset.dragging;
    }}
    onKeyDown={(event) => {
      const before = width ? "ArrowLeft" : "ArrowUp";
      const after = width ? "ArrowRight" : "ArrowDown";
      const next = { [before]: value - sign * step, [after]: value + sign * step, Home: min, End: max }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      change(next);
    }} />;
}
