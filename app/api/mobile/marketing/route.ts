import { createMobileMarketingHandler, mobileMarketingHeaders } from "~/lib/mobile-marketing-api";
import { authenticateMobileMarketing, readMobileMarketing } from "~/server/mobile-marketing.server";
export const dynamic = "force-dynamic";
export const GET = createMobileMarketingHandler({ authenticate: authenticateMobileMarketing, read: readMobileMarketing });
export async function OPTIONS() { return new Response(null, { status: 204, headers: mobileMarketingHeaders }); }
