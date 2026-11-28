import { and, count, desc, eq, ilike, or, sql } from "drizzle-orm";
import { db } from "~/db";
import { auditLogs, customerAttributions, profiles, roles, salesRepresentatives as reps, users } from "~/db/schema";
import { AdminInputError } from "~/lib/admin-mutation";
import { attributionCorrectionSchema, createRepresentativeSchema, marketingQuerySchema, representativeStatusSchema } from "~/lib/marketing";
import { getUserPermissions, requirePermission } from "./auth.server";
import { cancelUnapprovedRepresentativeCommissions } from "./marketing-commission-ledger.server";

const pageSize = 25;
const search = (value: string) => `%${value.replace(/[\\%_]/g, "\\$&")}%`;

export async function getMarketingAdminData(raw: unknown) {
  const actor = await requirePermission("marketing:read");
  const query = marketingQuerySchema.parse(raw);
  const permissions = await getUserPermissions(actor);
  const repFilter = and(
    query.status === "all" ? undefined : eq(reps.isActive, query.status === "active"),
    query.q ? or(ilike(reps.code, search(query.q)), ilike(profiles.displayName, search(query.q)), ilike(users.email, search(query.q))) : undefined,
  );
  const customerFilter = and(eq(users.isInternal, false), eq(users.isSuperAdmin, false), eq(roles.domain, "customer"),
    query.customerQuery ? or(ilike(profiles.displayName, search(query.customerQuery)), ilike(users.email, search(query.customerQuery))) : undefined);
  const [representatives, [repTotal], customers, [customerTotal]] = await Promise.all([
    db.select({ id: reps.id, code: reps.code, isActive: reps.isActive, name: profiles.displayName, email: users.email, staffId: users.staffId, customers: count(customerAttributions.customerId) })
      .from(reps).innerJoin(users, eq(users.id, reps.userId)).leftJoin(profiles, eq(profiles.id, users.id))
      .leftJoin(customerAttributions, eq(customerAttributions.representativeId, reps.id)).where(repFilter)
      .groupBy(reps.id, profiles.displayName, users.email, users.staffId).orderBy(desc(reps.createdAt), reps.id).limit(pageSize).offset((query.page - 1) * pageSize),
    db.select({ total: count() }).from(reps).innerJoin(users, eq(users.id, reps.userId)).leftJoin(profiles, eq(profiles.id, users.id)).where(repFilter),
    db.select({ id: users.id, email: users.email, name: profiles.displayName, representativeCode: reps.code, source: customerAttributions.source })
      .from(users).innerJoin(roles, eq(roles.key, users.role)).leftJoin(profiles, eq(profiles.id, users.id))
      .leftJoin(customerAttributions, eq(customerAttributions.customerId, users.id)).leftJoin(reps, eq(reps.id, customerAttributions.representativeId))
      .where(customerFilter).orderBy(desc(users.createdAt), users.id).limit(pageSize).offset((query.customersPage - 1) * pageSize),
    db.select({ total: count() }).from(users).innerJoin(roles, eq(roles.key, users.role)).leftJoin(profiles, eq(profiles.id, users.id)).where(customerFilter),
  ]);
  return { query, representatives, customers, representativePages: Math.ceil(repTotal.total / pageSize), customerPages: Math.ceil(customerTotal.total / pageSize),
    canManage: permissions.includes("marketing:manage"), canCorrect: permissions.includes("marketing:attribution"), canReadCommissions: permissions.includes("marketing:commissions") };
}

