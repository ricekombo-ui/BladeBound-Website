"use client";

import { useEffect, useState } from "react";
import { FolderOpen, Plus } from "lucide-react";
import {
  CatalogError,
  createSpace,
  filedTakeIds,
  flushPending,
  listSpaces,
  type Space,
  type Visibility,
} from "@/lib/studio/catalog";
import { listTakes, type LocalTake } from "@/lib/studio/capture";
import Files from "./Files";
import Unfiled from "./Unfiled";
import css from "./Spaces.module.css";

const message = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

export function LocalFilesButton() {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  return (
    <>
      <button className={css.button} onClick={() => setOpen(!open)}>
        <FolderOpen size={16} /> Recordings on this computer
      </button>
      {note && <p className={css.alert}>{note}</p>}
      {open && (
        <div className={css.files}>
          <Files ticket="" host={false} maxBytes={50_000_000} busy={false} notify={setNote} />
        </div>
      )}
    </>
  );
}

export default function Home() {
  const [spaces, setSpaces] = useState<Space[] | null>(null);
  const [unfiled, setUnfiled] = useState<LocalTake[] | null>(null);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [visibility, setVisibility] = useState<Visibility>("private");
  const [busy, setBusy] = useState(false);
  const [reload, again] = useState(0);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        await flushPending();
        const [all, local, filed] = await Promise.all([
          listSpaces(),
          listTakes().catch(() => [] as LocalTake[]),
          filedTakeIds(),
        ]);
        if (!live) return;
        setSpaces(all);
        setUnfiled(local.filter((t) => !filed.has(t.id)));
      } catch (e) {
        if (!live) return;
        setError(
          e instanceof CatalogError && e.code === "missing-db"
            ? "Studio database not set up yet. Run the setup step in STUDIO-SETUP.md."
            : message(e),
        );
      }
    })();
    return () => {
      live = false;
    };
  }, [reload]);

  async function create() {
    if (!name.trim()) return;
    setBusy(true);
    try {
      const made = await createSpace(name, visibility);
      setSpaces((old) => [...(old ?? []), made]);
      setName("");
      setCreating(false);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  const tiles = (list: Space[], empty: string) =>
    list.length ? (
      <div className={css.grid}>
        {list.map((s) => (
          <a key={s.id} className={css.tile} href={"/studio?space=" + s.id}>
            <strong>{s.name}</strong>
            <span className={css.badge}>{s.visibility === "shared" ? "Shared" : "Private"}</span>
          </a>
        ))}
      </div>
    ) : (
      <p className={css.muted}>{empty}</p>
    );

  return (
    <>
      <section className={css.card}>
        <div className={css.spread}>
          <h1>Your studios</h1>
          <button className={css.primary} onClick={() => setCreating(!creating)} disabled={!spaces}>
            <Plus size={16} /> New studio
          </button>
        </div>
        {error && <p className={css.alert} role="alert">{error}</p>}
        {creating && (
          <div className={css.row}>
            <input
              className={css.input}
              placeholder="Studio name"
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && create()}
            />
            <label className={css.row}>
              Who can see it
              <select
                className={css.select}
                value={visibility}
                onChange={(e) => setVisibility(e.target.value as Visibility)}
              >
                <option value="private">Private · only you</option>
                <option value="shared">Shared · all AMC members</option>
              </select>
            </label>
            <button className={css.primary} onClick={create} disabled={busy || !name.trim()}>
              Create studio
            </button>
          </div>
        )}
        {spaces && (
          <>
            <h2>My studios</h2>
            {tiles(spaces.filter((s) => s.mine), "No studios yet. Create one for each show.")}
            <h2>Shared studios</h2>
            {tiles(spaces.filter((s) => !s.mine), "Nothing shared with the team yet.")}
          </>
        )}
        {!spaces && !error && <p className={css.muted}>Loading your studios…</p>}
      </section>
      <section className={css.card}>
        <h2>Unfiled on this computer</h2>
        {unfiled && spaces && (
          <Unfiled takes={unfiled} spaces={spaces} moved={() => again((n) => n + 1)} />
        )}
        <LocalFilesButton />
      </section>
    </>
  );
}
