# Spotlight Studio Spaces Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give Spotlight a signed-in home screen with private/shared studios, episode projects (script, edit notes, status) and a recordings catalogue, while media stays on the computer that holds it.

**Architecture:** Three new Supabase tables guarded by RLS hold studios, projects and a catalogue of recordings; the browser talks to them with the existing `@supabase/ssr` browser client, as AMC pages do. `/studio` becomes a small router: invite hash → existing guest flow; otherwise signed-in home, `?space=`, `?project=` views. Recording from a project reuses the existing `Studio` component with a `project` prop that preloads the script and files every saved or received take.

**Tech Stack:** Next.js 16 / React 19 / TypeScript, `@supabase/ssr` + `@supabase/supabase-js`, IndexedDB (`src/lib/studio/capture.ts`), Playwright (`playwright-core`, system Chrome / Opera GX), `@electric-sql/pglite` (dev only, RLS tests).

**Spec:** `docs/superpowers/specs/2026-12-19-spotlight-studio-spaces-design.md`

## Global Constraints

- New tables only: `studio_spaces`, `studio_projects`, `studio_recordings`. No existing table altered. Migration idempotent (`if not exists`, `drop policy if exists`, `create or replace`).
- `visibility` ∈ `private|shared`; `status` ∈ `planned|recorded|edited`; `kind` ∈ `camera|screen|audio|enhanced|styled`.
- Lengths: space name 1–80, project title 1–120, script ≤ 200000 chars, notes ≤ 200000 chars.
- RLS for `authenticated` only; `anon` gets nothing. Private studio and children readable only by owner; shared by any AMC member. Project delete, space update/delete: owner only. Recording delete: `added_by` = caller or space owner.
- Anonymous solo recording ends: `/studio` without `#invite=` requires a signed-in AMC member. Guest invite flow and guest → host transfer unchanged.
- A failed catalogue write never blocks or loses a local recording.
- Sign-in link: `/amc/login?next=/studio` (existing `safeNext`).
- Keep `/studio` noindex headers, no public nav/footer/dice intro on `/studio`.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never commit `.env*` or `.claude/`.

## Review Focus

1. **A second member opening a private studio's link** (`/studio?space=<id>` or `?project=<id>`) must see "not found", not the data. Pinned in Task 1 (RLS) and Task 4 (UI shows not-found when the query returns no row).
2. **Database not migrated yet** (PostgREST 404 / `42P01` "relation does not exist"): home shows "Studio database not set up yet", recording solo still impossible but nothing crashes. Pinned in Task 4.
3. **Catalogue insert fails while recording** (network down, Supabase paused): take still saved locally, queued, retried on next load; until then it appears under Unfiled. Pinned in Task 5.
4. **Script edited in the teleprompter during a take, then the tab closes**: debounced save must flush on `pagehide`; last write wins. Pinned in Task 5.
5. **Guest opens a plain `/studio` link without the invite hash** (e.g. hash stripped by a chat app): sees the sign-in screen with a line "Guests: open the full invite link your host sent", not a crash. Pinned in Task 4.

---

### Task 1: Migration and RLS proof

**Files:**
- Create: `supabase/migration_studio_spaces.sql`
- Create: `tests/studio-rls.mjs`
- Modify: `package.json` (devDependency `@electric-sql/pglite`)

**Interfaces:**
- Produces: tables/columns exactly as the spec's Data section; function `public.studio_can_see(space uuid) returns boolean` (security definer, `search_path = pg_catalog, public`); `public.studio_my_profile() returns uuid` (caller's `profiles.id`); re-declared `public.is_amc_member()` identical to `schema.sql`. Trigger keeps `studio_projects.updated_at` current. Grants: `select, insert, update, delete` on the three tables to `authenticated`; `revoke all … from anon`.

- [ ] **Step 1: Install PGlite as a dev dependency**
Run: `npm install --save-dev @electric-sql/pglite@0.6.3`
Expected: `package.json` devDependencies lists it; `git diff package-lock.json` only adds pglite.

