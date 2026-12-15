import { useCallback, useEffect, useState } from "react";
import type { MediaPreferences, Quality } from "../mediaPreferences";
import { Icon } from "./Icon";
import { RoomDialog } from "./RoomDialog";

const levels: readonly { value: Quality; label: string }[] = [
  { value: "low", label: "کم‌مصرف" },
  { value: "standard", label: "معمولی" },
  { value: "high", label: "بالا" },
];

type AudioDeviceKind = "audioinput" | "audiooutput";
const sections = [
  ["send", "mic", "ارسال صدا"],
  ["receive", "headphones", "دریافت صدا"],
  ["quality", "signal", "کیفیت"],
  ["meeting", "settings", "جلسه"],
] as const;

export function MediaPanel({ settings, updating, canUseMic, micOn, onAudioDevice, sharing, cameraResolution, moderation, quickActions, onEndClass, onChange, onClose }: {
  settings: MediaPreferences;
  updating: boolean;
  canUseMic: boolean;
  micOn: boolean;
  onAudioDevice: (kind: AudioDeviceKind, id: string) => Promise<void>;
  sharing: boolean;
  cameraResolution?: { width: number; height: number };
  moderation?: { studentsCanPublish: boolean; onToggle: () => void };
  quickActions?: { onLeave: () => void; onScreen?: () => void };
  onEndClass?: () => void;
  onChange: (settings: MediaPreferences) => void;
  onClose: () => void;
}) {
  const mediaDevices = navigator.mediaDevices as (MediaDevices & { selectAudioOutput?: () => Promise<MediaDeviceInfo> }) | undefined;
  const canSelectOutput = "setSinkId" in HTMLMediaElement.prototype;
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [requesting, setRequesting] = useState(false);
  const [section, setSection] = useState<(typeof sections)[number][0]>("send");
  const [error, setError] = useState("");
  const refreshDevices = useCallback(async () => {
    try { setDevices(await mediaDevices?.enumerateDevices() ?? []); } catch { setDevices([]); }
  }, [mediaDevices]);

  useEffect(() => {
    void refreshDevices();
    mediaDevices?.addEventListener("devicechange", refreshDevices);
    return () => mediaDevices?.removeEventListener("devicechange", refreshDevices);
  }, [mediaDevices, refreshDevices, micOn]);

  const microphones = devices.filter((d) => d.kind === "audioinput" && d.deviceId && d.deviceId !== "default");
  const speakers = devices.filter((d) => d.kind === "audiooutput" && d.deviceId && d.deviceId !== "default");

  async function selectDevice(kind: AudioDeviceKind, id: string) {
    setError("");
    try { await onAudioDevice(kind, id); }
    catch { setError(kind === "audioinput" ? "تغییر میکروفون انجام نشد. اتصال و اجازهٔ مرورگر را بررسی کنید." : "تغییر خروجی صدا انجام نشد. اتصال دستگاه و اجازهٔ مرورگر را بررسی کنید."); }
  }

  async function requestDevice(kind: AudioDeviceKind) {
    if (!mediaDevices) return;
    setRequesting(true);
    setError("");
    try {
      if (kind === "audioinput") {
        const stream = await mediaDevices.getUserMedia({ audio: true });
        for (const track of stream.getTracks()) track.stop();
      } else {
        const output = await mediaDevices.selectAudioOutput?.();
        if (output) await selectDevice(kind, output.deviceId === "default" ? "" : output.deviceId);
      }
      await refreshDevices();
    } catch (reason) {
      if (!(reason instanceof DOMException && reason.name === "AbortError")) {
        setError(kind === "audioinput" ? "مرورگر نتوانست به میکروفون دسترسی بگیرد." : "انتخاب خروجی صدا در مرورگر انجام نشد.");
      }
    } finally { setRequesting(false); }
  }

  return (
    <RoomDialog title="تنظیمات کلاس" sheet className="settings-dialog" onClose={onClose}>
      <div className="media-settings">
        <div className="settings-segments" role="group" aria-label="بخش تنظیمات">
          {sections.map(([value, icon, label]) => (
            <button key={value} type="button" className="quiet-action" aria-pressed={section === value}
              onClick={() => { setError(""); setSection(value); }}><Icon name={icon} size={17} />{label}</button>
          ))}
        </div>
        {section === "send" && <fieldset className="audio-devices" aria-label="ارسال صدا">
          <label className="audio-device">
            <span>میکروفون</span>
            <select value={settings.microphoneDevice} disabled={updating || requesting} onChange={(e) => void selectDevice("audioinput", e.target.value)}>
              <option value="default">پیش‌فرض دستگاه</option>
              {settings.microphoneDevice !== "default" && !microphones.some((d) => d.deviceId === settings.microphoneDevice) &&
                <option value={settings.microphoneDevice} disabled>میکروفون ذخیره‌شده در فهرست نیست</option>}
              {microphones.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `میکروفون ${i + 1}`}</option>)}
            </select>
          </label>
          {canUseMic && !micOn && mediaDevices && !microphones.length &&
            <button type="button" className="device-action" disabled={updating || requesting} onClick={() => void requestDevice("audioinput")}>نمایش میکروفون‌ها</button>}
          {error && <p role="alert" className="audio-device-error">{error}</p>}
        </fieldset>}
        {section === "receive" && <fieldset className="audio-devices" aria-label="دریافت صدا">
          {canSelectOutput ? <>
            <label className="audio-device">
              <span>اسپیکر یا هدفون</span>
              <select value={settings.speakerDevice} disabled={updating || requesting} onChange={(e) => void selectDevice("audiooutput", e.target.value)}>
                <option value="">پیش‌فرض دستگاه</option>
                {settings.speakerDevice && !speakers.some((d) => d.deviceId === settings.speakerDevice) &&
                  <option value={settings.speakerDevice} disabled>خروجی ذخیره‌شده در فهرست نیست</option>}
                {speakers.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `خروجی صدا ${i + 1}`}</option>)}
              </select>
            </label>
            {mediaDevices?.selectAudioOutput &&
              <button type="button" className="device-action" disabled={updating || requesting} onClick={() => void requestDevice("audiooutput")}>انتخاب خروجی از فهرست مرورگر</button>}
          </> : <div className="audio-device"><span>اسپیکر یا هدفون</span><p>خروجی صدا را از تنظیمات دستگاه انتخاب کنید.</p></div>}
          {error && <p role="alert" className="audio-device-error">{error}</p>}
          <label className="media-switch">
            <span>فقط صدا</span>
            <input type="checkbox" checked={settings.audioOnly} onChange={(e) => onChange({ ...settings, audioOnly: e.target.checked })} />
          </label>
        </fieldset>}
        {section === "quality" && <fieldset aria-label="کیفیت صدا و تصویر">
          <label className="media-select">
            کیفیت تصویر دریافتی
            <select value={settings.incoming} disabled={settings.audioOnly} onChange={(e) => onChange({ ...settings, incoming: e.target.value as MediaPreferences["incoming"] })}>
              {levels.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
              <option value="auto">خودکار</option>
            </select>
          </label>
          {([
            ["camera", "کیفیت دوربین"],
            ["microphone", "کیفیت صدای میکروفون"],
            ["screen", "کیفیت اشتراک صفحه"],
          ] as const).map(([name, label]) => (
            <label className="media-select" key={name}>
              {label}
              <select value={settings[name]} disabled={updating && name !== "screen"} onChange={(e) => onChange({ ...settings, [name]: e.target.value as Quality })}>
                {levels.map(({ value, label: optionLabel }) => <option key={value} value={value}>{optionLabel}</option>)}
              </select>
            </label>
          ))}
          {cameraResolution && <p>اندازهٔ فعلی تصویر دوربین <bdi dir="ltr">{cameraResolution.width} × {cameraResolution.height}</bdi></p>}
          {sharing && <p>کیفیت اشتراک صفحه از اشتراک بعدی اعمال می‌شود.</p>}
        </fieldset>}
        {section === "meeting" && <>
          <fieldset aria-label="تنظیمات جلسه">
          <label className="media-switch">
            <span>درخواست صدای صفحه هنگام اشتراک</span>
            <input type="checkbox" checked={settings.shareAudio} onChange={(e) => onChange({ ...settings, shareAudio: e.target.checked })} />
          </label>
          {sharing && <p>تنظیمات اشتراک صفحه دفعه بعد که صفحه را به اشتراک بگذارید اعمال می‌شود.</p>}
            {moderation && (
              <label className="media-switch">
                <span>مجوز پایهٔ صدا و تصویر دانش‌آموزان</span>
                <input type="checkbox" checked={moderation.studentsCanPublish} onChange={moderation.onToggle} />
              </label>
            )}
            {onEndClass && (
              <button type="button" className="settings-end-class" onClick={onEndClass}>
                <Icon name="close" size={16} /> بستن کلاس برای همه
              </button>
            )}
          </fieldset>
        {quickActions && <div className="class-action-list settings-quick-actions">
          {quickActions.onScreen && <button type="button" onClick={quickActions.onScreen}><Icon name="screen" size={19} /> {sharing ? "قطع اشتراک صفحه" : "اشتراک صفحه"}</button>}
          <button className="clear-ink" type="button" onClick={quickActions.onLeave}><Icon name="leave" size={19} /> خروج از کلاس</button>
        </div>}
        </>}
      </div>
    </RoomDialog>
  );
}
