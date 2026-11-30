# Connecting Supabase & the CMS

The public website and the CMS admin at `/admin` are both fully built and
wired to Supabase. Until a real Supabase project is connected, the public
site quietly renders the bundled content from `/data/*.ts` and `/admin` shows
a "connect Supabase first" screen. Nothing in the code needs to change — this
is a one-time setup, ~15 minutes, browser + text editor only.

## 1. Create a Supabase project

1. [supabase.com](https://supabase.com) → **New project**. Pick any name /
   region, set a database password (save it).
2. Wait ~2 minutes for provisioning.

## 2. Run the migrations, in order

The full schema — tables, RLS policies, storage buckets — lives in
`supabase/migrations/`, 12 numbered files. In the Supabase Dashboard open
**SQL Editor → New query**, then for each file **in numeric order**, paste
its entire contents and click **Run**:

```
0001_extensions_and_helpers.sql
0002_profiles.sql
0003_media.sql
0004_global_settings.sql
0005_pages_and_sections.sql
0006_conditions_and_treatments.sql
0007_surgeries_and_technologies.sql
0008_content_collections.sql
0009_videos.sql
0010_articles.sql
0011_faqs.sql
0012_storage.sql
```

Order matters — later files reference earlier tables/functions.

(With the Supabase CLI: `supabase link --project-ref <ref>` then
`supabase db push`. Run `supabase init` first — this repo has no
`config.toml`.)

## 3. Set environment variables

**Project Settings → API** gives you three values. Create `.env.local` in the
project root (already gitignored):

```
NEXT_PUBLIC_SUPABASE_URL=https://<your-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=eyJ...anon
SUPABASE_SERVICE_ROLE_KEY=eyJ...service_role
NEXT_PUBLIC_SITE_URL=https://dr-waleedmoussa.com
```

## 4. Seed the content

With `.env.local` in place, from the project root:

```bash
npm run seed
```

This reads every `/data/*.ts` module and populates all tables — settings,
pages + sections, and every content collection — with the site's current
EN + AR copy. Placeholder images become `media` rows pointing at the current
Unsplash URLs (replace them later from the CMS Media Library). Re-running is
safe: it upserts by slug / key.

## 5. Create your first admin user

**Authentication → Users → Add user** in the Supabase dashboard (set "Auto
confirm"). The **first** user created automatically becomes an `admin` (see
`0002_profiles.sql`); everyone after is an `editor` until an admin promotes
them from the dashboard's Table Editor (`profiles.role`).

## 6. Verify

```bash
npm run dev
```

- Visit `/en` — pages should look identical (now served from Supabase). Any
  `[cms] ... failed` warning in the server log means a query fell back to
  bundled content; the error names the cause.
- Visit `/admin` → sign in → edit e.g. **Content → FAQs**, save, refresh the
  public page — the change appears immediately (`/[locale]` renders
  per-request, not from a build cache).

## 7. Optional: precise TypeScript types

`lib/supabase/types.ts` is hand-written. Once connected you can regenerate it:

```bash
npx supabase gen types typescript --project-id <your-ref> > lib/supabase/types.ts
```

Not required — everything works against the hand-written types.

## 8. Production deployment — static export to Hostinger

The CMS/admin you just connected above runs on Vercel, reading Supabase on
every request. The **public** website is a separate pipeline: a static
export (`npm run build:export`) deployed over SSH/rsync straight into
Hostinger's document root — see `.github/workflows/deploy-static.yml` and
`scripts/deploy-release.sh` for the full mechanics (phased, no `--delete`,
never touches a symlink or the document root path itself). This section is
about configuring that pipeline in GitHub — not about running it; nothing
here has been set up yet.

**Admin subdomain:** the intended admin URL is `https://admin.dr-waleedmoussa.com`.
No code change is needed for this — `/admin` is a path, not a separate app,
so once that subdomain is added in Vercel (Project → Settings → Domains) and
pointed via DNS (a step outside this repo), admin login will be reachable at
`https://admin.dr-waleedmoussa.com/admin`. Note it's `/admin` at the end, not
the bare subdomain root — the bare root still resolves to the public
marketing site (harmless, since nothing will link to it there, but worth
knowing). If you'd rather the bare subdomain root go straight to login, that
needs a small Vercel rewrite or a routing change — ask if you want that.

### GitHub repository Variables (Settings → Secrets and variables → Actions → **Variables** tab)

Plain config values, not credentials — this is why they're Variables, not Secrets.

| Name | Value | Status |
|---|---|---|
| `NEXT_PUBLIC_SITE_URL` | `https://dr-waleedmoussa.com` | **Confirmed — ready to add.** Non-www is canonical; `www` redirects to it via the generated `.htaccess`. |
| `HOSTINGER_DOCUMENT_ROOT` | exactly `/home/u163741391/domains/dr-waleedmoussa.com/public_html` | **Confirmed directly in hPanel (2026-12-01) — ready to add.** `scripts/validate-document-root.sh` now hardcodes this as the only value it accepts; any other value — including a different site's directory on this same Hostinger account — is rejected before any SSH connection or rsync call, and `scripts/deploy-release.sh` separately re-verifies the REMOTE directory resolves to this same path before writing to it. |

### GitHub repository Secrets (Settings → Secrets and variables → Actions → **Secrets** tab)

Actual credentials only.

| Name | Value | Status |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | same value as `.env.local` | Known (same Supabase project as the CMS) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | same value as `.env.local` | Known |
| `SUPABASE_SERVICE_ROLE_KEY` | same value as `.env.local` | Known — used by the build's `.htaccess` generation and by the deployment-status logger, both read-only against `site_settings`/`redirects` plus one insert/update into `deployments` |
| `HOSTINGER_SSH_HOST` | from hPanel → SSH Access | **Unknown — no key created yet.** |
| `HOSTINGER_SSH_PORT` | from hPanel → SSH Access | **Unknown** |
| `HOSTINGER_SSH_USER` | from hPanel → SSH Access | **Unknown** |
| `HOSTINGER_SSH_KEY` | a dedicated SSH private key generated for **this site only** | **Unknown — not yet generated; never reuse a key from another project** |

**Host key pinning (2026-12-01):** `scripts/verify-host-key.sh` hardcodes the
server's verified ED25519 fingerprint (`SHA256:cWq/FRZoyXjcrUscur9CPL5xYV0bTuk6O+ad9tFzSqU`,
read directly from hPanel → Advanced → SSH Access) and checks every real
connection against it before adding anything to `known_hosts` — this
replaces a prior trust-on-first-use `ssh-keyscan`. A mismatch (e.g. the
account's host key is ever regenerated) fails the deploy closed rather than
silently trusting a new key; if that happens, re-verify the new fingerprint
yourself in hPanel before updating the constant in that file.

### Verifying the configuration (without deploying)

1. Confirm all 2 Variables and 7 Secrets above are listed under Settings →
   Secrets and variables → Actions (saved values aren't shown again — that's
   normal, just confirm the names exist).
2. Run the workflow once by hand (Actions tab → "Deploy static site" → "Run
   workflow") and watch it. A missing or malformed `HOSTINGER_DOCUMENT_ROOT`
   fails the dedicated "Validate deployment config" step immediately —
   before "Set up SSH" even loads a key, and long before any network
   connection to Hostinger.

### Triggering a real deployment later

1. Don't, until the Hostinger site exists, its SSH credentials are confirmed
   working, and `HOSTINGER_DOCUMENT_ROOT` holds the real path.
2. Trigger the first real run manually (`workflow_dispatch`) so you can watch
   it directly, rather than waiting for an automatic CMS-save trigger.
3. After that, every CMS save already triggers this same workflow
   automatically (`lib/cms/triggerDeploy.ts`, called from every admin action
   in `app/admin/actions/*`) — no manual step needed for routine publishing.
4. A failed run never deletes anything on the live server (no `--delete` is
   ever used) — whatever was already there stays live. Fix the failing
   input and re-run.
5. That first real run is also the first time the host-key fingerprint
   check and the remote-document-root check (both described above) actually
   run against the live server, since both need a real SSH connection. If
   either fails, nothing is uploaded — read the step's log; a fingerprint
   mismatch means the presented key doesn't match what was verified in
   hPanel (do not "fix" this by just updating the pinned constant without
   re-verifying in hPanel first), and a document-root mismatch means
   `HOSTINGER_DOCUMENT_ROOT` resolves to something other than the approved
   path on the server itself (e.g. a symlink).

## Going live — real content checklist

Everything below is editable from the CMS (no code):

1. **Media Library** — replace every Unsplash placeholder with real photos of
   Dr. Moussa, the clinic and equipment.
2. **Content → Videos** — upload real video files (or set the YouTube ID) and
   real covers; the two are independent.
3. **Global Settings → Contact Information** — real phone, WhatsApp digits,
   email, address, working hours, and the Google Maps embed + links.
4. **Global Settings → Social Media** — real profile URLs.
5. **Content → Statistics / Certificates / Career** — confirm the numbers and
   CV with the doctor.
6. **SEO** — set Global + per-page meta, canonical, OG images, favicon.
