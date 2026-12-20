-- Spotlight studio spaces: studios, episode projects and a recordings catalogue.
-- Creates three NEW tables and their access rules. It does not alter any existing
-- table, and it is safe to run more than once.
-- How to apply: Supabase dashboard → SQL Editor → New query → paste this file → Run.
-- Access: private studios are visible only to their creator; shared studios to every
-- AMC member (a row in public.profiles). Signed-out visitors get nothing.

-- Same definition as schema.sql / migration_amc_access.sql (re-declared in case that
-- migration was never applied).
create or replace function public.is_amc_member()
returns boolean language sql stable security definer
set search_path = pg_catalog, public
as $$ select exists (select 1 from public.profiles where user_id = auth.uid()) $$;
revoke all on function public.is_amc_member() from public, anon;
grant execute on function public.is_amc_member() to authenticated;

create table if not exists public.studio_spaces (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(btrim(name)) between 1 and 80),
  visibility  text not null default 'private' check (visibility in ('private', 'shared')),
  -- restrict: removing a member who owns studios must not wipe the team's episodes;
  -- hand the studio over (or delete it) first.
  owner_id    uuid not null references public.profiles(id) on delete restrict,
  created_at  timestamptz not null default now()
);

create table if not exists public.studio_projects (
  id           uuid primary key default gen_random_uuid(),
  space_id     uuid not null references public.studio_spaces(id) on delete cascade,
  title        text not null check (char_length(btrim(title)) between 1 and 120),
  record_date  date,
  status       text not null default 'planned' check (status in ('planned', 'recorded', 'edited')),
  script       text not null default '' check (char_length(script) <= 200000),
  notes        text not null default '' check (char_length(notes) <= 200000),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'studio_spaces_owner_id_fkey' and confdeltype = 'c') then
    alter table public.studio_spaces drop constraint studio_spaces_owner_id_fkey;
    alter table public.studio_spaces add constraint studio_spaces_owner_id_fkey
      foreign key (owner_id) references public.profiles(id) on delete restrict;
  end if;
end $$;

create index if not exists studio_projects_space_idx on public.studio_projects (space_id);

create table if not exists public.studio_recordings (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null references public.studio_projects(id) on delete cascade,
  take_id       uuid not null,
  device_id     uuid not null,
  device_label  text not null default '' check (char_length(device_label) <= 120),
  person        text not null default '' check (char_length(person) <= 60),
  kind          text not null check (kind in ('camera', 'screen', 'audio', 'enhanced', 'styled')),
  style         text check (char_length(style) <= 24),
  bytes         bigint not null default 0 check (bytes >= 0),
  mime          text not null default '' check (char_length(mime) <= 120),
  recorded_at   timestamptz not null default now(),
  added_by      uuid references public.profiles(id) on delete set null,
  unique (device_id, take_id)
);
create index if not exists studio_recordings_project_idx on public.studio_recordings (project_id);

create or replace function public.studio_touch()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists studio_projects_touch on public.studio_projects;
create trigger studio_projects_touch before update on public.studio_projects
  for each row execute function public.studio_touch();

-- Helpers run with definer rights so policies can look at parent rows without recursion.
create or replace function public.studio_my_profile()
returns uuid language sql stable security definer
set search_path = pg_catalog, public
as $$ select id from public.profiles where user_id = auth.uid() $$;

create or replace function public.studio_can_see(space uuid)
returns boolean language sql stable security definer
set search_path = pg_catalog, public
as $$
  select public.is_amc_member() and exists (
    select 1 from public.studio_spaces s
    where s.id = space and (s.visibility = 'shared' or s.owner_id = public.studio_my_profile())
  )
$$;

create or replace function public.studio_owns(space uuid)
returns boolean language sql stable security definer
set search_path = pg_catalog, public
as $$
  select public.is_amc_member() and exists (
    select 1 from public.studio_spaces s where s.id = space and s.owner_id = public.studio_my_profile()
  )
$$;

create or replace function public.studio_project_space(project uuid)
returns uuid language sql stable security definer
set search_path = pg_catalog, public
as $$ select space_id from public.studio_projects where id = project $$;

do $$
declare f text;
begin
  foreach f in array array[
    'studio_my_profile()', 'studio_can_see(uuid)', 'studio_owns(uuid)', 'studio_project_space(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

alter table public.studio_spaces enable row level security;
alter table public.studio_projects enable row level security;
alter table public.studio_recordings enable row level security;

revoke all on public.studio_spaces, public.studio_projects, public.studio_recordings from anon;
revoke update on public.studio_spaces, public.studio_projects, public.studio_recordings from authenticated;
grant select, insert, delete
  on public.studio_spaces, public.studio_projects, public.studio_recordings to authenticated;
-- Column-level updates: a studio can't change owner, and a project can't be moved
-- to another studio (which would act as a delete by a non-owner).
grant update (name, visibility) on public.studio_spaces to authenticated;
grant update (title, record_date, status, script, notes) on public.studio_projects to authenticated;

drop policy if exists studio_spaces_read on public.studio_spaces;
create policy studio_spaces_read on public.studio_spaces for select to authenticated
  using (public.is_amc_member() and (visibility = 'shared' or owner_id = public.studio_my_profile()));
drop policy if exists studio_spaces_create on public.studio_spaces;
create policy studio_spaces_create on public.studio_spaces for insert to authenticated
  with check (public.is_amc_member() and owner_id = public.studio_my_profile());
drop policy if exists studio_spaces_change on public.studio_spaces;
create policy studio_spaces_change on public.studio_spaces for update to authenticated
  using (public.is_amc_member() and owner_id = public.studio_my_profile())
  with check (public.is_amc_member() and owner_id = public.studio_my_profile());
drop policy if exists studio_spaces_remove on public.studio_spaces;
create policy studio_spaces_remove on public.studio_spaces for delete to authenticated
  using (public.is_amc_member() and owner_id = public.studio_my_profile());

drop policy if exists studio_projects_read on public.studio_projects;
create policy studio_projects_read on public.studio_projects for select to authenticated
  using (public.studio_can_see(space_id));
drop policy if exists studio_projects_create on public.studio_projects;
create policy studio_projects_create on public.studio_projects for insert to authenticated
  with check (public.studio_can_see(space_id));
drop policy if exists studio_projects_change on public.studio_projects;
create policy studio_projects_change on public.studio_projects for update to authenticated
  using (public.studio_can_see(space_id)) with check (public.studio_can_see(space_id));
drop policy if exists studio_projects_remove on public.studio_projects;
create policy studio_projects_remove on public.studio_projects for delete to authenticated
  using (public.studio_owns(space_id));

drop policy if exists studio_recordings_read on public.studio_recordings;
create policy studio_recordings_read on public.studio_recordings for select to authenticated
  using (public.studio_can_see(public.studio_project_space(project_id)));
drop policy if exists studio_recordings_create on public.studio_recordings;
create policy studio_recordings_create on public.studio_recordings for insert to authenticated
  with check (
    public.studio_can_see(public.studio_project_space(project_id))
    and added_by = public.studio_my_profile()
  );
drop policy if exists studio_recordings_remove on public.studio_recordings;
create policy studio_recordings_remove on public.studio_recordings for delete to authenticated
  using (
    public.studio_can_see(public.studio_project_space(project_id))
    and (added_by = public.studio_my_profile() or public.studio_owns(public.studio_project_space(project_id)))
  );
