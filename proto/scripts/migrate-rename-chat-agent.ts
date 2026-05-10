// One-shot rename: metis-chat-agent → metisos.
// Renames the actor row, rewrites all FK references in versions / edges /
// provenance / grants / agent_invocations, and updates the actor's metadata
// to the Phase-3 operator shape. Idempotent.
//
//   $ RCOM_ROOT=/path/to/.rcom npx tsx proto/scripts/migrate-rename-chat-agent.ts

import { join } from "node:path";
import { openDb } from "../src/db.js";

const OLD = "metis-chat-agent";
const NEW = "metisos";
const NAME = "MetisOS";
const DESCRIPTION = "Conversational MetisOS assistant grounded in the workspace.";
const WATCH_PATTERN = "ctx://**";

function main() {
  const root = process.env.RCOM_ROOT ?? join(process.cwd(), ".rcom");
  const dbPath = join(root, "ctx.sqlite");
  console.log(`[migrate] opening ${dbPath}`);
  const db = openDb(dbPath);

  const oldRow = db.prepare(`SELECT actor_id FROM actors WHERE actor_id = ?`).get(OLD);
  if (!oldRow) {
    console.log(`[migrate] no '${OLD}' row found; nothing to rename`);
    db.close();
    return;
  }

  const tx = db.transaction(() => {
    db.prepare(`UPDATE versions          SET author_id = ? WHERE author_id = ?`).run(NEW, OLD);
    db.prepare(`UPDATE edges             SET author_id = ? WHERE author_id = ?`).run(NEW, OLD);
    db.prepare(`UPDATE provenance        SET actor_id  = ? WHERE actor_id  = ?`).run(NEW, OLD);
    db.prepare(`UPDATE grants            SET actor_id  = ? WHERE actor_id  = ?`).run(NEW, OLD);
    db.prepare(`UPDATE agent_invocations SET actor_id  = ? WHERE actor_id  = ?`).run(NEW, OLD);

    const newExists = db.prepare(`SELECT actor_id FROM actors WHERE actor_id = ?`).get(NEW);
    const now = new Date().toISOString();
    if (newExists) {
      // ensureChatAgent in chat.ts may have already inserted 'metisos'. Drop the legacy row.
      db.prepare(`DELETE FROM actors WHERE actor_id = ?`).run(OLD);
      db.prepare(
        `UPDATE actors SET actor_type='operator', name=?, agent_class=NULL, description=?, watch_pattern=?, last_seen_at=COALESCE(last_seen_at, ?) WHERE actor_id=?`,
      ).run(NAME, DESCRIPTION, WATCH_PATTERN, now, NEW);
    } else {
      db.prepare(
        `UPDATE actors SET actor_id=?, actor_type='operator', name=?, agent_class=NULL, description=?, watch_pattern=?, last_seen_at=COALESCE(last_seen_at, ?) WHERE actor_id=?`,
      ).run(NEW, NAME, DESCRIPTION, WATCH_PATTERN, now, OLD);
    }
  });
  tx();

  const remaining = db.prepare(`SELECT COUNT(*) AS n FROM versions WHERE author_id = ?`).get(OLD) as { n: number };
  console.log(`[migrate] renamed '${OLD}' → '${NEW}'. residual versions.author_id='${OLD}': ${remaining.n} (expected 0)`);
  db.close();
}

main();
