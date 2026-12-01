import { z } from "zod";
import { AdminInputError } from "./admin-mutation";

export const representativeCodeSchema = z.string().trim().toUpperCase().regex(/^REP-(?:[A-F0-9]{6}|[A-F0-9]{12})$/, "Enter a valid representative code.");
export const shortRepresentativeCodeSchema = z.string().trim().toUpperCase().regex(/^REP-[A-F0-9]{6}$/, "Use REP- followed by 6 hexadecimal characters.");
export const representativeCodeChangeSchema = z.object({ id: z.uuid(), code: shortRepresentativeCodeSchema, confirmed: z.literal(true) }).strict();
export function generateRepresentativeCode() { return `REP-${crypto.randomUUID().replaceAll("-", "").slice(0, 6).toUpperCase()}`; }
export const optionalRepresentativeCodeSchema = z.union([z.literal(""), representativeCodeSchema]).optional();
export const createRepresentativeSchema = z.object({ email: z.string().trim().toLowerCase().email().max(255) }).strict();
export const representativeStatusSchema = z.object({ id: z.uuid(), isActive: z.boolean() }).strict();
export const attributionCorrectionSchema = z.object({
  customerId: z.uuid(), representativeCode: optionalRepresentativeCodeSchema,
  reason: z.string().trim().min(10, "Explain the correction in at least 10 characters.").max(1000),
}).strict();
export const marketingQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).catch(1),
  q: z.string().trim().max(120).catch(""),
  status: z.enum(["all", "active", "inactive"]).catch("all"),
  customersPage: z.coerce.number().int().min(1).max(100000).catch(1),
  customerQuery: z.string().trim().max(120).catch(""),
});

// Only app_metadata set through the trusted Auth admin API can carry this intent.
export function registrationAttributionIntent(metadata: Record<string, unknown>) {
  if (metadata.celis_registration_source !== "web-marketing-v1") return undefined;
  const parsed = z.uuid().nullable().safeParse(metadata.celis_representative_id);
  if (!parsed.success) throw new AdminInputError("Registration attribution is invalid. Contact support.");
  return { representativeId: parsed.data };
}

export async function recordInitialAttribution(
  intent: { representativeId: string | null },
  dependencies: {
    isCustomer: boolean;
    customerId: string;
    existing: boolean;
    getRepresentative: (id: string) => Promise<{ userId: string; isActive: boolean } | undefined>;
    insert: (representativeId: string | null) => Promise<void>;
  },
) {
  if (dependencies.existing) return; // Includes organic: retries never reassign.
  if (!dependencies.isCustomer) throw new AdminInputError("Only customer accounts can have sales attribution.");
  if (intent.representativeId) {
    const representative = await dependencies.getRepresentative(intent.representativeId);
    if (!representative?.isActive || representative.userId === dependencies.customerId) {
      throw new AdminInputError("This representative is unavailable. Contact Celis support.");
    }
  }
  await dependencies.insert(intent.representativeId);
}
