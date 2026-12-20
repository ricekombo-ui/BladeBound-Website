import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { fakeSupabase, signIn, users } from "./fake-supabase.mjs";
// Spotlight home, studios and projects against tests/fake-supabase.mjs.
// Needs a build made with NEXT_PUBLIC_SUPABASE_URL=http://supabase.test.
(async () => {
  const base = process.env.STUDIO_BASE || "http://127.0.0.1:3471";
  const browser = await chromium.launch(
    process.env.STUDIO_BROWSER ? { executablePath: process.env.STUDIO_BROWSER } : { channel: "chrome" },
  );
  async function open(user, options = {}) {
    const context = await browser.newContext();
    if (user) await signIn(context, user);
    const fake = await fakeSupabase(context, { as: user, ...options });
    await context.route("https://**/*", (r) => r.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on("pageerror", (e) => console.error("pageerror", e.message));
    return { page, fake };
  }
  const text = (page, t) => page.getByText(t, { exact: false }).first().waitFor();
  try {
    // Signed out: sign-in screen, guest hint, local files still reachable.
    {
      const { page } = await open(null);
      await page.goto(base + "/studio");
      await text(page, "Sign in to use Spotlight");
      assert.equal(await page.getByRole("link", { name: "Sign in", exact: true }).getAttribute("href"), "/amc/login?next=/studio");
      await text(page, "Guests: open the full invite link your host sent.");
      await page.getByRole("button", { name: "Recordings on this computer" }).waitFor();
      assert.equal(await page.locator("nav").count(), 0);
    }

    // Daniel: create a private studio and an episode with script and notes.
    const { page: daniel, fake } = await open(users.daniel);
    await daniel.goto(base + "/studio");
    await text(daniel, "Your studios");
    await text(daniel, "Nothing unfiled on this computer.");
    await daniel.getByRole("button", { name: "New studio" }).click();
    await daniel.getByPlaceholder("Studio name").fill("Sage Touched");
    await daniel.getByLabel("Who can see it").selectOption("private");
    await daniel.getByRole("button", { name: "Create studio" }).click();
    await daniel.getByRole("link", { name: /Sage Touched/ }).click();
    const spaceId = fake.db.studio_spaces[0].id;
    assert.equal(new URL(daniel.url()).searchParams.get("space"), spaceId);
    await daniel.getByRole("heading", { name: "Sage Touched" }).waitFor();
    await daniel.getByPlaceholder("Episode title").fill("Episode 12");
    await daniel.getByRole("button", { name: "Add project" }).click();
    await daniel.getByRole("link", { name: /Episode 12/ }).click();
    const projectId = fake.db.studio_projects[0].id;
    await daniel.getByRole("heading", { name: "Episode 12" }).waitFor();
    await daniel.getByLabel("Script").fill("Hello there.");
    await daniel.getByLabel("Edit notes").fill("Cut the intro.");
    await text(daniel, "Saved");
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal(fake.db.studio_projects[0].script, "Hello there.");
    assert.equal(fake.db.studio_projects[0].notes, "Cut the intro.");
    await daniel.getByLabel("Status").selectOption("recorded");
    await new Promise((r) => setTimeout(r, 1300)); // autosave debounce is 800 ms
    assert.equal(fake.db.studio_projects[0].status, "recorded");
    await daniel.reload();
    assert.equal(await daniel.getByLabel("Script").inputValue(), "Hello there.");
    await text(daniel, "No recordings yet.");

    // Adam can't open Daniel's private studio or its episode.
    const { page: adam } = await open(users.adam, { db: fake.db });
    for (const q of [`?space=${spaceId}`, `?project=${projectId}`]) {
      await adam.goto(base + "/studio" + q);
      await text(adam, "This studio or project doesn't exist, or it's private.");
    }
    await adam.goto(base + "/studio");
    await text(adam, "Your studios");
    assert.equal(await adam.getByRole("link", { name: /Sage Touched/ }).count(), 0);

    // Shared: Adam sees it, can open the episode, can't delete it.
    await daniel.goto(base + "/studio?space=" + spaceId);
    await daniel.getByRole("button", { name: "Make shared" }).click();
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(fake.db.studio_spaces[0].visibility, "shared");
    await adam.goto(base + "/studio");
    await adam.getByRole("link", { name: /Sage Touched/ }).click();
    await adam.getByRole("link", { name: /Episode 12/ }).click();
    assert.equal(await adam.getByLabel("Script").inputValue(), "Hello there.");
    assert.equal(await adam.getByRole("button", { name: "Delete project" }).count(), 0);

    // A take held on another computer is listed with where it lives.
    fake.db.studio_recordings.push({
      id: crypto.randomUUID(), project_id: projectId, take_id: crypto.randomUUID(),
      device_id: crypto.randomUUID(), device_label: "Adam · Chrome on Windows", person: "Adam",
      kind: "camera", style: null, bytes: 1000, mime: "video/webm", recorded_at: new Date().toISOString(),
      added_by: users.adam.profile,
    });
    await daniel.goto(base + "/studio?project=" + projectId);
    await text(daniel, "On Adam · Chrome on Windows");
    await daniel.getByRole("button", { name: "Delete project" }).waitFor();

    // Database not migrated yet.
    {
      const { page } = await open(users.daniel, { missingDb: true });
      await page.goto(base + "/studio");
      await text(page, "Studio database not set up yet.");
    }
    // Signed in but not an AMC member.
    {
      const { page } = await open(users.stranger);
      await page.goto(base + "/studio");
      await text(page, "This account doesn't have studio access.");
    }
    console.log("PASS");
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
