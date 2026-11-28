import { and, count, desc, eq, gte, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "~/db";
import { marketingCommissions as commissions, marketingCommissionEvents as events, marketingCommissionSettings as settings, salesRepresentatives as reps } from "~/db/schema";
import { commissionQuerySchema } from "~/lib/marketing-commissions";
import { getUserPermissions, requireCurrentUser, requirePermission } from "./auth.server";

export async function getCommissionReport(raw: unknown, own = false) {
  const actor = own ? await requireCurrentUser() : await requirePermission("marketing:commissions");
  const permissions = own ? [] : await getUserPermissions(actor);
  return queryCommissionReport(raw, actor, permissions, own);
}

/** Trusted query primitive; routes use getCommissionReport for authentication. */
export async function queryCommissionReport(raw: unknown, actor: { id: string; isInternal: boolean }, permissions: string[], own: boolean) {
  if (!own && !permissions.includes("marketing:commissions")) throw new Error("Forbidden");
  const [representative] = own ? await db.select({ id: reps.id, code: reps.code }).from(reps).where(eq(reps.userId, actor.id)).limit(1) : [];
  if (own && !actor.isInternal) throw new Error("Forbidden");
  const parsed = commissionQuerySchema.parse(raw);
  const query = { ...parsed, from: parsed.from ?? new Date().toISOString().slice(0, 7) + "-01", to: parsed.to ?? new Date().toISOString().slice(0, 10) };
  if (query.from > query.to) throw new Error("Invalid date range");
  const end = new Date(query.to + "T00:00:00.000Z"); end.setUTCDate(end.getUTCDate() + 1);
  const filter = and(gte(commissions.createdAt, new Date(query.from + "T00:00:00.000Z")), lt(commissions.createdAt, end),
    own ? representative ? eq(commissions.representativeId, representative.id) : sql`false` : query.code ? eq(reps.code, query.code) : undefined);
  const [rows, [summary], [config]] = await Promise.all([
    db.select({ paymentId: commissions.paymentId, listingId: commissions.listingId, code: reps.code, feeCents: commissions.feeCents,
      rateBps: commissions.rateBps, amountCents: commissions.amountCents, creditedCents: commissions.creditedCents, reversedCents: commissions.reversedCents,
      refundedFeeCents: commissions.refundedFeeCents, status: commissions.status, createdAt: commissions.createdAt, earnedAt: commissions.earnedAt })
      .from(commissions).innerJoin(reps, eq(reps.id, commissions.representativeId)).where(filter).orderBy(desc(commissions.createdAt), commissions.paymentId).limit(25).offset((query.page - 1) * 25),
    db.select({ total: count(), credited: sql<string>`coalesce(sum(${commissions.creditedCents}), 0)::text`, reversed: sql<string>`coalesce(sum(${commissions.reversedCents}), 0)::text` })
      .from(commissions).innerJoin(reps, eq(reps.id, commissions.representativeId)).where(filter),
    db.select({ rateBps: settings.rateBps }).from(settings).where(eq(settings.id, 1)).limit(1),
  ]);
  return { query, rows, summary, totalPages: Math.ceil(summary.total / 25), rateBps: config?.rateBps ?? 1500, own, code: representative?.code ?? null,
    canConfigure: permissions.includes("marketing:configure"), canRecordRefund: permissions.includes("marketing:finance"), canReadSettlements: own || permissions.includes("marketing:settlements") };
}

export async function getCommissionHistory(raw: unknown) {
  const actor = await requireCurrentUser();
  const permissions = await getUserPermissions(actor);
  return queryCommissionHistory(raw, actor, permissions);
}

export async function queryCommissionHistory(raw: unknown, actor: { id: string; isInternal: boolean }, permissions: string[]) {
  const input = z.object({ paymentId: z.uuid(), page: z.number().int().min(1).max(100000).default(1) }).strict().parse(raw);
  const [row] = await db.select({ userId: reps.userId }).from(commissions).innerJoin(reps, eq(reps.id, commissions.representativeId)).where(eq(commissions.paymentId, input.paymentId)).limit(1);
  if (!row || (!permissions.includes("marketing:commissions") && (!actor.isInternal || row.userId !== actor.id))) throw new Error("Forbidden");
  const filter = eq(events.paymentId, input.paymentId);
  const [rows, [total]] = await Promise.all([
    db.select({ id: events.id, kind: events.kind, amountCents: events.amountCents, feeRefundCents: events.feeRefundCents, createdAt: events.createdAt }).from(events).where(filter)
      .orderBy(desc(events.createdAt), events.id).limit(25).offset((input.page - 1) * 25),
    db.select({ value: count() }).from(events).where(filter),
  ]);
  return { rows, totalPages: Math.ceil(total.value / 25), page: input.page };
}
