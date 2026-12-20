"use client";

import { useEffect, useRef, useState } from "react";
import {
  AudioLines,
  Captions,
  Check,
  Circle,
  Copy,
  FolderOpen,
  HardDrive,
  Headphones,
  LogOut,
  Mic,
  MicOff,
  Moon,
  Pause,
  Play,
  ScreenShare,
  ScreenShareOff,
  Sparkles,
  Square,
  Sun,
  Users,
  Video,
  VideoOff,
  X,
} from "lucide-react";
import { Session, onSaved, voiceCopy, type Phase, type Command } from "@/lib/studio/recording";
import { fileTakes, flushPending, type Project, type Space } from "@/lib/studio/catalog";
import { useAutosave } from "./ProjectView";
import { joinRoom, type Peer } from "@/lib/studio/room";
import type { Incoming } from "@/lib/studio/transfer";
import { Prompter, MediaBin } from "./Tools";
import Files from "./Files";
import type { LocalTake } from "@/lib/studio/capture";

type Room = Awaited<ReturnType<typeof joinRoom>>;
type Access = {
  host: boolean;
  guest: boolean;
  rooms: boolean;
  uploads: boolean;
  maxBytes: number;
  login: boolean;
};
const tools = {
  Teleprompter: Captions,
  "Media bin": FolderOpen,
  Audio: Headphones,
  People: Users,
  Files: HardDrive,
};
type Panel = keyof typeof tools;
async function api(data: object) {
  const result = await fetch("/api/studio", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data),
  });
  const value = await result.json();
  if (!result.ok) throw new Error(value.error || "Studio request failed.");
  return value;
}
function Feed({ stream, name }: { stream: MediaStream | null; name: string }) {
  const el = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (el.current) el.current.srcObject = stream;
  }, [stream]);
  return (
    <>
      {stream?.getVideoTracks().length ? (
        <video ref={el} muted playsInline autoPlay />
      ) : (
        <span className="initial">{name[0]?.toUpperCase()}</span>
      )}
      <span className="tag">
        <AudioLines size={15} />
        {name}
      </span>
    </>
  );
}
function Sound({ stream, volume }: { stream: MediaStream | null; volume: number }) {
  const el = useRef<HTMLAudioElement>(null);
  const [blocked, show] = useState(false);
  useEffect(() => {
    const audio = el.current;
    if (!audio || !stream?.getAudioTracks().length) return;
    audio.srcObject = stream;
    audio.play().catch(() => show(true));
    return () => {
      audio.srcObject = null;
    };
  }, [stream]);
  useEffect(() => {
    if (el.current) el.current.volume = volume;
  }, [volume]);
  return (
    <>
      <audio ref={el} />
      {blocked && (
        <button onClick={() => el.current?.play().then(() => show(false))}>Enable sound</button>
      )}
    </>
  );
}
function Clock({ phase }: { phase: Phase }) {
  const [time, set] = useState(0);
  useEffect(() => {
    if (phase !== "Recording") return;
    const start = Date.now();
    let counted = 0;
    const id = setInterval(() => {
      const seconds = Math.floor((Date.now() - start) / 1000);
      const delta = seconds - counted;
      counted = seconds;
      if (delta) set((old) => old + delta);
    }, 250);
    return () => clearInterval(id);
  }, [phase]);
  return <time>{new Date(time * 1000).toISOString().slice(11, 19)}</time>;
}

