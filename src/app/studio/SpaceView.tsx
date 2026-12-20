"use client";

import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import {
  createProject,
  deleteSpace,
  getSpace,
  listProjects,
  updateSpace,
  type Project,
  type Space,
} from "@/lib/studio/catalog";
import css from "./Spaces.module.css";

const statusLabel = { planned: "Planned", recorded: "Recorded", edited: "Edited" };
const message = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

export default function SpaceView({ id }: { id: string }) {
  const [space, setSpace] = useState<Space | null>(null);
  const [projects, setProjects] = useState<(Project & { recordings: number })[]>([]);
  const [error, setError] = useState("");
  const [title, setTitle] = useState("");

  useEffect(() => {
    Promise.all([getSpace(id), listProjects(id)])
      .then(([s, p]) => {
        setSpace(s);
        setProjects(p);
      })
      .catch((e) => setError(message(e)));
  }, [id]);

  async function add() {
    if (!title.trim()) return;
    try {
      const made = await createProject(id, title);
      setProjects((old) => [{ ...made, recordings: 0 }, ...old]);
      setTitle("");
    } catch (e) {
      setError(message(e));
    }
  }
  async function change(patch: Partial<Pick<Space, "name" | "visibility">>) {
    try {
      await updateSpace(id, patch);
      setSpace((s) => (s ? { ...s, ...patch } : s));
    } catch (e) {
      setError(message(e));
    }
  }
  async function remove() {
    if (!space || !confirm(`Delete the studio "${space.name}" and all its projects? Recordings stay on each computer.`))
      return;
    try {
      await deleteSpace(id);
      location.href = "/studio";
    } catch (e) {
      setError(message(e));
    }
  }

  if (!space)
    return (
      <section className={css.card}>
        {error ? <p className={css.alert} role="alert">{error}</p> : <p className={css.muted}>Loading…</p>}
      </section>
    );
  return (
    <section className={css.card}>
      <div className={css.spread}>
        <div>
          <h1>{space.name}</h1>
          <span className={css.badge}>{space.visibility === "shared" ? "Shared with all AMC members" : "Private · only you"}</span>
        </div>
        {space.mine && (
          <div className={css.row}>
            <button
              className={css.button}
              onClick={() => change({ visibility: space.visibility === "shared" ? "private" : "shared" })}
            >
              {space.visibility === "shared" ? "Make private" : "Make shared"}
            </button>
            <button
              className={css.button}
              onClick={() => {
                const name = prompt("Rename studio", space.name)?.trim();
                if (name && name.length <= 80) void change({ name });
              }}
            >
              Rename
            </button>
            <button className={css.button} onClick={remove}>
              Delete studio
            </button>
          </div>
        )}
      </div>
      {error && <p className={css.alert} role="alert">{error}</p>}
      <div className={css.row}>
        <input
          className={css.input}
          placeholder="Episode title"
          maxLength={120}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && add()}
        />
        <button className={css.primary} onClick={add} disabled={!title.trim()}>
          <Plus size={16} /> Add project
        </button>
      </div>
      <div className={css.list}>
        {projects.length ? (
          projects.map((p) => (
            <a key={p.id} className={css.item} href={"/studio?project=" + p.id}>
              <strong>{p.title}</strong>
              <span className={css.muted}>
                {statusLabel[p.status]}
                {p.record_date ? " · " + p.record_date : ""} · {p.recordings} recording{p.recordings === 1 ? "" : "s"}
              </span>
            </a>
          ))
        ) : (
          <p className={css.muted}>No projects yet. Add one per episode.</p>
        )}
      </div>
    </section>
  );
}
