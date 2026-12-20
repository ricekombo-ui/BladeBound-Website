// Post-take voice styling. Reads a finished WebM take in slices, decodes its Opus
// audio with WebCodecs, runs each 30-second slice through an OfflineAudioContext
// (with one second of overlap so filters and noise removal carry across the seam),
// and writes a mono 48 kHz 16-bit WAV as a new local take. The original is untouched.

import { readOpus } from "./webm";
import { createTake, type LocalTake } from "./capture";

export type Style = {
  label: string;
  noise: "off" | "light" | "strong";
  leveling: "off" | "gentle" | "podcast";
  low: number; // dB, low shelf 120 Hz (warmth / body)
  mud: number; // dB, peak 350 Hz (boxiness)
  presence: number; // dB, peak 3 kHz (clarity)
  air: number; // dB, high shelf 10 kHz (breath / sparkle)
  deess: boolean;
};

export const presets: Style[] = [
  { label: "Natural", noise: "light", leveling: "gentle", low: 0, mud: 0, presence: 1, air: 0, deess: false },
  { label: "Podcast", noise: "light", leveling: "podcast", low: 3, mud: -2, presence: 3, air: 2, deess: true },
  { label: "Broadcast", noise: "strong", leveling: "podcast", low: 5, mud: -3, presence: 4, air: 3, deess: true },
];

const RATE = 48000;
const SLICE = 30 * RATE;
const PREROLL = RATE;
const db = (v: number) => Math.pow(10, v / 20);

// Sample-by-sample stages that keep state across slices.
function makeDynamics(style: Style) {
  // Gate for "strong" noise removal: pull residual hiss down between phrases.
  let env = 0;
  let gate = 1;
  const att = Math.exp(-1 / (0.005 * RATE));
  const rel = Math.exp(-1 / (0.12 * RATE));
  const gateFloor = db(-14);
  const gateThreshold = db(-48);
  // De-esser: watch a 6 kHz-up band and duck it when it spikes.
  let hpPrevIn = 0;
  let hpPrevOut = 0;
  let sEnv = 0;
  let fEnv = 0;
  const hpA = Math.exp((-2 * Math.PI * 6000) / RATE);
  const sThreshold = db(-32);
  // Peak limiter at -1 dBFS.
  let lim = 1;
  const ceiling = db(-1);
  const limRel = Math.exp(-1 / (0.06 * RATE));

  return (data: Float32Array) => {
    for (let i = 0; i < data.length; i++) {
      let x = data[i];
      if (style.deess) {
        const hp = hpA * (hpPrevOut + x - hpPrevIn);
        hpPrevIn = x;
        hpPrevOut = hp;
        const ah = Math.abs(hp);
        const ax = Math.abs(x);
        sEnv = ah > sEnv ? ah + att * (sEnv - ah) : ah + rel * (sEnv - ah);
        fEnv = ax > fEnv ? ax + att * (fEnv - ax) : ax + rel * (fEnv - ax);
        if (sEnv > sThreshold && sEnv > 0.45 * fEnv) {
          const g = Math.max(0.35, sThreshold / sEnv);
          x -= (1 - g) * hp;
        }
      }
      if (style.noise === "strong") {
        const a = Math.abs(x);
        env = a > env ? a + att * (env - a) : a + rel * (env - a);
        const target = env > gateThreshold ? 1 : gateFloor;
        gate = target > gate ? target + att * (gate - target) : target + rel * (gate - target);
        x *= gate;
      }
      const a = Math.abs(x) * lim;
      if (a > ceiling) lim = ceiling / Math.abs(x);
      x *= lim;
      lim = 1 + limRel * (lim - 1);
      data[i] = x;
    }
  };
}

