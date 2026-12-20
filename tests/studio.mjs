import { chromium } from "playwright-core";
import assert from "node:assert/strict";
(async () => {
  const browser = await chromium.launch({
    // STUDIO_BROWSER: path to another Chromium browser, e.g. Opera GX's opera.exe.
    ...(process.env.STUDIO_BROWSER ? { executablePath: process.env.STUDIO_BROWSER } : { channel: "chrome" }),
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      "--auto-select-desktop-capture-source=Entire screen",
    ],
  });
  try {
    const p = await browser.newPage({ viewport: { width: 1330, height: 800 } });
    p.setDefaultTimeout(4200);
    p.on("pageerror", (e) => console.error("pageerror", e.message));

    p.on("dialog", (d) => d.accept());
    const base = process.env.STUDIO_BASE || "http://127.0.0.1:3471";
    for (const body of [
      { action: "join", name: "Unauthorized" },
      { action: "upload", ticket: "invalid" },
      { action: "access", invite: "invalid" },
    ]) {
      const response = await p.request.post(base + "/api/studio", {
        data: body,
        headers: { Origin: base },
      });
      assert.equal(response.status(), 403);
    }
    const access = await p.request.post(base + "/api/studio", {
      data: { action: "access" },
      headers: { Origin: base },
    });
    assert.equal(access.status(), 200);
    assert.equal((await access.json()).host, false);
    await p.goto(base);
    assert.equal(await p.locator('a[href^="/studio"]').count(), 0);
    await p.route("https://**/*", (r) => r.abort());
    const click = (name) => p.getByRole("button", { name, exact: true }).first().click();

    await p.goto(base + "/studio");
    await p.waitForTimeout(350);
    // Invite is always visible for non-guests and explains what is missing.
    await click("Invite");
    await p.getByText(/guest rooms aren't set up|sign in to AMC|Group calls aren't switched on/i).first().waitFor();
    assert.match(await p.locator("meta[name=robots]").getAttribute("content"), /noindex/);
    assert.equal(await p.locator("nav").count(), 0);

    await p.getByPlaceholder("Enter your name").fill("Taylor");
    await click("Dark mode");
    await click("Enable camera & mic");
    await click("Enter solo studio");
    await click("Edit");
    await p.locator("textarea").fill("Test script.\n\nWhat a day!");
    await click("Done");
    await click("Media bin");
    await p
      .locator("input[type=file]")
      .setInputFiles({
        name: "sample.svg",
        mimeType: "image/svg+xml",
        buffer: Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><rect width="50" height="50" fill="red"/></svg>',
        ),
      });
    await click("Present to room");
    await click("End share");
    await click("Teleprompter");
    await click("Record");
    await p.waitForTimeout(1400);
    await click("Pause");
    await click("Resume");
    await click("Share screen");
    await p.waitForTimeout(1700);

    await click("Stop");
    await p.getByText("On this device").waitFor();

    assert.equal(await p.locator("article").count(), 4);
    for (const article of await p.locator("article").all())
      await article.getByRole("button", { name: "Preview", exact: true }).click();
    await p.waitForFunction(
      () =>
        [...document.querySelectorAll("article video,article audio")].filter((el) => el.readyState >= 2)
          .length === 4,
    );
    await p.reload();
    await click("Recordings on this computer");
    await p.getByText("Enhanced voice", { exact: true }).waitFor();
    assert.equal(await p.locator(".tw").getAttribute("data-dark"), "true");
    await click("Preview");
    await p.waitForFunction(
      () => document.querySelector("article video,article audio")?.readyState >= 2,
    );
    const [download] = await Promise.all([p.waitForEvent("download"), click("Download")]);
    console.log("Playable/downloaded", download.suggestedFilename());
    // Style the camera take: its WebM interleaves video, which the reader must skip.
    const camera = p.locator("article", { has: p.getByText("Camera", { exact: true }) }).first();
    await camera.getByRole("button", { name: "Style", exact: true }).click();
    await camera.getByRole("button", { name: "Make Podcast copy" }).click();
    await p.getByText("Styled voice · Podcast", { exact: true }).waitFor({ timeout: 30000 });
    await p.getByRole("button", { name: /^Download all \(/ }).waitFor();
    await p.setViewportSize({ width: 390, height: 844 });
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= 390));
    await click("Close panel");
    console.log("PASS");
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
