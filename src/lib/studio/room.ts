import type { LocalTrack, RemoteParticipant, Track as LiveTrack } from "livekit-client";
import type { LocalTake } from "./capture";
import { receiveFiles, sendFile, type Incoming } from "./transfer";

export type Peer = {
  id: string;
  name: string;
  camera: MediaStream | null;
  screen: MediaStream | null;
  host: boolean;
};

type Callbacks = {
  peers: (peers: Peer[]) => void;
  message: (id: string, host: boolean, data: string) => void;
  disconnected: () => void;
  error: (message: string) => void;
  // Host only: guests' files arriving through the call.
  incoming?: (item: Incoming | null, key: string) => void;
  received?: (from: string, take: LocalTake) => void;
};

const topic = "takewell.studio";

function remoteStream(
  peer: RemoteParticipant,
  sources: LiveTrack.Source[],
  previous?: MediaStream | null,
) {
  const tracks: MediaStreamTrack[] = [];
  for (const source of sources) {
    const pub = peer.getTrackPublication(source);
    const track = pub?.track?.mediaStreamTrack;
    if (track?.readyState === "live" && !pub?.isMuted) tracks.push(track);
  }
  if (!tracks.length) return null;
  // Avoid resetting other participants' playback on every subscription change.
  const old = previous?.getTracks();
  if (previous && old?.length === tracks.length && tracks.every((t) => old.includes(t))) return previous;
  return new MediaStream(tracks);
}

export async function joinRoom(url: string, token: string, stream: MediaStream, callbacks: Callbacks) {
  const { Room, RoomEvent, Track, LocalAudioTrack, LocalVideoTrack } = await import("livekit-client");
  const { Camera, Microphone, ScreenShare, ScreenShareAudio } = Track.Source;
  const room = new Room({
    // Preview traffic only. Leave encoding capacity for the local recorder.
    publishDefaults: { simulcast: false, videoEncoding: { maxBitrate: 1_200_000, maxFramerate: 24 } },
  });
  const local = room.localParticipant;
  if (callbacks.incoming && callbacks.received)
    receiveFiles(room, { progress: callbacks.incoming, received: callbacks.received });
  const camera: LocalTrack[] = [];
  const screen: LocalTrack[] = [];
  let peers = new Map<string, Peer>();
  let closed = false;
  let ready = false;
  let detachScreen = () => {};
  let requestedShare: MediaStream | null = null;
  let pending = Promise.resolve();

  function refresh() {
    if (closed || !ready) return;
    const next = new Map<string, Peer>();
    for (const participant of room.remoteParticipants.values()) {
      const id = participant.identity;
      const last = peers.get(id);
      next.set(id, {
        id,
        name: participant.name?.trim() || "Guest",
        host: id === "host",
        camera: remoteStream(participant, [Camera, Microphone], last?.camera),
        screen: remoteStream(participant, [ScreenShare, ScreenShareAudio], last?.screen),
      });
    }
    peers = next;
    callbacks.peers([...next.values()]);
  }

  function cleanup() {
    closed = true;
    detachScreen();
    for (const track of [...camera, ...screen]) track.stop();
    peers.clear();
  }

  room
    .on(RoomEvent.ParticipantConnected, refresh)
    .on(RoomEvent.ParticipantDisconnected, refresh)
    .on(RoomEvent.ParticipantNameChanged, refresh)
    .on(RoomEvent.TrackSubscribed, refresh)
    .on(RoomEvent.TrackUnsubscribed, refresh)
    .on(RoomEvent.TrackMuted, refresh)
    .on(RoomEvent.TrackUnmuted, refresh)
    .on(RoomEvent.Reconnected, refresh)
    .on(RoomEvent.TrackSubscriptionFailed, () => {
      if (!closed) callbacks.error("A participant’s preview could not be loaded.");
    })
    .on(RoomEvent.DataReceived, (bytes, sender, _kind, channel) => {
      // Only trust the participant bound to this transport, never fields in a message.
      if (
        closed ||
        !sender ||
        channel !== topic ||
        room.remoteParticipants.get(sender.identity) !== sender
      )
        return;
      callbacks.message(sender.identity, sender.identity === "host", new TextDecoder().decode(bytes));
    })
    .on(RoomEvent.Disconnected, () => {
      if (closed) return;
      cleanup();
      if (ready) {
        callbacks.peers([]);
        callbacks.disconnected();
      }
    });

  function ensureOpen() {
    if (closed) throw new Error("The room connection has closed.");
  }

  // The call owns only clones. Disconnects and publication failures must not
  // release or reconfigure a track being written to local storage.
  async function publish(input: MediaStream, isScreen: boolean) {
    for (const original of input.getTracks()) {
      ensureOpen();
      if (original.readyState !== "live") continue;
      const audio = original.kind === "audio";
      const track = audio
        ? new LocalAudioTrack(original.clone())
        : new LocalVideoTrack(original.clone());
      track.isMuted = !original.enabled;
      (isScreen ? screen : camera).push(track);
      const source = isScreen ? (audio ? ScreenShareAudio : ScreenShare) : audio ? Microphone : Camera;
      await local.publishTrack(track, { source });
    }
    ensureOpen();
  }

  async function clearScreen() {
    detachScreen();
    detachScreen = () => {};
    const old = screen.splice(0);
    for (const track of old) track.stop();
    await Promise.all(old.map((track) => local.unpublishTrack(track, false)));
  }

  function share(input: MediaStream | null): Promise<void> {
    // Serialize browser "Stop sharing", source switches and manual stops.
    requestedShare = input;
    const next = pending.then(async () => {
      ensureOpen();
      await clearScreen();
      if (!input) return;
      ensureOpen();
      const primary = input.getVideoTracks()[0] ?? input.getAudioTracks()[0];
      if (!primary || primary.readyState !== "live") throw new Error("This share has ended.");
      const onEnded = () => {
        // An event from the old source must not clear a queued replacement.
        if (requestedShare !== input) return;
        void share(null).catch(() => {
          if (!closed) callbacks.error("Could not end the screen preview.");
        });
      };
      primary.addEventListener("ended", onEnded, { once: true });
      detachScreen = () => primary.removeEventListener("ended", onEnded);
      try {
        await publish(input, true);
      } catch (error) {
        await clearScreen();
        throw error;
      }
    });
    pending = next.catch(() => {});
    return next;
  }

  try {
    await room.connect(url, token);
    await publish(stream, false);
    ready = true;
    refresh();
  } catch (error) {
    cleanup();
    await room.disconnect();
    throw error;
  }

  return {
    async send(data: string) {
      ensureOpen();
      await local.publishData(new TextEncoder().encode(data), { reliable: true, topic });
    },
    share,
    sendTake(take: LocalTake, blob: Blob, progress: (fraction: number) => void, signal: AbortSignal) {
      ensureOpen();
      return sendFile(room, take, blob, progress, signal);
    },
    setEnabled(kind: "audio" | "video", enabled: boolean) {
      if (closed) return;
      for (const track of camera) {
        if (track.kind !== kind) continue;
        if (!enabled) track.mediaStreamTrack.enabled = false;
        void (enabled ? track.unmute() : track.mute()).catch(() => {
          if (!closed) callbacks.error("Could not change the live preview. Rejoin the room.");
        });
      }
    },
    leave() {
      if (closed) return;
      cleanup();
      void room.disconnect().catch(() => callbacks.error("Could not close the room cleanly."));
    },
  };
}
