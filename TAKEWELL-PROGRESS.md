# Takewell (Spotlight studio) progress log

Update this file at every milestone and whenever plan usage nears its limit. It is the resume point for any chat.

## Sources
- Handoff: `C:\Users\RiceK\OneDrive\Documents\ChatGPT\Riverside Recording Platform\CLAUDE-HANDOFF.md`
- Studio guide: `STUDIO.md` (this worktree)
- Site context: `C:\Users\RiceK\bladeboundsaga\HANDOFF.md`
- Worktree: `C:\Users\RiceK\.codex\worktrees\takewell-studio`, branch `codex/takewell-studio`
- Never touch `C:\Users\RiceK\bladeboundsaga` (uncommitted redesign work there).

## State at 2026-12-19 (Claude takeover)
- Branch is 1 commit (d891e5de) ahead of origin/main 4954e3c5, clean, not pushed, no hosted deploy.

## Remaining work, in order
1. [x] Re-verify locally: `npm.cmd ci`, `npm.cmd run lint`, `npm.cmd run build`, start on 127.0.0.1:3471, `node tests/studio.mjs`.
2. [x] Security review of `/studio` and `src/app/api/studio/route.ts`: host check on the server, invite signing and expiry, seat cap, rate limiting, upload path scoping, no service-role key reachable by clients.
3. [x] Fix gaps found; keep studio out of nav and sitemap, noindex.
4. [x] Push branch to get a Vercel preview on `blade-bound-website` (NOT main).
5. [~] Daniel's setup: click-by-click steps written in `STUDIO-SETUP.md`; waiting on Daniel to do Part A (and decide on Part B):
   - LiveKit Cloud project: `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`.
   - `STUDIO_SIGNING_SECRET` (random, 32+ chars).
   - Private Supabase bucket `studio-originals`; decide storage plan (free tier 50 MB per file is too small for real video), `STUDIO_MAX_FILE_MB`, `STUDIO_UPLOADS=enabled`, `SUPABASE_SERVICE_ROLE_KEY` server-side.
   - Owner for retention and cleanup of cloud files.
