import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import {
  Room,
  RoomEvent,
  Track,
  ConnectionQuality,
  VideoPresets,
  type DisconnectReason,
  type Participant,
  type RemoteTrack,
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
import { PeoplePanel } from "./PeoplePanel";
import { VideoTile } from "./VideoTile";
import type { Prefs } from "./Lobby";

type DataMessage =
  | { type: "chat"; message: ChatMessage }
  | { type: "room"; studentsCanPublish: boolean }
  | { type: "permissions"; userId: string; permissions: StudentPermissions };

const disconnectText: Record<number, string> = {
  2: "این حساب در دستگاه دیگری باز شده است. برای ورود دوباره از آکادمی اقدام کنید.",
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
  const leavingRef = useRef(false);
  const panelRef = useRef<"chat" | "people" | null>(null);
  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;

  const [status, setStatus] = useState<"connecting" | "live" | "reconnecting">("connecting");
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [panel, setPanel] = useState<"chat" | "people" | null>(null);
  const [unread, setUnread] = useState(0);
  const [handRaised, setHandRaised] = useState(false);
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

  const sync = useCallback(() => {
    const room = roomRef.current;
    if (!room) return;
    setParticipants(sortByRole([room.localParticipant, ...room.remoteParticipants.values()]));
  }, []);

  useEffect(() => {
    panelRef.current = panel;
    if (panel === "chat") setUnread(0);
  }, [panel]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 7000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    const room = new Room({
      adaptiveStream: true,
      dynacast: true,
      videoCaptureDefaults: { resolution: VideoPresets.h360.resolution, frameRate: 24 },
      audioCaptureDefaults: {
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

    let cancelled = false;

    const onTrackSubscribed = (track: RemoteTrack) => {
      if (track.kind === Track.Kind.Audio) {
        const element = document.createElement("audio");
        element.autoplay = true;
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
        if (panelRef.current !== "chat") setUnread((count) => count + 1);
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
    room.on(RoomEvent.TrackUnsubscribed, onTrackUnsubscribed);
    room.on(RoomEvent.ParticipantConnected, sync);
    room.on(RoomEvent.ParticipantDisconnected, sync);
    room.on(RoomEvent.LocalTrackPublished, sync);
    room.on(RoomEvent.LocalTrackUnpublished, sync);
    room.on(RoomEvent.TrackMuted, sync);
    room.on(RoomEvent.TrackUnmuted, sync);
    room.on(RoomEvent.ActiveSpeakersChanged, sync);
    room.on(RoomEvent.ParticipantAttributesChanged, sync);
    room.on(RoomEvent.DataReceived, onData);
    room.on(RoomEvent.ConnectionQualityChanged, (quality, participant) => {
      if (participant.isLocal) setNetwork(quality);
    });
    room.on(RoomEvent.Disconnected, onDisconnected);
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
        await room.connect(join.livekit.url, join.livekit.token, { autoSubscribe: true });
        if (cancelled) return;
        setStatus("live");
        sync();

        if (join.permissions.canPublishVideo ?? join.permissions.canPublish) {
          if (prefs.camera) {
            await room.localParticipant.setCameraEnabled(true).catch(() => {
              setNotice("دوربین در دسترس نیست.");
            });
          }
        }
        if ((join.permissions.canPublishAudio ?? join.permissions.canPublish) && prefs.mic) {
            await room.localParticipant.setMicrophoneEnabled(true).catch(() => {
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
      room.removeAllListeners();
      room.disconnect();
      audioHost.remove();
      roomRef.current = null;
    };
  }, [join, prefs, sync]);

  const local = participants.find((participant) => participant.isLocal);
  const micOn = local?.isMicrophoneEnabled ?? false;
  const camOn = local?.isCameraEnabled ?? false;
  const screenOn = local?.isScreenShareEnabled ?? false;
  const qualityLabels: Record<ConnectionQuality, string> = {
    [ConnectionQuality.Unknown]: "نامشخص",
    [ConnectionQuality.Excellent]: "عالی",
    [ConnectionQuality.Good]: "خوب",
    [ConnectionQuality.Poor]: "ضعیف",
    [ConnectionQuality.Lost]: "قطع",
  };
  const canModerate = join.permissions.canModerate;
  const teacherPresent = participants.some((participant) => roleOf(participant) === "teacher");
  const screenSharers = participants.filter((participant) => {
    const publication = participant.getTrackPublication(Track.Source.ScreenShare);
    return Boolean(publication?.track) && !publication?.isMuted;
  });
  const cameraTiles = participants.map((participant) => (
    <VideoTile
      key={participant.identity}
      participant={participant}
      publication={participant.getTrackPublication(Track.Source.Camera)}
      mirror={participant.isLocal}
      onStage={screenSharers.some((sharer) => sharer.identity === participant.identity)}
      label={roleName[roleOf(participant)]}
    />
  ));

  function leave() {
    leavingRef.current = true;
    roomRef.current?.disconnect();
    onExit("کلاس را ترک کردید.");
  }

  async function toggleMic() {
    const room = roomRef.current;
    if (!room) return;
    if (!mePermissions.audio) return;
    const next = !room.localParticipant.isMicrophoneEnabled;
    try {
      await room.localParticipant.setMicrophoneEnabled(next);
    } catch {
      setNotice("میکروفن در دسترس نیست. اجازهٔ مرورگر را بررسی کنید.");
    }
    sync();
  }

  async function toggleCamera() {
    const room = roomRef.current;
    if (!room) return;
    if (!mePermissions.video) return;
    const next = !room.localParticipant.isCameraEnabled;
    try {
      await room.localParticipant.setCameraEnabled(next);
    } catch {
      setNotice("دوربین در دسترس نیست. اجازهٔ مرورگر را بررسی کنید.");
    }
    sync();
  }

  async function toggleScreen() {
    const room = roomRef.current;
    if (!room) return;
    try {
      if (!mePermissions.screen || !screenShareSupported) return;
      await room.localParticipant.setScreenShareEnabled(!room.localParticipant.isScreenShareEnabled, { audio: true });
    } catch {
      // کاربر ممکن است پنجرهٔ انتخاب را ببندد؛ این خطا نیست.
    }
    sync();
  }

  async function toggleHand() {
    const room = roomRef.current;
    if (!room) return;
    const next = !handRaised;
    setHandRaised(next);
    await room.localParticipant.setAttributes({ hand: next ? "1" : "" }).catch(() => {
      setNotice("ثبت دست بلند ممکن نشد.");
    });
    sync();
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

  const cols =
    participants.length <= 1 ? 1 : participants.length <= 4 ? 2 : participants.length <= 9 ? 3 : 4;

  return (
    <div className="room" data-panel={panel || undefined}>
      <header className="room-bar">
        <div className="room-title">
          <span className="star-motif" aria-hidden="true" />
          <h1>{join.session.title || "کلاس مجازی"}</h1>
          <span className={`status-dot ${status === "live" ? "is-on" : "is-idle"}`} aria-hidden="true" />
          <span className="room-status">
            {status === "live" ? "زنده" : status === "connecting" ? "در حال اتصال" : "اتصال دوباره…"}
          </span>
        </div>
        <div className="room-meta">
          <span className="room-count">
            <Icon name="people" size={16} /> {participants.length}
          </span>
          <span className="room-me">{join.me.name}</span>
          <span className={`network-quality quality-${network}`} title="وضعیت اتصال شما">اینترنت: {qualityLabels[network] ?? "نامشخص"}</span>
        </div>
      </header>

      {audioBlocked && (
        <button type="button" className="audio-unblock" onClick={() => void enableAudio()}>
          <Icon name="mic" size={18} /> فعال‌سازی صدا
        </button>
      )}

      {notice && (
        <div className="toast" role="status">
          <Icon name="alert" size={18} />
          <span>{notice}</span>
          <button type="button" className="icon-btn" onClick={() => setNotice(null)} aria-label="بستن">
            <Icon name="close" size={16} />
          </button>
        </div>
      )}

      <main className="stage">
        {status === "connecting" ? (
          <p className="stage-hint">در حال اتصال به کلاس…</p>
        ) : (
          <>
            {screenSharers.length > 0 && <div className="screen-shares">{screenSharers.map((participant) => <VideoTile key={`screen-${participant.identity}`} participant={participant} publication={participant.getTrackPublication(Track.Source.ScreenShare)} onStage label={`${participant.name || participant.identity} · اشتراک صفحه`} />)}</div>}
            <div className="teacher-grid">
              {cameraTiles.filter((_, index) => ["teacher", "assistant"].includes(roleOf(participants[index])))}
            </div>
            <div className="grid student-grid" style={{ "--cols": cols } as CSSProperties}>
              {cameraTiles.filter((_, index) => !["teacher", "assistant"].includes(roleOf(participants[index])))}
            </div>
            {!teacherPresent && join.me.role === "student" && (
              <p className="stage-hint">مدرس هنوز وارد نشده است. کلاس به‌محض ورود او شروع می‌شود.</p>
            )}
          </>
        )}
      </main>

      <Controls
        micOn={micOn}
        camOn={camOn}
        screenOn={screenOn}
        handRaised={handRaised}
        canAudio={mePermissions.audio}
        canVideo={mePermissions.video}
        canShareScreen={mePermissions.screen}
        screenShareSupported={screenShareSupported}
        canEndClass={join.permissions.canEndClass ?? join.me.role === "teacher"}
        unread={unread}
        panel={panel}
        onMic={() => void toggleMic()}
        onCam={() => void toggleCamera()}
        onScreen={() => void toggleScreen()}
        onHand={() => void toggleHand()}
        onChat={() => setPanel((current) => (current === "chat" ? null : "chat"))}
        onPeople={() => setPanel((current) => (current === "people" ? null : "people"))}
        onLeave={leave}
        onEndClass={() => void closeClass()}
      />

      {panel === "chat" && (
        <ChatPanel
          messages={messages}
          meUserId={join.me.userId}
          sending={sending}
          onSend={handleSend}
          onClose={() => setPanel(null)}
        />
      )}

      {panel === "people" && (
        <PeoplePanel
          participants={participants}
          canModerate={canModerate}
          studentsCanPublish={studentsCanPublish}
          defaults={{ audio: studentsCanPublish, video: studentsCanPublish, screen: false, chat: true }}
          permissions={permissionOverrides}
          onAllowAll={(next) => void allowAll(next)}
          onPermissionChange={(identity, key) => void changePermission(identity, key)}
          bans={bans}
          events={events}
          onRemove={(identity) => void removeOne(identity)}
          onBan={(identity) => void banOne(identity)}
          onUnban={(userId) => void unbanOne(userId)}
          onClose={() => setPanel(null)}
        />
      )}
    </div>
  );
}
