import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { fakeSupabase, signIn, users } from "./fake-supabase.mjs";
// Record from a studio project: script in the teleprompter, takes filed to the
// project, playback/download, offline filing and Move to project.
// Needs a build made with NEXT_PUBLIC_SUPABASE_URL=http://supabase.test.
const S = "aaaaaaaa-0000-4000-8000-000000000001";
const P = "bbbbbbbb-0000-4000-8000-000000000001";
const seed = () => ({
  studio_spaces: [{ id: S, name: "Sage Touched", visibility: "private", owner_id: users.daniel.profile, created_at: "2026-12-01T00:00:00Z" }],
  studio_projects: [{ id: P, space_id: S, title: "Episode 12", record_date: null, status: "planned", script: "Line one.", notes: "", created_at: "2026-12-10T00:00:00Z", updated_at: "2026-12-10T00:00:00Z" }],
  studio_recordings: [],
});
(async () => {
  const browser = await chromium.launch({
    ...(process.env.STUDIO_BROWSER ? { executablePath: process.env.STUDIO_BROWSER } : { channel: "chrome" }),
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      "--auto-select-desktop-capture-source=Entire screen",
    ],
  });
  const base = process.env.STUDIO_BASE || "http://127.0.0.1:3471";
  async function open() {
    const context = await browser.newContext({ viewport: { width: 1330, height: 800 } });
    await signIn(context, users.daniel);
    const fake = await fakeSupabase(context, { as: users.daniel, db: seed() });
    await context.route("https://**/*", (r) => r.abort());
    const p = await context.newPage();
    p.setDefaultTimeout(6000);
    p.on("pageerror", (e) => console.error("pageerror", e.message));
    p.on("dialog", (d) => d.accept());
    return { p, fake };
  }
  const click = (p, name) => p.getByRole("button", { name, exact: true }).first().click();
  async function take(p, seconds = 1.4) {
    await p.goto(base + "/studio?project=" + P);
    await click(p, "Record");
    await p.getByText("Recording for Sage Touched · Episode 12").waitFor();
    await p.getByPlaceholder("Enter your name").fill("Taylor");
    await click(p, "Enable camera & mic");
    await click(p, "Enter solo studio");
    await click(p, "Record");
    await p.waitForTimeout(seconds * 1000);
  }
  try {
    const { p, fake } = await open();
    for (const body of [
      { action: "join", name: "Unauthorized" },
      { action: "upload", ticket: "invalid" },
      { action: "access", invite: "invalid" },
    ]) {
      const response = await p.request.post(base + "/api/studio", { data: body, headers: { Origin: base } });
      assert.equal(response.status(), 403);
    }
    await p.goto(base);
    assert.equal(await p.locator('a[href^="/studio"]').count(), 0);

    await p.goto(base + "/studio?project=" + P);
    await click(p, "Record");
    await p.getByText("Recording for Sage Touched · Episode 12").waitFor();
    assert.match(await p.locator("meta[name=robots]").getAttribute("content"), /noindex/);
    assert.equal(await p.locator("nav").count(), 0);
    await click(p, "Invite");
    await p.getByText(/guest rooms aren't set up|sign in to AMC|Group calls aren't switched on/i).first().waitFor();
    await p.getByPlaceholder("Enter your name").fill("Taylor");
    await click(p, "Dark mode");
    await click(p, "Enable camera & mic");
    await click(p, "Enter solo studio");
    // The project's script is in the teleprompter, and edits save back to the project.
    await p.getByText("Line one.").first().waitFor();
    await click(p, "Edit");
    await p.locator("textarea").fill("Line two.\n\nWhat a day!");
    await click(p, "Done");
    await p.waitForFunction(() => true);
    for (let i = 0; i < 20 && fake.db.studio_projects[0].script !== "Line two.\n\nWhat a day!"; i++)
      await p.waitForTimeout(100);
    assert.equal(fake.db.studio_projects[0].script, "Line two.\n\nWhat a day!");
    // An edit made just before the tab closes is saved on pagehide with keepalive,
    // so the browser finishes the request after the page is gone. Playwright can't
    // route requests from an unloading page, so fire pagehide as the browser does.
    {
      const { p: q, fake: f } = await open();
      await q.addInitScript(() => {
        const real = window.fetch;
        window.__keepalive = [];
        window.fetch = (input, init) => {
          if (init?.method === "PATCH") window.__keepalive.push(!!init.keepalive);
          return real(input, init);
        };
      });
      await q.goto(base + "/studio?project=" + P);
      await click(q, "Record");
      await q.getByPlaceholder("Enter your name").fill("Taylor");
      await click(q, "Enable camera & mic");
      await click(q, "Enter solo studio");
      await click(q, "Edit");
      await q.locator("textarea").fill("Closing edit.");
      await q.evaluate(() => window.dispatchEvent(new Event("pagehide")));
      for (let i = 0; i < 30 && f.db.studio_projects[0].script !== "Closing edit."; i++) await q.waitForTimeout(100);
      assert.equal(f.db.studio_projects[0].script, "Closing edit.", "script saved on pagehide");
      assert.deepEqual(await q.evaluate(() => window.__keepalive), [true], "sent with keepalive");
      await q.close();
    }
    await click(p, "Media bin");
    await p.locator("input[type=file]").setInputFiles({
      name: "sample.svg",
      mimeType: "image/svg+xml",
      buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><rect width="50" height="50" fill="red"/></svg>'),
    });
    await click(p, "Present to room");
    await click(p, "End share");
    await click(p, "Teleprompter");
    await click(p, "Record");
    await p.waitForTimeout(1400);
    await click(p, "Pause");
    await click(p, "Resume");
    await click(p, "Share screen");
    await p.waitForTimeout(1700);
    await click(p, "Stop");
    await p.getByText("On this device").waitFor();
    assert.equal(await p.locator("article").count(), 4);
    for (let i = 0; i < 30 && fake.db.studio_recordings.length < 4; i++) await p.waitForTimeout(100);
    const device = await p.evaluate(() => localStorage.getItem("tw-device"));
    assert.equal(fake.db.studio_recordings.length, 4, "every take filed to the project");
    assert.ok(fake.db.studio_recordings.every((r) => r.project_id === P && r.device_id === device && r.person === "Taylor"));
    for (const article of await p.locator("article").all())
      await article.getByRole("button", { name: "Preview", exact: true }).click();
    await p.waitForFunction(
      () => [...document.querySelectorAll("article video,article audio")].filter((el) => el.readyState >= 2).length === 4,
    );
    // Style the camera take (video interleaved; the reader must skip it).
    const camera = p.locator("article", { has: p.getByText("Camera", { exact: true }) }).first();
    await camera.getByRole("button", { name: "Style", exact: true }).click();
    await camera.getByRole("button", { name: "Make Podcast copy" }).click();
    await p.getByText("Styled voice · Podcast", { exact: true }).waitFor({ timeout: 30000 });
    await p.getByRole("button", { name: /^Download all \(/ }).waitFor();

    // Back on the project page: the takes are listed and playable here.
    await click(p, "Leave room");
    await p.getByRole("heading", { name: "Episode 12" }).waitFor();
    assert.equal(await p.locator(".tw").getAttribute("data-dark"), "true");
    assert.equal(await p.locator("article").count(), 4);
    await p.getByText("Enhanced voice", { exact: true }).waitFor();
    await p.locator("article").first().getByRole("button", { name: "Preview", exact: true }).click();
    await p.waitForFunction(() => document.querySelector("article video,article audio")?.readyState >= 2);
    const [download] = await Promise.all([
      p.waitForEvent("download"),
      p.locator("article").first().getByRole("button", { name: "Download", exact: true }).click(),
    ]);
    console.log("Playable/downloaded", download.suggestedFilename());
    await p.locator("article").last().getByRole("button", { name: /^Delete local/ }).click();
    for (let i = 0; i < 20 && fake.db.studio_recordings.length > 3; i++) await p.waitForTimeout(100);
    assert.equal(fake.db.studio_recordings.length, 3, "deleting a local take removes it from the project");
    await p.setViewportSize({ width: 390, height: 844 });
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= 390));

    // Offline while stopping: the take is kept, queued, and filed once back online.
    {
      const { p, fake } = await open();
      await take(p);
      fake.offline = true;
      await click(p, "Stop");
      await p.getByText("On this device").waitFor();
      await p.waitForTimeout(500);
      assert.equal(fake.db.studio_recordings.length, 0);
      assert.ok((await p.evaluate(() => JSON.parse(localStorage.getItem("tw-catalog-queue") || "[]"))).length > 0);
      fake.offline = false;
      // Leaving the room lands on the project page, which retries queued filings.
      await p.goto(base + "/studio?project=" + P);
      await p.getByRole("heading", { name: "Episode 12" }).waitFor();
      // A take without screen share has 3 files: microphone, camera, enhanced voice.
      for (let i = 0; i < 30 && fake.db.studio_recordings.length < 3; i++) await p.waitForTimeout(100);
      assert.equal(fake.db.studio_recordings.length, 3, "queued takes filed after reconnecting");

      // Legacy unfiled takes: Move to project.
      await take(p);
      fake.offline = true;
      await click(p, "Stop");
      await p.getByText("On this device").waitFor();
      await p.evaluate(() => localStorage.removeItem("tw-catalog-queue"));
      fake.offline = false;
      await p.goto(base + "/studio");
      await p.getByRole("button", { name: "Move to project" }).first().waitFor();
      const before = await p.getByRole("button", { name: "Move to project" }).count();
      assert.equal(before, 3);
      await p.getByRole("button", { name: "Move to project" }).first().click();
      await p.getByLabel("Studio").selectOption(S);
      await p.getByLabel("Project").selectOption(P);
      await click(p, "Move");
      for (let i = 0; i < 40 && fake.db.studio_recordings.length < 4; i++) await p.waitForTimeout(100);
      assert.equal(fake.db.studio_recordings.length, 4, "moved take filed to the project");
      // Home reloads its lists: two takes left unfiled.
      await p.waitForFunction(
        () => [...document.querySelectorAll("button")].filter((b) => b.textContent === "Move to project").length === 2,
      );
    }
    console.log("PASS");
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
