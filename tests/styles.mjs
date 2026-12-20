import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
// Styled voice copies across 30-second slice seams. Needs ffmpeg on PATH.
(async () => {
  const fixture = join(tmpdir(), "takewell-sine-95s.webm");
  execFileSync("ffmpeg", [
    "-y", "-loglevel", "error", "-f", "lavfi",
    "-i", "sine=frequency=220:sample_rate=48000:duration=95",
    "-ac", "2", "-af", "volume=0.5", "-c:a", "libopus", "-b:a", "96k", fixture,
  ]);
  const browser = await chromium.launch(
    process.env.STUDIO_BROWSER ? { executablePath: process.env.STUDIO_BROWSER } : { channel: "chrome" },
  );
  try {
    const p = await browser.newPage({ viewport: { width: 1330, height: 900 } });
    p.on("pageerror", (e) => console.error("pageerror", e.message));
    await p.route("https://**/*", (r) => r.abort());
    const base = process.env.STUDIO_BASE || "http://127.0.0.1:3471";
    await p.goto(base + "/studio");
    await p.getByRole("button", { name: "Recordings on this computer" }).click();

    async function style(setup, label) {
      await p.locator('input[type=file][accept*="webm"]').setInputFiles(fixture);
      await setup();
      const started = Date.now();
      await p.getByRole("button", { name: `Make ${label} copy` }).click();
      const row = p.locator("article", { has: p.getByText(`Styled voice · ${label}`, { exact: true }) });
      await row.waitFor({ timeout: 120000 });
      console.log(label, "styled in", ((Date.now() - started) / 1000).toFixed(1), "s");
      await row.getByRole("button", { name: "Preview", exact: true }).click();
      await row.locator("audio").waitFor();
      return p.evaluate(async (text) => {
        const article = [...document.querySelectorAll("article")].find((a) => a.textContent.includes(text));
        const src = article.querySelector("audio").src;
        const bytes = await (await fetch(src)).arrayBuffer();
        const ctx = new OfflineAudioContext(1, 1, 48000);
        const audio = await ctx.decodeAudioData(bytes);
        const d = audio.getChannelData(0);
        let jump = 0, sum = 0;
        // Skip the first 50 ms (filter warm-up) when checking for clicks.
        for (let i = 2400; i < d.length; i++) {
          jump = Math.max(jump, Math.abs(d[i] - d[i - 1]));
          sum += d[i] * d[i];
        }
        return { rate: audio.sampleRate, channels: audio.numberOfChannels, frames: d.length, jump, rms: Math.sqrt(sum / d.length) };
      }, `Styled voice · ${label}`);
    }

    // Linear manual chain: any seam glitch shows as a sample-to-sample jump.
    const manual = await style(async () => {
      await p.getByLabel("Noise removal").selectOption("off");
      await p.getByLabel("Volume leveling").selectOption("off");
      await p.getByLabel(/^Clarity/).fill("6");
      await p.getByLabel("Soften harsh S sounds").uncheck();
    }, "Manual");
    console.log("Manual", manual);
    assert.equal(manual.rate, 48000);
    assert.equal(manual.channels, 1);
    assert.ok(Math.abs(manual.frames - 95 * 48000) <= 960, "length matches source within 20 ms");
    assert.ok(manual.rms > 0.02, "audible (source RMS is about 0.031)");
    // A 220 Hz sine at amplitude ~0.06 moves ~0.002 per sample; a seam click would be far larger.
    assert.ok(manual.jump < 0.01, "no clicks at slice seams");

    const broadcast = await style(async () => {
      await p.getByRole("button", { name: "Broadcast", exact: true }).click();
    }, "Broadcast");
    console.log("Broadcast", broadcast);
    assert.ok(Math.abs(broadcast.frames - 95 * 48000) <= 960, "broadcast length matches");
    // Noise removal must actually run (an unready worklet outputs pure silence).
    assert.ok(broadcast.rms > 0, "broadcast copy is not silent");

    await p.getByRole("button", { name: /^Download all \(/ }).waitFor();
    console.log("PASS");
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
