import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { RoomServiceClient, AccessToken } from "livekit-server-sdk";
// Loopback-only test fixtures. The app API is mocked, the media server is real.
(async () => {
  const url = "ws://127.0.0.1:7880",
    room = crypto.randomUUID(),
    server = new RoomServiceClient("http://127.0.0.1:7880", "devkey", "secret");
  await server.createRoom({ name: room, maxParticipants: 6 });
  const browser = await chromium.launch({
    // STUDIO_BROWSER: path to another Chromium browser, e.g. Opera GX's opera.exe.
    ...(process.env.STUDIO_BROWSER ? { executablePath: process.env.STUDIO_BROWSER } : { channel: "chrome" }),
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      "--auto-select-desktop-capture-source=Entire screen",
    ],
  });
  const pages = [];
  try {
    const click = (p, name) =>
      p.getByRole("button", { name, exact: true }).first().click({ timeout: 7000 });
    async function join(i) {
      const p = await browser.newPage();
      p.setDefaultTimeout(12000);
      p.on("pageerror", (e) => console.log(i, e.message.slice(0, 140)));
      p.on("dialog", (d) => d.accept());
      await p.route("https://**/*", (r) => r.abort());
      await p.route("**/api/studio", async (r) => {
        const data = r.request().postDataJSON();
        if (data.action === "access")
          return r.fulfill({ json: { rooms: true, guest: i !== 0, host: i === 0, uploads: false } });
        const token = new AccessToken("devkey", "secret", {
          identity: i === 0 ? "host" : "guest" + i,
          name: "User " + i,
          ttl: "5m",
        });
        token.addGrant({
          room,
          roomJoin: true,
          canPublish: true,
          canSubscribe: true,
          canPublishData: true,
        });
        return r.fulfill({ json: { token: await token.toJwt(), url, room, invite: i ? "" : "sample" } });
      });
      await p.goto(`${process.env.STUDIO_BASE || "http://localhost:3471"}/studio`);
      await p.getByPlaceholder("Enter your name").fill("User " + i);
      if (i > 1) await p.getByLabel("Microphone only").check();
      if (i) await p.getByLabel(/I agree/).check();
      await click(p, i > 1 ? "Enable microphone" : "Enable camera & mic");
      await click(p, i ? "Join room" : "Start a room");
      pages[i] = p;
      try {
        await p.locator("footer").waitFor();
      } catch (e) {
        console.log((await p.locator("body").innerText()).slice(0, 260));
        throw e;
      }
      console.log("joined", i);
    }
    await join(0);
    await Promise.all([join(1), join(2), join(3), join(4), join(5)]);
    const p = pages[0];
    await click(p, "People");
    await p.getByText("6 of 6 seats").waitFor();
    await p.waitForFunction(() => document.querySelector(".strip video")?.readyState >= 2);
    console.log("LiveKit remote video confirmed");
    await click(p, "Record");
    await Promise.all(pages.map((p) => p.getByText("Recording", { exact: true }).first().waitFor()));
    await p.waitForTimeout(1500);
    await click(p, "Pause");
    await Promise.all(pages.map((p) => p.getByText("Paused", { exact: true }).first().waitFor()));
    await click(p, "Resume");
    await p.waitForTimeout(1500);
    await click(p, "Stop");
    await Promise.all(pages.map((p) => p.getByText("On this device").waitFor()));
    const totals = await Promise.all(pages.map((p) => p.locator("article").count()));
    console.log("File counts:", totals);
    assert.deepEqual(totals, [3, 3, 2, 2, 2, 2]);
    console.log("PASS");
  } finally {
    await browser.close();
    await server.deleteRoom(room);
  }
})().catch((e) => {
  console.log(e.message.slice(0, 400));
  process.exitCode = 1;
});
