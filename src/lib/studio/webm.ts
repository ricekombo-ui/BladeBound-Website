// Streaming reader for the Opus audio inside a WebM file, such as the ones
// Chromium's MediaRecorder writes (Chrome, Edge, Opera GX). It reads the Blob in
// slices, so an hour-long take never has to sit in memory at once.

export type OpusTrack = {
  number: number;
  channels: number;
  sampleRate: number;
  description?: Uint8Array;
};
export type OpusFrame = { timestamp: number; data: Uint8Array; at: number };

const SLICE = 4 * 1024 * 1024;
// Master elements whose children we read; everything else is skipped by size.
const ENTER = new Set([
  0x18538067, // Segment
  0x1549a966, // Info
  0x1654ae6b, // Tracks
  0xae, // TrackEntry
  0xe1, // Audio
  0x1f43b675, // Cluster
  0xa0, // BlockGroup
]);

class Reader {
  private buf = new Uint8Array(0);
  private start = 0; // absolute offset of buf[0]
  pos = 0;
  constructor(private blob: Blob) {}
  get size() {
    return this.blob.size;
  }
  async ensure(n: number) {
    const end = this.pos + n;
    if (end > this.blob.size) return false;
    if (this.pos >= this.start && end <= this.start + this.buf.length) return true;
    const from = this.pos;
    this.buf = new Uint8Array(
      await this.blob.slice(from, Math.min(this.blob.size, from + Math.max(n, SLICE))).arrayBuffer(),
    );
    this.start = from;
    return true;
  }
  byte(at = this.pos) {
    return this.buf[at - this.start];
  }
  bytes(n: number) {
    const at = this.pos - this.start;
    const out = this.buf.slice(at, at + n);
    this.pos += n;
    return out;
  }
  // EBML variable-length integer. IDs keep their length marker; sizes drop it.
  async vint(keepMarker: boolean): Promise<{ value: number; unknown: boolean } | null> {
    if (!(await this.ensure(1))) return null;
    const first = this.byte();
    let length = 1;
    while (length <= 8 && !(first & (0x80 >> (length - 1)))) length++;
    if (length > 8 || !(await this.ensure(length))) return null;
    let value = keepMarker ? first : first & (0xff >> length);
    let allOnes = value === (0xff >> length);
    for (let i = 1; i < length; i++) {
      const b = this.byte(this.pos + i);
      value = value * 256 + b;
      if (b !== 0xff) allOnes = false;
    }
    this.pos += length;
    return { value, unknown: !keepMarker && allOnes };
  }
}

function uint(data: Uint8Array) {
  return data.reduce((n, b) => n * 256 + b, 0);
}
function float(data: Uint8Array) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return data.length === 4 ? view.getFloat32(0) : data.length === 8 ? view.getFloat64(0) : 0;
}

type Entry = { number?: number; type?: number; codec?: string; channels?: number; rate?: number; priv?: Uint8Array };

export async function* readOpus(
  blob: Blob,
  onTrack: (track: OpusTrack) => void,
): AsyncGenerator<OpusFrame, void, void> {
  const r = new Reader(blob);
  const entries: Entry[] = [];
  let track: OpusTrack | null = null;
  let scale = 1_000_000; // ns per timecode tick
  let cluster = 0;
  const pick = () => {
    if (track) return track;
    const e = entries.find((x) => x.type === 2 && x.codec === "A_OPUS" && x.number);
    if (!e) throw new Error("This file has no Opus audio. Use a WebM recording from the studio.");
    track = {
      number: e.number!,
      channels: e.channels || 1,
      sampleRate: e.rate || 48000,
      description: e.priv,
    };
    onTrack(track);
    return track;
  };

  while (true) {
    const id = await r.vint(true);
    const size = id && (await r.vint(false));
    if (!id || !size) break;
    if (ENTER.has(id.value)) {
      if (id.value === 0xae) entries.push({});
      if (id.value === 0x1f43b675) pick();
      continue;
    }
    if (size.unknown) throw new Error("Unreadable recording structure.");
    const n = size.value;
    const last = entries[entries.length - 1];
    const small = n <= 4096;
    if (id.value === 0xa3 || id.value === 0xa1) {
      // SimpleBlock / Block: track vint, int16 relative time, flags, frame.
      const end = r.pos + n;
      if (!(await r.ensure(Math.min(n, 4)))) break;
      const number = await r.vint(false);
      const t = pick();
      if (!number || number.value !== t.number) {
        r.pos = end;
        continue;
      }
      if (!(await r.ensure(end - r.pos))) break;
      const head = r.bytes(3);
      if (head[2] & 0x06) throw new Error("Laced audio is not supported.");
      const relative = (head[0] << 24) >> 16 | head[1];
      const data = r.bytes(end - r.pos);
      yield { timestamp: Math.round(((cluster + relative) * scale) / 1000), data, at: r.pos / r.size };
      continue;
    }
    if (!small) {
      r.pos += n;
      continue;
    }
    if (!(await r.ensure(n))) break;
    const data = r.bytes(n);
    switch (id.value) {
      case 0x2ad7b1:
        scale = uint(data);
        break;
      case 0xe7:
        cluster = uint(data);
        break;
      case 0xd7:
        if (last) last.number = uint(data);
        break;
      case 0x83:
        if (last) last.type = uint(data);
        break;
      case 0x86:
        if (last) last.codec = new TextDecoder().decode(data);
        break;
      case 0x63a2:
        if (last) last.priv = data;
        break;
      case 0x9f:
        if (last) last.channels = uint(data);
        break;
      case 0xb5:
        if (last) last.rate = float(data);
        break;
    }
  }
  pick();
}
