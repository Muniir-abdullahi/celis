import { eq } from "drizzle-orm";
import { db } from "~/db";
import { auditLogs, customerAttributions as attributions, mobileRegistrationClaims as claims, mobileRegistrationPolicy as policy, profiles, roles, salesRepresentatives as reps, users } from "~/db/schema";
import { registrationEligibility } from "~/lib/mobile-registration";
import type { RegistrationAction, RegistrationIdentity } from "~/lib/mobile-registration";
import type { CommissionTransaction } from "./marketing-commission-ledger.server";

type Reply = { data: unknown; status?: never; code?: never; message?: never } | { status: number; code: string; message: string; data?: never };
async function completed(tx: CommissionTransaction, representativeId: string | null) {
  const [rep] = representativeId ? await tx.select({ code: reps.code, name: profiles.displayName }).from(reps).leftJoin(profiles, eq(profiles.id, reps.userId)).where(eq(reps.id, representativeId)).limit(1) : [];
  return { state: "completed", representative: rep ?? null };
}

export async function processMobileRegistration(identity: RegistrationIdentity, action?: RegistrationAction): Promise<Reply> {
  return db.transaction((tx) => registrationTransaction(tx, identity, action));
}

export async function registrationTransaction(tx: CommissionTransaction, identity: RegistrationIdentity, action?: RegistrationAction, now = new Date()): Promise<Reply> {
  // Same lock order as web attribution corrections and payment snapshots.
  const [customer] = await tx.select({ id: users.id, isInternal: users.isInternal, isSuperAdmin: users.isSuperAdmin, role: users.role }).from(users).where(eq(users.id, identity.id)).for("update");
  const [existing] = await tx.select({ representativeId: attributions.representativeId }).from(attributions).where(eq(attributions.customerId, identity.id)).limit(1);
  if (existing) return { data: await completed(tx, existing.representativeId) };
  const [role] = customer ? await tx.select({ domain: roles.domain }).from(roles).where(eq(roles.key, customer.role)).limit(1) : [];
  const isCustomer = !!customer && !customer.isInternal && !customer.isSuperAdmin && role?.domain === "customer";
  if (!isCustomer || !identity.verified || identity.webRegistration) return action ? { status: 403, code: "REGISTRATION_CLOSED", message: "This account is not eligible for mobile registration attribution." } : { data: { state: "not_eligible" } };
  const [settings] = await tx.select().from(policy).where(eq(policy.id, 1)).limit(1);
  const [claim] = await tx.select().from(claims).where(eq(claims.userId, identity.id)).for("update");
  const eligibility = registrationEligibility({ identity, isCustomer, policyStartedAt: settings?.startedAt, markerCreatedAt: claim?.createdAt, markerCompleted: !!claim?.completedAt, now });
  if (!action || eligibility.state !== "pending") return action ? { status: 403, code: "REGISTRATION_CLOSED", message: "Registration attribution is closed. Contact Celis support for a correction." } : { data: eligibility };
  let selected: { id: string; code: string; name: string } | null = null;
  if (action.representativeCode) {
    if (claim.attempts >= 20) return { status: 429, code: "RATE_LIMITED", message: "Too many code checks. Try registering without a code or contact Celis support." };
    // Expected invalid-code responses return normally so this counter commits.
    await tx.update(claims).set({ attempts: claim.attempts + 1 }).where(eq(claims.userId, identity.id));
    const [rep] = await tx.select({ id: reps.id, userId: reps.userId, code: reps.code, isActive: reps.isActive }).from(reps).where(eq(reps.code, action.representativeCode)).for("update");
    const [staff] = rep ? await tx.select({ name: profiles.displayName, isInternal: users.isInternal, domain: roles.domain }).from(users)
      .innerJoin(roles, eq(roles.key, users.role)).innerJoin(profiles, eq(profiles.id, users.id)).where(eq(users.id, rep.userId)).limit(1) : [];
    if (!rep?.isActive || !staff?.isInternal || staff.domain !== "internal" || rep.userId === identity.id) return { status: 400, code: "INVALID_CODE", message: "Representative code is invalid or inactive." };
    selected = { id: rep.id, code: rep.code, name: staff.name };
  }
  if (action.action === "check") return { data: { code: selected!.code, name: selected!.name } };
  await tx.insert(attributions).values({ customerId: identity.id, representativeId: selected?.id ?? null, source: "registration" });
  await tx.update(claims).set({ completedAt: now }).where(eq(claims.userId, identity.id));
  await tx.insert(auditLogs).values({ actorId: identity.id, action: "customer_attribution_registered", resourceType: "user", resourceId: identity.id,
    metadata: { representativeId: selected?.id ?? null, channel: "mobile_verified_registration" } });
  return { data: { state: "completed", representative: selected ? { code: selected.code, name: selected.name } : null } };
}
