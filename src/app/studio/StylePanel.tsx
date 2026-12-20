"use client";

import { useEffect, useRef, useState } from "react";
import { Sparkles, X } from "lucide-react";
import type { LocalTake } from "@/lib/studio/capture";
import { presets, styleCopy, type Style } from "@/lib/studio/styles";
import css from "./Files.module.css";

const bands: { key: "low" | "mud" | "presence" | "air"; label: string; hint: string }[] = [
  { key: "low", label: "Warmth", hint: "120 Hz" },
  { key: "mud", label: "Boxiness", hint: "350 Hz" },
  { key: "presence", label: "Clarity", hint: "3 kHz" },
  { key: "air", label: "Air", hint: "10 kHz" },
];

export default function StylePanel({
  source,
  name,
  done,
  close,
}: {
  source: () => Promise<Blob>;
  name: string;
  done: (take: LocalTake) => void;
  close: () => void;
}) {
  const [style, setStyle] = useState<Style>(presets[1]);
  const [percent, setPercent] = useState<number | null>(null);
  const [error, setError] = useState("");
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => job.current?.abort(), []);
  const set = (change: Partial<Style>) => setStyle((old) => ({ ...old, ...change, label: "Manual" }));
  const working = percent !== null;

  async function run() {
    const task = new AbortController();
    job.current = task;
    setError("");
    setPercent(0);
    try {
      const blob = await source();
      const take = await styleCopy(blob, name, style, (f) => {
        const next = Math.floor(f * 100);
        setPercent((old) => (old === next ? old : next));
      }, task.signal);
      done(take);
    } catch (err) {
      if (!task.signal.aborted) setError(err instanceof Error ? err.message : "Could not style this file.");
    } finally {
      if (job.current === task) job.current = null;
      setPercent(null);
    }
  }

  return (
    <div className={css.style}>
      <div className={css.line}>
        <strong>
          <Sparkles size={15} /> Styled voice copy
        </strong>
        <button aria-label="Close styling" onClick={close} disabled={working}>
          <X size={14} />
        </button>
      </div>
      <p>Makes a new mono WAV file. The original stays untouched.</p>
      <div className={css.actions}>
        {presets.map((p) => (
          <button
            key={p.label}
            disabled={working}
            className={style.label === p.label ? css.chosen : ""}
            onClick={() => setStyle(p)}
          >
            {p.label}
          </button>
        ))}
        <button disabled className={style.label === "Manual" ? css.chosen : ""}>
          Manual
        </button>
      </div>
      <label>
        Noise removal
        <select
          disabled={working}
          value={style.noise}
          onChange={(e) => set({ noise: e.target.value as Style["noise"] })}
        >
          <option value="off">Off</option>
          <option value="light">Light</option>
          <option value="strong">Strong</option>
        </select>
      </label>
      <label>
        Volume leveling
        <select
          disabled={working}
          value={style.leveling}
          onChange={(e) => set({ leveling: e.target.value as Style["leveling"] })}
        >
          <option value="off">Off</option>
          <option value="gentle">Gentle</option>
          <option value="podcast">Podcast</option>
        </select>
      </label>
      {bands.map((b) => (
        <label key={b.key}>
          {b.label} · {b.hint} · {style[b.key] > 0 ? "+" : ""}
          {style[b.key]} dB
          <input
            type="range"
            min={-12}
            max={12}
            step={1}
            disabled={working}
            value={style[b.key]}
            onChange={(e) => set({ [b.key]: Number(e.target.value) })}
          />
        </label>
      ))}
      <label className={css.check}>
        <input
          type="checkbox"
          disabled={working}
          checked={style.deess}
          onChange={(e) => set({ deess: e.target.checked })}
        />
        Soften harsh S sounds
      </label>
      {working ? (
        <div className={css.line}>
          <progress max="100" value={percent} aria-label="Styling progress" />
          {percent}%
          <button onClick={() => job.current?.abort()}>Cancel</button>
        </div>
      ) : (
        <button className={css.send} onClick={run}>
          <Sparkles size={15} /> Make {style.label} copy
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
