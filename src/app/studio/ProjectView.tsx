"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Circle } from "lucide-react";
import {
  deleteProject,
  flushPending,
  getProject,
  listRecordings,
  updateProject,
  type Project,
  type Recording,
  type Space,
  type Status,
} from "@/lib/studio/catalog";
import { listTakes, type LocalTake } from "@/lib/studio/capture";
import { deviceId } from "@/lib/studio/device";
import { LocalFile } from "./Files";
import { describe, size } from "./Unfiled";
import css from "./Spaces.module.css";

type Editable = Pick<Project, "title" | "record_date" | "status" | "script" | "notes">;
const message = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

const backupKey = (id: string) => "tw-autosave:" + id;

// An edit that couldn't be sent before the page went away, if it's newer than the
// project as stored. Removes stale backups.
export function takeBackup(project: Project): Partial<Editable> | null {
  try {
    const raw = localStorage.getItem(backupKey(project.id));
    if (!raw) return null;
    const { patch, at } = JSON.parse(raw) as { patch: Partial<Editable>; at: number };
    if (at > Date.parse(project.updated_at) && patch && Object.keys(patch).length) return patch;
    localStorage.removeItem(backupKey(project.id));
  } catch {}
  return null;
}

// Debounced autosave of project fields. Saves go one at a time, so an older slow
// save can never land after a newer one. Whatever hasn't been confirmed is copied
// to localStorage when the page is hidden or closed (a network request may not
// survive the close) and replayed by takeBackup() on the next visit.
export function useAutosave(id: string | undefined, delay = 800) {
  const pending = useRef<Partial<Editable>>({});
  const sending = useRef<Partial<Editable>>({});
  const chain = useRef<Promise<void>>(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [state, setState] = useState<"" | "Saving…" | "Saved" | "Not saved. Check your connection.">("");
  const send = useCallback(async () => {
    if (!id || !Object.keys(pending.current).length) return;
    const patch = pending.current;
    pending.current = {};
    sending.current = patch;
    setState("Saving…");
    try {
      await updateProject(id, patch);
      sending.current = {};
      if (!Object.keys(pending.current).length) {
        localStorage.removeItem(backupKey(id));
        setState("Saved");
      }
    } catch {
      sending.current = {};
      // Newer edits typed meanwhile win over the failed ones.
      pending.current = { ...patch, ...pending.current };
      setState("Not saved. Check your connection.");
    }
  }, [id]);
  const flush = useCallback(() => (chain.current = chain.current.then(send, send)), [send]);
  const latest = useRef({ flush, id });
  useEffect(() => {
    latest.current = { flush, id };
  }, [flush, id]);
  useEffect(() => {
    const out = () => {
      const { id, flush } = latest.current;
      const unsaved = { ...sending.current, ...pending.current };
      if (id && Object.keys(unsaved).length)
        localStorage.setItem(backupKey(id), JSON.stringify({ patch: unsaved, at: Date.now() }));
      void flush();
    };
    window.addEventListener("pagehide", out);
    document.addEventListener("visibilitychange", out);
    return () => {
      window.removeEventListener("pagehide", out);
      document.removeEventListener("visibilitychange", out);
      out();
    };
  }, []);
  const save = useCallback(
    (patch: Partial<Editable>) => {
      pending.current = { ...pending.current, ...patch };
      setState("Saving…");
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void latest.current.flush(), delay);
    },
    [delay],
  );
  return { save, state, flush };
}

