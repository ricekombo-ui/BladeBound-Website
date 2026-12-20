# Takewell studio: what Daniel sets up

Solo recording at `/studio` already works with no setup. The steps below turn on **group calls** (Part A) and, if you want them, **cloud uploads** (Part B). Do Part A first. Part B is optional.

Never paste these keys into a chat, an email or a file. They only go into Vercel.

## Turn on studios (one time, about 3 minutes)

Spotlight now opens on a home screen with your studios and episode projects. They live in three new tables in your Supabase database. This step creates them. It does not change or touch any existing table, and it's safe to run twice.

1. Go to https://supabase.com/dashboard and open your BladeBound project. If it says **Paused**, click **Restore project** first and wait until it's ready.
2. In the left menu, click **SQL Editor**, then **New query**.
3. Open the file `supabase/migration_studio_spaces.sql` from the studio branch on GitHub: https://github.com/ricekombo-ui/BladeBound-Website/blob/codex/takewell-studio/supabase/migration_studio_spaces.sql. Click the **Copy raw file** button (two overlapping squares, top right of the file).
4. Back in Supabase, click in the empty query box, press **Ctrl+V**, then click **Run** (bottom right).
5. You should see **Success. No rows returned**. If you see red error text instead, take a screenshot and send it to Claude. Don't run anything else.
6. Open the studio, sign in to AMC if asked, and you'll see **Your studios**. Click **New studio** to make "Sage Touched" (choose **Shared** so the team sees it, or **Private** for just you), then add one project per episode.

Who sees what: **private** studios only you; **shared** studios every AMC member (anyone with an AMC profile). Signed-out visitors and guests see none of it. Only a studio's creator can rename it, change private/shared, delete it, or delete its episode projects.

## First test with a real guest (free)

Guests' recordings travel **straight to your computer through the call** after each take. No online storage is needed, so there is no file size limit and Part B is not needed.

1. **Restore the database.** https://supabase.com/dashboard → your BladeBound project → if it says **Paused**, click **Restore project**. (AMC sign-in fails with "Failed to fetch" while it is paused.)
2. **Part A** below (group calls).
3. **Let your guest open the preview.** Previews are locked behind a Vercel login, which your guest doesn't have. In Vercel open **blade-bound-website** → **Settings** → **Deployment Protection** → switch **Vercel Authentication** off → **Save**. This only affects preview copies. The live site is already public, and the studio still needs your invite link. Switch it back on after testing.
4. **Redeploy** (Vercel → **Deployments** → newest `codex/takewell-studio` → three dots → **Redeploy**). Open that deployment's address and add `/studio` to the end. Sign in to AMC at `/amc/login` on that **same address** first, then go back to `/studio` and refresh.
5. Click **Start a room**, then **Invite**. That copies the guest link. Send it privately (Discord DM is fine). It works for eight hours, only while you are in the room.
6. When everyone is in, click **Record**, talk for a minute, then **Stop**.
7. **Stay in the room.** Each guest's Files panel opens and starts **sending to host** by itself, one file at a time. Your Files panel shows **Arriving from guests** with a progress bar per file. An hour of camera video can take 10–30 minutes depending on the guest's internet upload speed. If anyone drops, they rejoin with the same link and click **Resume sending to host**; it continues where it stopped.
8. When the arrivals are done, the files are in your **On this device** list as "Camera · from Alex", "Microphone · from Alex" and so on. Click **Download all** to save every stem, each named by person and track, ready for separate tracks in DaVinci Resolve.

Good to know: transfers use LiveKit's free monthly data allowance (about 50 GB including the calls themselves), which is roughly 4–6 hour-long sessions with a few guests. Guests keep their own copy too, so nothing is lost if a transfer fails.

Tell Claude when steps 1–4 are done, and Claude will check everything before you bring in a guest.

## Using Opera GX

The studio works in Opera GX. Four habits keep your recordings safe:

1. Don't run **GX Cleaner** (or clear cookies/site data) until you've clicked **Download** on your files. It deletes recordings that haven't been downloaded.
2. If **GX Control → RAM limiter → Hard limit** is on, keep the studio tab in front while recording, or switch the hard limit off.
3. If pages look oddly coloured, turn off **Force Dark Pages** for the site and use the studio's own moon button.
4. If a call won't connect, switch off Opera's **VPN** and ad blocker for bladebound.games.

## Part A: group calls (about 15 minutes, free)

### A1. Make a LiveKit Cloud project

