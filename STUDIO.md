# Spotlight on Bladebound

**Studios and projects (new).** Signed-in AMC members land on a home screen: private and shared studios, one project per episode (status, recording date, script, edit notes), and a recordings list per project saying which computer holds each file. Record from a project: the project's script loads into the teleprompter and edits save back; every take, including guests' files sent to the host, is filed to the project. Media never leaves the computers; only the list (names, sizes, which computer) is in Supabase, guarded by row-level security (`supabase/migration_studio_spaces.sql`, proved by `node tests/studio-rls.mjs`). Recording without signing in is no longer possible; guests with an invite are unchanged, and the signed-out screen still opens local recordings. Pages: `/studio`, `/studio?space=<id>`, `/studio?project=<id>`.

Browser tests for the studio need a build pointed at the fake backend: `NEXT_PUBLIC_SUPABASE_URL=http://supabase.test NEXT_PUBLIC_SUPABASE_ANON_KEY=test-anon npm run build`, then `node tests/spaces.mjs`, `node tests/studio.mjs`, `node tests/styles.mjs` (set `STUDIO_BASE`, and `STUDIO_BROWSER` for Opera GX). `node tests/transfer.mjs` and `node tests/studio-rls.mjs` need no server.


Open **[the local studio](http://127.0.0.1:3471/studio)** in desktop Chrome, Edge or Opera GX. The unlisted path is `/studio`. It has no link on the public site. Anyone with that path can record solo on their own computer. Only a signed-in AMC member with a profile can create a room or review room uploads. A guest needs a valid invite and must agree to the host's recording controls.

## Try a take

1. Enter your name. Choose microphone only if desired. Enable the devices and check the preview. Use the moon or sun at the top right to change themes.
2. Enter the studio. Use **Edit** to paste a script, then **Done** and **Start scrolling**. The script and theme are saved in this browser profile. Don't use a shared computer for sensitive material.
3. For a group, sign in through AMC, refresh the studio, start the room, and copy **Invite**. Share privately. Wait for all guests to enter before recording. Check **People** for each person's reported state. Late arrivals will need a new take.
4. Click **Record**. During recording, present a window or a local file to capture a separate track. An entire desktop share can reveal the teleprompter. Device controls also affect the original recording.
5. **Stop** and confirm. Each person's Files panel contains their own recordings. Preview and download backups before closing the studio. With storage enabled, upload each file from that device and keep Files open. Closing Files pauses transfers. The host can refresh Room uploads to collect the copies.

Recordings live in IndexedDB for this exact browser profile and origin. For example, localhost and 127.0.0.1 have separate libraries. Clearing site data, private browsing or storage eviction can erase them. Interrupted recordings may be partial or unplayable. On disconnect check every computer and stop locally if necessary.

## Guest files straight to the host

After each take, guests' browsers send that take's files to the host through the call (LiveKit byte streams, topic `takewell.file`); nothing is stored online. Before each file the guest asks the host by RPC (`takewell.offset`) how many bytes it already holds and streams only the rest, so interrupted transfers resume. The host accepts only audio/video from participants in its room, up to 20 GB per file, checks free browser storage first, and marks the copy complete only when the byte count matches. Only takes recorded during the current room session are sent automatically; older files need a click on **Send to host**. Transfers count against the LiveKit plan's bandwidth. `node tests/transfer.mjs` checks resume and byte-for-byte integrity against an in-page stand-in for LiveKit.

## Styled voice copies and stems

- Every person's tracks are separate files (microphone, camera, screen, optional enhanced voice). After uploads the host opens **Files → Room uploads → Refresh → Download all stems** to get each person's files, named by person, for separate tracks in DaVinci Resolve.
- **Files → Style** on any WebM recording (or **Style a file from this computer** for a downloaded stem) makes a new mono 48 kHz WAV. Presets: Natural, Podcast, Broadcast. Moving any control switches to Manual: noise removal off/light/strong, volume leveling off/gentle/podcast, a four-band EQ (warmth 120 Hz, boxiness 350 Hz, clarity 3 kHz, air 10 kHz, ±12 dB) and a de-esser. The original is never changed.
- Processing runs locally in 30-second slices with one second of overlap (no memory blow-up on long takes, no seam clicks); about 50× real time with noise removal. Output starts about 7 ms later than the source because of Opus pre-skip; align by waveform in the editor if needed.
- Styled copies are local only (not uploadable). Run `node tests/styles.mjs` (needs ffmpeg) to check slice seams, length and that noise removal is not silent.

## Opera GX

Opera GX is supported (tested with 141 on Windows: devices, recording, screen share, enhanced voice, recovery, download). Its gaming extras can interfere with a take:

- **GX Cleaner** and "clear browsing data" with cookies or site data erase the local recordings. Download your files first.
- **GX Control → RAM limiter** with *Hard limit* on can unload tabs. Keep the studio tab in front while recording, or switch the hard limit off.
- **Force Dark Pages** recolours the studio's own light mode. Use the studio's moon button instead.
- If you use Opera's **VPN** or ad blocker and the call will not connect, switch them off for the site.

To run the solo test in Opera GX set `STUDIO_BROWSER` to its `opera.exe`, for example `C:\Users\<you>\AppData\Local\Programs\Opera GX\opera.exe`.

## Start locally

Use Node 24, npm and an installed Chrome. Run in this worktree. No accounts are needed for solo testing.

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd run start -- --hostname 127.0.0.1 --port 3471
```

In another terminal, run `node tests/studio.mjs` for the solo workflow and access-denial checks. With a local LiveKit test server running via `livekit-server --dev --bind 127.0.0.1 --node-ip 127.0.0.1`, run `node tests/room.mjs` to exercise six Chrome sessions with test devices. Only bind dev services to loopback. The test mocks the application token endpoint and runs real media and data channels through the local server. Never use development keys in a deployment.

## Hosted preview checklist

- Keep changes on the development branch. Verify the preview belongs to the correct Vercel project, `blade-bound-website`. Keep `main` unchanged until reviewed.
- Configure the existing Supabase public URL and anonymous key. Test a real AMC profile, a nonmember and an expired guest URL. The studio API validates the Supabase user and checks membership on the server. No changes to existing tables are required.
- For remote calls configure `LIVEKIT_URL` (wss), `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` and a separate random `STUDIO_SIGNING_SECRET` of at least 32 characters in the server environment. Do not enable egress or recording on the call server. Preview media crosses the network. Original recording files are written locally. Invitations last eight hours and guests can join only while the host is present. Anyone holding the link can join within that window up to six total seats.
- For uploads create a **private** Supabase Storage bucket named `studio-originals`. Check existing storage policies for broad read or write grants. Allow only audio and video WebM and MP4. Enforce a file limit in Storage as well as in the app. Configure `SUPABASE_SERVICE_ROLE_KEY` and the signing secret server-side, set `STUDIO_MAX_FILE_MB` to the actual limit in decimal MB (defaults to 50), then set `STUDIO_UPLOADS=enabled`. Never put privileged credentials in NEXT_PUBLIC variables. No storage changes are automatic.
- Each client obtains a signed upload for its room and participant path, then transfers directly via TUS. Upload tickets expire after 24 hours. Successful verification means byte counts match. Host download links last five minutes. Retention and cleanup of cloud files need an owner and policy. The [free project limit](https://supabase.com/docs/guides/storage/uploads/file-limits) is too small for typical full-length video. Budget for enough total capacity and set suitable [resumable upload](https://supabase.com/docs/guides/storage/uploads/resumable-uploads) limits before a real session.
- Before release test a long call on independent computers, audio quality and synchronization after pause, disconnect/rejoin, screen sharing, interrupted transfer recovery and private retrieval. Host commands travel over the data channel. The tracks are separate files and are not automatically aligned on an editing timeline. Review abuse limits and storage quotas before sharing links broadly.

## Audio assets

RNNoise runs locally at 48 kHz with a compressor on a separate audio path. Camera and microphone originals remain available. The original microphone uses browser echo cancellation. The optional enhanced track costs additional CPU and space. The worklet and WASM in `public/studio` come from `@sapphi-red/web-noise-suppressor` 0.4.2, files `dist/rnnoise/workletProcessor.js` and `dist/rnnoise.wasm`. Keep the asset versions and third-party notices in sync when upgrading.
