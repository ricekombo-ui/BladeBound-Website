"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Circle } from "lucide-react";
import {
  deleteProject,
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

// Debounced autosave of project fields; flushed when the tab is hidden or closed.
export function useAutosave(id: string | undefined, delay = 800) {
  const pending = useRef<Partial<Editable>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [state, setState] = useState<"" | "Saving…" | "Saved" | "Not saved. Check your connection.">("");
  const flush = useCallback(async () => {
    if (!id || !Object.keys(pending.current).length) return;
    const patch = pending.current;
    pending.current = {};
    setState("Saving…");
    try {
      await updateProject(id, patch);
      setState("Saved");
    } catch {
      pending.current = { ...patch, ...pending.current };
      setState("Not saved. Check your connection.");
    }
  }, [id]);
  const latest = useRef(flush);
  useEffect(() => {
    latest.current = flush;
  }, [flush]);
  useEffect(() => {
    const out = () => void latest.current();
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
      timer.current = setTimeout(() => void latest.current(), delay);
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
