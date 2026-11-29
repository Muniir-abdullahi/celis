import { createRegistrationHandler, registrationCorsHeaders } from "~/lib/mobile-registration-http";
import { registrationIdentity } from "~/lib/mobile-registration";
import { verifyMobileAccessToken } from "~/server/mobile-auth.server";
import { processMobileRegistration } from "~/server/mobile-registration.server";
export const dynamic = "force-dynamic";
const handler = createRegistrationHandler({
  async authenticate(token) { const user = await verifyMobileAccessToken(token); return user ? registrationIdentity(user) : null; },
  process: processMobileRegistration,
});
export const GET = handler;
export const POST = handler;
export async function OPTIONS() { return new Response(null, { status: 204, headers: registrationCorsHeaders }); }