// The vendored RNNoise worklet compiles its WASM asynchronously and outputs
// silence until then. Realtime capture never notices, but an offline render
// finishes first. This copy, patched in memory only, announces when it is ready.
const READY_HOOK = "this.processor=p(t,{bufferSize:128,maxChannels:e.processorOptions.maxChannels})";
let offlineModule: Promise<string> | null = null;
function rnnoiseModule() {
  offlineModule ??= fetch("/studio/processor.js")
    .then((r) => r.text())
    .then((code) => {
      if (!code.includes(READY_HOOK)) throw new Error("Noise removal module changed. Update styles.ts.");
      const patched = code.replace(READY_HOOK, READY_HOOK + ',this.port.postMessage("takewell-ready")');
      return URL.createObjectURL(new Blob([patched], { type: "text/javascript" }));
    })
    .catch((error) => {
      offlineModule = null;
      throw error;
    });
  return offlineModule;
}

async function renderSlice(input: Float32Array<ArrayBuffer>, style: Style, wasm: ArrayBuffer) {
  const ctx = new OfflineAudioContext(1, input.length, RATE);
  const buffer = ctx.createBuffer(1, input.length, RATE);
  buffer.copyToChannel(input, 0);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  let node: AudioNode = src;
  let gate: Promise<void> = Promise.resolve();
  const chain = (next: AudioNode) => {
    node.connect(next);
    node = next;
  };
  const hp = ctx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 70;
  chain(hp);
  if (style.noise !== "off") {
    const { RnnoiseWorkletNode } = await import("@sapphi-red/web-noise-suppressor");
    await ctx.audioWorklet.addModule(await rnnoiseModule());
    const rnnoise = new RnnoiseWorkletNode(ctx as unknown as AudioContext, { maxChannels: 1, wasmBinary: wasm });
    const ready = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Noise removal did not start.")), 10000);
      rnnoise.port.onmessage = (e) => {
        if (e.data !== "takewell-ready") return;
        clearTimeout(timer);
        resolve();
      };
    });
    // Hold the render at its first sample until the WASM is running.
    void ctx.suspend(0).then(async () => {
      try {
        await ready;
      } finally {
        void ctx.resume();
      }
    });
    gate = ready;
    chain(rnnoise);
  }
  const bands: [BiquadFilterType, number, number][] = [
    ["lowshelf", 120, style.low],
    ["peaking", 350, style.mud],
    ["peaking", 3000, style.presence],
    ["highshelf", 10000, style.air],
  ];
  for (const [type, frequency, gain] of bands) {
    if (!gain) continue;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = frequency;
    f.Q.value = type === "peaking" ? 1 : 0.7;
    f.gain.value = gain;
    chain(f);
  }
  if (style.leveling !== "off") {
    const podcast = style.leveling === "podcast";
    const c = ctx.createDynamicsCompressor();
    c.threshold.value = podcast ? -30 : -24;
    c.ratio.value = podcast ? 4 : 2.5;
    c.knee.value = podcast ? 6 : 10;
    c.attack.value = podcast ? 0.005 : 0.01;
    c.release.value = podcast ? 0.2 : 0.25;
    chain(c);
    const makeup = ctx.createGain();
    makeup.gain.value = db(podcast ? 9 : 5);
    chain(makeup);
  }
  node.connect(ctx.destination);
  src.start();
  const rendering = ctx.startRendering();
  await gate;
  const out = await rendering;
  return out.getChannelData(0);
}

