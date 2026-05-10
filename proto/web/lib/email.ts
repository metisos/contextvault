// Server-only Resend wrapper for transactional email.
//
// Domain (metisos.co) is verified in Resend. The API key is shared with Atlas
// for now; templating + sender shape is per-product.

import "server-only";
import { Resend } from "resend";

const API_KEY = process.env.RESEND_API_KEY;
const FROM = process.env.RESEND_FROM_EMAIL || "Context Vault <noreply@metisos.co>";
const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL || "http://localhost:3010";

let client: Resend | null = null;
function resend(): Resend {
  if (client) return client;
  if (!API_KEY) {
    throw new Error("RESEND_API_KEY not configured");
  }
  client = new Resend(API_KEY);
  return client;
}

interface SendInviteArgs {
  to: string;
  orgName: string;
  inviterName: string;
  inviteToken: string;
  orgId: string;
  expiresAt: string;
}

export async function sendInviteEmail(args: SendInviteArgs): Promise<{
  id?: string;
  error?: string;
}> {
  const inviteUrl = `${BASE_URL}/accept-invite?token=${encodeURIComponent(args.inviteToken)}&org=${encodeURIComponent(args.orgId)}`;
  const expiry = new Date(args.expiresAt).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });

  const subject = `${args.inviterName} invited you to ${args.orgName} on Context Vault`;
  const html = renderInviteHtml({
    orgName: args.orgName,
    inviterName: args.inviterName,
    inviteUrl,
    expiry,
  });
  const text = renderInviteText({
    orgName: args.orgName,
    inviterName: args.inviterName,
    inviteUrl,
    expiry,
  });

  try {
    const r = await resend().emails.send({
      from: FROM,
      to: args.to,
      subject,
      html,
      text,
    });
    if (r.error) return { error: r.error.message };
    return { id: r.data?.id };
  } catch (e: unknown) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

interface InviteRenderArgs {
  orgName: string;
  inviterName: string;
  inviteUrl: string;
  expiry: string;
}

function renderInviteHtml(a: InviteRenderArgs): string {
  return `<!doctype html>
<html><body style="margin:0;background:#fafafa;font-family:-apple-system,'Segoe UI',Roboto,sans-serif;color:#1c1917">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:40px 0">
    <tr><td align="center">
      <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="background:#ffffff;border:1px solid #e7e5e4;border-radius:8px;overflow:hidden">
        <tr><td style="padding:32px 36px 28px;border-bottom:1px solid #e7e5e4">
          <div style="font-family:'JetBrains Mono',ui-monospace,monospace;font-size:11px;letter-spacing:1.5px;color:#a8a29e;text-transform:uppercase">Context Vault</div>
          <div style="font-size:22px;font-weight:600;margin-top:8px;color:#1c1917;letter-spacing:-0.3px">
            You're invited to ${escapeHtml(a.orgName)}
          </div>
        </td></tr>
        <tr><td style="padding:28px 36px 24px;font-size:15px;line-height:1.6;color:#57534e">
          <strong style="color:#1c1917">${escapeHtml(a.inviterName)}</strong> invited you to join
          their Context Vault workspace, <strong style="color:#1c1917">${escapeHtml(a.orgName)}</strong>.
          <br><br>
          Context Vault is where the team's documents, artifacts, and AI agents live.
          You'll get read+write access to the workspace after accepting.
        </td></tr>
        <tr><td align="center" style="padding:0 36px 32px">
          <a href="${a.inviteUrl}" style="display:inline-block;background:#c89b6a;color:#ffffff;font-weight:600;font-size:14px;text-decoration:none;padding:11px 22px;border-radius:6px">
            Accept invitation
          </a>
          <div style="margin-top:14px;font-size:12px;color:#a8a29e">
            This invitation expires on ${escapeHtml(a.expiry)}.
          </div>
        </td></tr>
        <tr><td style="padding:18px 36px 24px;border-top:1px solid #e7e5e4;font-size:11.5px;color:#a8a29e;line-height:1.6;font-family:ui-monospace,monospace">
          If the button doesn't work, paste this URL into your browser:<br>
          <span style="word-break:break-all">${a.inviteUrl}</span>
        </td></tr>
      </table>
      <div style="margin-top:16px;font-size:11px;color:#a8a29e">
        Sent by Context Vault &middot; contextvault.metisos.co
      </div>
    </td></tr>
  </table>
</body></html>`;
}

function renderInviteText(a: InviteRenderArgs): string {
  return `${a.inviterName} invited you to join their Context Vault workspace, "${a.orgName}".

Accept the invitation:
${a.inviteUrl}

This invitation expires on ${a.expiry}.

Context Vault is where the team's documents, artifacts, and AI agents live.
You'll get read+write access to the workspace after accepting.

— contextvault.metisos.co`;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
