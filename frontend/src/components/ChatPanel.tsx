import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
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
  visible,
  composing,
  onComposerFocus,
  navigation,
  title = "گفتگو",
  canSend = true,
  nameColors,
}: {
  messages: ChatMessage[];
  meUserId: string;
  sending: boolean;
  onSend: (body: string) => Promise<void>;
  visible: boolean;
  composing: boolean;
  onComposerFocus: (input: HTMLTextAreaElement | null) => void;
  navigation?: ReactNode;
  title?: string;
  canSend?: boolean;
  nameColors?: Map<string, string>;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const followLatest = useRef(true);
  const listHeight = useRef(0);

  function keepInputFocus(event: { preventDefault: () => void }) {
    if (composing && document.activeElement === inputRef.current) event.preventDefault();
  }

  useLayoutEffect(() => {
    if (composing && document.activeElement !== inputRef.current) onComposerFocus(null);
  }, [canSend, composing, onComposerFocus]);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    listHeight.current = list.clientHeight;
    if (followLatest.current) list.scrollTop = list.scrollHeight;
  }, [messages.length, visible, composing]);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || !visible) return;
    const observer = new ResizeObserver(() => {
      listHeight.current = list.clientHeight;
      if (followLatest.current) list.scrollTop = list.scrollHeight;
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [visible]);

  async function submit() {
    const body = text.trim();
    if (!body || sending || !canSend) return;
    followLatest.current = true;
    setText("");
    setError("");
    try { await onSend(body); }
    catch (reason) {
      setText((current) => current || body);
      setError(reason instanceof Error ? reason.message : "پیام ارسال نشد.");
    }
  }

  return (
    <aside className="panel" aria-label={title}>
      <header className="panel-head">
        <h2>
          <Icon name="chat" size={18} /> {title}
        </h2>
        {composing && <button type="button" className="quiet-action chat-compose-done" aria-label="پایان تایپ"
          onPointerDown={keepInputFocus} onMouseDown={keepInputFocus} onClick={() => inputRef.current?.blur()}>
          <Icon name="check" size={18} /> پایان تایپ
        </button>}
      </header>
      {!composing && navigation}

      <div className="chat-list" ref={listRef} role="log" aria-live="polite" onScroll={(event) => {
        const list = event.currentTarget;
        if (listHeight.current !== list.clientHeight) return;
        followLatest.current = list.scrollHeight - list.scrollTop - list.clientHeight < 48;
      }}>
        {messages.length === 0 ? (
          <p className="panel-empty">هنوز پیامی نیست. اولین پیام را بنویسید.</p>
        ) : (
          messages.map((message) => {
            const mine = message.userId === meUserId;
            return (
              <div key={message.id} className="chat-item" data-mine={mine || undefined}>
                <div className="chat-meta">
                  <span className="chat-author" style={{ color: nameColors?.get(message.userId) }}>{mine ? "شما" : message.name}</span>
                  {message.staff && <span className="group-chat-staff">کادر کلاس</span>}
                  <time dateTime={message.createdAt}>{timeFormat.format(new Date(message.createdAt))}</time>
                </div>
                <p className="chat-body">{message.body}</p>
              </div>
            );
          })
        )}
      </div>

      {error && <p className="poll-error group-chat-error" role="alert">{error}</p>}
      {canSend ? <form
        className="chat-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (composing) inputRef.current?.focus({ preventScroll: true });
          void submit();
        }}
      >
        <label className="sr-only" htmlFor="chat-input">
          متن پیام
        </label>
        <textarea
          ref={inputRef}
          id="chat-input"
          rows={1}
          value={text}
          maxLength={2000}
          placeholder="پیام…"
          enterKeyHint="send"
          onFocus={(event) => onComposerFocus(event.currentTarget)}
          onBlur={() => onComposerFocus(null)}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && composing) {
              event.currentTarget.blur();
            } else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void submit();
            }
          }}
        />
        <button type="submit" className="send-btn" disabled={sending || text.trim() === ""}
          onPointerDown={keepInputFocus} onMouseDown={keepInputFocus}>
          <Icon name="send" size={18} />
          <span className="sr-only">ارسال</span>
        </button>
      </form> : <p className="panel-empty">ارسال پیام برای شما فعال نیست.</p>}
    </aside>
  );
}
