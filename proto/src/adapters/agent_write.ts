// agent_write — wraps operator-authored writes (cv_push from MetisOS Operators,
// chat-tool create_artifact, any code path where an agent — not a human — is
// the author).
//
// Default characteristics: tier=agent (distinguishes from human-authored
// cognitive content for audit + filtering), spatial=null, temporal=now with σt=1,
// provenance.fidelity=high (agent operations are deterministic), captured_by =
// the operator's id.

import type { AdapterContext, UscAdapter, UscArtifact } from "./types.js";

export interface AgentWriteEvent {
  uri: string;
  name: string;
  content_type: string;
  content: Buffer | string;
  /** Optional: which tool produced this artifact (cv_push, create_artifact, etc.). */
  tool_name?: string;
}

export class AgentWriteAdapter implements UscAdapter<AgentWriteEvent> {
  readonly source_type = "agent_write";

  async isSignal(): Promise<boolean> {
    // Agents only write when they mean to — always signal.
    return true;
  }

  async normalize(event: AgentWriteEvent, ctx: AdapterContext): Promise<UscArtifact> {
    const now = new Date().toISOString();
    return {
      uri: event.uri,
      name: event.name,
      content_type: event.content_type,
      content: event.content,
      usc: {
        spatial: null,
        temporal: { t: now, σt: 1 },
        provenance: {
          source_type: this.source_type,
          source_uri: event.uri,
          fidelity: "high",
          captured_at: now,
          captured_by: ctx.actor_id,
        },
        tier: "agent",
      },
    };
  }
}
