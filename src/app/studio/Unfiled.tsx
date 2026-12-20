"use client";

import { useState } from "react";
import { fileTakes, listProjects, type Project, type Space } from "@/lib/studio/catalog";
import type { LocalTake } from "@/lib/studio/capture";
import css from "./Spaces.module.css";

const kinds: Record<LocalTake["kind"], string> = {
  audio: "Microphone",
  camera: "Camera",
  screen: "Screen",
  enhanced: "Enhanced voice",
  styled: "Styled voice",
};
export const describe = (t: Pick<LocalTake, "kind" | "style" | "from" | "name">) =>
  `${t.from || t.name || "Someone"} · ${kinds[t.kind]}${t.style ? " · " + t.style : ""}`;
export const size = (bytes: number) =>
  bytes < 1e6 ? Math.ceil(bytes / 1000) + " KB" : +(bytes / 1e6).toFixed(1) + " MB";

// Local takes that belong to no project, with a way to file them.
export default function Unfiled({ takes, spaces, moved }: { takes: LocalTake[]; spaces: Space[]; moved: () => void }) {
  const [picking, pick] = useState<string | null>(null);
  const [space, setSpace] = useState("");
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [project, setProject] = useState("");
  const [error, setError] = useState("");

  async function chooseSpace(id: string) {
    setSpace(id);
    setProject("");
    setProjects(null);
    if (id) setProjects(await listProjects(id).catch(() => []));
  }
  async function move(take: LocalTake) {
    try {
      const done = await fileTakes(project, [take]);
      if (!done) setError("Couldn't reach the studio database. It will be filed when you're back online.");
      pick(null);
      moved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't move it.");
    }
  }

  if (!takes.length) return <p className={css.muted}>Nothing unfiled on this computer.</p>;
  return (
    <div className={css.list}>
      {error && <p className={css.alert} role="alert">{error}</p>}
      {takes.map((t) => (
        <div key={t.id} className={css.item}>
          <span>
            {describe(t)} · {size(t.bytes)} · {new Date(t.created).toLocaleString()}
          </span>
          {picking === t.id ? (
            <span className={css.row}>
              <select
                aria-label="Studio"
                className={css.select}
                value={space}
                onChange={(e) => void chooseSpace(e.target.value)}
              >
                <option value="">Choose a studio</option>
                {spaces.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              {projects && (
                <select
                  aria-label="Project"
                  className={css.select}
                  value={project}
                  onChange={(e) => setProject(e.target.value)}
                >
                  <option value="">Choose a project</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              )}
              <button className={css.primary} disabled={!project} onClick={() => void move(t)}>
                Move
              </button>
              <button className={css.button} onClick={() => pick(null)}>
                Cancel
              </button>
            </span>
          ) : (
            <button className={css.button} onClick={() => pick(t.id)}>
              Move to project
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
