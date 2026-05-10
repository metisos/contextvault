import { NextRequest } from "next/server";
import { createDevice } from "@/lib/cli-devices";

// POST /api/cli/device-code
// Body: { device_label?: "hostname / os / cli-version" } — optional, displayed
// to the user during approval so they can confirm it's their device.
// Returns: { device_code, user_code, verification_uri, expires_in, interval }
//
// No auth — anyone can request a device code. The actual sensitive step is
// approval at /device, which requires Firebase sign-in.
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { device_label?: string };

  const device = await createDevice(body.device_label?.slice(0, 200));
  const base = process.env.NEXT_PUBLIC_BASE_URL || "http://localhost:3010";

  return Response.json({
    device_code: device.device_code,
    user_code: device.user_code,
    verification_uri: `${base}/device`,
    verification_uri_complete: `${base}/device?code=${encodeURIComponent(device.user_code)}`,
    expires_in: Math.floor((new Date(device.expires_at).getTime() - Date.now()) / 1000),
    interval: 5,
  });
}
