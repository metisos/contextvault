# Release checklist — Context Vault v0.1.0

Current state of every outstanding item from the plan, and the exact commands to ship them.

## 1. npm packages — ready to publish, blocked on fresh token

**Built tarballs** (verified via `npm pack`):

| Package | Path | Size |
|---|---|---|
| `contextvault-daemon@0.1.0` | `proto/metisos-contextvault-daemon-0.1.0.tgz` | 99 KB (84 files) |
| `contextvault-cli@0.1.0` | `cli/metisos-contextvault-cli-0.1.0.tgz` | 16 KB (3 files) |

**Blocker:** the token in `/root/.npmrc` is rejected by the registry:

```
$ npm whoami
npm error 401 Unauthorized
```

**Unblock + publish:**

```bash
# 1. Refresh the token. Either:
npm login                                   # interactive
#   - or -
# Generate a new automation token at npmjs.com → Access Tokens → New token
# (type: Automation), then:
echo "//registry.npmjs.org/:_authToken=npm_NEW_TOKEN" > /root/.npmrc

# 2. Confirm you control the @metisos scope:
npm whoami
npm org ls metisos                          # should list you

# 3. Publish — both packages are scoped so --access public is mandatory the
#    first time (npm defaults scoped packages to private = paid feature).
cd /root/filetesting/proto && npm publish --access public
cd /root/filetesting/cli   && npm publish --access public

# 4. Verify:
npm view contextvault-daemon
npm view contextvault-cli
```

**After publishing,** the CLI's `cv daemon start` will resolve the daemon binary from the installed package automatically (its resolver checks `node_modules/contextvault-daemon` before the in-repo fallback).

## 2. Docker image — Dockerfile + compose ready, blocked on Docker daemon

**Built artifacts:**
- `Dockerfile` (multi-stage: daemon + Next standalone + slim runtime, tini for signals)
- `docker/entrypoint.sh`
- `docker-compose.yml`
- `.env.example`

**Blocker:** no Docker installed on this host:

```
$ docker --version
docker: command not found
```

**Unblock + publish:**

```bash
# 1. Install Docker (this host is Linux; pick your install path):
curl -fsSL https://get.docker.com | sh

# 2. Build + smoke-test locally:
cd /root/filetesting
cp .env.example .env                        # fill in Firebase + optional keys
docker compose build
docker compose up -d
curl http://localhost:3010                  # should return 200
docker compose logs --tail=20

# 3. Push to Docker Hub (or ghcr.io — adjust the tag):
docker login                                # username + access token
docker tag metisos/contextvault:latest metisos/contextvault:0.1.0
docker push metisos/contextvault:0.1.0
docker push metisos/contextvault:latest
```

For `ghcr.io` instead of Docker Hub, retag as `ghcr.io/metisos/context-vault:0.1.0` and `docker login ghcr.io -u <user> -p <PAT>` first.

## 3. PR-B.7 — end-to-end Drive import test (blocked on user interaction)

The Drive import flow is fully built (PR-B.6 done). It needs you to drive the OAuth.

**Test path:**

1. Open the dashboard, navigate to a non-demo workspace as owner.
2. Click **Import** in the sidebar → **Connect Drive** → authorize in the popup.
3. The list will be empty because Arcade's OAuth grants `drive.file` scope only. Click **Pick files in Google Drive** → Google's Picker opens → select 5–10 docs → close.
4. List should now show the picked files. Select some, pick a destination (e.g. `engineering/q2-imports`), click **Import**.
5. Watch the progress modal: pending → running → done. Failures (if any) show their per-file error.
6. Verify in dashboard:
   - Files view shows the new artifacts with V4 metadata extracted (`headline`, `doc_kind`)
   - Provenance shows the import action under your uid
   - Catalog (`/api/cv/catalog`) reports the new artifact counts

**If anything 500s or 412s**, share the Next dev log entry and I'll patch. Common failure: Drive scope expired — the UI shows a "Re-authorize" link in that case.

## 4. Local-only self-host (Firebase-free) — deferred to v2

Explicitly out of scope for v1 per `docs/PLAN_team_members_cli_selfhost.md` § PR-F. Local-only requires reimplementing workspaces/members/invites/apiKeys/connectors against SQLite instead of Firestore — a substantial chunk that earns its own plan doc when there's user demand.

The v1 self-host (Dockerfile + compose) is "your daemon, your data, your container — but still our Firebase project for sign-in." That covers the "own your data" pitch without the local-IdP complexity.

## 5. Optional follow-ups not in any PR

| | Why | Effort |
|---|---|---|
| Wire the new CLI into the dashboard's SDK tab | Currently SDK tab shows agentpattern's stale docs | ~1 hr |
| GitHub Actions workflow for `npm publish` on tag | Automate releases | ~1 hr |
| Smoke-test script that runs the daemon + a real upload + agent round-trip | Catch regressions in CI | ~2 hrs |
| Magic-link / passwordless email auth on `/sign-in` | Firebase `sendSignInLinkToEmail`. Different from PR-E's "magic CLI auth" (that's session-based) | ~2 hrs |

None of these block v0.1.0. Pick them up as standalone PRs when relevant.
