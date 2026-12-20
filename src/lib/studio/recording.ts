import { startTake, type LocalTake } from "./capture";

type Recorder = Awaited<ReturnType<typeof startTake>>;
export type Phase =
  "Ready" | "Recording" | "Paused" | "Saving" | "Saved" | "Check files" | "Interrupted";
export type Command = "start" | "pause" | "resume" | "stop";

export async function voiceCopy(input: MediaStream) {
  const ctx = new AudioContext({ sampleRate: 48000 });
  try {
    const [{ RnnoiseWorkletNode }, wasmBinary] = await Promise.all([
      import("@sapphi-red/web-noise-suppressor"),
      fetch("/studio/rnnoise.wasm").then((r) => r.arrayBuffer()),
      ctx.audioWorklet.addModule("/studio/processor.js"),
      ctx.resume(),
    ]);
    const clean = new RnnoiseWorkletNode(ctx, { maxChannels: 2, wasmBinary });
    const level = ctx.createDynamicsCompressor();
    level.threshold.value = -19;
    level.ratio.value = 3;
    const output = ctx.createMediaStreamDestination();
    const gain = ctx.createGain();
    gain.gain.value = 1.2;
    ctx.createMediaStreamSource(input).connect(clean).connect(level).connect(gain).connect(output);
    return {
      stream: output.stream,
      close() {
        clean.destroy();
        output.stream.getTracks().forEach((track) => track.stop());
        void ctx.close();
      },
    };
  } catch (error) {
    void ctx.close();
    throw error;
  }
}

// Takes saved during this page's room session. Only these are sent to the host
// automatically; older recordings on the device are never sent without a click.
export const roomTakes = new Set<string>();
const savedListeners = new Set<(take: LocalTake) => void>();
export function onSaved(listener: (take: LocalTake) => void) {
  savedListeners.add(listener);
  return () => void savedListeners.delete(listener);
}

// Serialize device and host commands, including a stop received during recorder startup.
export class Session {
  private queue = Promise.resolve();
  private tracks: Recorder[] = [];
  private presentation?: Recorder;
  private title = "";
  private failed = false;
  private phase: Phase = "Ready";
  private screen: MediaStream | null = null;
  clean?: Awaited<ReturnType<typeof voiceCopy>>;
  constructor(
    private source: MediaStream,
    private name: string,
    private ticket: string,
    private status: (value: Phase) => void,
    private warn: (value: string) => void,
  ) {}
  private change(value: Phase) {
    this.phase = value;
    this.status(value);
  }
  private fail = (msg: string) => {
    this.failed = true;
    this.warn(msg);
    this.status("Check files");
  };
  private async record(input: MediaStream, kind: LocalTake["kind"]) {
    const r = await startTake(input, this.title, kind, this.fail);
    if (this.phase === "Paused") r.pause();
    return r;
  }
  private async save(r: Recorder) {
    try {
      const take = await r.stop();
      roomTakes.add(take.id);
      for (const listener of savedListeners) listener(take);
      if (!take.complete) this.failed = true;
      if (this.ticket) localStorage.setItem("tw-ticket:" + take.id, this.ticket);
    } catch (error) {
      this.fail(error instanceof Error ? error.message : "Check local storage.");
    }
  }
  setScreen(stream: MediaStream | null) {
    this.queue = this.queue
      .then(async () => {
        if (this.presentation) await this.save(this.presentation);
        this.presentation = undefined;
        this.screen = stream;
        if (stream && this.tracks.length) this.presentation = await this.record(stream, "screen");
      })
      .catch(() => this.fail("Screen recording interrupted. Check your other files."));
    return this.queue;
  }
  private async finish() {
    this.change("Saving");
    await Promise.all(this.all().map((r) => this.save(r)));
    this.tracks = [];
    this.presentation = undefined;
    this.change(this.failed ? "Interrupted" : "Saved");
  }
  private all() {
    return this.presentation ? [...this.tracks, this.presentation] : this.tracks;
  }
  command(action: Command, take: string) {
    this.queue = this.queue
      .then(async () => {
        if (action === "start" && !this.tracks.length) {
          this.failed = false;
          this.title = this.name + "-" + take;
          const audio = this.source.getAudioTracks();
          const video = this.source.getVideoTracks();
          if (!audio.some((t) => t.readyState === "live")) throw new Error("Microphone unavailable.");
          this.tracks.push(await this.record(new MediaStream(audio), "audio"));
          if (video.length) this.tracks.push(await this.record(this.source, "camera"));
          if (this.clean) this.tracks.push(await this.record(this.clean.stream, "enhanced"));
          if (this.screen) this.presentation = await this.record(this.screen, "screen");
          this.change("Recording");
        } else if (this.tracks.length) {
          if (action === "stop") await this.finish();
          if (action === "pause") {
            this.all().forEach((r) => r.pause());
            this.change("Paused");
          }
          if (action === "resume") {
            this.all().forEach((r) => r.resume());
            this.change("Recording");
          }
        }
      })
      .catch(async (error) => {
        this.fail(error instanceof Error ? error.message : "Unable to record on this computer.");
        await this.finish();
      });
    return this.queue;
  }
  async close() {
    await this.command("stop", "");
    this.clean?.close();
    this.source.getTracks().forEach((t) => t.stop());
    this.screen?.getTracks().forEach((t) => t.stop());
  }
}
