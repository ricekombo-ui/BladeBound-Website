"use client";

import { useEffect, useRef, useState } from "react";
import { decodeJwt } from "jose";
import { Check, CloudUpload, Download, FileAudio, HardDrive, Pause, Play, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import { deleteTake, listTakes, readTake, type LocalTake } from "@/lib/studio/capture";
import { filename, library, uploadTake, type RemoteFile } from "@/lib/studio/upload";
import { supportsStyling } from "@/lib/studio/styles";
import StylePanel from "./StylePanel";
import css from "./Files.module.css";

type Props = {
  ticket: string;
  host: boolean;
  maxBytes: number;
  busy: boolean;
  notify: (s: string) => void;
};
type Entry = { take: LocalTake; original: string; status: string | null };
const labels = {
  audio: "Microphone",
  camera: "Camera",
  screen: "Screen",
  enhanced: "Enhanced voice",
  styled: "Styled voice",
};
const label = (take: LocalTake) => labels[take.kind] + (take.style ? " · " + take.style : "");

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const message = (error: unknown) =>
  error instanceof Error ? error.message : "Check your connection and try again.";
const size = (bytes: number) =>
  bytes < 1e6 ? Math.ceil(bytes / 1000) + " KB" : +(bytes / 1e6).toFixed(1) + " MB";

// The browser only uses claims to label files. The API checks signatures and
// access on every request. A rejoining guest can still use their old file ticket.
function claims(ticket: string) {
  try {
    return decodeJwt(ticket);
  } catch {
    return null;
  }
}

function LocalFile({
  take,
  original,
  status,
  ticket,
  busy,
  maxBytes,
  notify,
  removed,
  added,
}: Entry & Omit<Props, "host"> & { removed: () => void; added: (take: LocalTake) => void }) {
  const [styling, setStyling] = useState(false);
  const styleable =
    take.complete && take.kind !== "styled" && take.mime.includes("webm") && supportsStyling();
  const [preview, setPreview] = useState("");
  const [error, setError] = useState("");
  const [sent, setSent] = useState(status);
  const [percent, setPercent] = useState<number | null>(null);
  const controller = useRef<AbortController | null>(null);
  const object = useRef("");
  const mounted = useRef(false);
  const transferring = percent !== null;
  const verified = sent === "verified";
  const owner = claims(original);
  const different =
    ticket && ticket !== original && (!owner?.room || claims(ticket)?.room !== owner.room);
  const blocked = take.kind === "styled"
    ? "Styled copy. Download it, or style the original again."
    : !take.complete
    ? "Interrupted take. Download what was saved."
    : !original
      ? "Local file only."
      : different
        ? "From another room. Reopen Files outside this room to upload."
        : owner?.exp && owner.exp * 1000 < Date.now()
          ? "Upload access expired. Download this file."
          : maxBytes > 0 && take.bytes > maxBytes
            ? `Over the ${size(maxBytes)} upload limit. Download this file.`
            : "";

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
      URL.revokeObjectURL(object.current);
    };
  }, []);

  function pause() {
    controller.current?.abort();
    controller.current = null;
    setPercent(null);
  }

  async function upload() {
    if (busy || blocked || controller.current) return;
    const job = new AbortController();
    controller.current = job;
    setPercent(0);
    setError("");
    try {
      localStorage.setItem("tw-upload:" + take.id, "pending");
      setSent("pending");
      await uploadTake(take, original, !!sent, job.signal, (value) => {
        if (!job.signal.aborted) setPercent(value);
      });
      if (job.signal.aborted) return;
      localStorage.setItem("tw-upload:" + take.id, "verified");
      setSent("verified");
      notify(label(take) + " uploaded. File size verified.");
    } catch (err) {
      if (!job.signal.aborted) setError(message(err));
    } finally {
      if (job === controller.current && mounted.current) {
        controller.current = null;
        setPercent(null);
      }
    }
  }

  async function openFile(download: boolean) {
    if (!download && preview) {
      URL.revokeObjectURL(object.current);
      object.current = "";
      setPreview("");
      return;
    }
    try {
      const blob = await readTake(take.id);
      if (!mounted.current) return;
      const url = URL.createObjectURL(blob);
      if (download) {
        URL.revokeObjectURL(url);
        save(blob, filename(take));
      } else {
        URL.revokeObjectURL(object.current);
        object.current = url;
        setPreview(url);
      }
    } catch (err) {
      setError(message(err));
    }
  }

  async function remove() {
    const warning = verified
      ? "The uploaded copy will remain."
      : "There is no verified upload. Download a copy first.";
    if (
      !window.confirm(
        `Permanently delete ${label(take)} for ${take.name} from this browser? ${warning}`,
      )
    )
      return;
    try {
      await deleteTake(take.id);
      removed();
      localStorage.removeItem("tw-ticket:" + take.id);
      localStorage.removeItem("tw-upload:" + take.id);
    } catch (err) {
      notify(message(err));
    }
  }

  return (
    <article className={css.row}>
      <div className={css.line}>
        <strong>{label(take)}</strong>
        <span>{size(take.bytes)}</span>
      </div>
      <p>
        {take.name} · {new Date(take.created).toLocaleString()}
      </p>
      {preview &&
        (take.mime.startsWith("video/") ? (
          <video src={preview} controls playsInline />
        ) : (
          <audio src={preview} controls />
        ))}
      <div className={css.actions}>
        <button onClick={() => openFile(false)}>
          <Play size={14} />
          {preview ? "Close" : "Preview"}
        </button>
        <button onClick={() => openFile(true)}>
          <Download size={14} />
          Download
        </button>
        {styleable && (
          <button onClick={() => setStyling(!styling)} disabled={busy}>
            <Sparkles size={14} />
            Style
          </button>
        )}
        <button
          onClick={remove}
          disabled={busy || transferring}
          aria-label={`Delete local ${label(take)} recording`}
          title="Delete local copy"
        >
          <Trash2 size={15} />
        </button>
      </div>
      {verified ? (
        <strong className={css.done}>
          <Check size={16} />
          Uploaded · size verified
        </strong>
      ) : blocked ? (
        <p>{blocked}</p>
      ) : transferring ? (
        <div className={css.line}>
          <progress max="100" value={percent} aria-label="Upload progress" />
          {percent === 100 ? "Verifying…" : percent + "%"}
          <button onClick={pause}>
            <Pause size={14} />
            Pause
          </button>
        </div>
      ) : (
        <button className={css.send} onClick={upload} disabled={busy}>
          <CloudUpload size={15} />
          {sent ? "Resume upload" : "Upload"}
          {!ticket && owner?.room ? " to original room " + String(owner.room).slice(0, 6) : ""}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      {styling && (
        <StylePanel
          name={take.name}
          source={() => readTake(take.id)}
          close={() => setStyling(false)}
          done={(made) => {
            setStyling(false);
            added(made);
            notify("Styled copy saved. It is listed under On this device.");
          }}
        />
      )}
    </article>
  );
}

function Library({ ticket }: { ticket: string }) {
  const [items, setItems] = useState<RemoteFile[] | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => job.current?.abort(), []);

  async function load() {
    const task = new AbortController();
    job.current = task;
    setLoading(true);
    setError("");
    try {
      const result = await library(ticket, task.signal);
      setItems(result.items);
    } catch (err) {
      if (!task.signal.aborted) setError(message(err));
    } finally {
      setLoading(false);
    }
  }

  async function all() {
    if (!items?.length) return;
    // One click per file; the browser may ask once to allow several downloads.
    for (const item of items) {
      const link = document.createElement("a");
      link.href = item.url;
      link.download = item.name || "";
      link.rel = "noreferrer";
      link.click();
      await pause(700);
    }
  }

  return (
    <section>
      <div className={css.line}>
        <strong>Room uploads</strong>
        <button disabled={loading} onClick={load}>
          <RefreshCw size={14} />
          {loading ? "Loading…" : "Refresh"}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      <p>
        {!items
          ? "Refresh to see files uploaded by everyone in this room."
          : !items.length
            ? "No uploaded files yet."
            : "Each person's tracks are separate files (stems), named by person. Refresh after five minutes for fresh download links."}
      </p>
      {!!items?.length && (
        <button className={css.send} onClick={all}>
          <Download size={15} /> Download all stems ({items.length})
        </button>
      )}
      {items?.map((item) => (
        <a key={item.name} href={item.url} download rel="noreferrer">
          <Download size={15} />
          {item.name}
        </a>
      ))}
    </section>
  );
}

