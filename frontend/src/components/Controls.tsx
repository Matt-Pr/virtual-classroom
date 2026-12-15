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
  onMic,
  onCam,
  onScreen,
  onHand,
  onLeave,
}: {
  micOn: boolean;
  camOn: boolean;
  screenOn: boolean;
  handRaised: boolean;
  canAudio: boolean;
  canVideo: boolean;
  canShareScreen: boolean;
  screenShareSupported: boolean;
  onMic: () => void;
  onCam: () => void;
  onScreen: () => void;
  onHand: () => void;
  onLeave: () => void;
}) {
  return (
    <div className="room-control-icons" role="group" aria-label="کنترل‌های کلاس">
      <button
        type="button"
        className="room-control"
        data-on={micOn || undefined}
        aria-pressed={micOn}
        aria-label={micOn ? "خاموش کردن میکروفن" : "روشن کردن میکروفن"}
        disabled={!canAudio}
        onClick={onMic}
        title={canAudio ? "میکروفن" : "دسترسی میکروفن بسته است"}
      >
        <Icon name={micOn ? "mic" : "mic-off"} />
      </button>

      <button
        type="button"
        className="room-control"
        data-on={camOn || undefined}
        aria-pressed={camOn}
        aria-label={camOn ? "خاموش کردن دوربین" : "روشن کردن دوربین"}
        disabled={!canVideo}
        onClick={onCam}
        title={canVideo ? "دوربین" : "دسترسی دوربین بسته است"}
      >
        <Icon name={camOn ? "video" : "video-off"} />
      </button>

      {canShareScreen && (
        <button
          type="button"
          className="room-control room-control-share"
          data-on={screenOn || undefined}
          aria-pressed={screenOn}
          aria-label={screenOn ? "قطع اشتراک صفحه" : "اشتراک صفحه"}
          disabled={!screenShareSupported && !screenOn}
          onClick={onScreen}
          title={screenShareSupported ? "اشتراک صفحه؛ در صورت پشتیبانی مرورگر می‌توانید صدای آن را هم انتخاب کنید" : "اشتراک صفحه در این مرورگر یا دستگاه پشتیبانی نمی‌شود"}
        >
          <Icon name={screenOn ? "screen-off" : "screen"} />
        </button>
      )}

      <button
        type="button"
        className="room-control"
        data-on={handRaised || undefined}
        aria-pressed={handRaised}
        aria-label={handRaised ? "پایین آوردن دست" : "بلند کردن دست"}
        title={handRaised ? "پایین آوردن دست" : "بلند کردن دست"}
        onClick={onHand}
      >
        <Icon name="hand" />
      </button>

      <button type="button" className="room-control room-control-leave" aria-label="خروج از کلاس" title="خروج از کلاس" onClick={onLeave}>
        <Icon name="leave" />
      </button>
    </div>
  );
}
