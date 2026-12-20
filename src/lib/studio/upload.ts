import { readTake, type LocalTake } from "./capture";

type Destination = { bucket: string; path: string; endpoint: string; token: string };
export type RemoteFile = { name: string; url: string };

export function filename(take: LocalTake) {
  const stem = take.name.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 60);
  const ext = take.mime.includes("wav") ? "wav" : take.mime.includes("mp4") ? "mp4" : "webm";
  const kind = take.style ? `${take.kind}-${take.style.replace(/[^a-zA-Z0-9]+/g, "")}` : take.kind;
  return `${stem}_${kind}_${take.id}.${ext}`;
}

async function request<T>(body: object, signal: AbortSignal, allowMissing = false): Promise<T> {
  const response = await fetch("/api/studio", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
    cache: "no-store",
  });
  const data = await response.json();
  if (!response.ok && !(allowMissing && response.status === 409)) {
    throw new Error(data.error || "Unable to reach private storage.");
  }
  return data;
}

export function library(ticket: string, signal: AbortSignal) {
  return request<{ items: RemoteFile[] }>({ action: "library", ticket }, signal);
}

// Each attempt uses the original session's signed ticket. Do not fall back to
// another room's current access if a local take has no ticket or it expired.
export async function uploadTake(
  take: LocalTake,
  ticket: string,
  retry: boolean,
  signal: AbortSignal,
  progress: (percent: number) => void,
) {
  if (!ticket || localStorage.getItem("tw-ticket:" + take.id) !== ticket) {
    throw new Error("No matching upload access for this take.");
  }
  const file = { file: filename(take), size: take.bytes, ticket };
  const verify = () => request<{ verified?: boolean }>({ ...file, action: "verify" }, signal, true);
  // An interrupted tab may have closed just after the final chunk arrived.
  if (retry && (await verify()).verified) return;

  const [{ Upload }, blob] = await Promise.all([import("tus-js-client"), readTake(take.id)]);
  if (blob.size !== take.bytes) throw new Error("Local file changed. Refresh before uploading.");
  const { bucket, path, endpoint, token } = await request<Destination>(
    { ...file, action: "upload" },
    signal,
  );
  await new Promise<void>((resolve, reject) => {
    const transfer = new Upload(blob, {
      endpoint,
      headers: { "x-signature": token },
      chunkSize: 6 * 1024 * 1024,
      retryDelays: [0, 1000, 3000, 5000],
      fingerprint: async () => `takewell:${bucket}:${path}:${blob.size}`,
      removeFingerprintOnSuccess: true,
      uploadDataDuringCreation: true,
      metadata: { bucketName: bucket, objectName: path, contentType: blob.type.split(";")[0] },
      onBeforeRequest(req) {
        signal.throwIfAborted();
        if (new URL(req.getURL()).origin !== new URL(endpoint).origin) {
          throw new Error("Unexpected upload destination.");
        }
      },
      onProgress: (sent, size) => progress(Math.floor((100 * sent) / size)),
      onSuccess: () => resolve(),
      // Tus exceptions can include upload credentials. Never show the raw message.
      onError: () =>
        reject(new Error("Transfer interrupted. Resume when connected or download a copy.")),
    });
    function pause() {
      void transfer.abort(false).catch(() => {});
      reject(signal.reason);
    }
    if (signal.aborted) return pause();
    signal.addEventListener("abort", pause, { once: true });
    transfer
      .findPreviousUploads()
      .then((previous) => {
        signal.throwIfAborted();
        const saved = previous.find(
          (entry) =>
            entry.size === blob.size &&
            entry.metadata?.objectName === path &&
            entry.metadata?.bucketName === bucket &&
            !entry.parallelUploadUrls &&
            entry.uploadUrl?.startsWith(endpoint + "/"),
        );
        if (saved) transfer.resumeFromPreviousUpload(saved);
        transfer.start();
      })
      .catch(reject);
  });
  if (!(await verify()).verified) {
    throw new Error("Remote size unconfirmed. Keep the original and retry verification.");
  }
}
