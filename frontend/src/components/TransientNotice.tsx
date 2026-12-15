import { useEffect, useRef, type CSSProperties } from "react";
import { Icon } from "./Icon";

export function TransientNotice({ message, onClose, className, icon = "alert", duration = 7000 }: {
  message: string; onClose: () => void; className: string; icon?: string; duration?: number;
}) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const timer = window.setTimeout(() => close.current(), duration);
    return () => window.clearTimeout(timer);
  }, [duration, message]);
  return <div className={`${className} transient-notice`} style={{ "--notice-life": `${duration}ms` } as CSSProperties}>
    <Icon name={icon} size={18} />
    <span role="status">{message}</span>
    <button type="button" className="icon-btn" aria-label="بستن اعلان" onClick={onClose}><Icon name="close" size={16} /></button>
    <i key={message} className="notice-progress" aria-hidden="true" />
  </div>;
}