export default function ProjectView({
  id,
  onRecord,
}: {
  id: string;
  onRecord?: (project: Project, space: Space) => void;
}) {
  const [project, setProject] = useState<Project | null>(null);
  const [space, setSpace] = useState<Space | null>(null);
  const [recordings, setRecordings] = useState<Recording[]>([]);
  const [local, setLocal] = useState<Map<string, LocalTake>>(new Map());
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const { save, state, flush } = useAutosave(project?.id);
  const here = typeof window === "undefined" ? "" : deviceId();

  useEffect(() => {
    (async () => {
      try {
        const { project, space } = await getProject(id);
        // Retry filings queued while the database was unreachable (e.g. during the take).
        await flushPending().catch(() => {});
        const [rows, takes] = await Promise.all([listRecordings(id), listTakes().catch(() => [])]);
        setProject(project);
        setSpace(space);
        setRecordings(rows);
        setLocal(new Map(takes.map((t) => [t.id, t])));
      } catch (e) {
        setError(message(e));
      }
    })();
  }, [id]);

  function edit(patch: Partial<Editable>) {
    setProject((p) => (p ? { ...p, ...patch } : p));
    save(patch);
  }
  // Replay an edit left unsent when the page last closed.
  const projectId = project?.id;
  useEffect(() => {
    if (!project) return;
    const restored = takeBackup(project);
    if (!restored) return;
    setProject((p) => (p ? { ...p, ...restored } : p));
    save(restored);
    // Only once per loaded project.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);
  async function remove() {
    if (!project || !confirm(`Delete the project "${project.title}"? Recordings stay on each computer.`)) return;
    try {
      await deleteProject(project.id);
      location.href = "/studio?space=" + project.space_id;
    } catch (e) {
      setError(message(e));
    }
  }

  if (!project || !space)
    return (
      <section className={css.card}>
        {error ? <p className={css.alert} role="alert">{error}</p> : <p className={css.muted}>Loading…</p>}
      </section>
    );
  return (
    <>
      <section className={css.card}>
        <div className={css.spread}>
          <div>
            <span className={css.badge}>{space.name}</span>
            <h1>{project.title}</h1>
          </div>
          <div className={css.row}>
            {onRecord && (
              <button
                className={css.primary}
                onClick={async () => {
                  await flush();
                  onRecord(project, space);
                }}
              >
                <Circle size={14} fill="currentColor" /> Record
              </button>
            )}
            <button
              className={css.button}
              onClick={() => {
                const title = prompt("Rename project", project.title)?.trim();
                if (title && title.length <= 120) edit({ title });
              }}
            >
              Rename
            </button>
            {space.mine && (
              <button className={css.button} onClick={remove}>
                Delete project
              </button>
            )}
          </div>
        </div>
        {error && <p className={css.alert} role="alert">{error}</p>}
        <div className={css.fields}>
          <label className={css.field}>
            Status
            <select
              className={css.select}
              value={project.status}
              onChange={(e) => edit({ status: e.target.value as Status })}
            >
              <option value="planned">Planned</option>
              <option value="recorded">Recorded</option>
              <option value="edited">Edited</option>
            </select>
          </label>
          <label className={css.field}>
            Recording date
            <input
              type="date"
              className={css.input}
              value={project.record_date ?? ""}
              onChange={(e) => edit({ record_date: e.target.value || null })}
            />
          </label>
        </div>
        <label className={css.field}>
          Script
          <textarea
            className={css.area}
            maxLength={200000}
            value={project.script}
            placeholder="Paste or write the script. It loads into the teleprompter when you record."
            onChange={(e) => edit({ script: e.target.value })}
          />
        </label>
        <label className={css.field}>
          Edit notes
          <textarea
            className={css.area}
            maxLength={200000}
            value={project.notes}
            placeholder="Notes for the edit: cuts, timestamps, music, things to fix."
            onChange={(e) => edit({ notes: e.target.value })}
          />
        </label>
        <p className={css.muted} aria-live="polite">
          {state}
        </p>
      </section>
      <section className={css.card}>
        <h2>Recordings</h2>
        {note && <p className={css.alert}>{note}</p>}
        {recordings.length ? (
          <div className={css.list}>
            {recordings.map((r) => {
              const take = r.device_id === here ? local.get(r.take_id) : undefined;
              return take ? (
                <LocalFile
                  key={r.id}
                  take={take}
                  original=""
                  status={null}
                  ticket=""
                  busy={false}
                  maxBytes={0}
                  notify={setNote}
                  removed={() => setRecordings((old) => old.filter((x) => x.id !== r.id))}
                  added={() => setNote("Styled copy saved under Unfiled on the home screen.")}
                />
              ) : (
                <div key={r.id} className={css.item}>
                  <span>
                    {describe({ kind: r.kind, style: r.style ?? undefined, from: r.person, name: r.person })} ·{" "}
                    {size(r.bytes)} · {new Date(r.recorded_at).toLocaleString()}
                  </span>
                  <span className={css.muted}>
                    {r.device_id === here ? "Removed from this computer" : "On " + r.device_label}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <p className={css.muted}>No recordings yet.</p>
        )}
      </section>
    </>
  );
}