- [ ] **Step 2: Write the failing RLS test `tests/studio-rls.mjs`**
Boots PGlite, creates stubs: schema `auth` with `auth.users(id uuid)` and `auth.uid()` returning `current_setting('request.jwt.claim.sub', true)::uuid`; roles `anon`, `authenticated`; `public.profiles` as in `schema.sql` lines 8–16. Seeds users A, B (members) and C (no profile). Runs the migration file (twice, to prove idempotence). Helper `as(user, sql)` = `set role authenticated; set request.jwt.claim.sub = …`. Assertions:
```js
// A creates private space P and shared space S, a project in each, a recording in each.
assert.equal((await as(B, "select count(*) from studio_spaces where id = $P")).n, 0);
assert.equal((await as(B, "select count(*) from studio_projects where space_id = $P")).n, 0);
assert.equal((await as(B, "select count(*) from studio_recordings r join studio_projects p on p.id = r.project_id where p.space_id = $P")).n, 0);
assert.equal((await as(B, "select count(*) from studio_spaces where id = $S")).n, 1);
await as(B, "insert into studio_projects(space_id,title) values ($S,'Ep 2')");      // allowed
await assert.rejects(as(B, "insert into studio_projects(space_id,title) values ($P,'x')")); // denied
assert.equal(rowCount(await as(B, "delete from studio_projects where space_id = $S")), 0); // owner-only delete
assert.equal(rowCount(await as(B, "update studio_spaces set name='x' where id = $S")), 0);
assert.equal((await as(C, "select count(*) from studio_spaces")).n, 0);            // non-member
await assert.rejects(asAnon("select * from studio_spaces"));                         // anon: no grant
await assert.rejects(as(A, "insert into studio_spaces(name,visibility,owner_id) values ('x','private', $B_PROFILE)")); // can't create for someone else
await assert.rejects(as(A, "insert into studio_spaces(name,visibility,owner_id) values ('','private', $A_PROFILE)"));  // name length
```
Ends with `console.log("PASS")`.

- [ ] **Step 3: Run it to see it fail**
Run: `node tests/studio-rls.mjs` — Expected: FAIL (migration file missing).

- [ ] **Step 4: Write `supabase/migration_studio_spaces.sql`** per the Interfaces block and Global Constraints. Header comment: what it creates, that it alters no existing table, safe to re-run, paste into Supabase SQL editor.

- [ ] **Step 5: Run it to see it pass**
Run: `node tests/studio-rls.mjs` — Expected: `PASS`.

- [ ] **Step 6: Commit** `supabase/migration_studio_spaces.sql tests/studio-rls.mjs package.json package-lock.json` — "Add studio spaces schema with row-level security".

### Task 2: Data layer and device identity

**Files:**
- Create: `src/lib/studio/catalog.ts`
- Create: `src/lib/studio/device.ts`

