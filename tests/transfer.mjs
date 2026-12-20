import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// Guest → host transfer protocol (resume, integrity) against an in-page stand-in
// for LiveKit's RPC and byte-stream API. The real call path is covered by room tests.
(async () => {
  const out = mkdtempSync(join(tmpdir(), "takewell-transfer-"));
  execFileSync(
    process.execPath,
    [
      "node_modules/typescript/bin/tsc", "src/lib/studio/transfer.ts", "--outDir", out,
      "--module", "esnext", "--target", "es2022", "--moduleResolution", "bundler",
      "--skipLibCheck", "--lib", "es2022,dom,dom.iterable",
    ],
    { stdio: "inherit" },
  );
  const browser = await chromium.launch(
    process.env.STUDIO_BROWSER ? { executablePath: process.env.STUDIO_BROWSER } : { channel: "chrome" },
  );
  try {
    const p = await browser.newPage();
    p.on("pageerror", (e) => console.error("pageerror", e.message));
    p.on("console", (m) => m.type() === "error" && console.error(m.text()));
    // Serve the compiled modules from a secure origin so IndexedDB works.
    await p.route("http://127.0.0.1:9/**", (route) => {
      const name = new URL(route.request().url()).pathname.slice(1);
      if (!name) return route.fulfill({ contentType: "text/html", body: "<!doctype html>" });
      const file = join(out, name.endsWith(".js") ? name : name + ".js");
      const body = readFileSync(file, "utf8").replace(/from "\.\/(\w+)"/g, 'from "./$1.js"');
      return route.fulfill({ contentType: "text/javascript", body });
    });
    await p.goto("http://127.0.0.1:9/");
    const result = await p.evaluate(async () => {
      const { receiveFiles, sendFile } = await import("/transfer.js");
      const { readTake, listTakes } = await import("/capture.js");
      // Stand-in rooms: host and one guest wired through memory.
      const rpc = {};
      const streams = {};
      const hostRoom = {
        remoteParticipants: new Map([["guest-1", { name: "Alex" }]]),
        registerRpcMethod: (m, h) => (rpc[m] = h),
        registerByteStreamHandler: (t, h) => (streams[t] = h),
      };
      const guestRoom = {
        remoteParticipants: new Map([["host", { name: "Daniel" }]]),
        localParticipant: {
          performRpc: ({ method, payload }) => rpc[method]({ callerIdentity: "guest-1", payload }),
          async streamBytes(opts) {
            let push, end;
            const queue = [];
            let wake = () => {};
            let closed = false;
            let signal;
            const reader = {
              info: { attributes: opts.attributes, size: opts.totalSize },
              withAbortSignal(s) { signal = s; return this; },
              async *[Symbol.asyncIterator]() {
                while (true) {
                  if (signal?.aborted) return;
                  if (queue.length) { yield queue.shift(); continue; }
                  if (closed) return;
                  await new Promise((r) => (wake = r));
                }
              },
            };
            streams[opts.topic](reader, { identity: "guest-1" });
            return {
              async write(chunk) { queue.push(chunk.slice()); wake(); await new Promise((r) => setTimeout(r, 0)); },
              async close() { closed = true; wake(); },
            };
          },
        },
      };
      const log = [];
      receiveFiles(hostRoom, {
        progress: (item, key) => item?.error && log.push(item.error),
        received: (from) => log.push("received " + from),
      });
      const size = 5 * 1024 * 1024 + 12345;
      const data = new Uint8Array(size);
      for (let i = 0; i < size; i += 65536) crypto.getRandomValues(data.subarray(i, Math.min(size, i + 65536)));
      const blob = new Blob([data], { type: "video/webm" });
      const take = { id: crypto.randomUUID(), created: Date.now(), name: "Alex", mime: "video/webm;codecs=vp8,opus", bytes: size, complete: true, kind: "camera" };

      // 1) Interrupt at ~40%.
      const stop = new AbortController();
      let cut = false;
      await sendFile(guestRoom, take, blob, (f) => { if (f > 0.4 && !cut) { cut = true; stop.abort(); } }, stop.signal).catch((e) => log.push("aborted"));
      await new Promise((r) => setTimeout(r, 300));
      const partial = (await listTakes()).find((t) => t.origin === take.id);
      // 2) Resume to the end.
      let resumedFrom = null;
      await sendFile(guestRoom, take, blob, (f) => { if (resumedFrom === null) resumedFrom = f; }, new AbortController().signal);
      const done = (await listTakes()).find((t) => t.origin === take.id);
      const copy = new Uint8Array(await (await readTake(done.id)).arrayBuffer());
      let same = copy.length === data.length;
      for (let i = 0; same && i < data.length; i++) if (copy[i] !== data[i]) same = false;
      // 3) Sending again is a no-op; a stranger and a bad id are refused.
      await sendFile(guestRoom, take, blob, () => {}, new AbortController().signal);
      const stranger = await rpc["takewell.offset"]({ callerIdentity: "intruder", payload: take.id });
      const badId = await rpc["takewell.offset"]({ callerIdentity: "guest-1", payload: "../x" });
      const count = (await listTakes()).filter((t) => t.origin === take.id).length;
      return {
        partialBytes: partial?.bytes, partialComplete: partial?.complete, resumedFrom,
        complete: done.complete, from: done.from, kind: done.kind, same, count, stranger, badId, log,
      };
    });
    console.log(result);
    assert.ok(result.partialBytes > 0 && result.partialBytes < 5 * 1024 * 1024, "partial copy kept after interruption");
    assert.equal(result.partialComplete, false);
    assert.ok(result.resumedFrom >= 0.3, "resume continued from the stored offset, not zero");
    assert.equal(result.complete, true);
    assert.equal(result.same, true, "host copy is byte-identical");
    assert.equal(result.from, "Alex");
    assert.equal(result.kind, "camera");
    assert.equal(result.count, 1, "no duplicate on resend");
    assert.equal(result.stranger, "denied");
    assert.equal(result.badId, "denied");
    assert.ok(result.log.includes("received Alex"));
    console.log("PASS");
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
