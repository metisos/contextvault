#!/usr/bin/env python3
"""Context Vault deploy webhook — GitHub push → pull / build / restart.

Runs as systemd service `contextvault-deploy` on 127.0.0.1:9283.
nginx reverse-proxies https://contextvault.metisos.co/deploy → here.

GitHub repo → Settings → Webhooks → Add webhook:
  Payload URL : https://contextvault.metisos.co/deploy
  Content type: application/json
  Secret      : (set DEPLOY_SECRET env var)
  Events      : Just the push event
"""

import datetime
import hashlib
import hmac
import json
import os
import subprocess
import threading
from http.server import HTTPServer, BaseHTTPRequestHandler

PORT = 9283
SECRET = os.environ.get("DEPLOY_SECRET", "")
REPO_DIR = "/root/filetesting"
LOG_FILE = "/var/log/contextvault-deploy.log"
NODE_BIN = "/root/.nvm/versions/node/v20.19.6/bin"

# Serializes deploys — concurrent pushes get queued behind whichever ran first.
DEPLOY_LOCK = threading.Lock()


def log(msg: str):
    ts = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    line = f"[{ts}] {msg}"
    print(line, flush=True)
    try:
        with open(LOG_FILE, "a") as f:
            f.write(line + "\n")
    except Exception:
        pass


def verify_signature(payload: bytes, signature: str) -> bool:
    if not signature or not SECRET:
        return False
    expected = "sha256=" + hmac.new(
        SECRET.encode(), payload, hashlib.sha256
    ).hexdigest()
    return hmac.compare_digest(expected, signature)


def run(cmd, timeout, label, cwd=None):
    """Run a subprocess, log the outcome, raise if it failed."""
    env = {**os.environ, "PATH": f"{NODE_BIN}:" + os.environ.get("PATH", "")}
    r = subprocess.run(
        cmd,
        cwd=cwd or REPO_DIR,
        capture_output=True,
        text=True,
        timeout=timeout,
        env=env,
    )
    if r.returncode != 0:
        log(f"  {label} FAILED (exit {r.returncode}): {r.stderr[-1000:]}")
        raise RuntimeError(f"{label} failed")
    log(f"  {label} ok")
    return r


def deploy():
    """Pull, install, build, restart — runs in background thread, serialized."""
    if not DEPLOY_LOCK.acquire(blocking=False):
        log("Deploy already in progress — request ignored")
        return
    try:
        log("Deploy started")

        # 1. Pull latest main.
        run(["git", "fetch", "origin", "main"], 60, "git fetch")
        run(["git", "reset", "--hard", "origin/main"], 30, "git reset")

        # 2. Daemon: install + build. Safe to leave the old daemon running
        #    while tsc writes into dist/ — tsc swaps files atomically.
        run(["npm", "ci"], 180, "daemon npm ci", cwd=f"{REPO_DIR}/proto")
        run(["npm", "run", "build"], 120, "daemon build", cwd=f"{REPO_DIR}/proto")

        # 2b. Cloud plugin (contextvault-cloud): the daemon dynamically imports
        #     it from cloud/dist at runtime (Firebase auth, Firestore orgs, Mongo
        #     storage, Groq chat). It depends on the daemon (file:../proto), so
        #     build it AFTER proto and BEFORE the daemon restart so the restarted
        #     process picks up the fresh plugin. cloud/dist is gitignored, so
        #     `git reset` above won't touch it — this build is what updates it.
        run(["npm", "ci"], 240, "cloud npm ci", cwd=f"{REPO_DIR}/cloud")
        run(["npm", "run", "build"], 120, "cloud build", cwd=f"{REPO_DIR}/cloud")

        log("  systemctl restart contextvault-daemon")
        subprocess.run(["systemctl", "restart", "contextvault-daemon"], timeout=120)

        # 3. Web: install + build. STOP the web first — Next's .next/ tree
        #    is partially-written mid-build and trips 500s on running servers.
        run(["npm", "ci"], 240, "web npm ci", cwd=f"{REPO_DIR}/proto/web")
        log("  systemctl stop contextvault-web")
        subprocess.run(["systemctl", "stop", "contextvault-web"], timeout=120)
        run(["npm", "run", "build"], 600, "web build", cwd=f"{REPO_DIR}/proto/web")
        # Next's standalone build doesn't auto-copy public/ or .next/static/
        # into the bundle — without these, /skills/* and Next's static
        # chunks 404 in prod. cp -r is idempotent for our purposes.
        run(
            ["cp", "-r", "public", ".next/standalone/"],
            10, "copy public/", cwd=f"{REPO_DIR}/proto/web",
        )
        run(
            ["cp", "-r", ".next/static", ".next/standalone/.next/"],
            10, "copy .next/static/", cwd=f"{REPO_DIR}/proto/web",
        )
        log("  systemctl start contextvault-web")
        subprocess.run(["systemctl", "start", "contextvault-web"], timeout=120)

        # NOTE: the repo is now four packages — contextvault-daemon (proto/),
        # contextvault-cloud (cloud/, private), @metisos/contextvault (cli/), and
        # contextvault-client (client/). Only proto/ + cloud/ run on this server;
        # the daemon pulls contextvault-client from the npm registry via
        # proto/package.json (`npm ci` on proto/ above). The CLI is a published
        # npm package, not deployed here — no cli build step on deploy.

        log("Deploy complete — daemon + web restarted")
    except Exception as e:
        log(f"Deploy ERROR: {type(e).__name__}: {e}")
    finally:
        DEPLOY_LOCK.release()


class DeployHandler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def do_GET(self):
        if self.path == "/deploy/health":
            self.send_response(200); self.end_headers(); self.wfile.write(b"ok")
        else:
            self.send_response(404); self.end_headers()

    def do_POST(self):
        if self.path != "/deploy":
            self.send_response(404); self.end_headers(); return

        length = int(self.headers.get("Content-Length", 0))
        payload = self.rfile.read(length) if length else b""
        signature = self.headers.get("X-Hub-Signature-256", "")
        gh_event = self.headers.get("X-GitHub-Event", "")

        if not verify_signature(payload, signature):
            log("Webhook rejected — invalid HMAC signature")
            self.send_response(403); self.end_headers()
            self.wfile.write(b"Invalid signature")
            return

        if gh_event == "ping":
            log("Webhook ping — replying pong, not deploying")
            self.send_response(200); self.end_headers()
            self.wfile.write(b"pong")
            return

        if gh_event and gh_event != "push":
            log(f"Webhook event '{gh_event}' — ignored")
            self.send_response(200); self.end_headers()
            self.wfile.write(f"Ignored event: {gh_event}".encode())
            return

        try:
            data = json.loads(payload)
            ref = data.get("ref", "")
            if ref and ref != "refs/heads/main":
                self.send_response(200); self.end_headers()
                self.wfile.write(f"Ignored — push to {ref}, not main".encode())
                log(f"Webhook ignored — ref={ref}")
                return
            head_msg = (data.get("head_commit") or {}).get("message", "(no message)")
            log(f"Push received — head: {head_msg.splitlines()[0][:80]}")
        except Exception:
            pass

        self.send_response(200); self.end_headers()
        self.wfile.write(b"Deploying...")
        threading.Thread(target=deploy, daemon=True).start()


if __name__ == "__main__":
    if not SECRET:
        print("WARNING: DEPLOY_SECRET not set — every webhook request will be rejected.")
    log(f"Context Vault deploy webhook listening on 127.0.0.1:{PORT}")
    HTTPServer(("127.0.0.1", PORT), DeployHandler).serve_forever()