export async function createSalesRepresentative(raw: unknown) {
  const actor = await requirePermission("marketing:manage");
  const input = createRepresentativeSchema.parse(raw);
  return db.transaction(async (tx) => {
    const [staff] = await tx.select({ id: users.id, isInternal: users.isInternal, domain: roles.domain }).from(users)
      .innerJoin(roles, eq(roles.key, users.role)).where(sql`lower(${users.email}) = ${input.email}`).limit(1).for("update", { of: users });
    if (!staff?.isInternal || staff.domain !== "internal") throw new AdminInputError("Select an existing internal staff account. Create the staff account under Users first.");
    const code = `REP-${crypto.randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`;
    const [created] = await tx.insert(reps).values({ userId: staff.id, code, createdBy: actor.id }).onConflictDoNothing().returning({ id: reps.id, code: reps.code });
    if (!created) throw new AdminInputError("This staff member already has a representative profile. Search the existing profiles.");
    await tx.insert(auditLogs).values({ actorId: actor.id, action: "sales_representative_created", resourceType: "sales_representative", resourceId: created.id, metadata: { userId: staff.id, code } });
    return created;
  });
}

export async function setSalesRepresentativeStatus(raw: unknown) {
  const actor = await requirePermission("marketing:manage");
  const input = representativeStatusSchema.parse(raw);
  await db.transaction(async (tx) => {
    const [previous] = await tx.select().from(reps).where(eq(reps.id, input.id)).for("update");
    if (!previous) throw new AdminInputError("Representative not found.");
    if (previous.isActive === input.isActive) return;
    const [staff] = await tx.select({ isInternal: users.isInternal, domain: roles.domain }).from(users).innerJoin(roles, eq(roles.key, users.role)).where(eq(users.id, previous.userId)).limit(1);
    if (input.isActive && (!staff?.isInternal || staff.domain !== "internal")) throw new AdminInputError("The representative must have an internal staff account before activation.");
    await tx.update(reps).set({ isActive: input.isActive, updatedAt: new Date() }).where(eq(reps.id, input.id));
    if (!input.isActive) await cancelUnapprovedRepresentativeCommissions(tx, input.id);
    await tx.insert(auditLogs).values({ actorId: actor.id, action: input.isActive ? "sales_representative_activated" : "sales_representative_deactivated", resourceType: "sales_representative", resourceId: input.id, metadata: { previous: previous.isActive, isActive: input.isActive } });
  });
}

export async function correctCustomerAttribution(raw: unknown) {
  const actor = await requirePermission("marketing:attribution");
  const input = attributionCorrectionSchema.parse(raw);
  await db.transaction(async (tx) => {
    const [customer] = await tx.select({ id: users.id, isInternal: users.isInternal, isSuperAdmin: users.isSuperAdmin, role: users.role }).from(users).where(eq(users.id, input.customerId)).for("update");
    const [role] = await tx.select({ domain: roles.domain }).from(roles).where(eq(roles.key, customer?.role ?? "")).limit(1);
    if (!customer || customer.isInternal || customer.isSuperAdmin || role?.domain !== "customer") throw new AdminInputError("Select a customer account.");
    const [previous] = await tx.select().from(customerAttributions).where(eq(customerAttributions.customerId, customer.id)).limit(1);
    let representativeId: string | null = null;
    if (input.representativeCode) {
      const [representative] = await tx.select().from(reps).where(eq(reps.code, input.representativeCode)).for("update");
      if (!representative?.isActive) throw new AdminInputError("Representative code is invalid or inactive.");
      const [staff] = await tx.select({ isInternal: users.isInternal, domain: roles.domain }).from(users).innerJoin(roles, eq(roles.key, users.role)).where(eq(users.id, representative.userId)).limit(1);
      if (!staff?.isInternal || staff.domain !== "internal" || representative.userId === customer.id) throw new AdminInputError("Representative is unavailable.");
      representativeId = representative.id;
    }
    if (previous && previous.representativeId === representativeId) throw new AdminInputError("The customer already has this attribution.");
    await tx.insert(customerAttributions).values({ customerId: customer.id, representativeId, source: "admin_correction" })
      .onConflictDoUpdate({ target: customerAttributions.customerId, set: { representativeId, source: "admin_correction", updatedAt: new Date() } });
    await tx.insert(auditLogs).values({ actorId: actor.id, action: "customer_attribution_corrected", resourceType: "user", resourceId: customer.id,
      metadata: { previousRepresentativeId: previous?.representativeId ?? null, representativeId, reason: input.reason } });
  });
}
