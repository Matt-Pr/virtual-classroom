import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { Icon } from "./Icon";

const initial = { scale: 1, x: 0, y: 0 };
type Position = typeof initial;
type Point = { x: number; y: number };

export function GestureView({ children, label, drawing = false }: { children: ReactNode; label: string; drawing?: boolean }) {
  const viewport = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const [position, setPosition] = useState(initial);

  function zoom(factor: number, from: Point, to = from) {
    const rect = viewport.current?.getBoundingClientRect();
    if (!rect) return;
    const cx = rect.x + rect.width / 2;
    const cy = rect.y + rect.height / 2;
    setPosition((current) => {
      const scale = Math.max(1, Math.min(4, current.scale * factor));
      if (scale === 1) return initial;
      const ratio = scale / current.scale;
      const boundX = rect.width * (scale - 1) / 2;
      const boundY = rect.height * (scale - 1) / 2;
      return {
        scale,
        x: Math.max(-boundX, Math.min(boundX, to.x - cx + (current.x - (from.x - cx)) * ratio)),
        y: Math.max(-boundY, Math.min(boundY, to.y - cy + (current.y - (from.y - cy)) * ratio)),
      } satisfies Position;
    });
  }

  useEffect(() => {
    const element = viewport.current;
    if (!element || drawing) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      zoom(Math.exp(-event.deltaY * (event.deltaMode === 1 ? .04 : .0015)), { x: event.clientX, y: event.clientY });
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => { element.removeEventListener("wheel", wheel); };
  }, [drawing]);

  function move(event: PointerEvent<HTMLDivElement>) {
    const points = pointers.current;
    const previous = points.get(event.pointerId);
    if (drawing || !previous) return;
    const next = { x: event.clientX, y: event.clientY };
    const other = [...points].find(([id]) => id !== event.pointerId)?.[1];
    points.set(event.pointerId, next);
    if (!other) { zoom(1, previous, next); return; }
    const middle = (point: Point) => ({ x: (point.x + other.x) / 2, y: (point.y + other.y) / 2 });
    const distance = (point: Point) => Math.hypot(point.x - other.x, point.y - other.y);
    zoom(distance(next) / Math.max(1, distance(previous)), middle(previous), middle(next));
  }

  return <div ref={viewport} className="gesture-view" tabIndex={drawing ? undefined : 0} role="region" aria-label={label}
    data-enlarged={position.scale > 1 || undefined}
    onPointerDown={(event) => {
      if (drawing || event.button !== 0 || pointers.current.size >= 2) return;
      pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={move}
    onLostPointerCapture={(event) => { pointers.current.delete(event.pointerId); }}
    onDoubleClick={(event) => {
      if (drawing) return;
      if (position.scale > 1) setPosition(initial);
      else zoom(2, { x: event.clientX, y: event.clientY });
    }}
    onKeyDown={(event) => {
      if (drawing || event.target !== event.currentTarget || !["+", "=", "-", "0"].includes(event.key)) return;
      event.preventDefault();
      if (event.key === "0") { setPosition(initial); return; }
      const bounds = event.currentTarget.getBoundingClientRect();
      zoom(event.key === "-" ? .8 : 1.25, { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 });
    }}>
    <div className="gesture-content" style={{ transform: `translate(${position.x}px, ${position.y}px) scale(${position.scale})` }}>{children}</div>
  </div>;
}

export function ImmersiveView({ children, label, onClose }: { children: ReactNode; label: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);
  return <dialog ref={ref} className="immersive-view" aria-label={label}
    onCancel={(event) => { event.preventDefault(); onClose(); }}>
    {children}
    <button type="button" className="immersive-close" aria-label="خروج از تمام‌صفحه" autoFocus onClick={onClose}><Icon name="shrink" size={19} /></button>
  </dialog>;
}
