// Studios, episode projects and the recordings catalogue, stored in Supabase and
// guarded by row-level security (supabase/migration_studio_spaces.sql). Media never
// goes here: the catalogue only records which computer holds each take.
import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { LocalTake } from "./capture";
import { deviceId, deviceLabel } from "./device";

export type Visibility = "private" | "shared";
export type Status = "planned" | "recorded" | "edited";
export type Space = {
  id: string;
  name: string;
  visibility: Visibility;
  owner_id: string;
  created_at: string;
  mine: boolean;
};
export type Project = {
  id: string;
  space_id: string;
  title: string;
  record_date: string | null;
  status: Status;
  script: string;
  notes: string;
  created_at: string;
  updated_at: string;
};
export type Recording = {
  id: string;
  project_id: string;
  take_id: string;
  device_id: string;
  device_label: string;
  person: string;
  kind: LocalTake["kind"];
  style: string | null;
  bytes: number;
  mime: string;
  recorded_at: string;
  added_by: string | null;
};
export type Me = { profileId: string; name: string };

export class CatalogError extends Error {
  constructor(
    public code: "missing-db" | "not-found" | "denied" | "network",
    message: string,
  ) {
    super(message);
  }
}

type PgError = { code?: string; message?: string } | null;
const QUEUE = "tw-catalog-queue";
let db: SupabaseClient | null = null;
let me: Me | null = null;
// Small writes use keepalive so a script edit made just before the tab closes is
// still delivered; browsers cap keepalive bodies at 64 KB.
const keepalive: typeof fetch = (input, init) =>
  fetch(input, {
    ...init,
    keepalive: typeof init?.body === "string" && init.body.length < 60_000 && init.method !== "GET",
  });
const client = () =>
  (db ??= createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    isSingleton: false,
    global: { fetch: keepalive },
  }));

function fail(error: PgError, status?: number): never {
  const code = error?.code ?? "";
  if (status === 404 || code === "42P01" || code === "PGRST205" || code === "PGRST202")
    throw new CatalogError("missing-db", "Studio database not set up yet.");
  if (status === 401 || status === 403 || code === "42501")
    throw new CatalogError("denied", "You don't have access to this.");
  if (!status || /fetch/i.test(error?.message ?? ""))
    throw new CatalogError("network", "Couldn't reach the studio database. Check your connection.");
  throw new CatalogError("network", error?.message || "Studio database error.");
}

async function run<T>(query: PromiseLike<{ data: T; error: PgError; status: number }>): Promise<T> {
  let result: { data: T; error: PgError; status: number };
  try {
    result = await query;
  } catch {
    throw new CatalogError("network", "Couldn't reach the studio database. Check your connection.");
  }
  if (result.error) fail(result.error, result.status);
  return result.data;
}

export async function whoAmI(): Promise<Me | null> {
  let user;
  try {
    ({
      data: { user },
    } = await client().auth.getUser());
  } catch {
    throw new CatalogError("network", "Couldn't reach the sign-in service.");
  }
  if (!user) return (me = null);
  const row = await run(
    client().from("profiles").select("id, name").eq("user_id", user.id).maybeSingle(),
  );
  if (!row) throw new CatalogError("denied", "This account doesn't have studio access.");
  return (me = { profileId: row.id as string, name: (row.name as string) || "Member" });
}

async function myProfile() {
  const who = me ?? (await whoAmI());
  if (!who) throw new CatalogError("denied", "Sign in to use Spotlight.");
  return who;
}

export async function listSpaces(): Promise<Space[]> {
  const { profileId } = await myProfile();
  const rows = await run(
    client()
      .from("studio_spaces")
      .select("id, name, visibility, owner_id, created_at")
      .order("created_at", { ascending: true }),
  );
  return (rows ?? []).map((s) => ({ ...(s as Omit<Space, "mine">), mine: s.owner_id === profileId }));
}

export async function createSpace(name: string, visibility: Visibility): Promise<Space> {
  const { profileId } = await myProfile();
  const row = await run(
    client()
      .from("studio_spaces")
      .insert({ name: name.trim(), visibility, owner_id: profileId })
      .select("id, name, visibility, owner_id, created_at")
      .single(),
  );
  return { ...(row as Omit<Space, "mine">), mine: true };
}

export async function updateSpace(id: string, patch: Partial<Pick<Space, "name" | "visibility">>) {
  await run(client().from("studio_spaces").update(patch).eq("id", id));
}

export async function deleteSpace(id: string) {
  await run(client().from("studio_spaces").delete().eq("id", id));
}

export async function listProjects(spaceId: string): Promise<(Project & { recordings: number })[]> {
  const rows = await run(
    client()
      .from("studio_projects")
      .select("*, studio_recordings(count)")
      .eq("space_id", spaceId)
      .order("created_at", { ascending: false }),
  );
  return (rows ?? []).map((row) => {
    const { studio_recordings, ...project } = row as Project & { studio_recordings?: { count: number }[] };
    return { ...project, recordings: studio_recordings?.[0]?.count ?? 0 };
  });
}