function SavedRooms({ entries }: { entries: Entry[] }) {
  const [selected, choose] = useState("");
  const rooms = new Map<string, Entry>();
  for (const entry of entries) {
    const owner = claims(entry.original);
    if (owner?.sub === "host" && typeof owner.room === "string" && !rooms.has(owner.room)) {
      rooms.set(owner.room, entry);
    }
  }
  if (!rooms.size) return null;
  const current = rooms.get(selected);
  return (
    <>
      <label>
        Previous room
        <select value={selected} onChange={(event) => choose(event.target.value)}>
          <option value="">Choose a room to review uploads</option>
          {Array.from(rooms, ([room, entry]) => (
            <option key={room} value={room}>
              {new Date(entry.take.created).toLocaleString()} · {room.slice(0, 6)}
            </option>
          ))}
        </select>
      </label>
      {current && <Library key={selected} ticket={current.original} />}
    </>
  );
}

export default function Files({ ticket, host, maxBytes, busy, notify }: Props) {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [error, setError] = useState("");
  const [picked, pick] = useState<File | null>(null);
  const added = (take: LocalTake) =>
    setEntries((old) => [{ take, original: "", status: null }, ...(old ?? [])]);
  async function downloadAll() {
    for (const { take } of entries ?? []) {
      try {
        save(await readTake(take.id), filename(take));
      } catch (err) {
        notify(message(err));
      }
      await pause(700);
    }
  }
  useEffect(() => {
    let current = true;
    listTakes()
      .then((takes) => {
        if (!current) return;
        setEntries(
          takes.map((take) => {
            try {
              return {
                take,
                original: localStorage.getItem("tw-ticket:" + take.id) || "",
                status: localStorage.getItem("tw-upload:" + take.id),
              };
            } catch {
              return { take, original: "", status: null };
            }
          }),
        );
        setError("");
      })
      .catch((err) => {
        if (current) setError(message(err));
      });
    return () => {
      current = false;
    };
  }, [busy, ticket]);

  return (
    <div className={css.files}>
      {host && ticket && <Library key={ticket} ticket={ticket} />}
      {host && !ticket && entries && <SavedRooms entries={entries} />}
      <section>
        <strong>
          <HardDrive size={16} />
          On this device
        </strong>
        <p>
          {busy
            ? "Finish recording before uploading."
            : "Download a backup before clearing site data. Closing Files pauses uploads."}
        </p>
        {!!entries?.length && (
          <button onClick={downloadAll} disabled={busy}>
            <Download size={14} /> Download all ({entries.length})
          </button>
        )}
        {error && <p role="alert">{error}</p>}
        {!error && !entries?.length && (
          <p>{entries ? "No files saved yet." : "Checking this browser…"}</p>
        )}
        {/* A session change or new recording must abort every transfer. */}
        <div key={ticket + (busy ? "-busy" : "-idle")}>
          {entries?.map((entry) => (
            <LocalFile
              key={entry.take.id}
              {...entry}
              ticket={ticket}
              busy={busy}
              maxBytes={maxBytes}
              notify={notify}
              removed={() => setEntries((old) => old?.filter((e) => e.take.id !== entry.take.id) ?? [])}
              added={added}
            />
          ))}
        </div>
      </section>
      {supportsStyling() && (
        <section>
          <strong>
            <FileAudio size={16} />
            Style a file from this computer
          </strong>
          <p>Pick a WebM recording (for example a guest&apos;s downloaded stem) to make a styled voice copy.</p>
          <input
            type="file"
            accept=".webm,audio/webm,video/webm"
            disabled={busy}
            onChange={(e) => {
              pick(e.target.files?.[0] ?? null);
              // Allow choosing the same file again for another style.
              e.target.value = "";
            }}
          />
          {picked && (
            <StylePanel
              key={picked.name + picked.size}
              name={picked.name.replace(/\.[^.]+$/, "").slice(0, 60)}
              source={async () => picked}
              close={() => pick(null)}
              done={(made) => {
                pick(null);
                added(made);
                notify("Styled copy saved. It is listed under On this device.");
              }}
            />
          )}
        </section>
      )}
    </div>
  );
}
