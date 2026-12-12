import { Icon } from "./Icon";

export function Controls({
  micOn,
  camOn,
  screenOn,
  handRaised,
  canAudio,
  canVideo,
  canShareScreen,
  screenShareSupported,
  canEndClass,
  unread,
  panel,
  onMic,
  onCam,
  onScreen,
  onHand,
  onChat,
  onPeople,
  onLeave,
  onEndClass,
}: {
  micOn: boolean;
  camOn: boolean;
  screenOn: boolean;
  handRaised: boolean;
  canAudio: boolean;
  canVideo: boolean;
  canShareScreen: boolean;
  screenShareSupported: boolean;
  canEndClass: boolean;
  unread: number;
  panel: "chat" | "people" | null;
  onMic: () => void;
  onCam: () => void;
  onScreen: () => void;
  onHand: () => void;
  onChat: () => void;
  onPeople: () => void;
  onLeave: () => void;
  onEndClass: () => void;
}) {
  return (
    <div className="controls" role="toolbar" aria-label="کنترل‌های کلاس">
      <button
        type="button"
        className="ctl"
        data-on={micOn || undefined}
        aria-pressed={micOn}
        disabled={!canAudio}
        onClick={onMic}
        title={canAudio ? "میکروفن" : "دسترسی میکروفن بسته است"}
      >
        <Icon name={micOn ? "mic" : "mic-off"} />
        <span>میکروفن</span>
      </button>

      <button
        type="button"
        className="ctl"
        data-on={camOn || undefined}
        aria-pressed={camOn}
        disabled={!canVideo}
        onClick={onCam}
        title={canVideo ? "دوربین" : "دسترسی دوربین بسته است"}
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
          disabled={!screenShareSupported && !screenOn}
          onClick={onScreen}
          title={screenShareSupported ? "اشتراک صفحه؛ در صورت پشتیبانی مرورگر می‌توانید صدای آن را هم انتخاب کنید" : "اشتراک صفحه در این مرورگر یا دستگاه پشتیبانی نمی‌شود"}
        >
          <Icon name={screenOn ? "screen-off" : "screen"} />
          <span>{screenOn ? "قطع اشتراک" : screenShareSupported ? "اشتراک صفحه" : "اشتراک صفحه پشتیبانی نمی‌شود"}</span>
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
      {canEndClass && <button type="button" className="ctl ctl-end" onClick={onEndClass}><Icon name="close" /><span>بستن کلاس برای همه</span></button>}
    </div>
  );
}
