import { AudioPresets, ScreenSharePresets, VideoPresets, VideoQuality, type VideoCaptureOptions } from "livekit-client";

export type Quality = "low" | "standard" | "high";
export interface MediaPreferences {
  camera: Quality;
  microphone: Quality;
  screen: Quality;
  incoming: Quality | "auto";
  audioOnly: boolean;
  shareAudio: boolean;
  microphoneDevice: string;
  speakerDevice: string;
}

const defaults: MediaPreferences = {
  camera: "low", microphone: "low", screen: "low", incoming: "low", audioOnly: false, shareAudio: true,
  microphoneDevice: "default", speakerDevice: "",
};
const key = (userId: string) => `classroom:media:${userId}`;
const isQuality = (value: unknown): value is Quality => value === "low" || value === "standard" || value === "high";

export function readMediaPreferences(userId: string): MediaPreferences {
  try {
    const saved = JSON.parse(localStorage.getItem(key(userId)) || "{}") as Partial<MediaPreferences>;
    return {
      camera: isQuality(saved.camera) ? saved.camera : defaults.camera,
      microphone: isQuality(saved.microphone) ? saved.microphone : defaults.microphone,
      screen: isQuality(saved.screen) ? saved.screen : defaults.screen,
      incoming: saved.incoming === "auto" || isQuality(saved.incoming) ? saved.incoming : defaults.incoming,
      audioOnly: saved.audioOnly === true,
      shareAudio: saved.shareAudio !== false,
      microphoneDevice: typeof saved.microphoneDevice === "string" && saved.microphoneDevice ? saved.microphoneDevice : defaults.microphoneDevice,
      speakerDevice: typeof saved.speakerDevice === "string" ? saved.speakerDevice : defaults.speakerDevice,
    };
  } catch {
    return defaults;
  }
}

export function saveMediaPreferences(userId: string, settings: MediaPreferences) {
  try {
    localStorage.setItem(key(userId), JSON.stringify(settings));
  } catch {
    // Preferences still apply for this room when storage is unavailable.
  }
}

export const cameraPresets = { low: VideoPresets.h360, standard: VideoPresets.h540, high: VideoPresets.h720 };
export const microphonePresets = { low: AudioPresets.speech, standard: AudioPresets.music, high: AudioPresets.musicHighQuality };
export const screenPresets = { low: ScreenSharePresets.h360fps15, standard: ScreenSharePresets.h720fps15, high: ScreenSharePresets.h1080fps15 };
export const receivePresets = { low: VideoQuality.LOW, standard: VideoQuality.MEDIUM, high: VideoQuality.HIGH, auto: VideoQuality.HIGH };

export function cameraCapture(quality: Quality): VideoCaptureOptions & { resizeMode: { ideal: "none" } } {
  const { width, height } = cameraPresets[quality].resolution;
  const portraitPhone = matchMedia("(pointer: coarse) and (orientation: portrait) and (max-width: 760px)").matches;
  return {
    facingMode: "user",
    resolution: portraitPhone ? { width: height, height: width } : { width, height },
    resizeMode: { ideal: "none" },
    frameRate: quality === "low" ? 15 : 24,
  };
}
