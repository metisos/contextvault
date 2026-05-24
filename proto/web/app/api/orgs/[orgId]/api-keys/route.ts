import { NextRequest } from "next/server";
import { verifyBearer } from "@/lib/firebase-admin";
import { lookupMember, upsertMember } from "@/lib/members";
import { createApiKey, listApiKeys } from "@/lib/api-keys";
import type { ApiKeyGrant, ApiKeySource } from "@/lib/types";

const VALID_SOURCES: ApiKeySource[] = ["dashboard", "cli", "metisos", "self-host"];

// GET /api/orgs/{orgId}/api-keys — list all API keys for this workspace.
// Any member can see what's connected (tokens are masked); only owners can
// create or revoke.
export async function GET(req: NextRequest, ctx: { params: Promise<{ orgId: string }> }) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { orgId } = await ctx.params;

  const { member, workspaceData } = await lookupMember(orgId, me.uid);
  if (!workspaceData) return Response.json({ error: "not_found" }, { status: 404 });
  if (!member) return Response.json({ error: "forbidden" }, { status: 403 });

  const keys = await listApiKeys(orgId);
  return Response.json({ apiKeys: keys });
}

// POST /api/orgs/{orgId}/api-keys — create a new key (owner only).
// Body: {
//   name: "production-curator",
//   actor_id: "curator-prod",        // canonical id this key authenticates as
//   member_type: "agent" | "operator",
//   grants: [{ op, pattern }, ...],
//   expires_at?: string              // ISO; default = no expiry
// }
// Returns the raw token EXACTLY ONCE — clients must store it. Subsequent
// reads only surface the prefix.
export async function POST(req: NextRequest, ctx: { params: Promise<{ orgId: string }> }) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { orgId } = await ctx.params;

  const { member, workspaceData } = await lookupMember(orgId, me.uid);
  if (!workspaceData) return Response.json({ error: "not_found" }, { status: 404 });
  // Agent workspaces (workspace_type === "agent") make the OPERATOR the owner-member
  // and the human creator a viewer (see POST /api/orgs). A strict owner-only check
  // would lock the human out of minting their own operator's bootstrap key — which
  // is exactly what broke agent-workspace provisioning. Allow any member of an agent
  // workspace to mint keys (the human controls their operator's private scratch space).
  const isAgentWorkspace = workspaceData.workspace_type === "agent";
  if (!member || (member.role !== "owner" && !isAgentWorkspace)) {
    return Response.json({ error: "forbidden", reason: "owner only" }, { status: 403 });
  }
  if (workspaceData.isDemo) {
    return Response.json(
      { error: "demo_readonly", reason: "demo workspaces don't have API keys" },
      { status: 403 },
    );
  }

  const body = (await req.json().catch(() => ({}))) as {
    name?: string;
    actor_id?: string;
    member_type?: "agent" | "operator";
    grants?: ApiKeyGrant[];
    expires_at?: string;
    source?: ApiKeySource;
  };

  const name = (body.name || "").trim();
  const actorId = (body.actor_id || "").trim();
  const memberType = body.member_type === "operator" ? "operator" : "agent";
  const grants = Array.isArray(body.grants) ? body.grants : [];
  // Source is supplied by the caller (dashboard, cli, metisos, self-host).
  // Defaults to "dashboard" — most existing callers are the in-app UI.
  const source: ApiKeySource =
    body.source && VALID_SOURCES.includes(body.source) ? body.source : "dashboard";

  if (!name) {
    return Response.json({ error: "bad_request", reason: "name required" }, { status: 400 });
  }
  if (!actorId || !/^[a-z0-9][a-z0-9_-]{1,63}$/i.test(actorId)) {
    return Response.json(
      {
        error: "bad_request",
        reason: "actor_id must be 2–64 chars, alphanumeric + - + _",
      },
      { status: 400 },
    );
  }
  if (grants.length === 0) {
    return Response.json(
      {
        error: "bad_request",
        reason: "at least one grant required — agents with no grants can't do anything",
      },
      { status: 400 },
    );
  }
  // Validate each grant matches the workspace's URI namespace.
  const expectedPrefix = `ctx://${orgId}/`;
  for (const g of grants) {
    if (g.op !== "read" && g.op !== "write") {
      return Response.json(
        { error: "bad_request", reason: `invalid op '${g.op}' — must be read or write` },
        { status: 400 },
      );
    }
    if (typeof g.pattern !== "string" || !g.pattern.startsWith(expectedPrefix)) {
      return Response.json(
        {
          error: "bad_request",
          reason: `grant pattern must start with '${expectedPrefix}' — got '${g.pattern}'`,
        },
        { status: 400 },
      );
    }
  }

  const { raw, apiKey } = await createApiKey({
    orgId,
    actorId,
    name,
    memberType,
    grants,
    createdBy: me.uid,
    source,
    expiresAt: body.expires_at,
  });

  // Register the agent/operator as a workspace member so it shows up in the
  // Team Members view alongside humans. The member doc's role is always
  // 'member' — agents/operators don't run the workspace.
  await upsertMember(orgId, {
    memberId: actorId,
    member_type: memberType,
    role: "member",
    display_name: name,
    added_by: me.uid,
    api_key_id: apiKey.id,
  });

  return Response.json(
    {
      apiKey,
      // The raw token is returned exactly once; the client must show it to
      // the user with a "copy now, you won't see it again" warning.
      raw_token: raw,
    },
    { status: 201 },
  );
}
