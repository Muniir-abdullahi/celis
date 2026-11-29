import { and, count, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "~/db";
import { marketingSettlements as statements, marketingSettlementItems as items, marketingSettlementPayouts as payouts, marketingCommissionEvents as events, salesRepresentatives as reps } from "~/db/schema";
import { lastClosedSettlementMonth, settlementQuerySchema } from "~/lib/marketing-settlements";
import { getUserPermissions, requireCurrentUser, requirePermission } from "./auth.server";

type Actor = { id: string; isInternal: boolean };
export async function getSettlementReport(raw: unknown, own = false) {
  const actor = own ? await requireCurrentUser() : await requirePermission("marketing:settlements");
  return querySettlementReport(raw, actor, own ? [] : await getUserPermissions(actor), own);
}
export async function querySettlementReport(raw: unknown, actor: Actor, permissions: string[], own: boolean) {
  if ((!own && !permissions.includes("marketing:settlements")) || (own && !actor.isInternal)) throw new Error("Forbidden");
  const query = settlementQuerySchema.parse(raw);
  const [rep] = own ? await db.select({ id: reps.id, code: reps.code }).from(reps).where(eq(reps.userId, actor.id)).limit(1) : [];
  if (own && !rep) return {
    rows: [], query, totals: { total: 0, prepared: "0", approved: "0", paid: "0" }, totalPages: 0,
    own, actorId: actor.id, code: null, lastClosedMonth: lastClosedSettlementMonth(), canPrepare: false, canApprove: false, canPay: false,
  };
  const scope = and(own ? rep ? eq(statements.representativeId, rep.id) : sql`false` : query.code ? eq(reps.code, query.code) : undefined,
    query.month ? eq(statements.month, query.month) : undefined,
    query.status === "all" ? undefined : query.status === "open" ? inArray(statements.status, ["prepared", "approved", "processing"]) : eq(statements.status, query.status));
  const [rows, [totals]] = await Promise.all([
    db.select({ id: statements.id, code: reps.code, month: statements.month, version: statements.version, status: statements.status, netCents: statements.netCents,
      preparedBy: statements.preparedBy, approvedBy: statements.approvedBy, createdAt: statements.createdAt, approvedAt: statements.approvedAt,
      reference: payouts.reference, paidAt: payouts.paidAt, method: payouts.method })
      .from(statements).innerJoin(reps, eq(reps.id, statements.representativeId)).leftJoin(payouts, eq(payouts.settlementId, statements.id)).where(scope)
      .orderBy(desc(statements.createdAt), statements.id).limit(25).offset((query.page - 1) * 25),
    db.select({ total: count(), prepared: sql<string>`coalesce(sum(case when ${statements.status} = 'prepared' then ${statements.netCents} else 0 end), 0)::text`,
      approved: sql<string>`coalesce(sum(case when ${statements.status} IN ('approved', 'processing') then ${statements.netCents} else 0 end), 0)::text`,
      paid: sql<string>`coalesce(sum(case when ${statements.status} = 'paid' then ${statements.netCents} else 0 end), 0)::text` })
      .from(statements).innerJoin(reps, eq(reps.id, statements.representativeId)).where(scope),
  ]);
  return { rows, query, totals, totalPages: Math.ceil(totals.total / 25), own, actorId: actor.id, code: rep?.code ?? null, lastClosedMonth: lastClosedSettlementMonth(),
    canPrepare: !own && permissions.includes("marketing:prepare_settlements"), canApprove: !own && permissions.includes("marketing:approve_settlements"), canPay: !own && permissions.includes("marketing:record_payouts") };
}

export async function getSettlementDetails(raw: unknown) {
  const actor = await requireCurrentUser();
  return querySettlementDetails(raw, actor, await getUserPermissions(actor));
}
export async function querySettlementDetails(raw: unknown, actor: Actor, permissions: string[]) {
  const input = z.object({ id: z.uuid(), page: z.number().int().min(1).max(100000).default(1) }).strict().parse(raw);
  const [statement] = await db.select({ id: statements.id, ownerId: reps.userId, month: statements.month, version: statements.version, netCents: statements.netCents,
    status: statements.status, asOf: statements.asOf, periodEnd: statements.periodEnd, eventCount: statements.eventCount, preparedBy: statements.preparedBy, approvedBy: statements.approvedBy })
    .from(statements).innerJoin(reps, eq(reps.id, statements.representativeId)).where(eq(statements.id, input.id)).limit(1);
  if (!statement || (!permissions.includes("marketing:settlements") && (!actor.isInternal || statement.ownerId !== actor.id))) throw new Error("Forbidden");
  const [rows, [total], [payout]] = await Promise.all([
    db.select({ id: events.id, paymentId: events.paymentId, kind: events.kind, amountCents: events.amountCents, createdAt: events.createdAt })
      .from(items).innerJoin(events, eq(events.id, items.eventId)).where(eq(items.settlementId, statement.id))
      .orderBy(events.createdAt, events.id).limit(25).offset((input.page - 1) * 25),
    db.select({ value: count() }).from(items).where(eq(items.settlementId, statement.id)),
    db.select({ reference: payouts.reference, method: payouts.method, paidAt: payouts.paidAt, amountCents: payouts.amountCents }).from(payouts).where(eq(payouts.settlementId, statement.id)).limit(1),
  ]);
  return { statement, rows, payout: payout ?? null, page: input.page, totalPages: Math.ceil(total.value / 25) };
}
