import { z } from "zod";

const page = z.coerce.number().int().min(1).max(100000).default(1);
const date = z.string().max(10).regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value).optional();
export const mobileMarketingQuerySchema = z.discriminatedUnion("view", [
  z.object({ view: z.literal("profile") }).strict(),
  z.object({ view: z.literal("customers"), page }).strict(),
  z.object({ view: z.literal("commissions"), page, from: date, to: date }).strict(),
  z.object({ view: z.literal("commission-history"), page, paymentId: z.uuid() }).strict(),
  z.object({ view: z.literal("statements"), page, month: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/).optional(), status: z.enum(["open", "all", "prepared", "approved", "processing", "paid", "superseded"]).default("all") }).strict(),
  z.object({ view: z.literal("statement-details"), page, id: z.uuid() }).strict(),
]);
export type MobileMarketingQuery = z.infer<typeof mobileMarketingQuerySchema>;
export type MobileMarketingActor = { id: string; isInternal: boolean };
export const mobileMarketingHeaders = {
  "Cache-Control": "private, no-store", Vary: "Authorization", "X-Content-Type-Options": "nosniff",
  "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Allow-Methods": "GET, OPTIONS",
};

/** Pure HTTP boundary. Identity comes only from verified bearer authentication. */
export function createMobileMarketingHandler(dependencies: {
  authenticate: (token: string) => Promise<MobileMarketingActor | null>;
  read: (actor: MobileMarketingActor, query: MobileMarketingQuery) => Promise<unknown>;
}) {
  return async (request: Request) => {
    const json = (body: unknown, status = 200) => Response.json(body, { status, headers: mobileMarketingHeaders });
    try {
      const token = request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
      if (!token || token.length > 8192) return json({ code: "UNAUTHENTICATED", message: "Sign in to continue." }, 401);
      const actor = await dependencies.authenticate(token);
      if (!actor) return json({ code: "UNAUTHENTICATED", message: "Your session expired. Sign in again." }, 401);
      const url = new URL(request.url);
      if (url.search.length > 2048 || [...url.searchParams.keys()].some((key) => url.searchParams.getAll(key).length !== 1)) return json({ code: "INVALID_REQUEST", message: "Invalid representative request." }, 400);
      const query = mobileMarketingQuerySchema.parse(Object.fromEntries(url.searchParams));
      if (query.view !== "profile" && !actor.isInternal) throw new Error("Forbidden");
      if (query.view === "commissions") {
        const today = new Date().toISOString().slice(0, 10);
        if ((query.from ?? today.slice(0, 7) + "-01") > (query.to ?? today)) return json({ code: "INVALID_REQUEST", message: "Choose an end date on or after the start date." }, 400);
      }
      return json({ data: await dependencies.read(actor, query) });
    } catch (error) {
      if (error instanceof z.ZodError) return json({ code: "INVALID_REQUEST", message: "Check the selected filters and try again." }, 400);
      if (error instanceof Error && error.message === "Forbidden") return json({ code: "FORBIDDEN", message: "Representative access is required." }, 403);
      return json({ code: "UNAVAILABLE", message: "Unable to load representative data. Please try again." }, 500);
    }
  };
}
