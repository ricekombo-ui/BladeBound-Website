// Browser-only local originals. This module neither opens a device nor sends data.
export type LocalTake = {
  id: string;
  created: number;
  name: string;
  mime: string;
  bytes: number;
  complete: boolean;
  kind: "camera" | "screen" | "audio" | "enhanced" | "styled";
  style?: string;
  // Received from a guest through the call: their take id, their name, chunks so far.
  origin?: string;
  from?: string;
  parts?: number;
};

const active = new Set<string>();
const chunkRange = (id: string) => IDBKeyRange.bound([id, 0], [id, Infinity]);
const lockName = (id: string) => "takewell-recording-" + id;

// Crashes release browser locks. A second tab can then recover the prefix
// without interrupting a recording still in progress elsewhere.
async function assertIdle(id: string) {
  const locks = await navigator.locks?.query?.().catch(() => undefined);
  if (active.has(id) || locks?.held?.some((lock) => lock.name === lockName(id))) {
    throw new Error("Finish recording in the original tab before opening or deleting this file.");
  }
}

async function openStore(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    throw new Error("Local recording requires browser storage. Check this site's permissions.");
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("takewell-recordings", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("takes", { keyPath: "id" });
      request.result.createObjectStore("chunks");
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });
}

// Resolve on commit, not request success. Quota errors can occur at commit time.
function transact<T>(
  db: IDBDatabase,
  mode: "readonly" | "readwrite",
  run: (takes: IDBObjectStore, chunks: IDBObjectStore) => () => T,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["takes", "chunks"], mode, { durability: "strict" });
    tx.onabort = () => reject(tx.error ?? new Error("Local recording is no longer available."));
    try {
      const result = run(tx.objectStore("takes"), tx.objectStore("chunks"));
      tx.oncomplete = () => resolve(result());
    } catch (error) {
      tx.abort();
      reject(error);
    }
  });
}

export async function listTakes(): Promise<LocalTake[]> {
  const db = await openStore();
  try {
    const takes = await transact<LocalTake[]>(db, "readonly", (store) => {
      const all = store.getAll();
      return () => all.result;
    });
    return takes.filter((t) => t.bytes > 0).sort((a, b) => b.created - a.created);
  } finally {
    db.close();
  }
}

export async function readTake(id: string): Promise<Blob> {
  await assertIdle(id);
  const db = await openStore();
  try {
    const { take, parts } = await transact(db, "readonly", (takes, chunks) => {
      const record = takes.get(id);
      const data = chunks.getAll(chunkRange(id));
      return () => ({ take: record.result as LocalTake | undefined, parts: data.result });
    });
    if (!take || !take.bytes) throw new Error("This recording is unavailable on this device.");
    const file = new Blob(parts, { type: take.mime });
    if (file.size !== take.bytes) throw new Error("Some local recording data is missing.");
    return file;
  } finally {
    db.close();
  }
}

export async function deleteTake(id: string): Promise<void> {
  await assertIdle(id);
  const db = await openStore();
  try {
    await transact(db, "readwrite", (takes, chunks) => {
      takes.delete(id);
      chunks.delete(chunkRange(id));
      return () => undefined;
    });
  } finally {
    db.close();
  }
}

// A derived file (styled voice copy) written slice by slice. Data chunks start at
// sequence 1; the header, known only at the end, is stored as sequence 0 so reads
// return header-first. An unfinished copy stays complete=false and can be deleted.
export async function createTake(name: string, kind: LocalTake["kind"], mime: string, style?: string) {
  const take: LocalTake = { id: crypto.randomUUID(), created: Date.now(), name, kind, mime, bytes: 0, complete: false, style };
  const db = await openStore();
  let sequence = 1;
  const put = (data: Blob, at: number, done: boolean) =>
    transact(db, "readwrite", (takes, chunks) => {
      chunks.put(data, [take.id, at]);
      take.bytes += data.size;
      take.complete = done;
      takes.put({ ...take });
      return () => undefined;
    }).catch((error) => {
      throw new Error(diskMessage(error));
    });
  active.add(take.id);
  return {
    append: (data: Blob) => put(data, sequence++, false),
    async finish(header: Blob) {
      await put(header, 0, true);
      active.delete(take.id);
      db.close();
      return { ...take };
    },
    async discard() {
      active.delete(take.id);
      db.close();
      if (take.bytes) await deleteTake(take.id).catch(() => {});
    },
  };
}

async function findReceived(db: IDBDatabase, origin: string) {
  const all = await transact<LocalTake[]>(db, "readonly", (store) => {
    const request = store.getAll();
    return () => request.result;
  });
  return all.find((t) => t.origin === origin);
}

// How much of a guest's take this browser already holds: "done", or a byte count.
export async function receivedBytes(origin: string): Promise<"done" | number> {
  const db = await openStore();
  try {
    const take = await findReceived(db, origin);
    return take?.complete ? "done" : take?.bytes ?? 0;
  } finally {
    db.close();
  }
}