**Interfaces:**
- Produces (`catalog.ts`, all async, all throw `CatalogError` with `code: "missing-db" | "not-found" | "denied" | "network"`):
  - types `Space {id,name,visibility,owner_id,created_at,mine:boolean}`, `Project {id,space_id,title,record_date,status,script,notes,created_at,updated_at}`, `Recording {id,project_id,take_id,device_id,device_label,person,kind,style,bytes,mime,recorded_at,added_by}`
  - `whoAmI(): Promise<{ profileId: string; name: string } | null>` (null = signed out; throws `denied` for signed-in non-member)
  - `listSpaces()`, `createSpace(name, visibility)`, `updateSpace(id, patch)`, `deleteSpace(id)`
  - `listProjects(spaceId)` (each with `recordings: number`), `getProject(id)` → `{ project, space }`, `createProject(spaceId, title)`, `updateProject(id, patch)`, `deleteProject(id)`
  - `listRecordings(projectId)`, `fileTakes(projectId, takes: LocalTake[])`, `unfileTake(takeId)` (this device's row), `filedTakeIds(): Promise<Set<string>>` (this device)
  - `flushPending()` — retries queued `fileTakes` calls stored in localStorage key `tw-catalog-queue`; `fileTakes` enqueues on `network`/`missing-db` failure instead of throwing.
- Produces (`device.ts`): `deviceId(): string` (uuid in localStorage `tw-device`), `deviceLabel(name: string): string` → `"<name> · <Browser> on <OS>"` (Opera GX detected via `navigator.userAgent` containing `OPR/` plus `navigator.userAgentData?.brands` "Opera GX"; fall back to `Opera`).
- Error mapping: PostgREST status 404 or code `42P01`/`PGRST205` → `missing-db`; zero rows on single fetch → `not-found`; 401/403/`42501` → `denied`; `TypeError` fetch → `network`.

- [ ] **Step 1:** Implement both files (behaviour is exercised end-to-end by Task 4/5 tests against the fake backend; no separate unit harness exists in this repo).
- [ ] **Step 2:** Run `npx tsc --noEmit -p .` and `npx eslint src/lib/studio` — Expected: no output / 0 errors.
- [ ] **Step 3: Commit** — "Add studio catalogue data layer and device identity".

### Task 3: Fake Supabase for browser tests

**Files:**
- Create: `tests/fake-supabase.mjs`

**Interfaces:**
- Produces: `export async function fakeSupabase(context, { user, profile, tables, missingDb, offline })` that registers `context.route("http://supabase.test/**", …)` and returns `{ db }` (in-memory arrays per table). Handles: `GET /auth/v1/user` (200 with `user` or 401), PostgREST `GET/POST/PATCH/DELETE /rest/v1/<table>` with `eq.`, `in.`, `order`, `select=*` plus embedded count `studio_recordings(count)`, `Prefer: return=representation`, `Accept: application/vnd.pgrst.object+json` (single → 406 when 0 rows). Applies the spec's visibility rules in JS (owner or shared) so UI not-found paths are testable. `missingDb` → 404 `{code:"PGRST205"}`; `offline` → `route.abort()`.
- Also `export async function signIn(context, user)` setting the `@supabase/ssr` auth cookie `sb-supabase-auth-token` (base64 session JSON with `access_token`, `expires_at` +1h, `user`).
- Test build env: server started with `NEXT_PUBLIC_SUPABASE_URL=http://supabase.test NEXT_PUBLIC_SUPABASE_ANON_KEY=test-anon` at **build** time (`npm run build` with those vars, output to the normal `.next`).

- [ ] **Step 1:** Implement; smoke it from Task 4's first test.
- [ ] **Step 2: Commit** with Task 4.

### Task 4: Home, studio and project views

**Files:**
- Create: `src/app/studio/Home.tsx` (home: My studios / Shared studios / Unfiled on this computer / New studio)
- Create: `src/app/studio/SpaceView.tsx` (project list, New project, owner controls)
- Create: `src/app/studio/ProjectView.tsx` (title/date/status, Script, Edit notes, Recordings list, Record button)
- Create: `src/app/studio/Router.tsx` (client: reads `location.hash`/`location.search`, renders `Studio` guest flow, sign-in screen, `Home`, `SpaceView`, `ProjectView`)
- Modify: `src/app/studio/page.tsx` (render `Router` instead of `Studio`)
- Modify: `src/components/layout/ClientShell.tsx` (`pathname.startsWith("/studio")`)
- Test: `tests/spaces.mjs`

**Interfaces:**
- Consumes: Task 2 functions; `listTakes`, `readTake` from `capture.ts`; existing `Files` row actions for local takes (play/download/style) reused by importing `LocalFile` (export it from `Files.tsx`).
- Produces: `ProjectView` calls `onRecord(project: Project)`; `Router` renders `<Studio project={project} onExit={() => …} />` (Task 5 adds the prop).
- Copy (exact): signed-out title "Sign in to use Spotlight", button "Sign in", guest hint "Guests: open the full invite link your host sent."; non-member "This account doesn't have studio access."; missing DB "Studio database not set up yet. Run the setup step in STUDIO-SETUP.md."; not found "This studio or project doesn't exist, or it's private."; recording elsewhere "On <device_label>".

- [ ] **Step 1: Write failing `tests/spaces.mjs`** using Task 3 with users A (Daniel) and B (Adam):
  - signed out → text "Sign in to use Spotlight" and link href `/amc/login?next=/studio`, plus guest hint.
  - A: create studio "Sage Touched" (private) → card under My studios; open it; create project "Episode 12"; open it; type script "Hello there." and notes "Cut the intro."; reload → both persisted in fake db; set status "recorded".
  - B signed in: `/studio?space=<A's private id>` → "This studio or project doesn't exist, or it's private."
  - A makes it shared → B sees it under Shared studios, can open Episode 12, sees no Delete project button.
  - `missingDb: true` → "Studio database not set up yet."
  - Unfiled with no local takes → "Nothing unfiled on this computer." (populated Unfiled and Move to project are tested in Task 5).
  - Fake db seeded with a recording row for Episode 12 from another device labelled "Adam · Chrome on Windows" → project page shows "On Adam · Chrome on Windows" and no Play button for it.
- [ ] **Step 2:** Build with test env, start on 3472, run → FAIL.
- [ ] **Step 3:** Implement the views and router.
- [ ] **Step 4:** Run `tests/spaces.mjs` (Chrome and `STUDIO_BROWSER` Opera GX) → PASS; `tests/studio.mjs` updated in Task 5.
- [ ] **Step 5: Commit** — "Add Spotlight home, studio and project views".

### Task 5: Record into a project

**Files:**
- Modify: `src/app/studio/Studio.tsx` (prop `project?: Project`, `onExit?: () => void`; lobby header shows "Recording for <studio> · <episode>"; solo and room both allowed only when `project` set or guest)
- Modify: `src/app/studio/Tools.tsx` (`Prompter` props `initial?: string`, `onChange?: (text) => void`; when `initial` given, it replaces the localStorage script)
- Modify: `src/lib/studio/recording.ts` (export `onSaved(listener: (take: LocalTake) => void): () => void`, called after each `save`)
- Modify: `src/app/studio/Files.tsx` (delete confirm adds "It is also removed from the project list." when filed; calls `unfileTake`)
- Modify: `tests/studio.mjs` (sign in via fake backend, record from a project instead of anonymous solo)

**Interfaces:**
- Consumes: Task 2 `fileTakes`, `unfileTake`, `updateProject`, `flushPending`; `receiveFiles` `received` callback (extend it to pass the `LocalTake` it finished: `received: (from: string, take: LocalTake) => void` in `transfer.ts` and `room.ts`).
- Behaviour: host-saved takes and received takes → `fileTakes(project.id, [take])`; Prompter changes → `updateProject(id, { script })` debounced 1000 ms, flushed on `pagehide`; on mount and on Home load → `flushPending()`.

- [ ] **Step 1: Extend `tests/studio.mjs` (failing):** signed in as A with project "Episode 12" containing script "Line one."; open `/studio?project=<id>` → Record → lobby shows "Recording for Sage Touched · Episode 12"; teleprompter shows "Line one."; edit to "Line two." → within 2 s fake db project script is "Line two."; record 1.4 s, stop → fake db has 4 `studio_recordings` rows for the project with this device id; Exit → project page lists 4 recordings with Play; delete one → 3 rows.
- [ ] **Step 2: Add offline case:** same flow with `offline: true` during Stop, then go online and reload home → rows appear (queue flushed); while offline the takes show under Unfiled.
- [ ] **Step 2b: Add Move to project case:** after the offline take, remove `tw-catalog-queue` from localStorage (simulating legacy unfiled takes), go online, reload home → Unfiled lists the takes; choose "Move to project" → Sage Touched → Episode 12 on one → it disappears from Unfiled and appears in the project list.
- [ ] **Step 3:** Run → FAIL. **Step 4:** Implement (Home's Unfiled = local takes whose ids are not in `filedTakeIds()`; Move uses `fileTakes`). **Step 5:** Run `tests/studio.mjs`, `tests/spaces.mjs`, `tests/styles.mjs`, `tests/transfer.mjs` in Chrome and Opera GX → all PASS; `npm run lint` 0 errors; `npm run build` OK.
- [ ] **Step 6: Commit** — "Record into studio projects and file every take".

### Task 6: Setup docs and hand-over

**Files:**
- Modify: `STUDIO-SETUP.md` (new first section "Turn on studios": Supabase → SQL Editor → New query → paste `supabase/migration_studio_spaces.sql` → Run → expect "Success. No rows returned")
- Modify: `STUDIO.md`, `TAKEWELL-PROGRESS.md`

- [ ] **Step 1:** Write the docs; run `node tests/studio-rls.mjs` once more.
- [ ] **Step 2: Commit and push** the branch; confirm the Vercel preview for `blade-bound-website` builds (`success` status on the commit).
