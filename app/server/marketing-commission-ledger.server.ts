import { and, eq, inArray } from "drizzle-orm";
import type { db } from "~/db";
import { auditLogs, customerAttributions, listings, marketingCommissions as commissions, marketingCommissionEvents as events, marketingCommissionSettings as settings, roles, salesRepresentatives as reps, users, walletPayments } from "~/db/schema";
import { commissionCents, commissionPaymentEligible } from "~/lib/marketing-commissions";

export type CommissionTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Called only inside the payment-result transaction, after confirmed collection. */
export async function snapshotPaidListingCommission(tx: CommissionTransaction, merchantRef: string) {
  const [payment] = await tx.select().from(walletPayments).where(eq(walletPayments.merchantRef, merchantRef)).limit(1);
  if (!payment?.listingId) return;
  const [listing] = await tx.select({ id: listings.id, sellerId: listings.sellerId }).from(listings).where(eq(listings.id, payment.listingId)).limit(1);
  if (!listing || !commissionPaymentEligible(payment, listing)) return;
  const [config] = await tx.select().from(settings).where(eq(settings.id, 1)).for("share");
  // No backfill or retrospective attribution for payments initiated before rollout.
  if (!config || payment.createdAt < config.startedAt) return;
  const [existing] = await tx.select({ id: commissions.paymentId }).from(commissions).where(eq(commissions.paymentId, payment.id)).limit(1);
  if (existing) return;
  const [attribution] = await tx.select({ representativeId: customerAttributions.representativeId }).from(customerAttributions).where(eq(customerAttributions.customerId, payment.userId)).limit(1);
  if (!attribution?.representativeId) return;
  const [rep] = await tx.select().from(reps).where(eq(reps.id, attribution.representativeId)).for("update");
  if (!rep?.isActive) return;
  const [staff] = await tx.select({ isInternal: users.isInternal, domain: roles.domain }).from(users).innerJoin(roles, eq(roles.key, users.role)).where(eq(users.id, rep.userId)).limit(1);
  if (!staff?.isInternal || staff.domain !== "internal" || rep.userId === payment.userId) return;
  const amountCents = commissionCents(payment.amount, config.rateBps);
  const [created] = await tx.insert(commissions).values({ paymentId: payment.id, listingId: listing.id, customerId: payment.userId,
    representativeId: rep.id, feeCents: payment.amount, rateBps: config.rateBps, amountCents }).onConflictDoNothing().returning({ id: commissions.paymentId });
  if (created) await tx.insert(auditLogs).values({ actorId: payment.userId, action: "commission_payment_snapshotted", resourceType: "wallet_payment", resourceId: payment.id,
    metadata: { representativeId: rep.id, feeCents: payment.amount, rateBps: config.rateBps, amountCents } });
}

/** Caller holds seller -> listing locks; representative -> commission is next. */
export async function earnApprovedListingCommissions(tx: CommissionTransaction, listingId: string, actorId: string) {
  const pending = await tx.select({ paymentId: commissions.paymentId, representativeId: commissions.representativeId }).from(commissions)
    .where(and(eq(commissions.listingId, listingId), eq(commissions.status, "awaiting_listing"))).orderBy(commissions.representativeId, commissions.paymentId);
  for (const candidate of pending) {
    const [rep] = await tx.select().from(reps).where(eq(reps.id, candidate.representativeId)).for("update");
    const [row] = await tx.select().from(commissions).where(eq(commissions.paymentId, candidate.paymentId)).for("update");
    if (!row || row.status !== "awaiting_listing") continue;
    const [staff] = rep ? await tx.select({ isInternal: users.isInternal, domain: roles.domain }).from(users).innerJoin(roles, eq(roles.key, users.role)).where(eq(users.id, rep.userId)).limit(1) : [];
    const [payment] = await tx.select().from(walletPayments).where(eq(walletPayments.id, row.paymentId)).limit(1);
    const [listing] = await tx.select({ id: listings.id, sellerId: listings.sellerId, status: listings.status }).from(listings).where(eq(listings.id, listingId)).limit(1);
    if (!listing || listing.status !== "active" || !payment || !commissionPaymentEligible(payment, listing)) continue;
    if (!rep?.isActive || !staff?.isInternal || staff.domain !== "internal" || row.refundedFeeCents === row.feeCents) {
      await tx.update(commissions).set({ status: "cancelled", cancelledAt: new Date(), cancellationReason: row.refundedFeeCents === row.feeCents ? "fully_refunded" : "representative_unavailable" }).where(eq(commissions.paymentId, row.paymentId));
      continue;
    }
    const creditedCents = commissionCents(row.feeCents - row.refundedFeeCents, row.rateBps);
    await tx.insert(events).values({ paymentId: row.paymentId, eventKey: `earn:${row.paymentId}`, kind: "earning", amountCents: creditedCents, actorId });
    await tx.update(commissions).set({ status: "earned", creditedCents, earnedAt: new Date() }).where(eq(commissions.paymentId, row.paymentId));
    await tx.insert(auditLogs).values({ actorId, action: "sales_commission_earned", resourceType: "wallet_payment", resourceId: row.paymentId,
      metadata: { listingId, representativeId: row.representativeId, creditedCents, rateBps: row.rateBps } });
  }
}

export async function cancelUnapprovedRepresentativeCommissions(tx: CommissionTransaction, representativeId: string) {
  // Prevent reactivation/reapproval from retroactively earning these snapshots.
  return tx.update(commissions).set({ status: "cancelled", cancelledAt: new Date(), cancellationReason: "representative_deactivated" })
    .where(and(eq(commissions.representativeId, representativeId), inArray(commissions.status, ["awaiting_listing"]))).returning({ id: commissions.paymentId });
}
