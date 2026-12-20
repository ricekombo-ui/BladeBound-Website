// Guest → host file transfer through the live call (LiveKit byte streams),
// with resume: the guest asks the host how many bytes it already holds, then
// streams the rest. Nothing is stored online; the host's browser keeps the copy.
import type { Room } from "livekit-client";
import { receiveTake, receivedBytes, type LocalTake } from "./capture";

const TOPIC = "takewell.file";
const OFFSET = "takewell.offset";
const PIECE = 256 * 1024;
const FLUSH = 2 * 1024 * 1024;
const MAX_BYTES = 20e9;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const kinds = new Set(["camera", "screen", "audio", "enhanced", "styled"]);
const mimes = /^(audio|video)\/(webm|mp4|wav)(;[a-z0-9=.,"\s-]*)?$/i;

export type Incoming = { key: string; from: string; kind: string; percent: number; error?: string };

export function receiveFiles(
  room: Room,
  events: { progress: (item: Incoming | null, key: string) => void; received: (from: string, take: LocalTake) => void },
) {
  const active = new Set<string>();
  room.registerRpcMethod(OFFSET, async ({ callerIdentity, payload }) => {
    if (callerIdentity === "host" || !room.remoteParticipants.has(callerIdentity)) return "denied";
    const id = String(payload);
    if (!uuid.test(id)) return "denied";
    if (active.has(id)) return "busy";
    return String(await receivedBytes(id));
  });

  room.registerByteStreamHandler(TOPIC, async (reader, { identity }) => {
    const stop = new AbortController();
    reader.withAbortSignal(stop.signal);
    const a = reader.info.attributes ?? {};
    const sender = room.remoteParticipants.get(identity);
    const size = Number(a.size);
    const offset = Number(a.offset);
    const id = a.id;
    const valid =
      identity !== "host" &&
      sender &&
      uuid.test(id ?? "") &&
      kinds.has(a.kind) &&
      mimes.test(a.mime ?? "") &&
      Number.isSafeInteger(size) &&
      size > 0 &&
      size <= MAX_BYTES &&
      Number.isSafeInteger(offset) &&
      offset >= 0 &&
      offset < size &&
      !active.has(id);
    if (!valid) return stop.abort();
    const from = sender.name?.trim().slice(0, 48) || "Guest";
    const key = id;
    const report = (percent: number, error?: string) =>
      events.progress({ key, from, kind: a.kind, percent, error }, key);
    const estimate = await navigator.storage?.estimate?.().catch(() => undefined);
    if (estimate?.quota && estimate.quota - (estimate.usage ?? 0) < (size - offset) * 1.1) {
      report(0, "Not enough browser storage on this computer for this file.");
      return stop.abort();
    }
    active.add(id);
    const writer = await receiveTake({
      origin: id,
      name: from,
      from,
      kind: a.kind as LocalTake["kind"],
      mime: a.mime,
      style: a.style ? a.style.slice(0, 24) : undefined,
    }).catch(() => null);
    try {
      if (!writer || writer.take.complete || writer.take.bytes !== offset) return stop.abort();
      let parts: Uint8Array[] = [];
      let buffered = 0;
      let got = offset;
      const flush = async () => {
        if (!buffered) return;
        const blob = new Blob(parts as BlobPart[]);
        parts = [];
        buffered = 0;
        await writer.append(blob);
      };
      report(Math.floor((100 * got) / size));
      for await (const chunk of reader) {
        got += chunk.byteLength;
        if (got > size) throw new Error("More data than announced.");
        parts.push(chunk);
        buffered += chunk.byteLength;
        if (buffered >= FLUSH) {
          await flush();
          report(Math.floor((100 * got) / size));
        }
      }
      await flush();
      if (got === size) {
        await writer.finish();
        events.progress(null, key);
        events.received(from, { ...writer.take });
      } else {
        report(Math.floor((100 * got) / size), "Paused. The guest can resume sending.");
      }
    } catch {
      // Keep whatever arrived; the guest resumes from the stored byte count.
      report(0, "Transfer interrupted. The guest can resume sending.");
      stop.abort();
    } finally {
      writer?.close();
      active.delete(id);
    }
  });
}

export async function sendFile(
  room: Room,
  take: LocalTake,
  blob: Blob,
  progress: (fraction: number) => void,
  signal: AbortSignal,
) {
  if (!room.remoteParticipants.has("host")) throw new Error("The host isn't in the room. Wait for them to rejoin.");
  const ask = () =>
    room.localParticipant.performRpc({ destinationIdentity: "host", method: OFFSET, payload: take.id });
  const answer = await ask();
  if (answer === "done") return progress(1);
  if (answer === "busy") throw new Error("The host is still receiving this file. Try again shortly.");
  const offset = Number(answer);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > blob.size)
    throw new Error("The host couldn't accept this file.");
  const writer = await room.localParticipant.streamBytes({
    topic: TOPIC,
    destinationIdentities: ["host"],
    name: take.id,
    mimeType: "application/octet-stream",
    totalSize: blob.size - offset,
    attributes: {
      id: take.id,
      kind: take.kind,
      mime: take.mime,
      size: String(blob.size),
      offset: String(offset),
      ...(take.style ? { style: take.style } : {}),
    },
  });
  try {
    for (let at = offset; at < blob.size; at += PIECE) {
      signal.throwIfAborted();
      const piece = new Uint8Array(await blob.slice(at, Math.min(blob.size, at + PIECE)).arrayBuffer());
      await writer.write(piece);
      progress(Math.min(0.99, (at + piece.byteLength) / blob.size));
    }
  } finally {
    await writer.close().catch(() => {});
  }
  // The host writes the last pieces to disk after the stream closes.
  for (let i = 0; i < 20; i++) {
    signal.throwIfAborted();
    const now = await ask().catch(() => "");
    if (now === "done") return progress(1);
    await new Promise((r) => setTimeout(r, 750));
  }
  throw new Error("The host hasn't confirmed this file yet. Send again to finish.");
}
