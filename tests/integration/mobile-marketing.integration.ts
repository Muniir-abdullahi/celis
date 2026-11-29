import { db, fixture } from "./marketing-commissions.integration";
import assert from "node:assert/strict";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { auditLogs, customerAttributions, profiles, salesRepresentatives, users, walletPayments } from "../../app/db/schema";
import { createMobileMarketingHandler } from "../../app/lib/mobile-marketing-api";
import { readMobileMarketing, resolveMobileMarketingActor } from "../../app/server/mobile-marketing.server";
import { prepareMarketingSettlement, approveMarketingSettlement, startMarketingSettlementPayout, recordMarketingSettlementPayout } from "../../app/server/marketing-settlement-write.server";

function api(userId: string) {
  const handler = createMobileMarketingHandler({ authenticate: async () => resolveMobileMarketingActor(userId), read: readMobileMarketing });
  return (query: string) => handler(new Request(`https://celis.example/api/mobile/marketing?${query}`, { headers: { Authorization: "Bearer fixture" } }));
}
test("mobile capability and customers expose only the intended own data", async () => {
  const f = await fixture();
  await db.insert(profiles).values({ id: f.sellerId, displayName: "Customer name", phone: "252610000000", businessAddress: "Private address" });
  const correctedAt = new Date(); await db.update(customerAttributions).set({ updatedAt: correctedAt, source: "admin_correction" }).where(eq(customerAttributions.customerId, f.sellerId));
  const read = api(f.staffId);
  const profile = await (await read("view=profile")).json();
  assert.deepEqual(profile.data, { isRepresentative: true, representative: { code: "REP-ABCDEF123456", isActive: true }, customers: { attributed: 1, paying: 1 } });
  const customers = await (await read("view=customers")).json();
  assert.equal(customers.data.rows[0].displayName, "Customer name"); assert.equal(customers.data.rows[0].paying, true);
  assert.equal(typeof customers.data.rows[0].attributedAt, "string");
  assert.equal(customers.data.rows[0].attributedAt, correctedAt.toISOString());
  assert.doesNotMatch(JSON.stringify(customers), /252610000000|Private address|@example|wallet_phone|is_super_admin/);
  await db.update(walletPayments).set({ status: "failed" }).where(eq(walletPayments.id, f.paymentId));
  assert.equal((await (await read("view=profile")).json()).data.customers.paying, 0);
});
test("capability comes from the application account, not an assumed staff role", async () => {
  const f = await fixture();
  assert.equal((await resolveMobileMarketingActor(f.sellerId)).isInternal, false);
  assert.equal((await resolveMobileMarketingActor(f.staffId)).isInternal, true);
  assert.equal((await resolveMobileMarketingActor(crypto.randomUUID())).isInternal, false);
  const response = await api(f.sellerId)("view=customers"); assert.equal(response.status, 403);
  assert.deepEqual((await (await api(f.sellerId)("view=profile")).json()).data, { isRepresentative: false });
});
test("two linked representatives cannot read each other's customers or commission history", async () => {
  const a = await fixture(); await a.snapshot(); await a.approve();
  const b = await fixture(100, "REP-123456ABCDEF"); await b.snapshot(); await b.approve();
  const read = api(a.staffId);
  const customers = await (await read("view=customers")).json(); assert.equal(customers.data.rows.length, 1); assert.equal(customers.data.rows[0].id, a.sellerId);
  const commissions = await (await read("view=commissions&from=2020-01-01&to=2099-12-31")).json();
  assert.equal(commissions.data.rows.length, 1); assert.equal(commissions.data.rows[0].paymentId, a.paymentId); assert.equal(commissions.data.earnedCents, 38);
  assert.equal(commissions.data.periodBasis, "payment_snapshot_utc");
  assert.equal((await read(`view=commission-history&paymentId=${b.paymentId}`)).status, 403);
  assert.equal((await read(`view=customers&representativeId=${b.representativeId}`)).status, 400);
});
test("mobile statements serialize safe projections and retain detail ownership checks", async () => {
  const f = await fixture(); await f.snapshot(); await f.approve();
  const approverId = crypto.randomUUID(); await db.insert(users).values({ id: approverId, email: "approver@example.test", role: "finance", isInternal: true });
  const now = new Date("2099-02-01T12:00:00Z");
  const statement = await db.transaction((tx) => prepareMarketingSettlement(tx, { code: "REP-ABCDEF123456", month: "2099-01", confirmed: true }, f.staffId, now));
  await db.transaction((tx) => approveMarketingSettlement(tx, statement.id, approverId, now));
  await db.transaction((tx) => startMarketingSettlementPayout(tx, statement.id, approverId, now));
  await db.transaction((tx) => recordMarketingSettlementPayout(tx, { id: statement.id, amountCents: 38, method: "bank_transfer", reference: "fixture-paid", confirmed: true }, approverId, now));
  const read = api(f.staffId);
  const before = (await db.select().from(auditLogs)).length;
  const list = await (await read("view=statements&month=2099-01")).json();
  assert.equal(list.data.rows[0].status, "paid"); assert.equal(list.data.paidCents, 38); assert.equal(list.data.periodBasis, "statement_month_africa_mogadishu");
  const detail = await (await read(`view=statement-details&id=${statement.id}`)).json();
  assert.equal(detail.data.payout.amountCents, 38); assert.equal(detail.data.payout.reference, "fixture-paid");
  assert.doesNotMatch(JSON.stringify({ list, detail }), /preparedBy|approvedBy|ownerId|actorId|approver@example/);
  assert.equal((await db.select().from(auditLogs)).length, before);
  const other = await fixture(100, "REP-123456ABCDEF");
  assert.equal((await api(other.staffId)(`view=statement-details&id=${statement.id}`)).status, 403);
});
test("inactive representatives retain own reads but forged pagination is rejected", async () => {
  const f = await fixture(); await f.snapshot(); await f.approve();
  await db.update(salesRepresentatives).set({ isActive: false }).where(eq(salesRepresentatives.id, f.representativeId));
  const read = api(f.staffId);
  assert.equal((await (await read("view=profile")).json()).data.representative.isActive, false);
  assert.equal((await read(`view=commission-history&paymentId=${f.paymentId}`)).status, 200);
  assert.equal((await read("view=customers&page=0")).status, 400);
});
