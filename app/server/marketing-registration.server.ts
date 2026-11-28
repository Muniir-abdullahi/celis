import { and, eq } from "drizzle-orm";
import { db } from "~/db";
import { auditLogs, customerAttributions, roles, salesRepresentatives, users, profiles } from "~/db/schema";
import { AdminInputError } from "~/lib/admin-mutation";
import { recordInitialAttribution, registrationAttributionIntent, representativeCodeSchema } from "~/lib/marketing";

export async function resolveRegistrationRepresentative(rawCode?: string) {
  if (!rawCode?.trim()) return null;
  const code = representativeCodeSchema.parse(rawCode);
  const [row] = await db.select({ id: salesRepresentatives.id, code: salesRepresentatives.code, name: profiles.displayName })
    .from(salesRepresentatives).innerJoin(users, eq(users.id, salesRepresentatives.userId))
    .innerJoin(roles, eq(roles.key, users.role)).innerJoin(profiles, eq(profiles.id, users.id))
    .where(and(eq(salesRepresentatives.code, code), eq(salesRepresentatives.isActive, true), eq(users.isInternal, true), eq(roles.domain, "internal"))).limit(1);
  if (!row) throw new AdminInputError("Representative code is invalid or inactive.");
  return row;
}

export async function captureRegistrationAttribution(customerId: string, metadata: Record<string, unknown>) {
  const intent = registrationAttributionIntent(metadata);
  if (!intent) return; // Existing accounts and other signup providers cannot be claimed here.
  await db.transaction(async (tx) => {
    // Serialize signup retries and administrator corrections on the same customer.
    const [customer] = await tx.select({ id: users.id, role: users.role, isInternal: users.isInternal, isSuperAdmin: users.isSuperAdmin })
      .from(users).where(eq(users.id, customerId)).for("update");
    const [role] = await tx.select({ domain: roles.domain }).from(roles).where(eq(roles.key, customer?.role ?? "")).limit(1);
    const [existing] = await tx.select({ id: customerAttributions.customerId }).from(customerAttributions).where(eq(customerAttributions.customerId, customerId)).limit(1);
    await recordInitialAttribution(intent, {
      customerId, existing: !!existing,
      isCustomer: !!customer && !customer.isInternal && !customer.isSuperAdmin && role?.domain === "customer",
      async getRepresentative(id) {
        const [rep] = await tx.select().from(salesRepresentatives).where(eq(salesRepresentatives.id, id)).for("update");
        if (!rep) return undefined;
        const [account] = await tx.select({ isInternal: users.isInternal, domain: roles.domain }).from(users)
          .innerJoin(roles, eq(roles.key, users.role)).where(eq(users.id, rep.userId)).limit(1);
        return { userId: rep.userId, isActive: rep.isActive && !!account?.isInternal && account.domain === "internal" };
      },
      async insert(representativeId) {
        await tx.insert(customerAttributions).values({ customerId, representativeId, source: "registration" });
        await tx.insert(auditLogs).values({ actorId: customerId, action: "customer_attribution_registered", resourceType: "user", resourceId: customerId, metadata: { representativeId } });
      },
    });
  });
}