function wavHeader(dataBytes: number) {
  const h = new DataView(new ArrayBuffer(44));
  const text = (at: number, s: string) => [...s].forEach((c, i) => h.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  h.setUint32(4, 36 + dataBytes, true);
  text(8, "WAVE");
  text(12, "fmt ");
  h.setUint32(16, 16, true);
  h.setUint16(20, 1, true); // PCM
  h.setUint16(22, 1, true); // mono
  h.setUint32(24, RATE, true);
  h.setUint32(28, RATE * 2, true);
  h.setUint16(32, 2, true);
  h.setUint16(34, 16, true);
  text(36, "data");
  h.setUint32(40, dataBytes, true);
  return new Blob([h.buffer]);
}

function pcm16(data: Float32Array) {
  const out = new Int16Array(data.length);
  for (let i = 0; i < data.length; i++) {
    const s = Math.max(-1, Math.min(1, data[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return new Blob([out.buffer]);
}

export function supportsStyling() {
  return typeof AudioDecoder !== "undefined" && typeof OfflineAudioContext !== "undefined";
}

export async function styleCopy(
  source: Blob,
  name: string,
  style: Style,
  progress: (fraction: number) => void,
  signal: AbortSignal,
): Promise<LocalTake> {
  if (!supportsStyling()) throw new Error("Use Chrome, Edge or Opera GX to make styled copies.");
  const wasm = await fetch("/studio/rnnoise.wasm").then((r) => r.arrayBuffer());
  const writer = await createTake(name, "styled", "audio/wav", style.label);
  const dynamics = makeDynamics(style);
  let pending: Float32Array[] = [];
  let pendingLength = 0;
  let tail = new Float32Array(0);
  let written = 0;
  let decodeError: unknown = null;

  async function flushSlice(final: boolean) {
    while (pendingLength >= SLICE || (final && pendingLength > 0)) {
      const take = Math.min(SLICE, pendingLength);
      const fresh = new Float32Array(take);
      let at = 0;
      while (at < take) {
        const head = pending[0];
        const need = take - at;
        if (head.length <= need) {
          fresh.set(head, at);
          at += head.length;
          pending.shift();
        } else {
          fresh.set(head.subarray(0, need), at);
          pending[0] = head.subarray(need);
          at += need;
        }
      }
      pendingLength -= take;
      const input = new Float32Array(tail.length + take);
      input.set(tail);
      input.set(fresh, tail.length);
      const rendered = (await renderSlice(input, style, wasm)).slice(tail.length);
      tail = fresh.subarray(Math.max(0, fresh.length - PREROLL));
      dynamics(rendered);
      await writer.append(pcm16(rendered));
      written += rendered.length * 2;
      signal.throwIfAborted();
    }
  }

  const decoder = new AudioDecoder({
    output(frame) {
      const n = frame.numberOfFrames;
      const channels = frame.numberOfChannels;
      const mono = new Float32Array(n);
      const plane = new Float32Array(n);
      for (let c = 0; c < channels; c++) {
        frame.copyTo(plane, { planeIndex: c, format: "f32-planar" });
        for (let i = 0; i < n; i++) mono[i] += plane[i] / channels;
      }
      frame.close();
      pending.push(mono);
      pendingLength += n;
    },
    error(e) {
      decodeError = e;
    },
  });
  try {
    for await (const frame of readOpus(source, (track) => {
      decoder.configure({
        codec: "opus",
        sampleRate: track.sampleRate,
        numberOfChannels: track.channels,
        description: track.description,
      });
    })) {
      signal.throwIfAborted();
      if (decodeError) throw decodeError;
      decoder.decode(new EncodedAudioChunk({ type: "key", timestamp: frame.timestamp, data: frame.data }));
      if (decoder.decodeQueueSize > 200) {
        while (decoder.decodeQueueSize > 20) await new Promise((r) => setTimeout(r, 0));
      }
      progress(Math.min(0.99, frame.at));
      if (pendingLength >= SLICE) await flushSlice(false);
    }
    if (decoder.state === "configured") await decoder.flush();
    if (decodeError) throw decodeError;
    await flushSlice(true);
    if (!written) throw new Error("No audio found in this recording.");
    return await writer.finish(wavHeader(written));
  } catch (error) {
    await writer.discard();
    if (signal.aborted) throw new Error("Styled copy cancelled.");
    throw error instanceof Error && error.message ? error : new Error("Could not style this recording.");
  } finally {
    if (decoder.state !== "closed") decoder.close();
    pending = [];
  }
}