// Append-only writer for a take arriving from a guest. Picks up a partial copy
// so an interrupted transfer continues where it stopped.
export async function receiveTake(meta: {
  origin: string;
  name: string;
  from: string;
  kind: LocalTake["kind"];
  mime: string;
  style?: string;
}) {
  const db = await openStore();
  const existing = await findReceived(db, meta.origin).catch((error) => {
    db.close();
    throw error;
  });
  const take: LocalTake = existing ?? {
    id: crypto.randomUUID(),
    created: Date.now(),
    bytes: 0,
    complete: false,
    parts: 0,
    ...meta,
  };
  const put = (data: Blob | null, done: boolean) =>
    transact(db, "readwrite", (takes, chunks) => {
      if (data) {
        chunks.put(data, [take.id, take.parts ?? 0]);
        take.parts = (take.parts ?? 0) + 1;
        take.bytes += data.size;
      }
      take.complete = done;
      takes.put({ ...take });
      return () => undefined;
    }).catch((error) => {
      throw new Error(diskMessage(error));
    });
  return {
    take,
    append: (data: Blob) => put(data, false),
    finish: () => put(null, true),
    close: () => db.close(),
  };
}

function diskMessage(error: unknown): string {
  return error instanceof DOMException && error.name === "QuotaExceededError"
    ? "Local storage is full. Free space on this device before recording again."
    : "Could not save the local recording. Check browser storage permissions and disk space.";
}

export async function startTake(
  stream: MediaStream,
  name: string,
  kind: LocalTake["kind"],
  onError: (message: string) => void,
): Promise<{ pause: () => void; resume: () => void; stop: () => Promise<LocalTake> }> {
  if (!globalThis.isSecureContext || typeof MediaRecorder === "undefined" || !crypto.randomUUID) {
    throw new Error("Use a current browser over HTTPS to record locally.");
  }
  if (!stream.active) throw new Error("Choose a working microphone, camera or screen first.");

  const video = stream.getVideoTracks().length > 0;
  const formats = video
    ? ["video/webm;codecs=vp8,opus", "video/webm", "video/mp4"]
    : ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
  const mimeType = formats.find((format) => MediaRecorder.isTypeSupported(format));
  const recorder = new MediaRecorder(stream, { mimeType });
  const take: LocalTake = {
    id: crypto.randomUUID(),
    created: Date.now(),
    name,
    kind,
    mime: recorder.mimeType,
    bytes: 0,
    complete: false,
  };
  const db = await openStore();
  try {
    await transact(db, "readwrite", (takes) => {
      takes.add(take);
      return () => undefined;
    });
  } catch (error) {
    db.close();
    throw new Error(diskMessage(error));
  }

  let failed = false;
  let diskFailed = false;
  let sequence = 0;
  let pending = Promise.resolve();
  const fail = (message: string) => {
    if (failed) return;
    failed = true;
    if (recorder.state !== "inactive") recorder.stop();
    onError(message);
  };

  // Commit each blob and its updated byte count together. A crashed tab leaves
  // a contiguous prefix with complete=false, available after reopening the app.
  async function commit(data?: Blob) {
    const next = { ...take };
    if (data) {
      next.bytes += data.size;
      next.mime = data.type || recorder.mimeType || next.mime;
    } else {
      next.complete = true;
    }
    await transact(db, "readwrite", (takes, chunks) => {
      const check = takes.getKey(take.id);
      check.onsuccess = () => {
        // Never resurrect a recording explicitly deleted in another tab.
        if (!check.result) return takes.transaction.abort();
        if (data) chunks.add(data, [take.id, sequence++]);
        takes.put(next);
      };
      return () => undefined;
    });
    Object.assign(take, next);
  }

  recorder.ondataavailable = ({ data }) => {
    if (!data.size) return;
    pending = pending.then(async () => {
      if (diskFailed) return;
      try {
        await commit(data);
      } catch (error) {
        diskFailed = true;
        fail(diskMessage(error));
      }
    });
  };
  recorder.onerror = () => fail("Recording was interrupted. Check this device for a partial file.");
  const finished = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  }).then(async () => {
    try {
      await pending;
      if (!take.bytes) fail("No media was saved. Check your device before recording again.");
      if (!failed) await commit();
    } catch (error) {
      fail(diskMessage(error));
    } finally {
      db.close();
      active.delete(take.id);
    }
  });

  try {
    recorder.start(1000);
    active.add(take.id);
  } catch (error) {
    db.close();
    await deleteTake(take.id);
    throw error;
  }
  const unlocked = navigator.locks?.request(lockName(take.id), () => finished).catch(() => undefined);
  return {
    pause() {
      if (recorder.state === "recording") recorder.pause();
    },
    resume() {
      if (recorder.state === "paused") recorder.resume();
    },
    async stop() {
      if (recorder.state !== "inactive") recorder.stop();
      await finished;
      await unlocked;
      if (!take.bytes) throw new Error("No media was saved for this take.");
      return { ...take };
    },
  };
}
