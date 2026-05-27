# Self-host Context Vault

This guide gets the full Context Vault stack — daemon + web UI — running on your own machine. Your artifacts, blobs, and provenance live entirely in a local directory you control.

## What you get vs. cloud

| | Self-host | Cloud (contextvault.metisos.co) |
|---|---|---|
| Vault storage (SQLite + blobs) | **Your machine** | Ours |
| Web UI + API routes | Your machine | Ours |
| Firebase (auth + workspace metadata) | Still cloud (v1) | Cloud |
| Vertex Gemini / Arcade / Resend keys | Yours | Ours |
| Cost | Free, your hardware | Free during alpha |

> **v1 caveat:** Self-host still depends on Firebase for sign-in and for the small set of metadata that lives in Firestore (workspaces, members, invites, apiKeys, connectors). A fully-local mode that drops Firebase is on the roadmap — not in this release.

## Requirements

- Docker + Docker Compose v2 (or Node 20+ for the bare-metal path)
- A Firebase project — free tier is fine. You need:
  - A web app config (API key, sender ID, app ID)
  - A service-account JSON for the Admin SDK
- (Optional) Vertex AI access for the MetisOS chat assistant. Defaults match MetisOS production: `metisos-prod`, `global`, `gemini-3.1-pro-preview`.
- (Optional) An Arcade.dev API key for Drive imports
- (Optional) A Resend API key for member-invite emails

## Quick start (Docker)

```bash
git clone https://github.com/metisos/context-vault
cd context-vault
cp .env.example .env
# Edit .env and fill in your Firebase values + path to firebase-admin.json
docker compose up -d
open http://localhost:3010
```

Stop with `docker compose down`. Data persists in the `cv-data` named volume between restarts — `docker compose down -v` wipes it.

## Quick start (bare metal, no Docker)

If you'd rather run the processes directly:

```bash
git clone https://github.com/metisos/context-vault
cd context-vault

# Daemon
cd proto
npm install
npm run build

# Web UI
cd ../proto/web
npm install
cp .env.local.example .env.local
# Edit .env.local
npm run build

# Install the CLI globally (optional — the CLI bundles `cv daemon start`)
cd ../../cli
npm install
npm run build
npm link

# Launch the stack
cv daemon start
```

`cv daemon start` spawns both the daemon and the Next.js standalone server. Ctrl-C stops them cleanly. Data goes to `./.rcom` by default — change with `--data-dir /var/lib/contextvault`.

## Firebase setup (the necessary cloud piece)

1. Create a Firebase project at https://console.firebase.google.com (or reuse an existing one — the schema is namespaced under `workspaces/`).
2. **Authentication** → enable Email/Password and Google sign-in providers.
3. **Firestore** → create a Firestore Native database in your preferred region. No security rules to configure — the Admin SDK runs server-side.
4. **Project settings** → **Service accounts** → **Generate new private key**. Save the JSON file somewhere on your host. This is what goes in `FIREBASE_ADMIN_JSON`.
5. **Project settings** → **General** → scroll to **Your apps** → **Add app** → **Web**. Copy the config object into your `.env`.

## Env reference

| Var | Required | What it does |
|---|---|---|
| `GCP_PROJECT_ID` | Yes | Firebase project id |
| `FIREBASE_API_KEY` | Yes | Web SDK API key |
| `FIREBASE_MESSAGING_SENDER_ID` | Yes | Web SDK sender id |
| `FIREBASE_APP_ID` | Yes | Web SDK app id |
| `FIREBASE_ADMIN_JSON` | Yes | Absolute path to your service-account JSON |
| `PUBLIC_BASE_URL` | Yes | `http://localhost:3010` for local; your https URL if reverse-proxied |
| `USE_VERTEX_AI` | No | Defaults to `true`. Uses Google Vertex AI for the MetisOS chat assistant. |
| `GCP_LOCATION` | No | Defaults to `global` for `gemini-3.1-pro-preview`. |
| `GEMINI_MODEL` | No | Defaults to `gemini-3.1-pro-preview`. |
| `GEMINI_API_KEY` | No | Only needed when `USE_VERTEX_AI=false` for local API-key mode. |
| `ARCADE_API_KEY` | No | Enables the Import view (Drive, Notion when available) |
| `RESEND_API_KEY` | No | Sends member-invite emails. Without it, invites are still created — owner copies the link manually. |
| `RESEND_FROM_EMAIL` | No | Defaults to `Context Vault <noreply@example.com>`. Use a verified domain. |
| `RCOM_DEMO_ORG_ID` | No | Set to provision the Helios demo workspace (run `scripts/seed-demo-org.ts` separately). |

## Data location

| Path | What it holds |
|---|---|
| `/data/ctx.sqlite` | Artifacts, versions, edges, grants, actors, provenance — the whole vault |
| `/data/objects/` | Content-addressed blob store (every artifact body, by `sha256[0:2]/sha256[2:]`) |

Docker maps these to the `cv-data` volume. Bare-metal puts them at `./.rcom/` relative to wherever you ran `cv daemon start`.

## Backups

The minimum durable backup:

```bash
# Stop write traffic first (or use SQLite's online backup API — see below)
docker compose stop

# Snapshot the data volume
docker run --rm -v cv-data:/data -v "$PWD:/backup" alpine \
  tar czf /backup/contextvault-$(date +%Y%m%d).tar.gz -C /data .

docker compose start
```

For zero-downtime backups, point a host tool at the SQLite database with [`sqlite3 .backup`](https://sqlite.org/backup.html) and copy the `objects/` directory with rsync.

## Upgrade

```bash
git pull
docker compose build
docker compose up -d
```

The daemon runs schema migrations on boot (see `proto/src/db.ts`). Idempotent — re-running with the same version is a no-op.

## Connecting the CLI to your self-host instance

```bash
export CONTEXTVAULT_API_BASE=http://localhost:3010   # or your public URL
cv login
```

The CLI's `~/.contextvault/credentials.json` stores the token per workspace, so you can have credentials for both your self-host instance and the public cloud at the same time.

## Limits of v1 self-host

- **Single-instance.** No horizontal scaling. The daemon's in-process job queue + member cache aren't safe to run multi-replica.
- **No TLS.** Put nginx/Caddy in front for HTTPS, point `PUBLIC_BASE_URL` at the https URL.
- **No backups built in.** Use the snippet above.
- **Firebase is still cloud.** A future v2 ships a local-only identity provider; this v1 hybrid model just gives you your *data* on disk.
- **No auto-updates.** `docker compose pull && up -d` when you want a new version.

If you hit a limit and it's blocking, open an issue — these all have clear fixes, they just aren't shipped yet.
