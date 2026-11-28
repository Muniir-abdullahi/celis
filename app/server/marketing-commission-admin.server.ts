import { eq } from "drizzle-orm";
import { db } from "~/db";
import { auditLogs, marketingCommissions as commissions, marketingCommissionEvents as events, marketingCommissionSettings as settings, salesRepresentatives } from "~/db/schema";
import { AdminInputError } from "~/lib/admin-mutation";
import { commissionRateSchema, commissionRefundPlan, commissionRefundSchema } from "~/lib/marketing-commissions";
import { requirePermission } from "./auth.server";
import type { CommissionTransaction } from "./marketing-commission-ledger.server";

export async function updateMarketingCommissionRate(raw: unknown) {
  const actor = await requirePermission("marketing:configure");
  const input = commissionRateSchema.parse(raw);
  await db.transaction(async (tx) => {
    const [previous] = await tx.select().from(settings).where(eq(settings.id, 1)).for("update");
    if (!previous) throw new AdminInputError("Commission settings are unavailable. Apply migration 0042 first.");
    if (previous.rateBps !== input.previousRateBps) throw new AdminInputError("The rate changed while you were editing. Refresh and review it again.");
    if (previous.rateBps === input.rateBps) return;
    await tx.update(settings).set({ rateBps: input.rateBps, updatedAt: new Date() }).where(eq(settings.id, 1));
    await tx.insert(auditLogs).values({ actorId: actor.id, action: "marketing_commission_rate_updated", resourceType: "marketing_settings", resourceId: "1", metadata: { previousRateBps: previous.rateBps, rateBps: input.rateBps } });
  });
}

/** Records provider-confirmed financial facts; this does not initiate a refund. */
export async function recordMarketingCommissionRefund(raw: unknown) {
  const actor = await requirePermission("marketing:finance");
  const input = commissionRefundSchema.parse(raw);
  return db.transaction((tx) => applyCommissionRefund(tx, input, actor.id));
}

/** Trusted transaction primitive; the public action above enforces Finance RBAC. */
export async function applyCommissionRefund(tx: CommissionTransaction, input: ReturnType<typeof commissionRefundSchema.parse>, actorId: string) {
    const [source] = await tx.select({ representativeId: commissions.representativeId }).from(commissions).where(eq(commissions.paymentId, input.paymentId)).limit(1);
    if (!source) throw new AdminInputError("Commission payment not found.");
    // Serialize new debit events against statement approval and payout recording.
    await tx.select({ id: salesRepresentatives.id }).from(salesRepresentatives).where(eq(salesRepresentatives.id, source.representativeId)).for("update");
    const [row] = await tx.select().from(commissions).where(eq(commissions.paymentId, input.paymentId)).for("update");
    if (!row) throw new AdminInputError("Commission payment not found.");
    const eventKey = `refund:${row.paymentId}:${input.reference}`;
    const [existing] = await tx.select({ feeCents: events.feeRefundCents, kind: events.kind }).from(events).where(eq(events.eventKey, eventKey)).limit(1);
    if (existing) {
      if (existing.feeCents !== input.feeCents || existing.kind !== input.kind) throw new AdminInputError("That reference is already recorded with different refund details.");
      return;
    }
    let plan;
    try { plan = commissionRefundPlan({ feeCents: row.feeCents, rateBps: row.rateBps, refundedFeeCents: row.refundedFeeCents,
      refundCents: input.feeCents, creditedCents: row.creditedCents, reversedCents: row.reversedCents, earned: row.status === "earned" }); }
    catch (error) { throw new AdminInputError(error instanceof Error ? error.message : "Refund requires reconciliation."); }
    await tx.insert(events).values({ paymentId: row.paymentId, eventKey, kind: input.kind, amountCents: -plan.reversalCents,
      feeRefundCents: input.feeCents, reference: input.reference, reason: input.reason, actorId });
    await tx.update(commissions).set({ refundedFeeCents: plan.refundedFeeCents, reversedCents: row.reversedCents + plan.reversalCents,
      ...(row.status === "awaiting_listing" && plan.refundedFeeCents === row.feeCents ? { status: "cancelled", cancelledAt: new Date(), cancellationReason: "fully_refunded" } : {}) }).where(eq(commissions.paymentId, row.paymentId));
    await tx.insert(auditLogs).values({ actorId, action: "marketing_commission_refund_recorded", resourceType: "wallet_payment", resourceId: row.paymentId,
      metadata: { reference: input.reference, kind: input.kind, reason: input.reason, feeRefundCents: input.feeCents, reversalCents: plan.reversalCents } });
}
