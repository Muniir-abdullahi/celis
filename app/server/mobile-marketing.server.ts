import { and, count, eq, exists, gt, isNotNull } from "drizzle-orm";
import { db } from "~/db";
import { customerAttributions, profiles, roles, salesRepresentatives, users, walletPayments } from "~/db/schema";
import { getServiceSupabase } from "~/lib/supabase/server";
import type { MobileMarketingActor, MobileMarketingQuery } from "~/lib/mobile-marketing-api";
import { safeSettlementCents } from "~/lib/marketing-settlements";
import { queryCommissionHistory, queryCommissionReport } from "./marketing-commission-queries.server";
import { querySettlementDetails, querySettlementReport } from "./marketing-settlement-queries.server";

export async function authenticateMobileMarketing(token: string): Promise<MobileMarketingActor | null> {
  const { data, error } = await getServiceSupabase().auth.getUser(token);
  if (error) {
    if ((error.status ?? 0) >= 500 || error.name === "AuthRetryableFetchError") throw new Error("Authentication service unavailable");
    return null;
  }
  if (!data.user) return null;
  return resolveMobileMarketingActor(data.user.id);
}

/** Trusted verified-subject lookup. Never accepts client roles or metadata. */
export async function resolveMobileMarketingActor(userId: string): Promise<MobileMarketingActor> {
  const [row] = await db.select({ id: users.id, isInternal: users.isInternal, isSuperAdmin: users.isSuperAdmin, domain: roles.domain }).from(users)
    .leftJoin(roles, eq(roles.key, users.role)).where(eq(users.id, userId)).limit(1);
  if (!row) return { id: userId, isInternal: false };
  return { id: row.id, isInternal: row.isSuperAdmin || (row.isInternal && row.domain === "internal") };
}

function payingCustomer() {
  return exists(db.select({ id: walletPayments.id }).from(walletPayments).where(and(eq(walletPayments.userId, customerAttributions.customerId),
    eq(walletPayments.status, "completed"), eq(walletPayments.purpose, "listing_fee"), eq(walletPayments.currency, "USD"), gt(walletPayments.amount, 0), isNotNull(walletPayments.listingId))));
}

export async function readMobileMarketing(actor: MobileMarketingActor, query: MobileMarketingQuery) {
  const [rep] = actor.isInternal ? await db.select({ id: salesRepresentatives.id, code: salesRepresentatives.code, isActive: salesRepresentatives.isActive })
    .from(salesRepresentatives).where(eq(salesRepresentatives.userId, actor.id)).limit(1) : [];
  if (query.view === "profile") {
    if (!rep) return { isRepresentative: false as const };
    const scope = eq(customerAttributions.representativeId, rep.id);
    const [[attributed], [paying]] = await Promise.all([
      db.select({ total: count() }).from(customerAttributions).where(scope),
      db.select({ total: count() }).from(customerAttributions).where(and(scope, payingCustomer())),
    ]);
    return { isRepresentative: true as const, representative: { code: rep.code, isActive: rep.isActive }, customers: { attributed: attributed.total, paying: paying.total } };
  }
  if (!rep) throw new Error("Forbidden");
  if (query.view === "customers") {
    const scope = eq(customerAttributions.representativeId, rep.id);
    const [rows, [total]] = await Promise.all([
      db.select({ id: customerAttributions.customerId, displayName: profiles.displayName, attributedAt: customerAttributions.updatedAt, paying: payingCustomer() })
        .from(customerAttributions).leftJoin(profiles, eq(profiles.id, customerAttributions.customerId)).where(scope)
        .orderBy(customerAttributions.createdAt, customerAttributions.customerId).limit(25).offset((query.page - 1) * 25),
      db.select({ value: count() }).from(customerAttributions).where(scope),
    ]);
    return { rows, page: query.page, total: total.value, totalPages: Math.ceil(total.value / 25) };
  }
  if (query.view === "commissions") {
    const result = await queryCommissionReport({ page: query.page, from: query.from, to: query.to }, actor, [], true);
    return { rows: result.rows, page: query.page, totalPages: result.totalPages, total: result.summary.total, from: result.query.from, to: result.query.to, periodBasis: "payment_snapshot_utc",
      earnedCents: safeSettlementCents(result.summary.credited), reversedCents: safeSettlementCents(result.summary.reversed) };
  }
  if (query.view === "commission-history") return queryCommissionHistory({ paymentId: query.paymentId, page: query.page }, actor, []);
  if (query.view === "statements") {
    const result = await querySettlementReport({ page: query.page, month: query.month, status: query.status }, actor, [], true);
    return { rows: result.rows.map(({ id, code, month, version, status, netCents, createdAt, approvedAt, reference, paidAt, method }) => ({ id, code, month, version, status, netCents, createdAt, approvedAt, reference, paidAt, method })),
      page: query.page, totalPages: result.totalPages, total: result.totals.total, periodBasis: "statement_month_africa_mogadishu",
      preparedCents: safeSettlementCents(result.totals.prepared), approvedUnpaidCents: safeSettlementCents(result.totals.approved), paidCents: safeSettlementCents(result.totals.paid) };
  }
  const result = await querySettlementDetails({ id: query.id, page: query.page }, actor, []);
  const { id, month, version, netCents, status, asOf, periodEnd, eventCount } = result.statement;
  return { statement: { id, month, version, netCents, status, asOf, periodEnd, eventCount }, rows: result.rows, payout: result.payout, page: result.page, totalPages: result.totalPages };
}
