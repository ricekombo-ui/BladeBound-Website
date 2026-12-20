# Spotlight studio spaces: design

Status: approved by Daniel 2026-12-19 ("Mostly script and notes for the edit; sounds right, run with it").

## Intent

Spotlight (`/studio` on bladebound.games, unlisted) should open on a home screen instead of straight into a recording room, Riverside-style. BladeBound records shows such as Sage Touched episode by episode; today every take is a loose file in one browser with nothing tying it to an episode. The goal is one organised place where the team sees what was recorded for which episode, and the host can record straight into an episode.

## Goals

- **Studios.** A signed-in AMC member creates a studio (e.g. "Sage Touched") as **private** (only its creator sees it) or **shared** (every AMC member sees it and can work in it).
- **Projects.** Inside a studio, one project per episode: title, recording date, status (planned / recorded / edited), a **script** and **edit notes**.
- **Record into a project.** Starting a take (solo or room with guests) from a project files every resulting recording under that project, including guests' files that arrive through the call.
- **Recordings list per project.** Every take filed to the project, with person, track type, size, date and which computer holds the file. Files on this computer can be played, downloaded, styled, and downloaded all at once.
- **Script → teleprompter.** The project's script loads into the teleprompter; edits made in the teleprompter save back to the project.
- **Unfiled recordings.** Takes on this computer that belong to no project appear under "Unfiled on this computer" on the home screen, with "Move to project".

## Non-goals

- No online file storage. Files stay on the computer that recorded or received them (decided earlier for cost). The catalogue is metadata only.
- No per-person sharing lists (shared = all AMC members).
- No editing timeline or automatic alignment.
- Guests (invite-link users) get no accounts and never see studios.

## Anti-goals

- A private studio, its projects, scripts, notes or recording list must never be readable by another member or by anyone signed out. Enforced by database row-level security, not just hidden in the page.
- Must not change or risk existing AMC tables or data.
- Must not break the guest invite flow or the direct-to-host file transfer.

## Constraints

- Next.js 16 / React 19, Supabase free tier (auto-pauses after ~7 idle days), Vercel Hobby. Daniel applies SQL himself in the Supabase SQL editor (CLI is not linked). New tables only; no existing table altered, so no backup is required, but the migration must be idempotent and safe to re-run.
- AMC membership = a row in `public.profiles` for the user; helper `public.is_amc_member()` exists in `schema.sql` / `migration_amc_access.sql` (unverified whether applied live, so the new migration re-declares it identically with `create or replace`).
- Signing in uses AMC's existing email/password login with `?next=` return.

## Approaches considered

1. **Catalogue in Supabase, files stay local (chosen).** Studios, projects and a recordings catalogue live in new Supabase tables guarded by RLS; the media stays in each browser's IndexedDB. Shared visibility of *what exists* across the team at zero storage cost. Trade-off: a file can only be opened on the computer that holds it.
2. **Everything local in the browser.** Studios/projects stored in IndexedDB. No database work, but nothing can be shared and a cleared browser loses the organisation. Fails the "shared" goal.
3. **Catalogue plus cloud files (R2 / Supabase Pro).** Anyone could open any recording anywhere, but it adds storage cost Daniel declined. Can be added later on top of approach 1 without redesign.

## Decided design

### Data (new migration `supabase/migration_studio_spaces.sql`)

- `studio_spaces`: id uuid pk, name text (1-80), visibility `private|shared`, owner_id → profiles.id, created_at.
- `studio_projects`: id uuid pk, space_id → studio_spaces (cascade), title text (1-120), record_date date null, status `planned|recorded|edited` default planned, script text default '' (≤ 200k chars), notes text default '' (≤ 200k chars), created_at, updated_at.
- `studio_recordings` (catalogue): id uuid pk, project_id → studio_projects (cascade), take_id uuid (the IndexedDB take id on the holding device), device_id uuid, device_label text (e.g. "Daniel · Opera GX on Windows"), person text (who is on the track), kind `camera|screen|audio|enhanced|styled`, style text null, bytes bigint, mime text, recorded_at timestamptz, added_by → profiles.id, unique (device_id, take_id).
- Helper `studio_can_see(space)`: member AND (shared OR owner = caller's profile). RLS on all three tables for `authenticated` only; `anon` revoked.
  - spaces: select if can-see; insert if owner = caller and member; update/delete only owner.
  - projects: select/insert/update if the parent space is visible to the caller (shared studios are collaborative); delete only by the space owner.
  - recordings: select/insert if the parent space is visible; delete by the member who added the row or the space owner.

### Pages

- `/studio` (no invite in URL): signed out → short screen with **Sign in** (to `/amc/login?next=/studio`); signed in member → **home**: "My studios", "Shared studios" (cards; New studio: name + private/shared), "Unfiled on this computer". Non-member signed in → "This account doesn't have studio access".
- `/studio#invite=…`: unchanged guest flow (lobby, consent, join, auto-send to host).
- `/studio?space=<id>`: studio page: project list (title, date, status, count of recordings), New project, rename/visibility/delete for the owner.
- `/studio?project=<id>`: project page: title/date/status editing, **Record** (opens the existing lobby → room or solo, tagged with this project), Script editor, Edit notes, Recordings list.
- Builder call (plan stage): studio and project pages are views of the single `/studio` page addressed as `/studio?space=<id>` and `/studio?project=<id>`, not separate server routes. The pages carry no data of their own; every read and write goes through Supabase RLS, which is the real access control, and this keeps the guest invite flow on one page. Public nav, footer and the dice intro stay off all `/studio` paths.

### Behaviour

- **Anonymous solo recording ends.** `/studio` without an invite requires sign-in. Guests via invite are unaffected.
- **Device identity.** Each browser gets a random `device_id` in localStorage and a label built from the member's name plus browser/OS. "On this computer" = catalogue row's device_id equals this browser's and the take exists locally.
- **Filing.** In a session started from a project, every take the host saves locally and every guest file the host receives is inserted into `studio_recordings` for that project. Guests' own local copies are not catalogued (they have no account).
- **Moving unfiled takes** inserts catalogue rows for chosen local takes.
- **Deleting a local file** (existing confirm) also deletes its catalogue row when it belongs to this device; the confirm text says so.
- **Script/teleprompter.** Opening Record from a project preloads the project script into the teleprompter; teleprompter edits save to the project (debounced ~1 s; last write wins; shows "Saved"). Notes save the same way on the project page.
- **Offline/failed catalogue writes** never block recording: the local take is always saved; failed catalogue inserts are retried at next home/project load from a small localStorage queue, else the take shows under Unfiled.

### Calls made during the builder check (Claude's, for Daniel to check)

- In a shared studio any member can create and edit projects, scripts and notes, but **only the studio's owner can delete a project**, and only the owner can rename the studio, change private/shared or delete it.
- A catalogue row can be deleted only by the member who added it or the studio owner.
- If the migration hasn't been run yet, the home screen says "Studio database not set up yet" instead of failing; recording into a project waits for it.
- The existing optional cloud-upload pieces (Room uploads, Supabase bucket) stay as they are, still off.

## Left to the builder

Component structure, styling (reuse the Spotlight look, light/dark), exact copy, empty states, test layout. Tests: unit tests for RLS-free logic; Playwright for home → studio → project → record → file appears in project, with Supabase mocked at the network layer; a SQL check script Daniel can run that proves a second member can't read a private studio.

## Follow-ups outside this design

- Daily keep-awake for the free Supabase project (the existing daily cron likely fails because `SUPABASE_SERVICE_ROLE_KEY` isn't set in Vercel).
- Re-add LiveKit settings in Vercel as Secret type.
