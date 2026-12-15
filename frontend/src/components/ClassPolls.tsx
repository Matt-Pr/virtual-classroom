import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { RoomEvent, type Room } from "livekit-client";
import { RoomDialog } from "./RoomDialog";
import { RemoveDialog } from "./RemoveDialog";
import { Icon } from "./Icon";

type Poll = {
  id: string; question: string; options: string[]; selected: number | null;
  kind: "poll" | "quiz"; open: boolean; correct?: number | null; counts?: number[];
};
type Voter = { id: string; name: string; answer: number };
const fa = new Intl.NumberFormat("fa-IR");
const percent = (value: number, total: number) => `${fa.format(total ? Math.round(100 * value / total) : 0)}٪`;
const errors: Record<string, string> = {
  invalid_question: "متن سؤال و گزینه‌ها را بررسی کنید و برای آزمون یک پاسخ صحیح انتخاب کنید.",
  poll_already_open: "یک سؤال هنوز باز است. ابتدا همان سؤال را پایان دهید.",
  vote_unavailable: "این سؤال بسته شده یا پاسخ شما قبلاً ثبت شده است.",
  poll_missing: "این سؤال حذف شده است.",
};

export function ClassPolls({ room, token, sid, staff, canVote, dock }: {
  room: Room; token: string; sid: string; staff: boolean; canVote: boolean;
  dock?: { target: HTMLElement | null; open: boolean; onOpen: (open: boolean) => void };
}) {
  const url = `/api/v1/sessions/${encodeURIComponent(sid)}/polls`;
  const [polls, setPolls] = useState<Poll[]>([]);
  const [page, setPage] = useState<"list" | "compose" | "report" | null>(null);
  const [kind, setKind] = useState<Poll["kind"]>("poll");
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [correct, setCorrect] = useState<number | null>(null);
  const [reportId, setReportId] = useState<string | null>(null);
  const [reportTab, setReportTab] = useState<"results" | "names">("results");
  const [names, setNames] = useState<Voter[] | null>(null);
  const [namesError, setNamesError] = useState("");
  const [removing, setRemoving] = useState<Poll | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef(0);
  const pending = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const reporting = staff && page === "report" && (dock?.open ?? true);
  useLayoutEffect(() => { panel.current?.parentElement?.scrollTo({ top: 0 }); }, [page, reportId, reportTab]);

  const request = useCallback(async (path = "", data?: object, method = data ? "POST" : "GET") => {
    const response = await fetch(url + path, {
      method, cache: "no-store",
      headers: { Authorization: `Bearer ${token}`, ...(data ? { "Content-Type": "application/json" } : {}) },
      body: data ? JSON.stringify(data) : undefined,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(errors[result.error] ?? "ارتباط با بخش سؤال‌ها برقرار نشد.");
    return result;
  }, [url, token]);

  const refresh = useCallback(async () => {
    const current = ++requestId.current;
    const result = await request() as { polls: Poll[] };
    if (requestId.current === current) setPolls(result.polls);
  }, [request]);

  useEffect(() => {
    const sync = () => { void refresh().catch(() => undefined); };
    let update: number | undefined;
    const notify = (_payload: Uint8Array, participant: unknown, _kind: unknown, topic?: string) => {
      if (participant || topic !== "polls" || update !== undefined) return;
      update = window.setTimeout(() => { update = undefined; sync(); }, 180);
    };
    room.on(RoomEvent.DataReceived, notify);
    room.on(RoomEvent.Reconnected, sync);
    const timer = window.setInterval(sync, reporting ? 4000 : 12000);
    sync();
    return () => {
      requestId.current++;
      window.clearTimeout(update);
      window.clearInterval(timer);
      room.off(RoomEvent.DataReceived, notify);
      room.off(RoomEvent.Reconnected, sync);
    };
  }, [room, refresh, reporting]);

  async function perform(action: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try { await action(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "عملیات انجام نشد."); }
    finally { pending.current = false; setBusy(false); }
  }

  const openPoll = polls.find((poll) => poll.open);
  const awaiting = canVote && openPoll?.selected === null;
  const list = () => { setError(""); setPage("list"); };
  const report = polls.find((poll) => poll.id === reportId);
  const namesId = reporting && reportTab === "names" ? report?.id : undefined;
  useEffect(() => {
    if (!namesId) return;
    let alive = true;
    let loading = false;
    let dirty = false;
    async function syncNames() {
      if (loading) { dirty = true; return; }
      loading = true;
      dirty = false;
      try {
        const { voters } = await request(`/${namesId}/names`) as { voters: Voter[] };
        if (alive) { setNames(voters); setNamesError(""); }
      } catch (reason) {
        if (alive) setNamesError((reason as Error).message);
      } finally {
        loading = false;
        if (alive && dirty) void syncNames();
      }
    }
    const updateNames = (_payload: Uint8Array, participant: unknown, _kind: unknown, topic?: string) => {
      if (!participant && topic === "polls") void syncNames();
    };
    room.on(RoomEvent.DataReceived, updateNames);
    room.on(RoomEvent.Reconnected, syncNames);
    const timer = window.setInterval(() => void syncNames(), 4000);
    void syncNames();
    return () => {
      alive = false;
      window.clearInterval(timer);
      room.off(RoomEvent.DataReceived, updateNames);
      room.off(RoomEvent.Reconnected, syncNames);
    };
  }, [namesId, room, request]);

  function showReport(poll: Poll, tab: "results" | "names") {
    setReportId(poll.id);
    setNames(null);
    setNamesError("");
    setReportTab(tab);
    setError("");
    setPage("report");
  }

  function remove(poll: Poll) {
    void perform(async () => {
      await request(`/${poll.id}`, undefined, "DELETE");
      requestId.current++;
      setPolls((items) => items.filter((item) => item.id !== poll.id));
      setRemoving(null);
      await refresh().catch(() => undefined);
    });
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void perform(async () => {
      await request("", { kind, question, options, ...(kind === "quiz" ? { correct } : {}) });
      setQuestion(""); setOptions(["", ""]); setCorrect(null); setPage("list");
      await refresh();
    });
  }

  const title = page === "compose" ? "سؤال جدید" : page === "report" ? "نتایج و پاسخ‌دهندگان" : "نظرسنجی و آزمون";
  const body = page && <div className="poll-panel" ref={panel}>
        {error && !removing && <p className="poll-error" role="alert">{error}</p>}
        {page === "compose" && <form className="poll-form" onSubmit={submit}>
          <div className="poll-mode" role="group" aria-label="نوع سؤال">
            <button type="button" aria-pressed={kind === "poll"} onClick={() => { setKind("poll"); setCorrect(null); }}>نظرسنجی</button>
            <button type="button" aria-pressed={kind === "quiz"} onClick={() => setKind("quiz")}>آزمون</button>
          </div>
          <label className="poll-field">متن سؤال<textarea required maxLength={300} rows={2} value={question} onChange={(event) => setQuestion(event.target.value)} /></label>
          <fieldset className="poll-options">
            <legend>{kind === "quiz" ? "گزینه‌ها و پاسخ صحیح" : "گزینه‌ها"}</legend>
            {options.map((option, index) => <div key={index} className="poll-input-row">
              <input required maxLength={120} value={option} aria-label={`گزینهٔ ${fa.format(index + 1)}`} placeholder={`گزینهٔ ${fa.format(index + 1)}`}
                onChange={(event) => setOptions(options.map((value, position) => position === index ? event.target.value : value))} />
              {kind === "quiz" && <label className="poll-correct">
                <input type="radio" name="correct" required checked={correct === index} onChange={() => setCorrect(index)} />
                <span>صحیح</span>
              </label>}
            </div>)}
          </fieldset>
          <div className="poll-tools">
            {options.length < 6 && <button className="quiet-action" type="button" onClick={() => setOptions([...options, ""])}>افزودن گزینه</button>}
            {options.length > 2 && <button className="quiet-action" type="button" onClick={() => {
              if (correct === options.length - 1) setCorrect(null);
              setOptions(options.slice(0, -1));
            }}>حذف گزینهٔ آخر</button>}
          </div>
          <div className="poll-footer">
            <button className="quiet-action" type="button" onClick={list}>بازگشت</button>
            <button className="presentation-button poll-primary" disabled={busy || kind === "quiz" && correct === null}>انتشار سؤال</button>
          </div>
        </form>}
        {page === "list" && <>
          {staff && !openPoll && <button type="button" className="presentation-button poll-primary" disabled={busy} onClick={() => { setError(""); setPage("compose"); }}>سؤال جدید</button>}
          {polls.length === 0 && <p className="panel-empty">{busy ? "در حال دریافت…" : "هنوز سؤالی منتشر نشده است."}</p>}
          {polls.map((poll) => <article className="poll-card" key={poll.id}>
            <div className="poll-meta">
              <div>{poll.kind === "quiz" ? "آزمون" : "نظرسنجی"}{poll.open && <span className="poll-live">در حال پاسخ‌گیری</span>}</div>
              {staff && <button type="button" className="quiet-action remove-action" aria-haspopup="dialog"
                aria-label={poll.kind === "quiz" ? "حذف آزمون" : "حذف نظرسنجی"} disabled={busy}
                onClick={() => { setError(""); setRemoving(poll); }}><Icon name="trash" size={17} /></button>}
            </div>
            <h3>{poll.question}</h3>
            {poll.open ? <>
              {poll.selected !== null && <p className="poll-summary" role="status">پاسخ شما ثبت شد.</p>}
              <div className="poll-answer-list">
                {poll.options.map((option, index) => <button key={index} type="button" aria-pressed={poll.selected === index}
                  disabled={busy || !canVote || poll.selected !== null} onClick={() => void perform(async () => {
                    await request(`/${poll.id}/vote`, { answer: index });
                    setPolls((items) => items.map((item) => item.id === poll.id ? { ...item, selected: index } : item));
                    await refresh();
                  })}>{option}</button>)}
              </div>
            </> : <PollResults poll={poll} />}
            {staff && <div className="poll-card-actions">
              {poll.open && <button className="quiet-action" type="button" disabled={busy} onClick={() => showReport(poll, "results")}>
                <Icon name="poll" size={16} /> نتایج زنده
              </button>}
              <button className="quiet-action" type="button" disabled={busy} onClick={() => showReport(poll, "names")}>
                <Icon name="people" size={16} /> دیدن اسامی
              </button>
              {poll.open && <button className="presentation-button" type="button" disabled={busy} onClick={() => void perform(async () => {
                await request(`/${poll.id}/close`, {}); await refresh();
              })}>پایان پاسخ‌گیری</button>}
            </div>}
          </article>)}
        </>}
        {page === "report" && <>
          <button className="quiet-action poll-back" type="button" onClick={list}>بازگشت به سؤال‌ها</button>
          {report ? <>
            <h3 className="poll-name-question">{report.question}</h3>
            {report.open && <p className="poll-summary poll-live" role="status">در حال پاسخ‌گیری</p>}
            <div className="poll-mode" role="group" aria-label="نمای گزارش">
              <button type="button" aria-pressed={reportTab === "results"} onClick={() => setReportTab("results")}>نتایج</button>
              <button type="button" aria-pressed={reportTab === "names"} onClick={() => setReportTab("names")}>پاسخ‌دهندگان</button>
            </div>
            {reportTab === "results" ? <PollResults poll={report} /> : <>
              {namesError && <p className="poll-error" role="alert">{namesError}</p>}
              {names === null && !namesError && <p className="panel-empty" role="status">در حال دریافت پاسخ‌ها…</p>}
              {names?.length === 0 && <p className="panel-empty">هنوز کسی پاسخ نداده است.</p>}
              {names && names.length > 0 && <ul className="poll-names">
                {names.map((voter) => <li key={voter.id}>
                  <strong>{voter.name}</strong>
                  <span className="poll-voter-answer">{report.options[voter.answer]}</span>
                  {report.kind === "quiz" && <span className="poll-voter-grade" data-correct={report.correct === voter.answer}>
                    {report.correct === voter.answer ? "درست" : "نادرست"}
                  </span>}
                </li>)}
              </ul>}
            </>}
          </> : <p className="panel-empty" role="status">این سؤال دیگر در دسترس نیست.</p>}
        </>}
      </div>;
  return <>
    {(staff || polls.length > 0) && <button ref={trigger} type="button" className="quiet-action poll-trigger"
      aria-haspopup={dock ? undefined : "dialog"} aria-expanded={dock?.open} aria-controls={dock ? "classroom-polls" : undefined}
      data-awaiting={awaiting || undefined} onClick={() => {
        if (dock?.open) { dock.onOpen(false); return; }
        dock?.onOpen(true);
        list();
        void perform(refresh);
      }}>
      <Icon name="poll" size={17} /> {awaiting ? (openPoll?.kind === "quiz" ? "آزمون فعال" : "نظرسنجی فعال") : "نظرسنجی و آزمون"}
    </button>}
    {body && (dock ? dock.open && dock.target && createPortal(<section className="panel" aria-label={title}>
      <header className="panel-head"><h2>{title}</h2>
        <button type="button" className="quiet-action" aria-label="بستن نظرسنجی و آزمون" onClick={() => {
          dock.onOpen(false);
          trigger.current?.focus();
        }}><Icon name="close" size={17} /></button>
      </header>
      <div className="poll-dock-scroll">{body}</div>
    </section>, dock.target) : <RoomDialog title={title} sheet className="poll-dialog" onClose={() => setPage(null)}>{body}</RoomDialog>)}
    {removing && <RemoveDialog title={removing.kind === "quiz" ? "حذف آزمون" : "حذف نظرسنجی"} name={removing.question}
      description={removing.open ? "پاسخ‌گیری متوقف می‌شود و سؤال و پاسخ‌های ثبت‌شده حذف می‌شوند." : "سؤال و پاسخ‌های ثبت‌شده حذف می‌شوند."}
      busy={busy} error={error} onClose={() => { setRemoving(null); setError(""); }} onRemove={() => remove(removing)} />}
  </>;
}

function PollResults({ poll }: { poll: Poll }) {
  const counts = poll.counts ?? [];
  const total = counts.reduce((sum, value) => sum + value, 0);
  const correct = poll.correct == null ? 0 : counts[poll.correct] ?? 0;
  return <>
    <p className="poll-summary">{fa.format(total)} پاسخ ثبت‌شده</p>
    {poll.kind === "quiz" && <div className="poll-score">
      <span>صحیح <strong>{percent(correct, total)}</strong></span>
      <span>نادرست <strong>{percent(total - correct, total)}</strong></span>
    </div>}
    <ul className="poll-results">
      {poll.options.map((option, index) => <li key={index} data-key-answer={poll.kind === "quiz" && poll.correct === index || undefined}>
        <div><span>{option}</span><strong>{percent(counts[index] ?? 0, total)}</strong></div>
        {poll.kind === "quiz" && poll.correct === index && <small>پاسخ صحیح</small>}
        <meter aria-label={option} min={0} max={total || 1} value={counts[index] ?? 0} />
      </li>)}
    </ul>
  </>;
}
