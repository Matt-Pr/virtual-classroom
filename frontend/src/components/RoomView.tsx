import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import {
  Room,
  RoomEvent,
  Track,
  ConnectionQuality,
  VideoQuality,
  type DisconnectReason,
  type Participant,
  type RemoteTrack,
  type RemoteParticipant,
  type RemoteTrackPublication,
} from "livekit-client";
import {
  fetchMessages,
  fetchClassBans,
  fetchModerationEvents,
  fetchStudentPermissions,
  sendMessage,
  removeParticipant,
  banParticipant,
  unbanParticipant,
  endClass,
  updateStudentPermissions,
  setRoomState,
  type StudentPermissions,
  type ChatMessage,
  type ClassBan,
  type ModerationEvent,
  type JoinPayload,
} from "../api";
import { roleName, roleOf, sortByRole } from "../roles";
import { ChatPanel } from "./ChatPanel";
import { Controls } from "./Controls";
import { Icon } from "./Icon";
import { PanelDivider } from "./PanelDivider";
import { ConnectionIndicator } from "./ConnectionIndicator";
import { MediaPanel } from "./MediaPanel";
import { PeoplePanel } from "./PeoplePanel";
import { Presentation } from "./Presentation";
import { RoomDialog } from "./RoomDialog";
import { ClassPolls } from "./ClassPolls";
import { GroupEditor } from "./GroupEditor";
import { groupColors, memberUserId, useClassGroups, type Group } from "../classGroups";
import { useClassRecording } from "../useClassRecording";
import { ImmersiveVideo, VideoTile } from "./VideoTile";
import { TransientNotice } from "./TransientNotice";
import type { Prefs } from "./Lobby";
import { cameraCapture, cameraPresets, microphonePresets, readMediaPreferences, receivePresets, saveMediaPreferences, screenPresets, type MediaPreferences } from "../mediaPreferences";

type DataMessage =
  | { type: "chat"; message: ChatMessage }
  | { type: "room"; studentsCanPublish: boolean }
  | { type: "permissions"; userId: string; permissions: StudentPermissions };

type FocusedTile = { identity: string; source: Track.Source.Camera | Track.Source.ScreenShare };
type PersonalBlocks = Record<string, { audio?: boolean; video?: boolean }>;

const disconnectText: Record<number, string> = {
  2: "این کلاس در تب یا پنجرهٔ دیگری از همین مرورگر باز شد و اتصال این تب پایان یافت.",
  3: "سرور کلاس موقتاً قطع شد. یک دقیقه بعد دوباره تلاش کنید.",
  4: "شما از کلاس خارج شدید.",
  5: "جلسهٔ کلاس بسته شد.",
  10: "جلسهٔ کلاس بسته شد.",
  14: "اتصال اینترنت قطع شد. صفحه را دوباره باز کنید.",
};

