import { z } from "zod";
import type { User } from "@supabase/supabase-js";
import { optionalRepresentativeCodeSchema, representativeCodeSchema } from "./marketing";

export type RegistrationIdentity = { id: string; authCreatedAt: string; verified: boolean; webRegistration: boolean };
export type RegistrationState = "pending" | "completed" | "expired" | "not_eligible";
export const registrationActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("check"), representativeCode: representativeCodeSchema }).strict(),
  z.object({ action: z.literal("complete"), representativeCode: optionalRepresentativeCodeSchema.default(""), confirmed: z.literal(true) }).strict(),
]);
export type RegistrationAction = z.infer<typeof registrationActionSchema>;

export function registrationIdentity(user: User): RegistrationIdentity {
  return { id: user.id, authCreatedAt: user.created_at,
    verified: !!(user.phone_confirmed_at || user.email_confirmed_at),
    webRegistration: user.app_metadata?.celis_registration_source === "web-marketing-v1" };
}

export function registrationEligibility(input: { identity: RegistrationIdentity; isCustomer: boolean; policyStartedAt?: Date; markerCreatedAt?: Date; markerCompleted: boolean; now: Date }) {
  const born = new Date(input.identity.authCreatedAt).getTime();
  const marker = input.markerCreatedAt?.getTime();
  const started = input.policyStartedAt?.getTime();
  if (!input.isCustomer || !input.identity.verified || input.identity.webRegistration || input.markerCompleted || marker === undefined || started === undefined || !Number.isFinite(marker) || !Number.isFinite(started) || !Number.isFinite(born) || born < started || marker < started || born > input.now.getTime() + 300000) return { state: "not_eligible" as const };
  const expiresAt = new Date(Math.min(born, marker) + 24 * 3600000);
  return input.now >= expiresAt ? { state: "expired" as const } : { state: "pending" as const, expiresAt: expiresAt.toISOString() };
}
