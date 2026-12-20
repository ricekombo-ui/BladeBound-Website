import { NextRequest, NextResponse } from "next/server";
import { AccessToken, RoomServiceClient } from "livekit-server-sdk";
import { SignJWT, jwtVerify } from "jose";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";

const bucket = "studio-originals";
// Six people, each with camera, mic, enhanced voice and screen, over several takes.
const maxFiles = 120;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const reply = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
const failure = (error: string, status = 400) => reply({ error }, status);

async function isHost() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) return false;
  const db = await createClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) return false;
  const { data } = await db.from("profiles").select("id").eq("user_id", user.id).maybeSingle();
  return !!data;
}

export async function POST(req: NextRequest) {
  const origin = req.headers.get("origin");
  // Next can canonicalize loopback addresses to localhost in nextUrl.
  if (
    !origin ||
    origin !== req.nextUrl.protocol + "//" + req.headers.get("host") ||
    !req.headers.get("content-type")?.startsWith("application/json")
  )
    return failure("Invalid request.", 403);
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return failure("Invalid request.");
  const { action, name, invite, ticket } = body;
  const {
    LIVEKIT_URL: url,
    LIVEKIT_API_KEY: key,
    LIVEKIT_API_SECRET: secret,
    STUDIO_SIGNING_SECRET: signing,
    NEXT_PUBLIC_SUPABASE_URL: base,
    SUPABASE_SERVICE_ROLE_KEY: service,
  } = process.env;
  const rooms = !!(url && key && secret && signing && signing.length >= 32);
  const uploads = !!(
    service &&
    base &&
    signing &&
    signing.length >= 32 &&
    process.env.STUDIO_UPLOADS === "enabled"
  );
  const maxBytes = Math.floor(Number(process.env.STUDIO_MAX_FILE_MB || 50) * 1_000_000);
  const bytes = new TextEncoder().encode(signing);
  const sign = (room: string, sub: string, purpose: string) =>
    new SignJWT({ room })
      .setSubject(sub)
      .setAudience(purpose)
      .setIssuedAt()
      .setExpirationTime(purpose === "invite" ? "8h" : "24h")
      .setProtectedHeader({ alg: "HS256" })
      .sign(bytes);
  async function verify(token: unknown, purpose: string) {
    if (!signing || signing.length < 32 || typeof token !== "string" || token.length > 2048) return null;
    const data = await jwtVerify(token, bytes, { audience: purpose, algorithms: ["HS256"] }).catch(
      () => null,
    );
    const room = data?.payload.room;
    const sub = data?.payload.sub;
    if (typeof room !== "string" || !uuid.test(room) || !sub) return null;
    return { room, sub };
  }
  try {
    if (action === "access") {
      const guest = invite ? await verify(invite, "invite") : null;
      if (invite && !guest)
        return failure("This invitation expired or is invalid. Ask for a fresh link.", 403);
      return reply({
        host: !guest && (await isHost()),
        guest: !!guest,
        rooms,
        uploads,
        maxBytes,
        login: !!(base && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
      });
    }
    if (action === "join") {
      if (typeof name !== "string" || !name.trim() || name.length > 48)
        return failure("Enter your name.");
      const guest = invite ? await verify(invite, "invite") : null;
      if (invite ? !guest : !(await isHost())) return failure("Sign in or request a new invite.", 403);
      const room = guest?.room ?? crypto.randomUUID();
      const id = guest ? crypto.randomUUID() : "host";
      const storage = uploads ? await sign(room, id, "files") : "";
      if (!rooms || !url || !key || !secret) {
        return guest ? failure("Remote rooms are unavailable.", 503) : reply({ room, storage });
      }
      const server = new RoomServiceClient(url.replace(/^ws/, "http"), key, secret);
      if (!guest)
        await server.createRoom({
          name: room,
          maxParticipants: 6,
          emptyTimeout: 300,
          departureTimeout: 60,
        });
      else {
        const participants = await server.listParticipants(room);
        if (!participants.some((p) => p.identity === "host"))
          return failure("Wait for the host to join.", 409);
        if (participants.length >= 6) return failure("All six seats are taken.", 409);
      }
      const token = new AccessToken(key, secret, { identity: id, name: name.trim(), ttl: "5m" });
      token.addGrant({
        room,
        roomJoin: true,
        canPublish: true,
        canSubscribe: true,
        canPublishData: true,
      });
      return reply({
        room,
        url,
        token: await token.toJwt(),
        storage,
        invite: guest ? "" : await sign(room, "guest", "invite"),
      });
    }
    const owner = await verify(ticket, "files");
    if (!uploads || !owner || !base)
      return failure("Upload access unavailable or expired. Download your local copy.", 403);
    const storage = createServiceClient().storage;
    const { data: config } = await storage.getBucket(bucket);
    // Fail closed: Storage, not the size the browser reports, must enforce the byte
    // limit and file types, so a ticket holder cannot upload anything larger.
    const limit = Number(config?.file_size_limit);
    if (
      !config ||
      config.public ||
      !(limit > 0 && limit <= maxBytes) ||
      !config.allowed_mime_types?.length ||
      !config.allowed_mime_types.every((type) => /^(audio|video)\/(webm|mp4)$/.test(type))
    )
      return failure("Private recording storage needs configuration.", 503);
    const files = storage.from(bucket);
    if (action === "library") {
      if (owner.sub !== "host" || !(await isHost())) return failure("Host only.", 403);
      const { data, error } = await files.list(owner.room, { limit: 500 });
      if (error) throw error;
      const paths = (data || []).filter((item) => item.id).map((item) => owner.room + "/" + item.name);
      if (!paths.length) return reply({ items: [] });
      const result = await files.createSignedUrls(paths, 300, { download: true });
      if (result.error) throw result.error;
      return reply({
        items: result.data.map((item) => ({ name: item.path?.split("/").pop(), url: item.signedUrl })),
      });
    }
    const { file, size } = body;
    if (
      typeof file !== "string" ||
      !/^[a-zA-Z0-9_-]{1,110}\.(webm|mp4)$/.test(file) ||
      !Number.isSafeInteger(size) ||
      size <= 0 ||
      !(size <= maxBytes)
    )
      return failure("Invalid file or size above the storage limit.");
    const path = owner.room + "/" + owner.sub + "_" + file;
    if (action === "verify") {
      const { data } = await files.info(path);
      if (Number(data?.size ?? data?.metadata?.size) !== size)
        return failure("Remote size unconfirmed. Keep the original.", 409);
      return reply({ verified: true });
    }
    if (action !== "upload") return failure("Unknown action.");
    // Anyone holding an invite can rejoin for a fresh ticket, so bound each room's total.
    const { data: existing, error: listError } = await files.list(owner.room, { limit: maxFiles + 1 });
    if (listError) throw listError;
    if ((existing || []).filter((item) => item.id).length >= maxFiles)
      return failure("This room reached its upload limit. Download your local copy.", 409);
    const { data, error } = await files.createSignedUploadUrl(path, { upsert: false });
    if (error) throw error;
    return reply({
      bucket,
      path,
      token: data.token,
      endpoint: base.replace(".supabase.co", ".storage.supabase.co") + "/storage/v1/upload/resumable",
    });
  } catch {
    return failure("Studio service unavailable. Check room or storage configuration.", 503);
  }
}