6. [ ] Hosted preview tests (run the host side in **Opera GX**, Daniel's main browser; at least one guest in Chrome): AMC host vs nonmember vs expired invite, real upload and host download, multi-computer call, disconnect and rejoin, long take and sync.
7. [ ] Merge to main only with Daniel's OK.
8. [x] Post-take styled voice copies (presets + manual EQ), Download all / Download all stems, always-visible Invite button (2026-12-19).

## Log
- 2026-12-19: Claude took over from Codex. Previous session context was full; continuing in a fresh session.
- 2026-12-19: Step 1 done. `npm ci` hit a file lock from the old Codex server still running on 3471 (PID not stopped, not ours), so used `npm install` (lockfile unchanged). Lint 0 errors / 34 warnings, build OK, `tests/studio.mjs` PASS against a fresh server on 3472 (tests now take `STUDIO_BASE`). `tests/room.mjs` not rerun: the only LiveKit binary found was an unverified download in a Codex temp folder; the hosted multi-computer test replaces it.
- 2026-12-19: Steps 2-3 done. Review found host check sound (profiles cannot be self-inserted), signed tokens purpose-scoped (invite 8h, files 24h), host commands only trusted from server-assigned `host` identity, seat cap enforced by LiveKit `maxParticipants`, upload paths server-built with `upsert:false`, service key server-only. Fixed: (a) uploads now refused unless the bucket is private AND has its own file size limit (the smaller of it and STUDIO_MAX_FILE_MB applies) AND allowed MIME types limited to audio/video webm/mp4; (b) max 120 files per room (guests could rejoin for unlimited tickets); (c) `X-Robots-Tag` + `Referrer-Policy` headers on /studio and /api/studio. No app-level rate limiter: serverless memory makes it ineffective and every costly path needs a signed token; optional Vercel Firewall rule suggested instead.
- Follow-ups (not studio): `npm audit` shows criticals already on main (Next.js 16.2.2 DoS, sharp, ws, postcss); upgrade Next on main separately. Site handoff says it is unverified whether `migration_amc_access.sql` ran on the live DB; the studio host check relies on the same `profiles` table.
- 2026-12-19: Step 4 done. Pushed `codex/takewell-studio`; Vercel preview for blade-bound-website built OK (behind Vercel login): latest preview (commit bbe02328): https://blade-bound-website-jriwxhl3t-ricekombo-uis-projects.vercel.app/studio (URL changes per commit). Step 5: wrote `STUDIO-SETUP.md` for Daniel. Chrome's default ~2.5 Mbps means ~1.1 GB per camera-hour, so uploads need Supabase Pro; recommended path is calls now (Part A, free) and uploads only if he pays for Pro.
- NEXT STEP: once Daniel says Part A is done, open the preview in his Chrome (signed into Vercel and AMC) and run step 6 tests.
- 2026-12-19: Hosted smoke test not run: Claude in Chrome was unreachable and the preview needs Vercel login. Usage at stop: 5h 49%, weekly 12%. Old Codex `next start` on 127.0.0.1:3471 (PID 38076) is still running; safe for Daniel to close.
- 2026-12-19: Daniel's main browser is **Opera GX**. Solo test passes in Opera GX 141.0.6089.72 (throwaway profile, `STUDIO_BROWSER` env) and still in Chrome. Added `navigator.storage.persist()`, named Opera GX in error text, and GX tips (GX Cleaner erases undownloaded takes, RAM limiter hard limit, Force Dark Pages, VPN/ad blocker) in STUDIO.md and STUDIO-SETUP.md. Unverified until hosted test: Opera VPN/ad blocker with LiveKit Cloud.
- 2026-12-19: Daniel asked for audio adjustments after recording (incl. manual EQ), stem export and a visible invite. Built `src/lib/studio/webm.ts` (streaming Opus-in-WebM reader), `styles.ts` (WebCodecs decode, 30 s OfflineAudioContext slices with 1 s pre-roll, RNNoise, 4-band EQ, compressor, gate, de-esser, limiter, WAV written slice-by-slice to IndexedDB), `StylePanel.tsx`; Files gets Style, Style-from-computer, Download all, and host Download all stems. Invite button always shown for non-guests with plain-words help. Bug found and fixed: vendored RNNoise worklet outputs silence offline until its WASM loads; styles.ts loads an in-memory patched copy that posts `takewell-ready` and suspends the render at frame 0 until then. Tests `studio.mjs` + new `styles.mjs` PASS in Chrome and Opera GX.
- Daniel wants a real guest test next. `STUDIO-SETUP.md` now starts with "First test with a real guest (free)": Part A, Part B on free tier at 50 MB, turn off Vercel Authentication for previews during the test, sign in to AMC on the preview address. NEXT STEP: when he says steps 1-4 are done, verify preview /api/studio access reports rooms+uploads, then he invites a guest.
- 2026-12-19: Daniel's AMC sign-in on the preview failed with "Failed to fetch". Cause: the Supabase project host qtmpgbtpjsrzfdixnvnv.supabase.co does not resolve at all (NXDOMAIN on Google and Cloudflare DNS), so every login, form and database call fails on the live site and previews alike. Most likely the free project is paused. Daniel must restore it in the Supabase dashboard. Not caused by the studio branch.
- 2026-12-19: 50 MB Supabase free limit is too small, Daniel chose "send straight to me". Built `src/lib/studio/transfer.ts`: guest → host through LiveKit byte streams with RPC offset handshake for resume; host writes into IndexedDB via `receiveTake` (capture.ts), validates sender/kind/mime/size, checks storage quota. Guests auto-send only takes from this page's room session (`roomTakes`), sequentially; per-file Send/Resume button; host sees "Arriving from guests"; leaving warns while transferring. New `tests/transfer.mjs` (in-page LiveKit stand-in): interrupt at ~45% → resume from stored offset → byte-identical; strangers/bad ids denied. PASS in Chrome and Opera GX. Real-LiveKit test NOT yet run: auto mode blocked running the unverified Codex `livekit-server.exe`; options are Daniel's LiveKit Cloud (step 6 hosted test) or an official download he approves. Guide updated: no Part B needed for the test.
- 2026-12-19: Daniel couldn't find his way back to the studio after AMC sign-in (link opened login in a new tab, login always went to the dashboard). Fixed: studio links to /amc/login?next=/studio in the same tab; login page and middleware honour `next` via `src/lib/safe-next.ts` (only /studio or /amc/<page>); AMC sidebar gets a Studio entry (members only).
- 2026-12-19: Part A done with Daniel in Chrome. LiveKit Cloud project `takewell` (free Build, US, agent observability off), key `bladebound-vercel`. Vercel blade-bound-website env: LIVEKIT_URL / LIVEKIT_API_KEY / LIVEKIT_API_SECRET (Production+Preview, saved as plain "Config" type, flagged Needs Attention; consider re-adding as Secret), STUDIO_SIGNING_SECRET (Secret, Production+Preview). Note: SUPABASE_SERVICE_ROLE_KEY is NOT set in Vercel at all (the daily check-in page needs it on main; separate issue). Supabase restored by Daniel.
- 2026-12-19: The "sent to the BladeBound page" problem was the DualityLanding dice intro covering /amc/login on first visit. ClientShell now skips it on /amc paths (also affects production AMC once merged).
- 2026-12-19: Built studio spaces (spec docs/superpowers/specs/2026-12-19-spotlight-studio-spaces-design.md, plan docs/superpowers/plans/2026-12-19-spotlight-studio-spaces.md): migration + RLS test, catalog/device data layer, fake Supabase, home/studio/project views, record-into-project with script autosave and filing. All tests pass in Chrome and Opera GX. NEXT STEP: Daniel runs supabase/migration_studio_spaces.sql in the Supabase SQL editor (STUDIO-SETUP.md "Turn on studios"), then check the preview home screen.
- 2026-12-19: Studio spaces finished and reviewed (fresh reviewer: 0 critical, 4 important fixed in d92e7526, plus M-1). Latest preview: https://blade-bound-website-j3drxch3p-ricekombo-uis-projects.vercel.app/studio. Rulings made during the build:
  - Task 2: Ruling: no unit harness in repo; catalog.ts/device.ts verified by tsc+eslint now and exercised end-to-end by tests/spaces.mjs and tests/studio.mjs in Tasks 4-5 — cost if wrong: a data-layer bug surfaces in Task 4/5 instead of here.
  - Task 3: Ruling: signed-out /studio screen keeps a 'Recordings on this computer' button (local IndexedDB only, no catalogue) — guests have no account and must still reach their own files after a session; spec's 'requires sign-in' is about recording and studios — cost if wrong: one extra button on the sign-in screen.
  - Task 4: Ruling: Record button and Router recording state deferred to Task 5 — Studio props belong to Task 5; keeps Task 4 compiling — cost if wrong: none, Task 5 adds it.
  - Task 4: Ruling: tests/spaces.mjs status wait raised to 1.3 s — autosave debounce is 800 ms by design — cost if wrong: none.
  - Task 4: Ruling: tests/studio.mjs (anonymous solo) now fails by design until Task 5 rewrites it.
  - Task 5: Ruling: Studio takes `project` and `space` but no `onExit` — Leave room already reloads the page, which lands on the same ?project= URL — cost if wrong: none.
  - Task 5: Ruling: catalogue `person` strips the take code from LocalTake.name ("Taylor-mxv…" → "Taylor") via personOf() — names carry a per-take code for grouping — cost if wrong: a person whose real name ends in "-<4-12 lowercase/digits>" loses that suffix in labels.
  - Task 5: Ruling: tests/studio.mjs offline/move counts are 3 files per take (no screen share in that helper), not 4 as the plan's example implied — test bug, not code.
  - Task 5: Ruling: Review Focus #4 (edit then tab closes) — save on pagehide/visibilitychange plus keepalive for bodies < 60 KB (browser cap 64 KB); test fires pagehide and asserts keepalive, because Playwright can't route requests from an unloading page — cost if wrong: a > 60 KB script edited in the final second before closing could be lost.
  - Task 5: Ruling: catalogue uses its own non-singleton browser client (isSingleton:false) with a keepalive fetch, separate from the shared AMC client — cost if wrong: two auth listeners in one tab (both read the same cookie).
  Deferred minor findings (not fixed):
  - M-2 non-network 4xx errors queued forever and retried every load
  - M-3 flushPending can overwrite items queued during a flush (take falls back to Unfiled)
  - M-4 duplicate (device,take) rows invisible under RLS make Move silently no-op
  - M-5 studio_project_space() callable by any authenticated user, reveals a project's studio id
  - M-6 a member could pre-insert another member's device/take id to block its filing
  - M-7 teleprompter save state ("Not saved") not shown in the room
  - M-8 signing in from a shared ?project= link lands on home, not the link
  - M-9 styled copies and crash-recovered takes aren't filed to their project
  - M-10 keepalive 64 KB budget is per page, checked per request
  - M-11 Unfiled rows share one studio/project selection
  - M-12 studio_touch() lacks set search_path (linter notice)
  NEXT STEP: Daniel runs supabase/migration_studio_spaces.sql (STUDIO-SETUP.md "Turn on studios"), then try the preview home screen; then the real guest test.
- 2026-12-22: With Daniel's OK, ran supabase/migration_studio_spaces.sql on the live BladeBound-AMC project (editor text SHA-256 matched the tested file; "Success. No rows returned"). Verified from outside: all three studio tables exist and signed-out access is refused (42501); signed-in use not yet tried. NEXT STEP: Daniel opens the preview /studio, signs in to AMC, creates the Sage Touched studio and a project; then the real guest test. Merge to main only with his OK.
- 2026-12-22: Signed-in use works on the preview: Daniel signed in to AMC, home screen loads, shared studio "Sage Touched" created and still there after reload. NEXT STEP: create an episode project, short solo recording, then the real guest test (Vercel Authentication for previews off during the test, back on after).
