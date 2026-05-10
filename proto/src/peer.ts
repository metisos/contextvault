// Peer client: subscribes to a remote daemon's SSE feed and replicates
// received events into the local store via the sync path. One-way A → B
// for v0.1 demo. Bidirectional requires loop-detection via origin_event_id
// which is already recorded in provenance.

import { applyRemoteEvent, type RemoteFetcher, type SyncContext } from "./sync.js";
import type { ChangeEvent } from "./types.js";

export interface PeerConfig {
  peerUrl: string; // e.g. http://localhost:7777
  actorId: string; // actor id this peer authenticates as on the remote
  pattern?: string; // SSE pattern, default ctx://**
}

export async function startPeer(ctx: SyncContext, cfg: PeerConfig): Promise<() => void> {
  const pattern = cfg.pattern ?? "ctx://**";
  const streamUrl = `${cfg.peerUrl}/subscriptions/stream?pattern=${encodeURIComponent(pattern)}&actor_id=${encodeURIComponent(cfg.actorId)}`;

  const fetcher: RemoteFetcher = {
    async fetchContent(uri, version) {
      const r = await fetch(
        `${cfg.peerUrl}/artifacts?uri=${encodeURIComponent(uri)}&version=${version}`,
        { headers: { "X-Actor-Id": cfg.actorId } },
      );
      if (!r.ok) return null;
      const body = (await r.json()) as {
        artifact: { name: string; content_type: string };
        content: string;
      };
      return { content: body.content, name: body.artifact.name, content_type: body.artifact.content_type };
    },
  };

  let stopped = false;
  let controller = new AbortController();

  const loop = async () => {
    while (!stopped) {
      try {
        controller = new AbortController();
        const res = await fetch(streamUrl, { signal: controller.signal });
        if (!res.ok || !res.body) {
          console.error(`[peer] bad SSE response ${res.status}, retrying in 2s`);
          await sleep(2000);
          continue;
        }
        console.log(`[peer] connected to ${cfg.peerUrl} as ${cfg.actorId}`);

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        while (!stopped) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let idx: number;
          while ((idx = buf.indexOf("\n\n")) !== -1) {
            const frame = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            const evt = parseSseFrame(frame);
            if (!evt) continue;
            try {
              const result = await applyRemoteEvent(ctx, evt, fetcher);
              if (result === "applied") {
                console.log(`[peer] applied ${evt.event_type} ${evt.artifact_uri ?? evt.source_uri}`);
              }
            } catch (e) {
              console.error(`[peer] apply failed:`, e);
            }
          }
        }
      } catch (e: any) {
        if (stopped) break;
        console.error(`[peer] stream error, retrying in 2s:`, e?.message ?? e);
        await sleep(2000);
      }
    }
  };

  loop();

  return () => {
    stopped = true;
    controller.abort();
  };
}

function parseSseFrame(frame: string): ChangeEvent | null {
  const lines = frame.split("\n");
  let event = "";
  let dataStr = "";
  for (const line of lines) {
    if (line.startsWith(":")) continue; // comment/heartbeat
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) dataStr += line.slice(5).trimStart();
    // id: ignored (we use event_id from data payload)
  }
  if (!dataStr) return null;
  try {
    const evt = JSON.parse(dataStr) as ChangeEvent;
    if (event && !evt.event_type) (evt as any).event_type = event;
    return evt;
  } catch {
    return null;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
