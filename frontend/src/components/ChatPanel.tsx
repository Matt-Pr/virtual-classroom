import { useEffect, useRef, useState } from "react";
import type { ChatMessage } from "../api";
import { Icon } from "./Icon";

const timeFormat = new Intl.DateTimeFormat("fa-IR", {
  hour: "2-digit",
  minute: "2-digit",
});

export function ChatPanel({
  messages,
  meUserId,
  sending,
  onSend,
  onClose,
}: {
  messages: ChatMessage[];
  meUserId: string;
  sending: boolean;
  onSend: (body: string) => Promise<void>;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length]);

  async function submit() {
    const body = text.trim();
    if (!body || sending) return;
    setText("");
    await onSend(body);
  }

  return (
    <aside className="panel" aria-label="گفتگوی کلاس">
      <header className="panel-head">
        <h2>
          <Icon name="chat" size={18} /> گفتگو
        </h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="بستن گفتگو">
          <Icon name="close" size={18} />
        </button>
      </header>

      <div className="chat-list" ref={listRef} role="log" aria-live="polite">
        {messages.length === 0 ? (
          <p className="panel-empty">هنوز پیامی نیست. اولین پیام را بنویسید.</p>
        ) : (
          messages.map((message) => {
            const mine = message.userId === meUserId;
            return (
              <div key={message.id} className="chat-item" data-mine={mine || undefined}>
                <div className="chat-meta">
                  <span className="chat-author">{mine ? "شما" : message.name}</span>
                  <time dateTime={message.createdAt}>{timeFormat.format(new Date(message.createdAt))}</time>
                </div>
                <p className="chat-body">{message.body}</p>
              </div>
            );
          })
        )}
      </div>

      <form
        className="chat-form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label className="sr-only" htmlFor="chat-input">
          متن پیام
        </label>
        <textarea
          id="chat-input"
          rows={2}
          value={text}
          maxLength={2000}
          placeholder="پیام…"
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void submit();
            }
          }}
        />
        <button type="submit" className="send-btn" disabled={sending || text.trim() === ""}>
          <Icon name="send" size={18} />
          <span className="sr-only">ارسال</span>
        </button>
      </form>
    </aside>
  );
}
