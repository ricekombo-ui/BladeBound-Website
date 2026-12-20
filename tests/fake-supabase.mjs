// In-browser stand-in for Supabase Auth + PostgREST at http://supabase.test, for
// Playwright tests of the studio home, studios and projects. Build the app with
//   NEXT_PUBLIC_SUPABASE_URL=http://supabase.test NEXT_PUBLIC_SUPABASE_ANON_KEY=test-anon
// It applies the same visibility rules as supabase/migration_studio_spaces.sql
// (proved separately by tests/studio-rls.mjs) so not-found paths are testable.
export const BASE = "http://supabase.test";

export const users = {
  daniel: { id: "00000000-0000-4000-8000-00000000000a", profile: "10000000-0000-4000-8000-00000000000a", name: "Daniel" },
  adam: { id: "00000000-0000-4000-8000-00000000000b", profile: "10000000-0000-4000-8000-00000000000b", name: "Adam" },
  stranger: { id: "00000000-0000-4000-8000-00000000000c", profile: null, name: "Stranger" },
};

const b64url = (s) => Buffer.from(s).toString("base64url");

export async function signIn(context, user) {
  const now = Math.floor(Date.now() / 1000);
  const jwt = [b64url('{"alg":"HS256"}'), b64url(JSON.stringify({ sub: user.id, exp: now + 3600 })), "sig"].join(".");
  const session = {
    access_token: jwt,
    token_type: "bearer",
    expires_in: 3600,
    expires_at: now + 3600,
    refresh_token: "refresh",
    user: { id: user.id, aud: "authenticated", role: "authenticated", email: user.name + "@example.test" },
  };
  await context.addCookies(
    ["127.0.0.1", "localhost"].map((domain) => ({
      name: "sb-supabase-auth-token",
      value: "base64-" + b64url(JSON.stringify(session)),
      domain,
      path: "/",
    })),
  );
}