export default function Studio({ project, space: studio }: { project?: Project; space?: Space } = {}) {
  const [access, allow] = useState<Access>();
  const script = useAutosave(project?.id, 1000);
  // Every take saved on this computer during a project session is filed to it.
  useEffect(() => {
    if (!project) return;
    void flushPending().catch(() => {});
    return onSaved((take) => void fileTakes(project.id, [take]).catch(() => {}));
  }, [project]);
  const [error, warn] = useState("");
  const [dark, theme] = useState(false);
  const [name, rename] = useState("");
  const [mic, mute] = useState(true);
  const [cam, video] = useState(true);
  const [audioOnly, only] = useState(false);
  const [enhance, enhanced] = useState(true);
  const [source, preview] = useState<MediaStream | null>(null);
  const [screen, display] = useState<MediaStream | null>(null);
  const [inside, enter] = useState(false);
  const [panel, open] = useState<Panel | null>(null);
  const [pending, wait] = useState(false);
  const [phase, change] = useState<Phase>("Ready");
  const [clock, reset] = useState(0);
  const [link, invite] = useState("");
  const [ticket, authorize] = useState("");
  const [peers, update] = useState<Peer[]>([]);
  const [levels, level] = useState<Record<string, number>>({});
  const [reports, report] = useState<Record<string, string>>({});
  const [selected, focus] = useState("me");
  const [free, space] = useState("");
  const [consent, agree] = useState(false);
  const [arriving, arrive] = useState<Record<string, Incoming>>({});
  const [arrived, count] = useState(0);
  const [connected, link2] = useState(false);
  const [sending, transferring] = useState(false);
  const receiving = Object.keys(arriving).length > 0;
  const session = useRef<Session | null>(null);
  const call = useRef<Room | null>(null);
  const shareRef = useRef<MediaStream | null>(null);
  const local = useRef<MediaStream | null>(null);
  const incoming = useRef("");
  const [detached, disconnect] = useState(false);
  const recording = ["Recording", "Paused", "Saving", "Check files"].includes(phase);
  const guest = !!access?.guest;
  const me: Peer = {
    id: "me",
    name: (name.trim() || "You") + (name.trim() ? " (You)" : ""),
    camera: cam ? source : null,
    host: !guest,
    screen,
  };
  const participants = [me, ...peers];
  // Plain-words reason when a guest link can't be made yet.
  const inviteHelp = !access
    ? "Checking access…"
    : !access.login
      ? "Guest rooms aren't set up on this site yet."
      : !access.host
        ? "To invite guests, sign in to AMC first: use the Sign in to AMC link below the Enter button. You come straight back here."
        : !access.rooms
          ? "Group calls aren't switched on yet. Add the LiveKit settings in Vercel (Part A of the setup guide)."
          : inside
            ? "You're in solo mode. Reload the page and choose Start a room to invite guests."
            : "Enter your name, enable your devices, then click Start a room. The Invite button then copies the guest link.";
  const feature =
    participants.find((p) => p.screen) ?? participants.find((p) => p.id === selected) ?? me;

  useEffect(() => {
    incoming.current = new URLSearchParams(location.hash.slice(1)).get("invite") || "";
    theme(localStorage.getItem("tw-dark") === "1");
    rename(localStorage.getItem("tw-name") || "");
    api({ action: "access", invite: incoming.current })
      .then(allow)
      .catch((e) => warn(e.message));
    // Ask the browser not to evict local takes under storage pressure. Chromium
    // browsers (Chrome, Edge, Opera GX) decide silently; a refusal changes nothing.
    void navigator.storage?.persist?.().catch(() => {});
    navigator.storage?.estimate().then((e) => {
      if (e.quota) space(((e.quota - (e.usage || 0)) / 1e9).toFixed(1) + " GB browser space available");
    });
    return () => {
      call.current?.leave();
      void session.current?.close();
      local.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  useEffect(() => {
    if (!recording && !sending && !receiving) return;
    const protect = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [recording, sending, receiving]);
  function status(value: Phase) {
    change(value);
    if (value === "Saved" || value === "Interrupted") open("Files");
    if (value === "Recording" || value === "Paused")
      open((current) => (current === "Files" ? "Teleprompter" : current));
    void call.current?.send("status:" + value).catch(() => warn("Could not report device status."));
  }
  async function devices() {
    wait(true);
    warn("");
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false },
        video: audioOnly
          ? false
          : { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
      });
      local.current = s;
      s.getTracks().forEach((t) =>
        t.addEventListener("ended", () =>
          warn("A recording device disconnected. Stop and check your files."),
        ),
      );
      preview(s);
      video(!audioOnly);
    } catch {
      warn("Check microphone and camera permissions, or try microphone only in Chrome, Edge or Opera GX.");
    } finally {
      wait(false);
    }
  }
  function toggle(kind: "audio" | "video") {
    const enabled = kind === "audio" ? !mic : !cam;
    source
      ?.getTracks()
      .filter((t) => t.kind === kind)
      .forEach((t) => {
        t.enabled = enabled;
      });
    call.current?.setEnabled(kind, enabled);
    if (kind === "audio") mute(enabled);
    else video(enabled);
  }
  async function join(solo = false) {
    if (!source || !access) return;
    wait(true);
    warn("");
    let clean: Session["clean"];
    try {
      if (enhance)
        try {
          clean = await voiceCopy(source);
        } catch {
          enhanced(false);
          warn("Voice enhancement unavailable. Only originals will be saved.");
        }
      const data =
        solo || (!access.host && !guest)
          ? {}
          : await api({ action: "join", name, invite: incoming.current });
      const current = new Session(source, name.trim(), data.storage || "", status, warn);
      current.clean = clean;
      if (data.token) {
        call.current = await joinRoom(data.url, data.token, source, {
          peers: update,
          error: warn,
          ...(guest
            ? {}
            : {
                incoming: (item: Incoming | null, key: string) =>
                  arrive((old) => {
                    const next = { ...old };
                    if (item) next[key] = item;
                    else delete next[key];
                    return next;
                  }),
                received: (from: string, take: LocalTake) => {
                  count((c) => c + 1);
                  if (project) void fileTakes(project.id, [take]).catch(() => {});
                  warn(`Received a file from ${from}. It is in Files.`);
                },
              }),
          disconnected: () => {
            link2(false);
            disconnect(true);
            invite("");
            update([]);
            warn("Call disconnected. Local capture continues until you stop.");
          },
          message: (id, host, text) => {
            if (text.startsWith("status:") && text.length < 40)
              report((old) => ({ ...old, [id]: text.slice(7) }));
            if (!host || !guest || !consent) return;
            const match = /^(start|stop|pause|resume):([0-9a-z]+)$/.exec(text);
            if (!match) return;
            if (match[1] === "start") reset((c) => c + 1);
            void current.command(match[1] as Command, match[2]);
          },
        });
        if (data.invite) invite(location.origin + "/studio#invite=" + data.invite);
        link2(true);
      }
      authorize(data.storage || "");
      session.current = current;
      localStorage.setItem("tw-name", name.trim());
      enter(true);
      open("Teleprompter");
    } catch (e) {
      clean?.close();
      warn(e instanceof Error ? e.message : "Could not join the room.");
    } finally {
      wait(false);
    }
  }
  async function command(action: Command) {
    if (action === "stop" && !confirm("Stop and save this take on each connected computer?")) return;
    wait(true);
    const code = Date.now().toString(36);
    if (action === "start") {
      reset((c) => c + 1);
      report({});
    }
    if (!guest)
      void call.current
        ?.send(action + ":" + code)
        .catch(() => warn("Room message failed. Check each guest’s status."));
    await session.current?.command(action, code);
    wait(false);
  }
  async function stopShare() {
    const s = shareRef.current;
    shareRef.current = null;
    display(null);
    const finish = session.current?.setScreen(null);
    void call.current?.share(null).catch(() => warn("The room lost the screen preview."));
    await finish;
    s?.getTracks().forEach((t) => t.stop());
  }
  async function present(stream: MediaStream) {
    if (shareRef.current) await stopShare();
    shareRef.current = stream;
    display(stream);
    const track = stream.getVideoTracks()[0] || stream.getAudioTracks()[0];
    track?.addEventListener(
      "ended",
      () => {
        if (shareRef.current === stream) void stopShare();
      },
      { once: true },
    );
    await session.current?.setScreen(stream);
    try {
      await call.current?.share(stream);
    } catch {
      warn("Presentation is local only. Could not send the preview.");
    }
  }
  async function share() {
    if (screen) return stopShare();
    if (
      !confirm(
        "Choose a window to keep your script private. Sharing the entire screen can reveal your script.",
      )
    )
      return;
    try {
      await present(await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }));
    } catch {
      warn("Screen sharing cancelled or unsupported in this browser.");
    }
  }
  async function adjust() {
    const active = session.current;
    if (!active || recording) return;
    wait(true);
    if (active.clean) {
      active.clean.close();
      active.clean = undefined;
      enhanced(false);
    } else
      try {
        active.clean = await voiceCopy(local.current!);
        enhanced(true);
      } catch {
        warn("Enhancement unavailable. Originals remain available.");
      }
    wait(false);
  }
  async function leave() {
    if (
      recording &&
      !confirm("Stop your local capture and leave? Other devices may still be recording.")
    )
      return;
    if (
      !recording &&
      (sending || receiving) &&
      !confirm("Files are still being sent. Leave anyway? Sending can resume when you rejoin.")
    )
      return;
    if (recording && !guest) await call.current?.send("stop:0").catch(() => {});
    await session.current?.close();
    call.current?.leave();
    location.reload();
  }
  const files = (
    <Files
      ticket={ticket}
      host={!!access?.host}
      maxBytes={access?.maxBytes || 50000000}
      busy={recording}
      notify={warn}
      send={
        guest && connected
          ? (take, blob, progress, signal) => call.current!.sendTake(take, blob, progress, signal)
          : undefined
      }
      incoming={Object.values(arriving)}
      refresh={arrived}
      transferring={transferring}
    />
  );
  return (
    <div className="tw" data-dark={dark}>
      <header>
        <div className="brand">
          <AudioLines />
          Spotlight
        </div>
        <span className="subtitle">Recording studio</span>
        <div className="row end">
          {inside && (
            <>
              <span className={"indicator " + phase}>
                <Circle size={10} fill="currentColor" />
                {phase}
              </span>
              <Clock phase={phase} key={clock} />
            </>
          )}
          {!guest && (
            <button
              title="Invite up to five guests"
              disabled={pending}
              onClick={() => {
                if (!link) {
                  if (!inside && access?.host && access.rooms && source && name.trim()) void join();
                  else warn(inviteHelp);
                  return;
                }
                navigator.clipboard
                  .writeText(link)
                  .then(() => warn("Guest link copied. Expires in eight hours."))
                  .catch(() => open("People"));
              }}
            >
              <Copy size={16} />
              <span>Invite</span>
            </button>
          )}
          <button
            aria-label={dark ? "Light mode" : "Dark mode"}
            title={dark ? "Light mode" : "Dark mode"}
            onClick={() => {
              theme(!dark);
              localStorage.setItem("tw-dark", dark ? "0" : "1");
            }}
          >
            {dark ? <Sun /> : <Moon />}
          </button>
          {inside && (
            <button title="Leave room" aria-label="Leave room" onClick={leave}>
              <LogOut size={19} />
            </button>
          )}
        </div>
      </header>
      {error && (
        <div role="status" className="notice">
          {error}
          <button aria-label="Dismiss message" onClick={() => warn("")}>
            <X size={17} />
          </button>
        </div>
      )}
      <div className={"desk " + (panel || !inside ? "split" : "")}>
        <div className="stage">
          {!source ? (
            <div className="empty">
              <div className="wave" aria-hidden>
                {Array.from({ length: 55 }, (_, i) => (
                  <i
                    key={i}
                    style={{
                      height:
                        8 +
                        Math.pow(Math.sin((i / 54) * Math.PI), 1.8) *
                          (35 + 56 * Math.pow(Math.cos(i * 0.46), 2)) +
                        "%",
                    }}
                  />
                ))}
              </div>
              <h1>Check your setup</h1>
              <p>Your camera and microphone stay off until you enable them.</p>
            </div>
          ) : (
            <div className="tile">
              <Feed
                stream={feature.screen || feature.camera}
                name={feature.name + (feature.screen ? " · Presenting" : "")}
              />
            </div>
          )}
          {inside && participants.length > 1 && (
            <div className="strip">
              {participants
                .filter((p) => p.id !== feature.id || feature.screen)
                .map((p) => (
                  <button key={p.id} className="tile" onClick={() => focus(p.id)}>
                    <Feed name={p.name} stream={p.camera} />
                  </button>
                ))}
            </div>
          )}
          {peers.map((p) => (
            <div key={p.id} className="sounds">
              <Sound stream={p.camera} volume={levels[p.id] ?? 1} />
              <Sound stream={p.screen} volume={levels[p.id] ?? 1} />
            </div>
          ))}
        </div>
        {!inside && panel !== "Files" ? (
          <aside className="lobby">
            <div className="stack">
              <small>
                <HardDrive size={17} /> Local recording
              </small>
              {project && studio && (
                <p className="recording-for">
                  Recording for {studio.name} · {project.title}
                </p>
              )}
              <h1>
                {guest ? "Join the session" : access?.host ? "Host a session" : "Your private studio"}
              </h1>
              <p>
                Record on this computer first. After you stop, download your files
                {access?.uploads && (guest || access.host)
                  ? " or upload them to the host’s private storage"
                  : ""}
                .
              </p>
              <label>
                Your name
                <input
                  type="text"
                  autoComplete="given-name"
                  placeholder="Enter your name"
                  maxLength={48}
                  value={name}
                  onChange={(e) => rename(e.target.value)}
                />
              </label>
              {!source && (
                <label className="check">
                  <input type="checkbox" checked={audioOnly} onChange={() => only(!audioOnly)} />
                  Microphone only
                </label>
              )}
              <label className="check">
                <input type="checkbox" checked={enhance} onChange={() => enhanced(!enhance)} />
                <Sparkles size={16} />
                Save an AI-enhanced voice copy
              </label>
              {guest && (
                <label className="check">
                  <input type="checkbox" checked={consent} onChange={() => agree(!consent)} />I agree to
                  share my preview and let the host start and stop local recording while I’m in this
                  room.
                </label>
              )}
              {!source ? (
                <button className="primary" disabled={pending || !access} onClick={devices}>
                  {audioOnly ? <Mic /> : <Video />}Enable {audioOnly ? "microphone" : "camera & mic"}
                </button>
              ) : (
                <>
                  <div className="row">
                    <button onClick={() => toggle("audio")}>{mic ? <Mic /> : <MicOff />} Mic</button>
                    {!audioOnly && (
                      <button onClick={() => toggle("video")}>
                        {cam ? <Video /> : <VideoOff />} Camera
                      </button>
                    )}
                  </div>
                  <button
                    className="primary"
                    disabled={pending || !name.trim() || (guest && !consent)}
                    onClick={() => join()}
                  >
                    {pending
                      ? "Preparing…"
                      : guest
                        ? "Join room"
                        : access?.host && access.rooms
                          ? "Start a room"
                          : "Enter solo studio"}
                  </button>
                  {access?.host && access.rooms && (
                    <button disabled={pending || !name.trim()} onClick={() => join(true)}>
                      Work offline instead
                    </button>
                  )}
                </>
              )}
              <button onClick={() => open("Files")}>
                <FolderOpen size={17} /> Recordings on this computer
              </button>
              {access?.login && !guest && !access.host && (
                <p>
                  Solo mode ·{" "}
                  <a href="/amc/login?next=/studio">Sign in to AMC</a> to host guests. You come
                  straight back here.
                </p>
              )}
              {access && !access.login && !guest && (
                <p>Solo mode · Files stay in this browser until you download them.</p>
              )}
              {access?.uploads && (guest || access.host) && (
                <p>Upload limit per file · {access.maxBytes / 1e6} MB. Download larger files locally.</p>
              )}
              {access?.host && !access.rooms && (
                <p>Guest rooms need LiveKit setup. Solo recording is available.</p>
              )}
              <small>{free}</small>
            </div>
          </aside>
        ) : (
          <aside hidden={!panel}>
            <div className="spread title">
              <h2>{panel}</h2>
              <button aria-label="Close panel" onClick={() => open(null)}>
                <X size={19} />
              </button>
            </div>
            {inside && (
              <>
                <Prompter
                  hidden={panel !== "Teleprompter"}
                  initial={project?.script}
                  onChange={project ? (text) => script.save({ script: text }) : undefined}
                />
                <MediaBin
                  hidden={panel !== "Media bin"}
                  present={present}
                  stop={stopShare}
                  sharing={!!screen}
                  warn={warn}
                />
              </>
            )}
            {panel === "People" && (
              <div className="stack">
                <small>
                  <Users size={17} />
                  {participants.length} of 6 seats
                </small>
                {participants.map((p) => (
                  <div key={p.id} className="spread">
                    <b>{p.name}</b>
                    <small>{p.id === "me" ? phase : reports[p.id] || "Connected"}</small>
                  </div>
                ))}
                {link ? (
                  <>
                    <label>
                      Guest link · valid for eight hours
                      <input readOnly value={link} onFocus={(e) => e.target.select()} />
                    </label>
                    <p>
                      Only share this link with your guests. Anyone who has it can join while the host is
                      present.
                    </p>
                  </>
                ) : (
                  <p>
                    {detached
                      ? "Call disconnected."
                      : guest
                        ? "Guest session"
                        : inviteHelp}
                  </p>
                )}
                <p>
                  Have everyone join before recording. Each person uploads their own files after
                  stopping.
                </p>
              </div>
            )}
            {panel === "Audio" && (
              <div className="stack">
                <button
                  disabled={pending || recording}
                  className={enhance ? "primary" : ""}
                  onClick={adjust}
                >
                  <Sparkles size={18} />
                  AI voice enhance {enhance ? <Check size={18} /> : "off"}
                </button>
                <p>
                  Save a separate noise-reduced, compressed voice track alongside the original. Change
                  this before recording.
                </p>
                <h2>Monitor mix</h2>
                {peers.map((p) => (
                  <label key={p.id}>
                    {p.name}
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={levels[p.id] ?? 1}
                      onChange={(e) => level({ ...levels, [p.id]: +e.target.value })}
                    />
                  </label>
                ))}
                <p>
                  {peers.length
                    ? "Adjust what you hear without changing their recording."
                    : "Guest volume sliders appear here when people join."}
                </p>
              </div>
            )}
            {panel === "Files" && files}
          </aside>
        )}
      </div>
      {inside && (
        <footer>
          <div className="row devices">
            <button className={!mic ? "off" : ""} onClick={() => toggle("audio")}>
              {mic ? <Mic /> : <MicOff />}Mic
            </button>
            {!audioOnly && (
              <button className={!cam ? "off" : ""} onClick={() => toggle("video")}>
                {cam ? <Video /> : <VideoOff />}Camera
              </button>
            )}
          </div>
          <div className="row tools">
            <button className={screen ? "chosen" : ""} onClick={share}>
              {screen ? <ScreenShareOff /> : <ScreenShare />}
              {screen ? "End share" : "Share screen"}
            </button>
            {(Object.keys(tools) as Panel[]).map((key) => {
              const Icon = tools[key];
              return (
                <button
                  key={key}
                  className={panel === key ? "chosen" : ""}
                  onClick={() => open(key === panel ? null : key)}
                >
                  <Icon />
                  {key}
                </button>
              );
            })}
          </div>
          <div className="row transport">
            {recording ? (
              <>
                {!guest && phase !== "Check files" && (
                  <button
                    aria-label={phase === "Paused" ? "Resume" : "Pause"}
                    disabled={pending}
                    onClick={() => command(phase === "Paused" ? "resume" : "pause")}
                  >
                    {phase === "Paused" ? <Play /> : <Pause />}
                  </button>
                )}
                <button
                  className="stop"
                  disabled={pending || phase === "Saving"}
                  onClick={() => command("stop")}
                >
                  <Square size={14} fill="currentColor" />
                  Stop
                </button>
              </>
            ) : guest ? (
              <small>Host starts recording</small>
            ) : (
              <button className="record" disabled={pending} onClick={() => command("start")}>
                <Circle size={15} fill="currentColor" />
                Record
              </button>
            )}
          </div>
        </footer>
      )}
    </div>
  );
}
