import { Icon } from "./Icon";

export function Controls({
  micOn,
  camOn,
  screenOn,
  handRaised,
  canPublish,
  canShareScreen,
  unread,
  panel,
  onMic,
  onCam,
  onScreen,
  onHand,
  onChat,
  onPeople,
  onLeave,
}: {
  micOn: boolean;
  camOn: boolean;
  screenOn: boolean;
  handRaised: boolean;
  canPublish: boolean;
  canShareScreen: boolean;
  unread: number;
  panel: "chat" | "people" | null;
  onMic: () => void;
  onCam: () => void;
  onScreen: () => void;
  onHand: () => void;
  onChat: () => void;
  onPeople: () => void;
  onLeave: () => void;
}) {
  return (
    <div className="controls" role="toolbar" aria-label="کنترل‌های کلاس">
      <button
        type="button"
        className="ctl"
        data-on={micOn || undefined}
        aria-pressed={micOn}
        disabled={!canPublish}
        onClick={onMic}
        title={canPublish ? "میکروفن" : "مدرس هنوز اجازهٔ صحبت نداده است"}
      >
        <Icon name={micOn ? "mic" : "mic-off"} />
        <span>میکروفن</span>
      </button>

      <button
        type="button"
        className="ctl"
        data-on={camOn || undefined}
        aria-pressed={camOn}
        disabled={!canPublish}
        onClick={onCam}
        title={canPublish ? "دوربین" : "مدرس هنوز اجازهٔ صحبت نداده است"}
      >
        <Icon name={camOn ? "video" : "video-off"} />
        <span>دوربین</span>
      </button>

      {canShareScreen && (
        <button
          type="button"
          className="ctl"
          data-on={screenOn || undefined}
          aria-pressed={screenOn}
          onClick={onScreen}
        >
          <Icon name={screenOn ? "screen-off" : "screen"} />
          <span>{screenOn ? "قطع اشتراک" : "اشتراک صفحه"}</span>
        </button>
      )}

      <button
        type="button"
        className="ctl"
        data-on={handRaised || undefined}
        aria-pressed={handRaised}
        onClick={onHand}
      >
        <Icon name="hand" />
        <span>{handRaised ? "دست پایین" : "دست بلند"}</span>
      </button>

      <button
        type="button"
        className="ctl"
        data-on={panel === "chat" || undefined}
        aria-pressed={panel === "chat"}
        onClick={onChat}
      >
        <span className="ctl-icon">
          <Icon name="chat" />
          {unread > 0 && <span className="badge">{unread}</span>}
        </span>
        <span>گفتگو</span>
      </button>

      <button
        type="button"
        className="ctl"
        data-on={panel === "people" || undefined}
        aria-pressed={panel === "people"}
        onClick={onPeople}
      >
        <Icon name="people" />
        <span>افراد</span>
      </button>

      <button type="button" className="ctl ctl-leave" onClick={onLeave}>
        <Icon name="leave" />
        <span>خروج</span>
      </button>
    </div>
  );
}