export function RoomView({
  join,
  prefs,
  onExit,
}: {
  join: JoinPayload;
  prefs: Prefs;
  onExit: (message: string) => void;
}) {
  const roomRef = useRef<Room | null>(null);
  const stageRef = useRef<HTMLElement>(null);
  const leavingRef = useRef(false);
  const roomElement = useRef<HTMLDivElement>(null);
  const workspace = useRef<HTMLDivElement>(null);
  const composer = useRef<{ input: HTMLTextAreaElement; fullHeight: number; keyboardSeen: boolean } | null>(null);
  const chatVisibleRef = useRef(true);
  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;
  const canRecord = join.me.role === "teacher";
  const independent = join.session.externalClassId.startsWith("independent:");
  const recording = useClassRecording({ room: roomRef.current, token: join.token, sid: join.session.id, canStart: canRecord });

  const [status, setStatus] = useState<"connecting" | "live" | "reconnecting">("connecting");
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [narrow, setNarrow] = useState(() => window.matchMedia("(max-width: 860px)").matches);
  const [view, setView] = useState<"stage" | "people" | "chat">("stage");
  const [composing, setComposing] = useState(false);
  const [panels, setPanels] = useState({ cameras: true, people: true, chat: true, polls: false });
  const [pollTarget, setPollTarget] = useState<HTMLDivElement | null>(null);
  const [layout, setLayout] = useState({ width: 1200, height: 720 });
  const [sidebarWidth, setSidebarWidth] = useState<number>();
  const [peopleHeight, setPeopleHeight] = useState<number>();
  const [cameraHeight, setCameraHeight] = useState(132);
  const [cameraPosition, setCameraPosition] = useState<"top" | "bottom" | "left" | "right">("top");
  const [focusStage, setFocusStage] = useState(false);
  const [stageMenuOpen, setStageMenuOpen] = useState(false);
  const [stageView, setStageView] = useState<"presentation" | "share" | "cameras" | null>(null);
  const [presentationVisible, setPresentationVisible] = useState(false);
  const chatVisible = narrow ? view === "chat" : panels.chat && !panels.polls;
  const peopleVisible = narrow ? view === "people" : panels.people;
  const pollsVisible = !narrow && panels.polls;
  const sidebarVisible = peopleVisible || chatVisible || pollsVisible;
  const maxSidebar = Math.max(264, Math.min(552, Math.round(layout.width * .51)));
  const sidebar = Math.max(264, Math.min(maxSidebar, sidebarWidth ?? Math.round(layout.width * .3)));
  const maxPeople = Math.max(100, layout.height - 295);
  const peopleSize = Math.max(95, Math.min(maxPeople, peopleHeight ?? Math.min(166, Math.round(layout.height * .25))));
  const maxCameras = Math.max(105, Math.min(285, Math.round(layout.height * .46)));
  const cameraSize = Math.min(cameraHeight, maxCameras);

  useEffect(() => {
    if (!workspace.current) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setLayout({ width: Math.round(width), height: Math.round(height) });
    });
    observer.observe(workspace.current);
    return () => observer.disconnect();
  }, []);

  function togglePanel(panel: "cameras" | "people" | "chat") {
    setPanels((current) => ({
      ...current,
      [panel]: panel === "chat" && current.polls ? true : !current[panel],
      polls: panel === "chat" ? false : current.polls,
    }));
  }
  const [groupEditorOpen, setGroupEditorOpen] = useState(false);
  const [groupSending, setGroupSending] = useState(false);
  const classGroups = useClassGroups({ room: roomRef.current, token: join.token, sid: join.session.id, userId: join.me.userId,
    staff: join.permissions.canModerate, chatVisible });
  const groupByUser = new Map<string, Group>();
  for (const member of classGroups.data.members) {
    const group = classGroups.data.groups.find((item) => item.id === member.groupId);
    if (group) groupByUser.set(member.userId, group);
  }
  const chatNameColors = new Map([...groupByUser].map(([id, group]) => [id, groupColors[group.color]]));
  const groupUnread = classGroups.available.filter((group) => classGroups.unread.has(group.id)).length;
  const [media, setMedia] = useState(() => readMediaPreferences(join.me.userId));
  const mediaRef = useRef(media);
  const [personalBlocks, setPersonalBlocks] = useState<PersonalBlocks>({});
  const blocksRef = useRef<PersonalBlocks>({});
  const [updatingMedia, setUpdatingMedia] = useState(false);
  const mediaBusy = useRef(false);
  const [unread, setUnread] = useState(0);
  const [handRaised, setHandRaised] = useState(false);
  const raisedHandsRef = useRef<string[]>([]);
  const [raisedHands, setRaisedHands] = useState<string[]>([]);
  const [handNotices, setHandNotices] = useState<string[]>([]);
  const [focusedTile, setFocusedTile] = useState<FocusedTile | null>(null);
  const [expandedVideo, setExpandedVideo] = useState<FocusedTile | null>(null);
  const expandedVideoRef = useRef<FocusedTile | null>(null);
  const connectionQuality = useRef(ConnectionQuality.Unknown);
  const recordingVideo = useRef(false);
  const [mePermissions, setMePermissions] = useState<StudentPermissions>({
    audio: join.permissions.canPublishAudio ?? join.permissions.canPublish,
    video: join.permissions.canPublishVideo ?? join.permissions.canPublish,
    screen: join.permissions.canShareScreen,
    chat: join.permissions.canChat ?? true,
  });
  const [studentsCanPublish, setStudentsCanPublish] = useState(join.state.studentsCanPublish);
  const [permissionOverrides, setPermissionOverrides] = useState<Record<string, StudentPermissions>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [sending, setSending] = useState(false);
  const [bans, setBans] = useState<ClassBan[]>([]);
  const [events, setEvents] = useState<ModerationEvent[]>([]);
  const [network, setNetwork] = useState<ConnectionQuality>(ConnectionQuality.Unknown);
  const permissionsRef = useRef(permissionOverrides);
  permissionsRef.current = permissionOverrides;
  const screenShareSupported = typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getDisplayMedia);

  const syncSubscription = useCallback((publication: RemoteTrackPublication, participant: RemoteParticipant) => {
    const video = publication.kind === Track.Kind.Video;
    const blocks = blocksRef.current[participant.identity];
    const forRecording = recordingVideo.current && (publication.source === Track.Source.Camera || publication.source === Track.Source.ScreenShare);
    const desired = video ? forRecording || (!mediaRef.current.audioOnly && !blocks?.video) : !blocks?.audio;
    if (publication.isDesired !== desired) publication.setSubscribed(desired);
    if (desired && video) {
      const expanded = expandedVideoRef.current;
      const immersiveShare = expanded?.identity === participant.identity && expanded.source === Track.Source.ScreenShare && expanded.source === publication.source;
      const incoming = mediaRef.current.incoming;
      const auto = connectionQuality.current === ConnectionQuality.Excellent ? VideoQuality.HIGH
        : connectionQuality.current === ConnectionQuality.Good ? VideoQuality.MEDIUM : VideoQuality.LOW;
      publication.setVideoQuality(immersiveShare ? VideoQuality.HIGH : incoming === "auto" ? auto : receivePresets[incoming]);
      publication.setEnabled(forRecording || !document.hidden);
    }
    if (!video) {
      for (const element of publication.track?.attachedElements ?? []) element.muted = !desired;
    }
    return desired;
  }, []);

  const syncSubscriptions = useCallback(() => {
    for (const participant of roomRef.current?.remoteParticipants.values() ?? []) {
      for (const publication of participant.trackPublications.values()) syncSubscription(publication, participant);
    }
  }, [syncSubscription]);

  useEffect(() => {
    expandedVideoRef.current = expandedVideo;
    syncSubscriptions();
  }, [expandedVideo, syncSubscriptions]);

  useEffect(() => {
    recordingVideo.current = recording.mine;
    syncSubscriptions();
  }, [recording.mine, syncSubscriptions]);

  const sync = useCallback(() => {
    const room = roomRef.current;
    if (!room) return;
    const current = sortByRole([room.localParticipant, ...room.remoteParticipants.values()]);
    const activeHands = new Set(current.filter((member) => member.attributes.hand === "1").map((member) => member.identity));
    const previous = raisedHandsRef.current;
    const ordered = previous.filter((identity) => activeHands.delete(identity));
    ordered.push(...activeHands);
    if (ordered.length !== previous.length || ordered.some((identity, index) => identity !== previous[index])) {
      raisedHandsRef.current = ordered;
      setRaisedHands(ordered);
    }
    setParticipants(current);
  }, []);

  useEffect(() => {
    chatVisibleRef.current = chatVisible && !classGroups.active;
    if (chatVisibleRef.current) setUnread(0);
  }, [chatVisible, classGroups.active]);

  useEffect(() => {
    const width = window.matchMedia("(max-width: 860px)");
    const viewport = window.visualViewport;
    const updateViewport = () => {
      const element = roomElement.current;
      if (!element) return;
      const height = viewport?.height ?? window.innerHeight;
      if (width.matches && (viewport?.scale ?? 1) === 1) {
        element.style.setProperty("--visible-height", `${height}px`);
        element.style.setProperty("--visible-top", `${viewport?.offsetTop ?? 0}px`);
      } else {
        element.style.removeProperty("--visible-height");
        element.style.removeProperty("--visible-top");
      }
      const active = composer.current;
      if (width.matches && active && (viewport?.scale ?? 1) === 1) {
        // Android can resize both viewports. Compare with the height before focus.
        const lostHeight = active.fullHeight - height;
        if (lostHeight > 100) active.keyboardSeen = true;
        if (active.keyboardSeen && lostHeight < 75) active.input.blur();
      }
    };
    const updateWidth = () => {
      setNarrow(width.matches);
      if (width.matches) setPanels((current) => current.polls ? { ...current, polls: false } : current);
      else composer.current?.input.blur();
      updateViewport();
    };
    updateWidth();
    width.addEventListener("change", updateWidth);
    (viewport ?? window).addEventListener("resize", updateViewport);
    viewport?.addEventListener("scroll", updateViewport);
    return () => {
      width.removeEventListener("change", updateWidth);
      (viewport ?? window).removeEventListener("resize", updateViewport);
      viewport?.removeEventListener("scroll", updateViewport);
    };
  }, []);

  const updateComposer = useCallback((input: HTMLTextAreaElement | null) => {
    if (input && narrow) {
      if (composer.current?.input === input) return;
      composer.current = { input, fullHeight: window.visualViewport?.height ?? window.innerHeight, keyboardSeen: false };
      setComposing(true);
    } else if (composer.current) {
      composer.current = null;
      setComposing(false);
    }
  }, [narrow]);

  useEffect(() => {
    const room = new Room({
      adaptiveStream: false,
      dynacast: true,
      videoCaptureDefaults: cameraCapture(mediaRef.current.camera),
      audioCaptureDefaults: {
        deviceId: mediaRef.current.microphoneDevice,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      publishDefaults: { simulcast: true, dtx: true, red: true, stopMicTrackOnMute: false },
    });
    roomRef.current = room;
    if (import.meta.env.DEV) {
      // دسترسی به اتاق از کنسول، فقط در حالت توسعه.
      (window as unknown as { __vcRoom?: Room }).__vcRoom = room;
    }

    // عناصر صدا را خودمان نگه می‌داریم تا بتوانیم درست پاکشان کنیم.
    const audioHost = document.createElement("div");
    audioHost.className = "audio-host";
    document.body.appendChild(audioHost);
    const audioSession = (navigator as Navigator & { audioSession?: EventTarget & { type: string; state: string } }).audioSession;
    const previousAudioType = audioSession?.type;
    function resumeMedia() {
      syncSubscriptions();
      if (document.hidden || room.state !== "connected") return;
      void room.startAudio().catch(() => undefined);
    }
    function setAudioSession() {
      if (audioSession) audioSession.type = room.localParticipant.isMicrophoneEnabled ? "play-and-record" : "playback";
    }
    setAudioSession();
    document.addEventListener("visibilitychange", resumeMedia);
    window.addEventListener("pageshow", resumeMedia);
    audioSession?.addEventListener("statechange", resumeMedia);

    let cancelled = false;

    const onTrackSubscribed = (track: RemoteTrack, publication: RemoteTrackPublication, participant: RemoteParticipant) => {
      const desired = syncSubscription(publication, participant);
      if (track.kind === Track.Kind.Audio) {
        const element = document.createElement("audio");
        element.autoplay = true;
        element.muted = !desired;
        element.setAttribute("playsinline", "");
        audioHost.appendChild(element);
        track.attach(element);
      }
      sync();
    };

    const onTrackUnsubscribed = (track: RemoteTrack) => {
      for (const element of track.detach()) element.remove();
      sync();
    };

    const onData = (payload: Uint8Array) => {
      let data: DataMessage;
      try {
        data = JSON.parse(new TextDecoder().decode(payload)) as DataMessage;
      } catch {
        return;
      }
      if (data.type === "chat" && data.message) {
        setMessages((previous) =>
          previous.some((message) => message.id === data.message.id)
            ? previous
            : [...previous, data.message],
        );
        if (!chatVisibleRef.current) setUnread((count) => count + 1);
      } else if (data.type === "room") {
        setStudentsCanPublish(data.studentsCanPublish);
        if (join.me.role === "student" && !permissionsRef.current[join.me.userId]) {
          setMePermissions((current) => ({ ...current, audio: data.studentsCanPublish, video: data.studentsCanPublish }));
          if (!data.studentsCanPublish) {
            void room.localParticipant.setMicrophoneEnabled(false);
            void room.localParticipant.setCameraEnabled(false);
          }
          setNotice(data.studentsCanPublish ? "مدرس اجازهٔ صدا و تصویر داد." : "دسترسی پایهٔ صدا و تصویر بسته شد.");
        }
      } else if (data.type === "permissions" && data.userId === join.me.userId) {
        setMePermissions(data.permissions);
        setNotice("دسترسی‌های شما به‌روزرسانی شد.");
        if (!data.permissions.audio) void room.localParticipant.setMicrophoneEnabled(false);
        if (!data.permissions.video) void room.localParticipant.setCameraEnabled(false);
        if (!data.permissions.screen) void room.localParticipant.setScreenShareEnabled(false);
        sync();
      }
    };

    const onDisconnected = (reason?: DisconnectReason) => {
      if (cancelled || leavingRef.current) return;
      onExitRef.current(
        disconnectText[reason ?? -1] ?? "اتصال به کلاس قطع شد. دوباره از آکادمی وارد شوید.",
      );
    };

    room.on(RoomEvent.TrackSubscribed, onTrackSubscribed);
    room.on(RoomEvent.TrackPublished, syncSubscription);
    room.on(RoomEvent.TrackUnsubscribed, onTrackUnsubscribed);
    room.on(RoomEvent.ParticipantConnected, sync);
    room.on(RoomEvent.ParticipantDisconnected, sync);
    room.on(RoomEvent.LocalTrackPublished, sync);
    room.on(RoomEvent.LocalTrackUnpublished, sync);
    room.on(RoomEvent.TrackMuted, sync);
    room.on(RoomEvent.TrackUnmuted, sync);
    for (const event of [RoomEvent.LocalTrackPublished, RoomEvent.LocalTrackUnpublished, RoomEvent.TrackMuted, RoomEvent.TrackUnmuted] as const) {
      room.on(event, setAudioSession);
    }
    room.on(RoomEvent.ActiveSpeakersChanged, sync);
    room.on(RoomEvent.ParticipantAttributesChanged, (changed, participant) => {
      if (
        join.me.role === "teacher" && !participant.isLocal && changed.hand === "1" &&
        !raisedHandsRef.current.includes(participant.identity)
      ) {
        const name = participant.name || participant.identity;
        setHandNotices((current) => [...current.slice(-2), name]);
      }
      sync();
    });
    room.on(RoomEvent.DataReceived, onData);
    room.on(RoomEvent.ConnectionQualityChanged, (quality, participant) => {
      if (participant.isLocal) {
        connectionQuality.current = quality;
        setNetwork(quality);
        if (mediaRef.current.incoming === "auto") syncSubscriptions();
      }
    });
    room.on(RoomEvent.Disconnected, onDisconnected);
    let publishedTab: string | undefined;
    let publishingTab = false;
    const tabStatus = () => document.hidden || !document.hasFocus() ? "away" : "";
    async function syncClassTab() {
      if (join.me.role !== "student" || room.state !== "connected" || publishingTab || cancelled) return;
      const value = tabStatus();
      if (value === publishedTab) return;
      publishingTab = true;
      try {
        await room.localParticipant.setAttributes({ classTab: value });
        publishedTab = value;
      } catch {
        // The next focus change or reconnect retries the update.
      } finally {
        publishingTab = false;
        if (value !== tabStatus()) void syncClassTab();
      }
    }
    document.addEventListener("visibilitychange", syncClassTab);
    window.addEventListener("focus", syncClassTab);
    window.addEventListener("blur", syncClassTab);
    // اتاق به‌محض برقراری سیگنالینگ نشان داده می‌شود تا کاربر منتظر
    // مذاکرهٔ رسانه نماند؛ آمدن تصویر خودش با رویدادهای ترک به‌روز می‌شود.
    room.on(RoomEvent.SignalConnected, () => {
      setStatus("live");
      sync();
    });
    room.on(RoomEvent.Reconnecting, () => {
      setStatus("reconnecting");
    });
    room.on(RoomEvent.Reconnected, () => {
      publishedTab = undefined;
      void syncClassTab();
      syncSubscriptions();
      setStatus("live");
      sync();
    });
    room.on(RoomEvent.MediaDevicesError, () => {
      setNotice("دسترسی به دوربین یا میکروفن داده نشد. از تنظیمات مرورگر اجازه بدهید.");
    });
    room.on(RoomEvent.AudioPlaybackStatusChanged, () => {
      setAudioBlocked(!room.canPlaybackAudio);
    });

    void (async () => {
      try {
        await room.connect(join.livekit.url, join.livekit.token, { autoSubscribe: false });
        if (cancelled) return;
        void syncClassTab();
        const speaker = mediaRef.current.speakerDevice;
        if (speaker && "setSinkId" in HTMLMediaElement.prototype) {
          try { await setSpeaker(room, speaker); }
          catch {
            if (!cancelled && mediaRef.current.speakerDevice === speaker) {
              const next = { ...mediaRef.current, speakerDevice: "" };
              mediaRef.current = next;
              setMedia(next);
              saveMediaPreferences(join.me.userId, next);
            }
          }
        }
        if (cancelled) return;
        setStatus("live");
        syncSubscriptions();
        sync();

        if (join.permissions.canPublishVideo ?? join.permissions.canPublish) {
          if (prefs.camera) {
            const quality = mediaRef.current.camera;
            await room.localParticipant.setCameraEnabled(true, cameraCapture(quality), { videoEncoding: cameraPresets[quality].encoding }).catch(() => {
              setNotice("دوربین در دسترس نیست.");
            });
          }
        }
        if ((join.permissions.canPublishAudio ?? join.permissions.canPublish) && prefs.mic) {
            await room.localParticipant.setMicrophoneEnabled(true, undefined, { audioPreset: microphonePresets[mediaRef.current.microphone] }).catch(() => {
              setNotice("میکروفن در دسترس نیست.");
            });
        }
        sync();

        setAudioBlocked(!room.canPlaybackAudio);

        try {
          const history = await fetchMessages(join.token, join.session.id);
          if (!cancelled) setMessages(history);
        } catch {
          // تاریخچه اختیاری است؛ نبودش کلاس را متوقف نمی‌کند.
        }
        if (join.permissions.canModerate) {
          void fetchClassBans(join.token, join.session.id).then(setBans).catch(() => undefined);
          void fetchModerationEvents(join.token, join.session.id).then(setEvents).catch(() => undefined);
          void fetchStudentPermissions(join.token, join.session.id).then(setPermissionOverrides).catch(() => undefined);
        }
      } catch {
        if (!cancelled) {
          onExitRef.current("اتصال به کلاس برقرار نشد. اینترنت یا فیلترشکن را بررسی کنید.");
        }
      }
    })();

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", syncClassTab);
      window.removeEventListener("focus", syncClassTab);
      window.removeEventListener("blur", syncClassTab);
      document.removeEventListener("visibilitychange", resumeMedia);
      window.removeEventListener("pageshow", resumeMedia);
      audioSession?.removeEventListener("statechange", resumeMedia);
      if (audioSession && previousAudioType) audioSession.type = previousAudioType;
      room.removeAllListeners();
      room.disconnect();
      audioHost.remove();
      roomRef.current = null;
    };
  }, [join, prefs, sync, syncSubscription, syncSubscriptions]);

  const local = participants.find((participant) => participant.isLocal);
  const micOn = local?.isMicrophoneEnabled ?? false;
  const camOn = local?.isCameraEnabled ?? false;
  const cameraSettings = camOn ? local?.getTrackPublication(Track.Source.Camera)?.track?.mediaStreamTrack.getSettings() : undefined;
  const screenOn = local?.isScreenShareEnabled ?? false;
  const canModerate = join.permissions.canModerate;
  function showsVideo(participant: Participant) {
    return participant.isLocal || (!media.audioOnly && !personalBlocks[participant.identity]?.video);
  }
  const screenSharers = participants.filter((participant) => {
    const publication = participant.getTrackPublication(Track.Source.ScreenShare);
    return showsVideo(participant) && Boolean(publication?.track) && !publication?.isMuted;
  });
  const focusedParticipant = focusedTile && participants.find((member) => member.identity === focusedTile.identity);
  const focusedPublication = focusedTile && focusedParticipant && focusedParticipant.getTrackPublication(focusedTile.source);
  const focusAvailable = Boolean(focusedParticipant && showsVideo(focusedParticipant) && focusedPublication && focusedPublication.track && !focusedPublication.isMuted);

  useEffect(() => {
    if (focusedTile && !focusAvailable) setFocusedTile(null);
  }, [focusedTile, focusAvailable]);

  const focusedScreen = focusAvailable && focusedTile?.source === Track.Source.ScreenShare ? focusedParticipant : null;
  const teacherSharing = screenSharers.some((sharer) => roleOf(sharer) === "teacher");
  const mixedShares = teacherSharing && screenSharers.some((sharer) => roleOf(sharer) !== "teacher");
  const orderedShares = [...screenSharers].sort((a, b) => {
    const priority = (member: Participant) =>
      Number(mixedShares && roleOf(member) === "teacher") * 2 + Number(member === focusedScreen);
    return priority(b) - priority(a);
  });
  const teachers = participants.filter((member) => roleOf(member) === "teacher");
  const learners = participants.filter((member) => roleOf(member) !== "teacher");
  const cameraMembers = [...teachers, ...learners.filter((member) => showsVideo(member) && member.isCameraEnabled)];
  const hasShares = screenSharers.length > 0;
  const wasSharing = useRef(false);
  useEffect(() => {
    if (hasShares && !wasSharing.current && stageView === "cameras") setStageView("share");
    wasSharing.current = hasShares;
  }, [hasShares, stageView]);
  const expandedParticipant = expandedVideo && participants.find((member) => member.identity === expandedVideo.identity);
  const expandedPublication = expandedVideo && expandedParticipant && expandedParticipant.getTrackPublication(expandedVideo.source);
  const expandedTrack = expandedPublication && !expandedPublication.isMuted ? expandedPublication.track : undefined;
  useEffect(() => {
    if (expandedVideo && !expandedTrack) setExpandedVideo(null);
  }, [expandedVideo, expandedTrack]);
  const activeStage = stageView === "share" && !hasShares ? null : stageView;
  const selectedStage = activeStage ?? (presentationVisible ? "presentation" : hasShares ? "share" : "cameras");
  const cameraScene = selectedStage === "cameras";
  const camerasVisible = panels.cameras && (cameraMembers.length > 0 || cameraScene && !narrow);
  const dockPosition = narrow && (cameraPosition === "left" || cameraPosition === "right") ? "top" : cameraPosition;
  const sideCameras = dockPosition === "left" || dockPosition === "right";
  const workspaceSizes = { "--side-width": `${sidebar}px`, "--people-height": `${peopleSize}px`, "--camera-height": `${cameraSize}px` } as CSSProperties;

  function renderTile(participant: Participant, source: FocusedTile["source"]) {
    const screen = source === Track.Source.ScreenShare;
    const publication = showsVideo(participant) ? participant.getTrackPublication(source) : undefined;
    const active = focusAvailable && focusedTile?.identity === participant.identity && focusedTile.source === source;
    return (
      <VideoTile
        key={participant.identity}
        participant={participant}
        publication={publication}
        mirror={!screen && participant.isLocal}
        label={screen ? "اشتراک صفحه" : roleName[roleOf(participant)]}
        nameColor={chatNameColors.get(memberUserId(participant.identity))}
        zoomable={screen}
        onExpand={publication?.track && !publication.isMuted ? () => setExpandedVideo({ identity: participant.identity, source }) : undefined}
        focus={screen && !narrow && screenSharers.length > 1 ? {
          active,
          onToggle: () => {
            setFocusedTile(active ? null : { identity: participant.identity, source });
            if (!active) {
              setStageView(screen ? "share" : "cameras");
              setView("stage");
              if (stageRef.current) stageRef.current.scrollTop = 0;
            }
          },
        } : undefined}
      />
    );
  }

  async function leave() {
    await recording.stop();
    leavingRef.current = true;
    roomRef.current?.disconnect();
    onExit("کلاس را ترک کردید.");
  }

  async function toggleMic() {
    const room = roomRef.current;
    if (!room) return;
    if (!mePermissions.audio || mediaBusy.current) return;
    mediaBusy.current = true;
    const next = !room.localParticipant.isMicrophoneEnabled;
    try {
      await room.localParticipant.setMicrophoneEnabled(next, undefined, { audioPreset: microphonePresets[mediaRef.current.microphone] });
    } catch {
      setNotice("میکروفن در دسترس نیست. اجازهٔ مرورگر را بررسی کنید.");
    } finally {
      mediaBusy.current = false;
    }
    sync();
  }

  async function toggleCamera() {
    const room = roomRef.current;
    if (!room) return;
    if (!mePermissions.video || mediaBusy.current) return;
    mediaBusy.current = true;
    const next = !room.localParticipant.isCameraEnabled;
    try {
      const quality = mediaRef.current.camera;
      const track = room.localParticipant.getTrackPublication(Track.Source.Camera)?.track;
      if (!next && track) await room.localParticipant.unpublishTrack(track);
      else await room.localParticipant.setCameraEnabled(next, cameraCapture(quality), { videoEncoding: cameraPresets[quality].encoding });
    } catch {
      setNotice("دوربین در دسترس نیست. اجازهٔ مرورگر را بررسی کنید.");
    } finally {
      mediaBusy.current = false;
    }
    sync();
  }

  async function toggleScreen() {
    const room = roomRef.current;
    if (!room) return;
    try {
      if (!mePermissions.screen || !screenShareSupported) return;
      const { screen, shareAudio, microphone } = mediaRef.current;
      const preset = screenPresets[screen];
      await room.localParticipant.setScreenShareEnabled(
        !room.localParticipant.isScreenShareEnabled,
        { audio: shareAudio, resolution: preset.resolution },
        { screenShareEncoding: preset.encoding, audioPreset: microphonePresets[microphone] },
      );
    } catch {
      // کاربر ممکن است پنجرهٔ انتخاب را ببندد؛ این خطا نیست.
    }
    sync();
  }

  function togglePersonalBlock(identity: string, kind: "audio" | "video") {
    const previous = blocksRef.current[identity];
    const next = { ...blocksRef.current, [identity]: { ...previous, [kind]: !previous?.[kind] } };
    blocksRef.current = next;
    setPersonalBlocks(next);
    syncSubscriptions();
  }

  async function updateMedia(next: MediaPreferences) {
    const previous = mediaRef.current;
    if (mediaBusy.current && (previous.camera !== next.camera || previous.microphone !== next.microphone)) return;
    mediaRef.current = next;
    setMedia(next);
    saveMediaPreferences(join.me.userId, next);
    syncSubscriptions();

    const local = roomRef.current?.localParticipant;
    const cameraChanged = previous.camera !== next.camera;
    const micChanged = previous.microphone !== next.microphone;
    if (!local || (!cameraChanged && !micChanged)) return;

    mediaBusy.current = true;
    setUpdatingMedia(true);
    try {
      if (cameraChanged) {
        const publication = local.getTrackPublication(Track.Source.Camera);
        const enabled = local.isCameraEnabled;
        if (publication?.track) await local.unpublishTrack(publication.track);
        if (enabled) await local.setCameraEnabled(true, cameraCapture(next.camera), { videoEncoding: cameraPresets[next.camera].encoding });
      }
      if (micChanged) {
        const publication = local.getTrackPublication(Track.Source.Microphone);
        const enabled = local.isMicrophoneEnabled;
        if (publication?.track) await local.unpublishTrack(publication.track);
        if (enabled) await local.setMicrophoneEnabled(true, undefined, { audioPreset: microphonePresets[next.microphone] });
      }
    } catch {
      setNotice("کیفیت ذخیره شد. برای اعمال دوباره، همان دستگاه را روشن کنید.");
    } finally {
      mediaBusy.current = false;
      setUpdatingMedia(false);
      sync();
    }
  }

  async function setSpeaker(room: Room, id: string) {
    // Check the sink even when no remote audio has been published yet.
    const probe = document.createElement("audio") as HTMLAudioElement & { setSinkId: (id: string) => Promise<void> };
    await probe.setSinkId(id);
    if (!await room.switchActiveDevice("audiooutput", id)) throw new Error("audio_output_unavailable");
  }

  async function changeAudioDevice(kind: "audioinput" | "audiooutput", id: string) {
    const room = roomRef.current;
    if (!room || mediaBusy.current) throw new Error("audio_device_busy");
    mediaBusy.current = true;
    setUpdatingMedia(true);
    try {
      if (kind === "audiooutput") await setSpeaker(room, id);
      else if (!await room.switchActiveDevice(kind, id)) throw new Error("audio_input_unavailable");
      const next = { ...mediaRef.current, [kind === "audioinput" ? "microphoneDevice" : "speakerDevice"]: id };
      mediaRef.current = next;
      setMedia(next);
      saveMediaPreferences(join.me.userId, next);
    } finally {
      mediaBusy.current = false;
      setUpdatingMedia(false);
    }
  }

  async function toggleHand() {
    const room = roomRef.current;
    if (!room) return;
    const next = !handRaised;
    try {
      await room.localParticipant.setAttributes({ hand: next ? "1" : "" });
      setHandRaised(next);
      sync();
    } catch {
      setNotice("ثبت دست بلند ممکن نشد.");
    }
  }

  async function enableAudio() {
    const room = roomRef.current;
    if (!room) return;
    await room.startAudio().catch(() => undefined);
    setAudioBlocked(!room.canPlaybackAudio);
  }

  async function handleSend(body: string) {
    setSending(true);
    try {
      const message = await sendMessage(join.token, join.session.id, body);
      setMessages((previous) =>
        previous.some((item) => item.id === message.id) ? previous : [...previous, message],
      );
    } catch {
      setNotice("پیام ارسال نشد. دوباره تلاش کنید.");
    } finally {
      setSending(false);
    }
  }

  async function allowAll(next: boolean) {
    try {
      await setRoomState(join.token, join.session.id, next);
      setStudentsCanPublish(next);
    } catch {
      setNotice("تغییر وضعیت صدا اعمال نشد.");
    }
  }

  async function changePermission(identity: string, key: keyof StudentPermissions) {
    const userId = identity.slice(0, identity.lastIndexOf(":")) || identity;
    const defaults: StudentPermissions = { audio: studentsCanPublish, video: studentsCanPublish, screen: false, chat: true };
    const current = permissionOverrides[userId] ?? defaults;
    const updated = { ...current, [key]: !current[key] };
    try {
      await updateStudentPermissions(join.token, join.session.id, identity, updated);
      setPermissionOverrides((previous) => ({ ...previous, [userId]: updated }));
      if (userId === join.me.userId) setMePermissions(updated);
      void fetchModerationEvents(join.token, join.session.id).then(setEvents).catch(() => undefined);
    } catch {
      setNotice("تغییر دسترسی اعمال نشد.");
    }
  }

  async function closeClass() {
    if (!window.confirm("کلاس برای همهٔ افراد بسته شود؟")) return;
    try {
      await recording.stop();
      await endClass(join.token, join.session.id);
      leavingRef.current = true;
      roomRef.current?.disconnect();
      onExit("کلاس توسط مدرس بسته شد.");
    } catch { setNotice("بستن کلاس انجام نشد."); }
  }

  async function removeOne(identity: string) {
    try {
      await removeParticipant(join.token, join.session.id, identity);
      void fetchModerationEvents(join.token, join.session.id).then(setEvents).catch(() => undefined);
      setNotice("دانش‌آموز از جلسه خارج شد.");
    } catch {
      setNotice("خارج‌کردن دانش‌آموز انجام نشد.");
    }
  }

  async function banOne(identity: string) {
    if (!window.confirm("این دانش‌آموز از همهٔ جلسه‌های مجازی این کلاس مسدود شود؟")) return;
    try {
      await banParticipant(join.token, join.session.id, identity);
      void fetchClassBans(join.token, join.session.id).then(setBans).catch(() => undefined);
      void fetchModerationEvents(join.token, join.session.id).then(setEvents).catch(() => undefined);
      setNotice("دانش‌آموز از کلاس مسدود شد.");
    } catch {
      setNotice("مسدودکردن دانش‌آموز انجام نشد.");
    }
  }

  async function unbanOne(userId: string) {
    try {
      await unbanParticipant(join.token, join.session.id, userId);
      setBans((current) => current.filter((ban) => ban.userId !== userId));
      void fetchModerationEvents(join.token, join.session.id).then(setEvents).catch(() => undefined);
      setNotice("مسدودی دانش‌آموز برداشته شد.");
    } catch {
      setNotice("رفع مسدودی انجام نشد.");
    }
  }


  return (
    <div className="room fixed-room" ref={roomElement} data-chat-compose={narrow && view === "chat" && composing || undefined}>
      <header className="room-bar">
        <div className="room-title">
          <span className="star-motif" aria-hidden="true" />
          <h1>{join.session.title || "کلاس مجازی"}</h1>
          <span className={`status-dot ${status === "live" ? "is-on" : "is-idle"}`} aria-hidden="true" />
          <span className="room-status">
            {status === "live" ? "زنده" : status === "connecting" ? "در حال اتصال" : "اتصال دوباره…"}
          </span>
          {recording.active && (!independent || !recording.mine) && <span className="room-record-indicator" role="status"><i /> ضبط</span>}
        </div>
        <div className="room-meta">
          <span className="room-count">
            <Icon name="people" size={16} /> {participants.length}
          </span>
          <span className="room-me">{join.me.name}</span>
          <ConnectionIndicator quality={status === "reconnecting" ? ConnectionQuality.Lost : network} />
          {canRecord && independent && <button type="button" className="room-record-control" data-recording={recording.active || undefined}
            disabled={recording.busy || status !== "live" || recording.active && !recording.mine}
            aria-label={recording.mine ? "توقف ضبط" : recording.active ? "مدرس دیگری در حال ضبط است" : "شروع ضبط"}
            onClick={() => { if (recording.mine) void recording.stop(); else void recording.start(); }}>
            <span aria-hidden="true" />{recording.mine ? "توقف" : "ضبط"}
          </button>}
          <Controls micOn={micOn} camOn={camOn} screenOn={screenOn} handRaised={handRaised}
            canAudio={mePermissions.audio} canVideo={mePermissions.video} canShareScreen={mePermissions.screen}
            screenShareSupported={screenShareSupported} onMic={() => void toggleMic()} onCam={() => void toggleCamera()}
            onScreen={() => void toggleScreen()} onHand={() => void toggleHand()} onLeave={leave}
          />
          <button type="button" className="icon-btn media-trigger" aria-label="تنظیمات کلاس" aria-haspopup="dialog" onClick={() => setSettingsOpen(true)}>
            <Icon name={narrow ? "more" : "settings"} size={19} />
            <span>تنظیمات</span>
          </button>
        </div>
      </header>

      {audioBlocked && (
        <button type="button" className="audio-unblock" onClick={() => void enableAudio()}>
          <Icon name="mic" size={18} /> فعال‌سازی صدا
        </button>
      )}

      {(notice || recording.message) && <TransientNotice className="toast" message={notice || recording.message}
        onClose={() => { if (notice) setNotice(null); else recording.clearMessage(); }} />}

      <div ref={workspace} className="class-workspace live-workspace classroom-layout" data-view={view}
        data-sidebar={sidebarVisible || undefined} data-camera-dock={camerasVisible || undefined}
        data-gallery={cameraScene && camerasVisible && status !== "connecting" || undefined} data-camera-position={dockPosition} style={workspaceSizes}>
        <nav className="mobile-class-nav" aria-label="بخش‌های کلاس">
          <button type="button" aria-pressed={view === "stage"} onClick={() => setView("stage")}><Icon name="slide" size={17} /> صحنه</button>
          <button type="button" aria-pressed={view === "people"} onClick={() => setView("people")}><Icon name="people" size={17} /> افراد</button>
          <button type="button" aria-pressed={view === "chat"} onClick={() => setView("chat")}>
            <Icon name="chat" size={17} /> گفت‌وگو {(unread > 0 || groupUnread > 0) && <span className="mobile-unread" aria-label="گفت‌وگوی خوانده‌نشده">{(unread + groupUnread).toLocaleString("fa-IR")}</span>}
          </button>
        </nav>
        <div className="classroom-toolbar" aria-label="ابزارهای کلاس">
          <div className="classroom-panel-actions" role="group" aria-label="نمای کلاس">
            {!narrow && <button type="button" className="quiet-action" aria-expanded={peopleVisible} aria-controls="classroom-people"
              onClick={() => togglePanel("people")}><Icon name="people" size={17} /> افراد</button>}
            {!narrow && <button type="button" className="quiet-action" aria-expanded={chatVisible} aria-controls="classroom-chat"
              onClick={() => togglePanel("chat")}><Icon name="chat" size={17} /> گفت‌وگو
              {!chatVisible && unread + groupUnread > 0 && <span className="classroom-unread">{(unread + groupUnread).toLocaleString("fa-IR")}</span>}
            </button>}
            {roomRef.current && status !== "connecting" && <ClassPolls key={narrow ? "mobile" : "desktop"} room={roomRef.current} token={join.token} sid={join.session.id}
              staff={canModerate} canVote={join.me.role !== "observer"} dock={narrow ? undefined : {
                target: pollTarget, open: pollsVisible, onOpen: (open) => setPanels((current) => ({ ...current, polls: open })),
              }} />}
          </div>
          <div className="classroom-stage-actions">
          <div className="stage-segments" role="group" aria-label="محتوای صحنه">
            {([
              ["presentation", "slide", "ارائه"],
              ["cameras", "video", "دوربین‌ها"],
              ["share", "screen", "اشتراک صفحه"],
            ] as const).filter(([value]) => value !== "share" || hasShares).map(([value, icon, label]) => (
              <button key={value} type="button" className="quiet-action" aria-label={label} title={label} aria-pressed={selectedStage === value}
                onClick={() => { setFocusStage(false); setStageView(value); setView("stage"); }}>
                <Icon name={icon} size={16} /><span>{label}</span>
              </button>
            ))}
          </div>
          <button type="button" className="quiet-action camera-toggle" aria-label={panels.cameras ? "بستن پنل دوربین‌ها" : "باز کردن پنل دوربین‌ها"}
            title={panels.cameras ? "بستن دوربین‌ها" : "باز کردن دوربین‌ها"} aria-expanded={panels.cameras} aria-controls="classroom-cameras"
            onClick={() => togglePanel("cameras")}><Icon name={panels.cameras ? "video" : "video-off"} size={17} /></button>
          <button type="button" className="stage-source quiet-action" aria-label="تنظیم جای دوربین‌ها" title="تنظیم جای دوربین‌ها"
            aria-haspopup="dialog" disabled={status === "connecting"} onClick={() => setStageMenuOpen(true)}>
            <Icon name="dock" size={18} />
          </button>
          </div>
        </div>
          {status !== "connecting" && stageMenuOpen && <RoomDialog title="چیدمان صحنه" sheet onClose={() => setStageMenuOpen(false)}>
            <div className="class-action-list">
              {([
                ["top", "بالای صحنه"], ["bottom", "پایین صحنه"], ["right", "راست صحنه"], ["left", "چپ صحنه"],
              ] as const).filter(([value]) => !narrow || value === "top" || value === "bottom").map(([value, label]) => (
                <button key={value} type="button" aria-pressed={dockPosition === value} onClick={() => {
                  setCameraPosition(value); setStageMenuOpen(false);
                }}><span className="dock-preview" data-position={value}><i /></span> {label}</button>
              ))}
              {canRecord && !independent && (!recording.active || recording.mine) && <button type="button" disabled={recording.busy || status !== "live"}
                onClick={() => {
                  setStageMenuOpen(false);
                  if (recording.mine) void recording.stop(); else void recording.start();
                }}>{recording.mine ? "توقف ضبط" : "شروع ضبط"}</button>}
            </div>
          </RoomDialog>}
        {handNotices.length > 0 && <div className="hand-announcements">
          <TransientNotice className="hand-announcement" icon="hand" duration={6500}
            message={`${handNotices.join("، ")} ${handNotices.length === 1 ? "دستش را بالا برد" : "دستشان را بالا بردند"}`}
            onClose={() => setHandNotices([])} />
        </div>}
        <div className="classroom-stage-stack">
          <section id="classroom-cameras" className="teacher-dock classroom-cameras" aria-label="تصویر دوربین‌ها" hidden={!camerasVisible}>
            {cameraMembers.length ? <div className="teacher-feed">{cameraMembers.map((member) => renderTile(member, Track.Source.Camera))}</div>
              : <p className="stage-empty">دوربین‌های کلاس اینجا نمایش داده می‌شوند.</p>}
          </section>
          {!narrow && camerasVisible && !cameraScene && <PanelDivider axis={sideCameras ? "width" : "height"}
            label={sideCameras ? "عرض دوربین‌ها" : "ارتفاع دوربین‌ها"} controls="classroom-cameras"
            value={cameraSize} min={100} max={maxCameras} reverse={dockPosition === "right" || dockPosition === "bottom"} onResize={setCameraHeight} />}
      <main className="stage fixed-stage" ref={stageRef}>
        {media.audioOnly && <p className="audio-only-status"><Icon name="mic" size={16} /> دریافت فقط صدا فعال است</p>}
        {status === "connecting" ? (
          <p className="stage-hint">در حال اتصال به کلاس…</p>
        ) : (
          <>
            <section className="stage-content" aria-label="تخته و فایل" hidden={selectedStage !== "presentation"}>
              {roomRef.current && <Presentation room={roomRef.current} token={join.token} sid={join.session.id}
                active={selectedStage === "presentation" && (!narrow || view === "stage")}
                immersive={focusStage} onImmersiveChange={setFocusStage}
                canEdit={canModerate} onVisibility={setPresentationVisible} onUpload={() => {
                  setView("stage");
                  setStageView("presentation");
                  setFocusStage(true);
                  stageRef.current?.scrollTo(0, 0);
                }} />}
            </section>
            <section className="stage-content" aria-label="اشتراک‌های صفحه" hidden={selectedStage !== "share"}>
              {screenSharers.length > 0 && (
                <div className="screen-shares" data-multiple={screenSharers.length > 1 || undefined} data-mixed={mixedShares || undefined}>
                  {orderedShares.map((member) => (
                    <div
                      key={member.identity}
                      className="screen-slot"
                      data-primary={(mixedShares && roleOf(member) === "teacher") || undefined}
                      data-selected={member === focusedScreen || undefined}
                    >
                      {renderTile(member, Track.Source.ScreenShare)}
                    </div>
                  ))}
                </div>
              )}
            </section>
            <section className="stage-content" aria-label="تصویر شرکت‌کنندگان" hidden={!cameraScene}>
              {!camerasVisible && <p className="stage-empty">{panels.cameras ? "هنوز تصویری برای نمایش نیست." : "پنل دوربین‌ها بسته است."}</p>}
            </section>
          </>
        )}
      </main>
        </div>
        {!narrow && sidebarVisible && <PanelDivider axis="width" label="عرض پنل‌های سمت راست" controls="classroom-sidebar"
          value={sidebar} min={264} max={maxSidebar} reverse onResize={setSidebarWidth} />}
        <aside className="classroom-sidebar" id="classroom-sidebar" aria-label="پنل‌های کلاس" hidden={!sidebarVisible}>
      <div id="classroom-people" className="people-dock" hidden={!peopleVisible}>
        <PeoplePanel
          participants={participants}
          raisedHands={raisedHands}
          personalBlocks={personalBlocks}
          onTogglePersonalBlock={togglePersonalBlock}
          canModerate={canModerate}
          defaults={{ audio: studentsCanPublish, video: studentsCanPublish, screen: false, chat: true }}
          permissions={permissionOverrides}
          onPermissionChange={(identity, key) => void changePermission(identity, key)}
          bans={bans}
          events={events}
          onRemove={(identity) => void removeOne(identity)}
          onBan={(identity) => void banOne(identity)}
          onUnban={(userId) => void unbanOne(userId)}
          groupByUser={groupByUser}
          onGroups={canModerate ? () => setGroupEditorOpen(true) : undefined}
        />
      </div>
      {!narrow && peopleVisible && (chatVisible || pollsVisible) && <PanelDivider axis="height"
        label="ارتفاع پنل افراد و فضای گفت‌وگو" controls="classroom-people"
        value={peopleSize} min={95} max={maxPeople} onResize={setPeopleHeight} />}
      <div id="classroom-chat" className="chat-dock" hidden={!chatVisible}>
        <ChatPanel
          key={classGroups.active?.id ?? "public"}
          messages={classGroups.active ? classGroups.messages : messages}
          meUserId={join.me.userId}
          sending={classGroups.active ? groupSending : sending}
          onSend={classGroups.active ? async (body) => {
            const group = classGroups.active;
            if (!group) return;
            setGroupSending(true);
            try { await classGroups.send(group.id, body); } finally { setGroupSending(false); }
          } : handleSend}
          visible={chatVisible}
          composing={narrow && composing}
          onComposerFocus={updateComposer}
          title={classGroups.active?.name}
          canSend={!classGroups.active || canModerate || mePermissions.chat}
          nameColors={chatNameColors}
          navigation={classGroups.available.length > 0 && <div className="group-chat-tabs" role="group" aria-label="گفتگوهای کلاس">
            <button type="button" aria-pressed={!classGroups.active} onClick={() => classGroups.choose(null)}>عمومی {unread > 0 && <i aria-label="پیام تازه" />}</button>
            {classGroups.available.length === 1 ? <button type="button" aria-pressed={Boolean(classGroups.active)}
              onClick={() => classGroups.choose(classGroups.available[0].id)}>
              {canModerate ? classGroups.available[0].name : "گروه من"} {groupUnread > 0 && <i aria-label="پیام تازه" />}
            </button> : <label>
              <span className="sr-only">انتخاب گفتگوی گروه</span>
              <select value={classGroups.active?.id ?? ""} onChange={(event) => classGroups.choose(event.target.value || null)}>
                <option value="">گفتگوی گروه‌ها{groupUnread ? " • پیام تازه" : ""}</option>
                {classGroups.available.map((group) => <option key={group.id} value={group.id}>{group.name}{classGroups.unread.has(group.id) ? " •" : ""}</option>)}
              </select>
            </label>}
          </div>}
        />
      </div>
      <div id="classroom-polls" className="polls-dock" ref={setPollTarget} hidden={!pollsVisible} />
        </aside>

      {settingsOpen && (
        <MediaPanel
          settings={media}
          updating={updatingMedia}
          canUseMic={mePermissions.audio}
          micOn={micOn}
          onAudioDevice={changeAudioDevice}
          sharing={screenOn}
          cameraResolution={cameraSettings?.width && cameraSettings.height
            ? { width: cameraSettings.width, height: cameraSettings.height } : undefined}
          quickActions={{
            onLeave: () => { setSettingsOpen(false); void leave(); },
            onScreen: narrow && mePermissions.screen && (screenShareSupported || screenOn) ? () => {
              setSettingsOpen(false); void toggleScreen();
            } : undefined,
          }}
          moderation={canModerate ? { studentsCanPublish, onToggle: () => void allowAll(!studentsCanPublish) } : undefined}
          onEndClass={(join.permissions.canEndClass ?? join.me.role === "teacher") ? () => void closeClass() : undefined}
          onChange={(next) => void updateMedia(next)}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {groupEditorOpen && canModerate && <GroupEditor data={classGroups.data} participants={participants}
        onSave={classGroups.manage} onClose={() => setGroupEditorOpen(false)} />}
      </div>
      {expandedParticipant && expandedTrack && <ImmersiveVideo name={expandedParticipant.name || expandedParticipant.identity}
        mirror={expandedParticipant.isLocal && expandedVideo?.source === Track.Source.Camera}
        track={expandedTrack} onClose={() => setExpandedVideo(null)} />}
    </div>
  );
}