// state: { db: {studio_spaces, studio_projects, studio_recordings}, offline, missingDb }
export async function fakeSupabase(context, { as, db, missingDb = false } = {}) {
  const state = {
    as,
    missingDb,
    offline: false,
    db: db ?? { studio_spaces: [], studio_projects: [], studio_recordings: [] },
  };
  const profiles = Object.values(users).filter((u) => u.profile);
  const myProfile = () => state.as?.profile ?? null;
  const space = (id) => state.db.studio_spaces.find((s) => s.id === id);
  const seesSpace = (s) => !!s && !!myProfile() && (s.visibility === "shared" || s.owner_id === myProfile());
  const projectSpace = (pid) => space(state.db.studio_projects.find((p) => p.id === pid)?.space_id);
  const visible = {
    profiles: (r) => r.user_id === state.as?.id,
    studio_spaces: (r) => seesSpace(r),
    studio_projects: (r) => seesSpace(space(r.space_id)),
    studio_recordings: (r) => seesSpace(projectSpace(r.project_id)),
  };
  const table = (name) =>
    name === "profiles"
      ? profiles.map((u) => ({ id: u.profile, user_id: u.id, name: u.name }))
      : state.db[name];

  function filter(rows, params) {
    for (const [key, value] of params) {
      if (["select", "order", "on_conflict", "limit", "columns"].includes(key)) continue;
      const [op, ...rest] = value.split(".");
      const arg = rest.join(".");
      if (op === "eq") rows = rows.filter((r) => String(r[key]) === arg);
      else if (op === "in") {
        const set = arg.replace(/^\(|\)$/g, "").split(",");
        rows = rows.filter((r) => set.includes(String(r[key])));
      }
    }
    return rows;
  }
  function shape(rows, params, name) {
    const order = params.get("order");
    if (order) {
      const [col, dir] = order.split(".");
      rows = [...rows].sort((a, b) => (a[col] < b[col] ? -1 : a[col] > b[col] ? 1 : 0) * (dir === "desc" ? -1 : 1));
    }
    const select = params.get("select") || "*";
    return rows.map((r) => {
      const out = {};
      for (const part of select.split(",")) {
        if (part === "*") Object.assign(out, r);
        else if (part.startsWith("studio_recordings(")) {
          out.studio_recordings = [
            { count: state.db.studio_recordings.filter((x) => x.project_id === r.id).length },
          ];
        } else out[part] = r[part];
      }
      return name === "profiles" ? { id: out.id, name: out.name, ...out } : out;
    });
  }
  const now = () => new Date().toISOString();
  const defaults = {
    studio_spaces: (r) => ({ id: crypto.randomUUID(), visibility: "private", created_at: now(), ...r }),
    studio_projects: (r) => ({
      id: crypto.randomUUID(), record_date: null, status: "planned", script: "", notes: "",
      created_at: now(), updated_at: now(), ...r,
    }),
    studio_recordings: (r) => ({ id: crypto.randomUUID(), recorded_at: now(), style: null, ...r }),
  };
  const mayInsert = {
    studio_spaces: (r) => !!myProfile() && r.owner_id === myProfile() && r.name?.trim(),
    studio_projects: (r) => seesSpace(space(r.space_id)) && r.title?.trim(),
    studio_recordings: (r) => seesSpace(projectSpace(r.project_id)) && r.added_by === myProfile(),
  };
  const mayDelete = {
    studio_spaces: (r) => r.owner_id === myProfile(),
    studio_projects: (r) => space(r.space_id)?.owner_id === myProfile(),
    studio_recordings: (r) => r.added_by === myProfile() || projectSpace(r.project_id)?.owner_id === myProfile(),
  };
  const mayUpdate = {
    studio_spaces: (r) => r.owner_id === myProfile(),
    studio_projects: (r) => seesSpace(space(r.space_id)),
    studio_recordings: () => false,
  };

  await context.route(BASE + "/**", async (route) => {
    if (state.offline) return route.abort();
    const req = route.request();
    const url = new URL(req.url());
    const json = (status, body) =>
      route.fulfill({ status, contentType: "application/json", body: body === undefined ? "" : JSON.stringify(body) });
    if (url.pathname === "/auth/v1/user") {
      return state.as ? json(200, { id: state.as.id, aud: "authenticated", role: "authenticated" }) : json(401, { message: "no session" });
    }
    const m = /^\/rest\/v1\/(\w+)$/.exec(url.pathname);
    if (!m) return json(404, { message: "not handled" });
    const name = m[1];
    if (state.missingDb && name !== "profiles")
      return json(404, { code: "PGRST205", message: `Could not find the table 'public.${name}'` });
    if (!state.as) return json(401, { message: "JWT required" });
    const params = url.searchParams;
    const single = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
    const method = req.method();
    if (method === "GET") {
      const rows = shape(filter(table(name).filter(visible[name]), params), params, name);
      if (single) return rows.length === 1 ? json(200, rows[0]) : json(406, { code: "PGRST116", message: "0 rows" });
      return json(200, rows);
    }
    const prefer = req.headers()["prefer"] || "";
    if (method === "POST") {
      let body = req.postDataJSON();
      body = Array.isArray(body) ? body : [body];
      const made = [];
      for (const raw of body) {
        const row = defaults[name](raw);
        if (!mayInsert[name](row)) return json(403, { code: "42501", message: "row-level security" });
        if (name === "studio_recordings" && table(name).some((r) => r.device_id === row.device_id && r.take_id === row.take_id)) {
          if (prefer.includes("ignore-duplicates")) continue;
          return json(409, { code: "23505", message: "duplicate" });
        }
        table(name).push(row);
        made.push(row);
      }
      if (!prefer.includes("return=representation")) return json(201);
      const rows = shape(made, params, name);
      return single ? json(201, rows[0]) : json(201, rows);
    }
    const hits = filter(table(name).filter(visible[name]), params);
    if (method === "PATCH") {
      // Tests can delay or fail a PATCH: return true from beforePatch if it handled the route.
      if (state.beforePatch && (await state.beforePatch(route, req))) return;
      const patch = req.postDataJSON();
      for (const r of hits.filter(mayUpdate[name])) Object.assign(r, patch, name === "studio_projects" ? { updated_at: now() } : {});
      return json(204);
    }
    if (method === "DELETE") {
      const gone = new Set(hits.filter(mayDelete[name]));
      state.db[name] = table(name).filter((r) => !gone.has(r));
      if (name === "studio_spaces") {
        const ids = new Set([...gone].map((s) => s.id));
        state.db.studio_projects = state.db.studio_projects.filter((p) => !ids.has(p.space_id));
      }
      if (name === "studio_projects") {
        const ids = new Set([...gone].map((p) => p.id));
        state.db.studio_recordings = state.db.studio_recordings.filter((r) => !ids.has(r.project_id));
      }
      return json(204);
    }
    return json(405, { message: "method" });
  });
  return state;
}