1. Go to https://cloud.livekit.io and click **Sign up** (Google sign-in is fine).
2. When it asks for a project name, type `takewell`. Pick the free plan.
3. In the left menu click **Settings**, then **API Keys**.
4. Click **Create key**. Name it `bladebound-vercel`.
5. Leave this page open. It shows three things you need next: the **WebSocket URL** (starts with `wss://` and ends with `.livekit.cloud`), the **API Key** and the **API Secret**. The secret is shown only once.
6. Do **not** turn on Egress, Recording or Ingress. Recording happens on each person's own computer.

### A2. Make the signing secret

1. Press the Windows key, type `PowerShell`, press Enter.
2. Paste this line and press Enter. It puts a random 64-character secret on your clipboard without showing it:

```powershell
$b = New-Object byte[] 48; [System.Security.Cryptography.RNGCryptoServiceProvider]::new().GetBytes($b); [Convert]::ToBase64String($b) | Set-Clipboard
```

3. Go straight to A3 and paste it as `STUDIO_SIGNING_SECRET` (your clipboard holds it until you copy something else).

### A3. Put the four values into Vercel

1. Go to https://vercel.com, open the project **blade-bound-website** (not `bladeboundsaga`).
2. Click **Settings**, then **Environment Variables**.
3. Add each of these. For each one: type the **Key**, paste the **Value**, tick **Preview** only for now (we tick Production after testing), switch on **Sensitive**, click **Save**.

| Key | Value |
|---|---|
| `STUDIO_SIGNING_SECRET` | the clipboard from A2 |
| `LIVEKIT_URL` | the `wss://….livekit.cloud` URL from A1 |
| `LIVEKIT_API_KEY` | the API Key from A1 |
| `LIVEKIT_API_SECRET` | the API Secret from A1 |

4. Check that `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` already exist and have **Preview** ticked. If Preview isn't ticked, click the three dots → **Edit**, tick **Preview**, **Save**.
5. Click **Deployments**, find the newest one for branch `codex/takewell-studio`, click the three dots → **Redeploy** → **Redeploy**.
6. Tell Claude "Part A is done". Claude then runs the hosted tests.

## Part B: cloud uploads (optional, not needed now that files go straight to you)

Without Part B, everyone records on their own computer, clicks **Download** in Files after the take, and sends you the files (for example via Google Drive). That works today.

**Storage size, plainly:** a one-hour camera recording is about 1 GB, and a screen share is about the same. A one-hour call with four people is roughly 5–8 GB. The Supabase free plan allows 50 MB per file and 1 GB in total, so it can't hold real sessions. The Supabase **Pro** plan ($25/month) includes 100 GB and allows large files. Decide first whether you want that. If not, stop here.

If you do want it:

### B1. Upgrade and raise the file limit (Pro only)

1. https://supabase.com/dashboard → your BladeBound project → **Settings** (gear) → **Billing** → upgrade to **Pro**.
2. **Settings** → **Storage** → **Upload file size limit**: set `5` GB → **Save**.

### B2. Make the private bucket

1. Left menu **Storage** → **New bucket**.
2. Name: `studio-originals` (exactly).
3. **Public bucket**: leave **OFF**. This matters: the studio refuses to upload into a public bucket.
4. Switch on **Restrict file upload size** and enter `5` GB (the same number as B1).
5. Switch on **Restrict MIME types** and enter: `audio/webm, video/webm, audio/mp4, video/mp4`.
6. Click **Save**. Do not add any policies to this bucket. Only the website's server can then reach it.
7. Still in Storage, click **Policies** and look for any policy on `storage.objects` that says "public" or "anyone" for all buckets. If you see one, tell Claude before going further.

### B3. Vercel values for uploads

Same place as A3 (Preview only, Sensitive on):

| Key | Value |
|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → **Settings** → **API Keys** → the **service_role** / **secret** key. It may already exist in Vercel for the daily check-ins; then just make sure **Preview** is ticked. |
| `STUDIO_MAX_FILE_MB` | `5000` (the smaller of this and the bucket limit applies) |
| `STUDIO_UPLOADS` | `enabled` |

Redeploy as in A3 step 5.

### B4. Who cleans up

Uploaded files stay until someone deletes them, and they count against the 100 GB. Pick one person (probably you) to download each session's files and then delete that room's folder in **Storage → studio-originals** within a week or two.

## After testing

When Claude reports the hosted tests passed, and only with your OK, the branch is merged into `main` and goes live at bladebound.games/studio. Before that, go back to each Vercel variable above, click the three dots → **Edit**, tick **Production** as well, and **Save**.