export async function getSpace(id: string): Promise<Space> {
  const { profileId } = await myProfile();
  const row = await run(
    client().from("studio_spaces").select("id, name, visibility, owner_id, created_at").eq("id", id).maybeSingle(),
  );
  if (!row) throw new CatalogError("not-found", "This studio or project doesn't exist, or it's private.");
  return { ...(row as Omit<Space, "mine">), mine: row.owner_id === profileId };
}

export async function getProject(id: string): Promise<{ project: Project; space: Space }> {
  const row = await run(client().from("studio_projects").select("*").eq("id", id).maybeSingle());
  if (!row) throw new CatalogError("not-found", "This studio or project doesn't exist, or it's private.");
  return { project: row as Project, space: await getSpace((row as Project).space_id) };
}

export async function createProject(spaceId: string, title: string): Promise<Project> {
  return (await run(
    client().from("studio_projects").insert({ space_id: spaceId, title: title.trim() }).select("*").single(),
  )) as Project;
}

export async function updateProject(
  id: string,
  patch: Partial<Pick<Project, "title" | "record_date" | "status" | "script" | "notes">>,
) {
  await run(client().from("studio_projects").update(patch).eq("id", id));
}

export async function deleteProject(id: string) {
  await run(client().from("studio_projects").delete().eq("id", id));
}

export async function listRecordings(projectId: string): Promise<Recording[]> {
  return ((await run(
    client()
      .from("studio_recordings")
      .select("*")
      .eq("project_id", projectId)
      .order("recorded_at", { ascending: false }),
  )) ?? []) as Recording[];
}

// Take names are "<person>-<take code>"; the catalogue shows the person.
export const personOf = (t: { from?: string; name?: string }) =>
  (t.from || (t.name ?? "").replace(/-[0-9a-z]{4,12}$/, "") || "Someone").slice(0, 60);

type Filed = Pick<LocalTake, "id" | "kind" | "style" | "bytes" | "mime" | "created" | "name" | "from">;
const slim = (t: Filed): Filed => ({
  id: t.id,
  kind: t.kind,
  style: t.style,
  bytes: t.bytes,
  mime: t.mime,
  created: t.created,
  name: t.name,
  from: t.from,
});

async function insert(projectId: string, takes: Filed[]) {
  const { profileId, name } = await myProfile();
  const device = deviceId();
  const label = deviceLabel(name);
  await run(
    client()
      .from("studio_recordings")
      .upsert(
        takes.map((t) => ({
          project_id: projectId,
          take_id: t.id,
          device_id: device,
          device_label: label,
          person: personOf(t),
          kind: t.kind,
          style: t.style ?? null,
          bytes: t.bytes,
          mime: t.mime.slice(0, 120),
          recorded_at: new Date(t.created).toISOString(),
          added_by: profileId,
        })),
        { onConflict: "device_id,take_id", ignoreDuplicates: true },
      ),
  );
}

function readQueue(): { projectId: string; takes: Filed[] }[] {
  try {
    const q = JSON.parse(localStorage.getItem(QUEUE) || "[]");
    return Array.isArray(q) ? q : [];
  } catch {
    return [];
  }
}

// Never throws for connectivity: a take that can't be filed now is queued and
// retried by flushPending(); until then it shows as Unfiled on this computer.
export async function fileTakes(projectId: string, takes: Filed[]): Promise<boolean> {
  if (!takes.length) return true;
  try {
    await insert(projectId, takes.map(slim));
    return true;
  } catch (error) {
    if (error instanceof CatalogError && (error.code === "network" || error.code === "missing-db")) {
      localStorage.setItem(QUEUE, JSON.stringify([...readQueue(), { projectId, takes: takes.map(slim) }]));
      return false;
    }
    throw error;
  }
}

export async function flushPending(): Promise<void> {
  const queue = readQueue();
  if (!queue.length) return;
  const left: typeof queue = [];
  for (const item of queue) {
    try {
      await insert(item.projectId, item.takes);
    } catch (error) {
      // A project deleted or hidden meanwhile: drop it; the take stays Unfiled.
      if (error instanceof CatalogError && (error.code === "network" || error.code === "missing-db"))
        left.push(item);
    }
  }
  localStorage.setItem(QUEUE, JSON.stringify(left));
}

export async function filedTakeIds(): Promise<Set<string>> {
  const rows = await run(client().from("studio_recordings").select("take_id").eq("device_id", deviceId()));
  return new Set((rows ?? []).map((r) => r.take_id as string));
}

export async function unfileTake(takeId: string) {
  await run(client().from("studio_recordings").delete().eq("device_id", deviceId()).eq("take_id", takeId));
}
