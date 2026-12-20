import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// Proves supabase/migration_studio_spaces.sql row-level security in a throwaway
// in-memory Postgres with Supabase-like roles. Run: node tests/studio-rls.mjs
(async () => {
  const db = new PGlite();
  const A = "00000000-0000-4000-8000-00000000000a"; // Daniel (member)
  const B = "00000000-0000-4000-8000-00000000000b"; // Adam (member)
  const C = "00000000-0000-4000-8000-00000000000c"; // signed in, no profile
  await db.exec(`
    create role anon nologin; create role authenticated nologin;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;
    grant usage on schema public to anon, authenticated;
    create table public.profiles (
      id uuid primary key default gen_random_uuid(),
      user_id uuid references auth.users(id) on delete cascade not null unique,
      name text not null,
      role text not null default 'member',
      avatar_color text not null default '#d56047',
      email text,
      created_at timestamptz default now() not null
    );
    alter table public.profiles enable row level security;
    insert into auth.users values ('${A}'), ('${B}'), ('${C}');
    insert into public.profiles (user_id, name) values ('${A}', 'Daniel'), ('${B}', 'Adam');
  `);
  const migration = readFileSync(new URL("../supabase/migration_studio_spaces.sql", import.meta.url), "utf8");
  await db.exec(migration);
  await db.exec(migration); // safe to re-run

  const profile = async (user) =>
    (await db.query(`select id from public.profiles where user_id = '${user}'`)).rows[0].id;
  const PA = await profile(A);
  const PB = await profile(B);
  async function as(user, sql) {
    await db.exec(`reset role; set request.jwt.claim.sub = '${user ?? ""}'; set role ${user ? "authenticated" : "anon"};`);
    try {
      return await db.query(sql);
    } finally {
      await db.exec("reset role;");
    }
  }
  const count = async (user, sql) => Number((await as(user, sql)).rows[0].n);

  const P = (await as(A, `insert into studio_spaces (name, visibility, owner_id) values ('Private show', 'private', '${PA}') returning id`)).rows[0].id;
  const S = (await as(A, `insert into studio_spaces (name, visibility, owner_id) values ('Sage Touched', 'shared', '${PA}') returning id`)).rows[0].id;
  const PP = (await as(A, `insert into studio_projects (space_id, title) values ('${P}', 'Secret ep') returning id`)).rows[0].id;
  const SP = (await as(A, `insert into studio_projects (space_id, title) values ('${S}', 'Episode 12') returning id`)).rows[0].id;
  const rec = (project, take) => `insert into studio_recordings (project_id, take_id, device_id, device_label, person, kind, bytes, mime, recorded_at, added_by)
    values ('${project}', '${take}', '11111111-1111-4111-8111-111111111111', 'Daniel · Opera GX on Windows', 'Daniel', 'camera', 1000, 'video/webm', now(), '${PA}') returning id`;
  await as(A, rec(PP, "22222222-2222-4222-8222-222222222222"));
  await as(A, rec(SP, "33333333-3333-4333-8333-333333333333"));

  // Private studio and everything in it: invisible to another member.
  assert.equal(await count(B, `select count(*) n from studio_spaces where id = '${P}'`), 0);
  assert.equal(await count(B, `select count(*) n from studio_projects where space_id = '${P}'`), 0);
  assert.equal(await count(B, `select count(*) n from studio_recordings where project_id = '${PP}'`), 0);
  assert.equal(await count(A, `select count(*) n from studio_spaces where id = '${P}'`), 1);
  // Shared studio: visible and collaborative.
  assert.equal(await count(B, `select count(*) n from studio_spaces where id = '${S}'`), 1);
  assert.equal(await count(B, `select count(*) n from studio_recordings where project_id = '${SP}'`), 1);
  await as(B, `insert into studio_projects (space_id, title) values ('${S}', 'Ep 13')`);
  assert.equal((await as(B, `update studio_projects set notes = 'Cut intro' where id = '${SP}'`)).affectedRows, 1);
  await assert.rejects(as(B, `insert into studio_projects (space_id, title) values ('${P}', 'x')`));
  // Owner-only: delete projects, rename/delete studios.
  assert.equal((await as(B, `delete from studio_projects where space_id = '${S}'`)).affectedRows, 0);
  assert.equal((await as(B, `update studio_spaces set name = 'x' where id = '${S}'`)).affectedRows, 0);
  assert.equal((await as(B, `delete from studio_spaces where id = '${S}'`)).affectedRows, 0);
  // Recording rows: only the adder or the studio owner may delete.
  assert.equal((await as(B, `delete from studio_recordings where project_id = '${SP}'`)).affectedRows, 0);
  // Non-members and signed-out visitors get nothing.
  assert.equal(await count(C, "select count(*) n from studio_spaces"), 0);
  await assert.rejects(as(C, `insert into studio_spaces (name, visibility, owner_id) values ('x', 'private', '${PA}')`));
  await assert.rejects(as(null, "select * from studio_spaces"));
  // No creating studios for someone else; field limits hold.
  await assert.rejects(as(A, `insert into studio_spaces (name, visibility, owner_id) values ('x', 'private', '${PB}')`));
  await assert.rejects(as(A, `insert into studio_spaces (name, visibility, owner_id) values ('', 'private', '${PA}')`));
  await assert.rejects(as(A, `insert into studio_spaces (name, visibility, owner_id) values ('x', 'public', '${PA}')`));
  await assert.rejects(as(A, `insert into studio_projects (space_id, title, status) values ('${S}', 'x', 'done')`));
  // A project can't be moved to another studio (that would be a delete by a non-owner).
  const BP = (await as(B, `insert into studio_spaces (name, visibility, owner_id) values ('Adam private', 'private', '${PB}') returning id`)).rows[0].id;
  await assert.rejects(as(B, `update studio_projects set space_id = '${BP}' where id = '${SP}'`));
  await assert.rejects(as(A, `update studio_projects set space_id = '${P}' where id = '${SP}'`));
  await assert.rejects(as(A, `update studio_spaces set owner_id = '${PB}' where id = '${S}'`));
  // Removing a member who owns studios must not wipe the team's work.
  await assert.rejects(db.query(`delete from public.profiles where id = '${PA}'`));
  assert.equal(await count(B, `select count(*) n from studio_projects where id = '${SP}'`), 1);
  // Owner can delete; children cascade.
  assert.equal((await as(A, `delete from studio_spaces where id = '${P}'`)).affectedRows, 1);
  assert.equal(await count(A, `select count(*) n from studio_projects where id = '${PP}'`), 0);
  // updated_at moves on edit.
  const before = (await as(A, `select updated_at from studio_projects where id = '${SP}'`)).rows[0].updated_at;
  await new Promise((r) => setTimeout(r, 20));
  await as(A, `update studio_projects set script = 'Hello' where id = '${SP}'`);
  const after = (await as(A, `select updated_at from studio_projects where id = '${SP}'`)).rows[0].updated_at;
  assert.ok(after > before, "updated_at advances");
  console.log("PASS");
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
