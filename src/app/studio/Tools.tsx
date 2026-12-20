"use client";
import { useEffect, useRef, useState } from "react";
import { Lock, Pencil, Play, Pause, RotateCcw, Plus, MonitorPlay } from "lucide-react";

export function Prompter({
  hidden,
  initial,
  onChange,
}: {
  hidden: boolean;
  // A project's script replaces the browser's saved one and edits go back to it.
  initial?: string;
  onChange?: (text: string) => void;
}) {
  const [script, setScript] = useState(
    () =>
      initial ??
      localStorage.getItem("tw-script") ??
      "Welcome to the show.\n\nStart with the story behind today’s episode. What made you want to tell it?\n\nIntroduce your guests and give each of them a chance to share their perspective.\n\nWhat surprised you most along the way?\n\nBefore we wrap up, what would you like listeners to take away?",
  );
  const [editing, edit] = useState(false);
  const [speed, pace] = useState(110);
  const [size, resize] = useState(29);
  const [running, play] = useState(false);
  const paper = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = paper.current;
    if (!el || !running || hidden) return;
    const words = script.trim().split(/\s+/).length;
    let position = el.scrollTop,
      last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      if (Math.abs(position - el.scrollTop) > 2) position = el.scrollTop;
      position +=
        ((el.scrollHeight - el.clientHeight) * speed * Math.min(120, now - last)) / (words * 60000);
      el.scrollTop = position;
      last = now;
      if (el.scrollTop >= el.scrollHeight - el.clientHeight - 1) play(false);
    }, 32);
    return () => clearInterval(timer);
  }, [running, script, speed, hidden]);
  return (
    <div className="prompt" hidden={hidden}>
      <div className="spread">
        <small>
          <Lock size={14} /> Private script
        </small>
        <button
          onClick={() => {
            play(false);
            edit(!editing);
          }}
        >
          <Pencil size={14} />
          {editing ? "Done" : "Edit"}
        </button>
      </div>
      {editing ? (
        <textarea
          aria-label="Script"
          value={script}
          onChange={(e) => {
            setScript(e.target.value);
            if (onChange) onChange(e.target.value);
            else localStorage.setItem("tw-script", e.target.value);
          }}
        />
      ) : (
        <div ref={paper} className="paper" tabIndex={0} style={{ fontSize: size }}>
          {script.split("\n\n").map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </div>
      )}
      <label>
        <span className="spread">
          Scroll speed <span>{speed} wpm</span>
        </span>
        <input type="range" min="40" max="220" value={speed} onChange={(e) => pace(+e.target.value)} />
      </label>
      <div className="row">
        <button aria-label="Restart script" onClick={() => paper.current?.scrollTo(0, 0)}>
          <RotateCcw size={17} />
        </button>
        <button
          disabled={editing || !script.trim()}
          className="primary grow"
          onClick={() => {
            const el = paper.current;
            if (el && el.scrollTop >= el.scrollHeight - el.clientHeight - 1) el.scrollTop = 0;
            play(!running);
          }}
        >
          {running ? <Pause size={17} /> : <Play size={17} />}
          {running ? "Pause" : "Start scrolling"}
        </button>
        <button aria-label="Smaller type" onClick={() => resize(Math.max(15, size - 2))}>
          A−
        </button>
        <button aria-label="Larger type" onClick={() => resize(Math.min(54, size + 2))}>
          A+
        </button>
      </div>
    </div>
  );
}

export function MediaBin({
  hidden,
  present,
  stop,
  sharing,
  warn,
}: {
  hidden: boolean;
  present: (s: MediaStream) => Promise<void>;
  stop: () => void;
  sharing: boolean;
  warn: (s: string) => void;
}) {
  const [items, setItems] = useState<{ file: File; url: string }[]>([]);
  const [index, pick] = useState(0);
  const urls = useRef<string[]>([]);
  const element = useRef<HTMLVideoElement>(null);
  const file = items[index];
  useEffect(() => {
    const paths = urls.current;
    return () => paths.forEach((url) => URL.revokeObjectURL(url));
  }, []);
  async function share() {
    try {
      if (file.file.type.startsWith("image/")) {
        const img = new Image();
        img.src = file.url;
        await img.decode();
        const canvas = document.createElement("canvas");
        canvas.width = 1280;
        canvas.height = 720;
        const ctx = canvas.getContext("2d")!;
        const scale = Math.min(1280 / img.width, 720 / img.height);
        const paint = () =>
          ctx.drawImage(
            img,
            (1280 - img.width * scale) / 2,
            (720 - img.height * scale) / 2,
            img.width * scale,
            img.height * scale,
          );
        paint();
        const stream = canvas.captureStream(2);
        const timer = setInterval(() => (stream.active ? paint() : clearInterval(timer)), 500);
        await present(stream);
      } else {
        const el = element.current as HTMLVideoElement & { captureStream?: () => MediaStream };
        if (!el?.captureStream) throw new Error("Use Chrome, Edge or Opera GX for sharing local clips.");
        el.currentTime = 0;
        await el.play();
        const stream = el.captureStream();
        el.onended = stop;
        await present(stream);
      }
    } catch (e) {
      warn(e instanceof Error ? e.message : "Could not share this file.");
    }
  }
  return (
    <div hidden={hidden} className="stack">
      <label className="add">
        <Plus size={18} /> Add local media
        <input
          hidden
          type="file"
          accept="image/*,audio/*,video/*"
          multiple
          onChange={(e) => {
            const added = Array.from(e.target.files || []).map((file) => ({
              file,
              url: URL.createObjectURL(file),
            }));
            urls.current.push(...added.map((i) => i.url));
            setItems([...items, ...added]);
            e.target.value = "";
          }}
        />
      </label>
      {file ? (
        <>
          <select
            aria-label="Selected media"
            disabled={sharing}
            value={index}
            onChange={(e) => pick(+e.target.value)}
          >
            {items.map((item, i) => (
              <option key={item.url} value={i}>
                {item.file.name}
              </option>
            ))}
          </select>
          {file.file.type.startsWith("image/") ? (
            <div
              role="img"
              aria-label={file.file.name}
              className="asset"
              style={{ backgroundImage: "url(" + file.url + ")" }}
            />
          ) : (
            <video ref={element} key={file.url} src={file.url} controls playsInline />
          )}
          <button className="primary" disabled={sharing} onClick={share}>
            <MonitorPlay size={18} /> Present to room
          </button>
        </>
      ) : null}
      <p>
        Preview photos, audio and clips here. Presenting adds a separate local track during a take. The
        bin clears when you leave.
      </p>
    </div>
  );
}
