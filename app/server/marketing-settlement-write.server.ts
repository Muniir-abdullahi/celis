import { and, count, desc, eq, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { auditLogs, marketingCommissions as commissions, marketingCommissionEvents as events, marketingSettlements as statements, marketingSettlementItems as items, marketingSettlementAllocations as allocations, marketingSettlementPayouts as payouts, notifications, salesRepresentatives as reps } from "~/db/schema";
import type { CommissionTransaction } from "./marketing-commission-ledger.server";
import { AdminInputError } from "~/lib/admin-mutation";
import { assertSettlementApproval, safeSettlementCents, settlementPeriod } from "~/lib/marketing-settlements";
import type { prepareSettlementSchema, recordSettlementPayoutSchema, cancelSettlementPayoutSchema } from "~/lib/marketing-settlements";
import { formatPrice } from "~/lib/format";

function eligible(representativeId: string, periodEnd: Date, now: Date) {
  return and(eq(commissions.representativeId, representativeId), ne(events.amountCents, 0),
    or(and(eq(events.kind, "earning"), lt(events.createdAt, periodEnd)), and(ne(events.kind, "earning"), lte(events.createdAt, now))));
}

async function lockStatement(tx: CommissionTransaction, id: string) {
  const [source] = await tx.select({ representativeId: statements.representativeId }).from(statements).where(eq(statements.id, id)).limit(1);
  if (!source) throw new AdminInputError("Statement not found.");
  const [rep] = await tx.select().from(reps).where(eq(reps.id, source.representativeId)).for("update");
  const [statement] = await tx.select().from(statements).where(eq(statements.id, id)).for("update");
  if (!rep || !statement) throw new AdminInputError("Statement not found.");
  return { rep, statement };
}

async function assertStatementCurrent(tx: CommissionTransaction, statement: typeof statements.$inferSelect) {
  // Do not bound debits by a timestamp captured before waiting for the lock:
  // a refund may have committed during that wait. All visible debits matter.
  const current = and(eq(commissions.representativeId, statement.representativeId), ne(events.amountCents, 0),
    or(and(eq(events.kind, "earning"), lt(events.createdAt, statement.periodEnd)), ne(events.kind, "earning")));
  const [{ value }] = await tx.select({ value: count() }).from(events).innerJoin(commissions, eq(commissions.paymentId, events.paymentId))
    .leftJoin(allocations, eq(allocations.eventId, events.id)).where(and(current, isNull(allocations.eventId)));
  if (value) throw new AdminInputError("New earnings or refund adjustments need reconciliation. Regenerate the statement and obtain fresh approval before payout.");
}

export async function prepareMarketingSettlement(tx: CommissionTransaction, input: ReturnType<typeof prepareSettlementSchema.parse>, actorId: string, now = new Date()) {
  const { end } = settlementPeriod(input.month, now);
  const [rep] = await tx.select().from(reps).where(eq(reps.code, input.code)).for("update");
  if (!rep) throw new AdminInputError("Representative not found.");
  // Inactive representatives can still settle earnings made before deactivation.
  const [open] = await tx.select().from(statements).where(and(eq(statements.representativeId, rep.id), inArray(statements.status, ["prepared", "approved", "processing"]))).for("update");
  if (open?.status === "processing") throw new AdminInputError("A payout is in progress. Reconcile and record it, or confirm no transfer occurred before cancelling it.");
  const [lastPaid] = await tx.select({ month: statements.month }).from(statements).where(and(eq(statements.representativeId, rep.id), eq(statements.status, "paid"))).orderBy(desc(statements.month)).limit(1);
  if ((open && open.month > input.month) || (lastPaid && lastPaid.month > input.month)) throw new AdminInputError("Use the latest statement month or a later closed month.");
  const scope = and(eligible(rep.id, end, now), open ? or(isNull(allocations.eventId), eq(allocations.settlementId, open.id)) : isNull(allocations.eventId));
  const [totals] = await tx.select({ total: count(), net: sql<string>`coalesce(sum(${events.amountCents}), 0)::text` }).from(events)
    .innerJoin(commissions, eq(commissions.paymentId, events.paymentId)).leftJoin(allocations, eq(allocations.eventId, events.id)).where(scope);
  const netCents = safeSettlementCents(totals.net);
  if (open && open.month === input.month && open.eventCount === totals.total && open.netCents === netCents) return { id: open.id, unchanged: true };
  if (!totals.total && !open) throw new AdminInputError("No unsettled earnings or adjustments are available for this closed month.");
  if (open) {
    await tx.update(statements).set({ status: "superseded" }).where(eq(statements.id, open.id));
    await tx.delete(allocations).where(eq(allocations.settlementId, open.id));
  }
  const [version] = await tx.select({ value: sql<number>`coalesce(max(${statements.version}), 0)::int` }).from(statements).where(and(eq(statements.representativeId, rep.id), eq(statements.month, input.month)));
  const [created] = await tx.insert(statements).values({ representativeId: rep.id, month: input.month, version: version.value + 1, periodEnd: end, asOf: now,
    netCents, eventCount: totals.total, preparedBy: actorId }).returning();
  const unallocated = and(eligible(rep.id, end, now), isNull(allocations.eventId));
  await tx.insert(items).select(tx.select({ settlementId: sql<string>`${created.id}::uuid`.as("settlement_id"), eventId: events.id }).from(events)
    .innerJoin(commissions, eq(commissions.paymentId, events.paymentId)).leftJoin(allocations, eq(allocations.eventId, events.id)).where(unallocated));
  await tx.insert(allocations).select(tx.select({ eventId: items.eventId, settlementId: items.settlementId }).from(items).where(eq(items.settlementId, created.id)));
  await tx.insert(auditLogs).values({ actorId, action: "marketing_settlement_prepared", resourceType: "marketing_settlement", resourceId: created.id,
    metadata: { representativeId: rep.id, month: input.month, version: created.version, netCents, eventCount: totals.total, supersededId: open?.id ?? null } });
  await tx.insert(notifications).values({ userId: rep.userId, type: "marketing_statement_ready", title: "Your commission statement is ready",
    body: `${input.month} statement ${created.version}: ${formatPrice(netCents)} net. ${netCents > 0 ? "Awaiting approval." : "The balance carries forward."}`,
    link: "/admin/marketing/my-settlements", metadata: { settlementId: created.id } });
  return { id: created.id, unchanged: false };
}

export async function approveMarketingSettlement(tx: CommissionTransaction, id: string, actorId: string, now = new Date()) {
  const { statement } = await lockStatement(tx, id);
  if (statement.status === "approved" && statement.approvedBy === actorId) { await assertStatementCurrent(tx, statement); return; }
  assertSettlementApproval(statement, actorId);
  await assertStatementCurrent(tx, statement);
  await tx.update(statements).set({ status: "approved", approvedBy: actorId, approvedAt: now }).where(eq(statements.id, id));
  await tx.insert(auditLogs).values({ actorId, action: "marketing_settlement_approved", resourceType: "marketing_settlement", resourceId: id,
    metadata: { netCents: statement.netCents, preparedBy: statement.preparedBy } });
}

export async function recordMarketingSettlementPayout(tx: CommissionTransaction, input: ReturnType<typeof recordSettlementPayoutSchema.parse>, actorId: string, now = new Date()) {
  const { rep, statement } = await lockStatement(tx, input.id);
  const [previous] = await tx.select().from(payouts).where(eq(payouts.settlementId, statement.id)).limit(1);
  if (previous) {
    if (previous.amountCents !== input.amountCents || previous.reference !== input.reference || previous.method !== input.method || (input.paidAt && previous.paidAt.getTime() !== new Date(input.paidAt).getTime())) throw new AdminInputError("This statement already has a different confirmed payout.");
    return { id: previous.id };
  }
  if (statement.status !== "processing" || !statement.approvedBy || !statement.payoutStartedAt) throw new AdminInputError("Start the approved payout before transferring funds and recording payment.");
  if (input.amountCents !== statement.netCents || input.amountCents <= 0) throw new AdminInputError("Record the full approved net amount. Partial or excess payouts are not supported.");
  const paidAt = input.paidAt ? new Date(input.paidAt) : now;
  if (paidAt > now || paidAt < statement.payoutStartedAt) throw new AdminInputError("The payment time must be after payout start and no later than now.");
  // Reservation checked current adjustments before any external transfer.
  // Later refund events carry forward; never reject an already-transferred fact.
  const [created] = await tx.insert(payouts).values({ settlementId: statement.id, amountCents: input.amountCents, method: input.method,
    reference: input.reference, paidAt, recordedBy: actorId }).onConflictDoNothing().returning({ id: payouts.id });
  if (!created) throw new AdminInputError("That payout reference is already recorded. Reconcile the existing payment before continuing.");
  await tx.update(statements).set({ status: "paid" }).where(eq(statements.id, statement.id));
  await tx.insert(auditLogs).values({ actorId, action: "marketing_settlement_paid", resourceType: "marketing_settlement", resourceId: statement.id,
    metadata: { payoutId: created.id, amountCents: input.amountCents, method: input.method, reference: input.reference, paidAt: paidAt.toISOString(), approvedBy: statement.approvedBy } });
  await tx.insert(notifications).values({ userId: rep.userId, type: "marketing_payout_recorded", title: "Commission payout confirmed",
    body: `${formatPrice(input.amountCents)} has been recorded as paid for ${statement.month}.`, link: "/admin/marketing/my-settlements", metadata: { settlementId: statement.id, payoutId: created.id } });
  return created;
}

export async function startMarketingSettlementPayout(tx: CommissionTransaction, id: string, actorId: string, now = new Date()) {
  const { statement } = await lockStatement(tx, id);
  if (statement.status === "processing" || statement.status === "paid") return;
  if (statement.status !== "approved") throw new AdminInputError("Only an approved statement can start a payout.");
  await assertStatementCurrent(tx, statement);
  await tx.update(statements).set({ status: "processing", payoutStartedBy: actorId, payoutStartedAt: now }).where(eq(statements.id, id));
  await tx.insert(auditLogs).values({ actorId, action: "marketing_payout_started", resourceType: "marketing_settlement", resourceId: id, metadata: { netCents: statement.netCents } });
}

export async function cancelMarketingSettlementPayout(tx: CommissionTransaction, input: ReturnType<typeof cancelSettlementPayoutSchema.parse>, actorId: string) {
  const { statement } = await lockStatement(tx, input.id);
  if (statement.status !== "processing") throw new AdminInputError("Only an unpaid payout in progress can be cancelled.");
  await tx.update(statements).set({ status: "superseded" }).where(eq(statements.id, statement.id));
  await tx.delete(allocations).where(eq(allocations.settlementId, statement.id));
  await tx.insert(auditLogs).values({ actorId, action: "marketing_unpaid_payout_cancelled", resourceType: "marketing_settlement", resourceId: statement.id,
    metadata: { reason: input.reason, unpaidConfirmed: true } });
}
