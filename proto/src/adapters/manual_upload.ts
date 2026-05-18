// manual_upload — wraps today's dashboard / API upload path. Every artifact a
// human directly uploads (POST /artifacts from the dashboard, cv push from a
// CLI session, drag-and-drop into the Uploads view) becomes a UscArtifact via
// this adapter.
//
// Default characteristics: tier=cognitive, spatial=null (uploads aren't placed
// in physical space), temporal=now with σt=1 (precise machine timestamp),
// provenance.fidelity=high (the human chose to upload, that's intentional signal).

import type { AdapterContext, UscAdapter, UscArtifact } from "./types.js";

export interface ManualUploadEvent {
  uri: string;
  name: string;
  content_type: string;
  content: Buffer | string;
}

export class ManualUploadAdapter implements UscAdapter<ManualUploadEvent> {
  readonly source_type = "manual_upload";

  async isSignal(): Promise<boolean> {
    // The human chose to upload it — always signal.
    return true;
  }

  async normalize(event: ManualUploadEvent, ctx: AdapterContext): Promise<UscArtifact> {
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
          source_uri: event.uri,                // upload's identity is the artifact's URI
          fidelity: "high",                     // intentional human action
          captured_at: now,
          captured_by: ctx.actor_id,
        },
        tier: "cognitive",
      },
    };
  }
}
