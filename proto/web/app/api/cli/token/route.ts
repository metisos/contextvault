import { NextRequest } from "next/server";
import { consumeDevice, getDeviceByCode } from "@/lib/cli-devices";

// POST /api/cli/token
// Body: { device_code }
// Returns one of:
//   - { token, org_id }                     when the device is approved
//   - { error: "authorization_pending" }    while waiting (HTTP 202)
//   - { error: "expired_token" }            after TTL
//   - { error: "access_denied" }            after explicit rejection
//   - { error: "not_found" }                if the device_code is bogus
//
// Polled by the CLI on the interval returned by /device-code (5s). No auth —
// the device_code itself is the credential, which is why we delete the
// Firestore doc immediately after the token is returned.
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { device_code?: string };
  const code = body.device_code;
  if (!code) {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }

  const device = await getDeviceByCode(code);
  if (!device) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }

  if (Date.now() > new Date(device.expires_at).getTime()) {
    return Response.json({ error: "expired_token" }, { status: 410 });
  }

  if (device.status === "rejected") {
    return Response.json({ error: "access_denied" }, { status: 403 });
  }

  if (device.status !== "approved" || !device.raw_token || !device.org_id) {
    return Response.json({ error: "authorization_pending" }, { status: 202 });
  }

  const { raw_token, org_id } = device;

  // Consume — the raw token leaves Firestore as soon as the CLI fetches it.
  await consumeDevice(code).catch(() => undefined);

  return Response.json({ token: raw_token, org_id });
}
