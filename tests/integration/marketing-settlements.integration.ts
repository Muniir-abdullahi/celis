// Reuses and reruns the ledger fixture/suite, so settlement serialization also
// verifies that the prior commission/refund invariants remain intact.
import { db, sql, fixture } from "./marketing-commissions.integration";
import assert from "node:assert/strict";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { users, listings, walletPayments, marketingSettlements as statements, marketingSettlementItems as items, marketingSettlementPayouts as payouts, salesRepresentatives as reps, marketingCommissionEvents as events, notifications } from "../../app/db/schema";
import { approveMarketingSettlement, prepareMarketingSettlement, recordMarketingSettlementPayout, startMarketingSettlementPayout, cancelMarketingSettlementPayout } from "../../app/server/marketing-settlement-write.server";
import { querySettlementDetails, querySettlementReport } from "../../app/server/marketing-settlement-queries.server";
import { snapshotPaidListingCommission, earnApprovedListingCommissions } from "../../app/server/marketing-commission-ledger.server";

// A trusted helper clock lets the real, newly-created ledger events belong to a
// closed statement period. Public actions never accept a client supplied clock.
const now = new Date("2099-02-01T12:00:00Z");
const period = { code: "REP-ABCDEF123456", month: "2099-01", confirmed: true as const };
async function ready() {
  const f = await fixture(); await f.snapshot(); await f.approve();
  const approverId = crypto.randomUUID();
  await db.insert(users).values({ id: approverId, email: "approver@example.test", role: "finance", isInternal: true });
  const prepare = () => db.transaction((tx) => prepareMarketingSettlement(tx, period, f.staffId, now));
  const approve = (id: string, actor = approverId) => db.transaction((tx) => approveMarketingSettlement(tx, id, actor, now));
  const start = (id: string) => db.transaction((tx) => startMarketingSettlementPayout(tx, id, approverId, now));
  const pay = async (id: string, amountCents = 38, reference = "transfer-123") => { await start(id); return db.transaction((tx) => recordMarketingSettlementPayout(tx, { id, amountCents, reference, method: "bank_transfer", confirmed: true }, approverId, now)); };
  return { ...f, approverId, prepare, approve, start, pay };
}

async function addEarning(f: Awaited<ReturnType<typeof ready>>, amount: number) {
  const id = crypto.randomUUID(), ref = `more-${id}`;
  await db.insert(listings).values({ id, sellerId: f.sellerId, categoryId: crypto.randomUUID(), title: "Another listing", description: "Fixture", price: 10000, deliveryMethod: "local_pickup", status: "active" });
  await db.insert(walletPayments).values({ userId: f.sellerId, listingId: id, amount, walletProvider: "evc", merchantRef: ref, status: "completed", purpose: "listing_fee" });
  await db.transaction(async (tx) => { await tx.select({ id: users.id }).from(users).where(eq(users.id, f.sellerId)).for("update"); await snapshotPaidListingCommission(tx, ref); await earnApprovedListingCommissions(tx, id, f.staffId); });
}

test("concurrent monthly preparation reserves each event once and notifies once", async () => {
  const f = await ready(); const results = await Promise.all(Array.from({ length: 8 }, f.prepare));
  assert.equal(new Set(results.map((result) => result.id)).size, 1);
  const [row] = await db.select().from(statements); assert.equal(row.netCents, 38); assert.equal(row.eventCount, 1);
  assert.equal((await db.select().from(items)).length, 1);
  assert.equal((await db.select().from(notifications).where(eq(notifications.type, "marketing_statement_ready"))).length, 1);
});

test("preparer cannot approve; another approver can retry without rewriting approval", async () => {
  const f = await ready(); const row = await f.prepare();
  await assert.rejects(f.approve(row.id, f.staffId), /different/);
  await f.approve(row.id); await f.approve(row.id);
  const [approved] = await db.select().from(statements); assert.equal(approved.status, "approved"); assert.equal(approved.approvedBy, f.approverId);
});

test("concurrent payout records create one immutable payment and one notification", async () => {
  const f = await ready(); const row = await f.prepare(); await f.approve(row.id);
  await Promise.all(Array.from({ length: 8 }, () => f.pay(row.id)));
  assert.equal((await db.select().from(payouts)).length, 1);
  assert.equal((await db.select().from(statements))[0].status, "paid");
  assert.equal((await db.select().from(notifications).where(eq(notifications.type, "marketing_payout_recorded"))).length, 1);
  await assert.rejects(f.pay(row.id, 38, "another-ref"), /different confirmed payout/);
  await assert.rejects(f.prepare(), /No unsettled/);
});

test("refund before payout requires a new revision and fresh independent approval", async () => {
  const f = await ready(); const initial = await f.prepare(); await f.approve(initial.id); await f.refund(100);
  await assert.rejects(f.pay(initial.id), /Regenerate/);
  const revised = await f.prepare(); assert.notEqual(revised.id, initial.id);
  const rows = await db.select().from(statements);
  assert.equal(rows.find((row) => row.id === initial.id)!.status, "superseded");
  assert.equal(rows.find((row) => row.id === revised.id)!.netCents, 23);
  await assert.rejects(f.pay(revised.id, 23), /approved/);
  await f.approve(revised.id); await f.pay(revised.id, 23);
  assert.equal((await querySettlementDetails({ id: initial.id }, { id: f.staffId, isInternal: true }, [])).rows.length, 1);
});

test("a reserved payout records the actual transfer even if a later refund arrives", async () => {
  const f = await ready(); const row = await f.prepare(); await f.approve(row.id); await f.start(row.id);
  await f.refund(100);
  await assert.rejects(f.prepare(), /in progress/);
  await f.pay(row.id);
  const next = await f.prepare();
  assert.equal((await db.select().from(statements).where(eq(statements.id, next.id)))[0].netCents, -15);
  assert.equal((await db.select().from(payouts))[0].amountCents, 38);
});

test("payout start checks all committed debits even when their timestamp is after its captured clock", async () => {
  const f = await ready(); const row = await f.prepare(); await f.approve(row.id);
  await db.insert(events).values({ paymentId: f.paymentId, eventKey: "refund:clock-order", kind: "refund", amountCents: -1, feeRefundCents: 1,
    reference: "clock-ref", reason: "Committed refund after captured application clock", createdAt: new Date(now.getTime() + 1000) });
  await sql`UPDATE marketing_commissions SET refunded_fee_cents=1,reversed_cents=1 WHERE payment_id=${f.paymentId}`;
  await assert.rejects(f.start(row.id), /Regenerate/);
});

test("cancelling an externally uncompleted payout releases balances for fresh approval", async () => {
  const f = await ready(); const row = await f.prepare(); await f.approve(row.id); await f.start(row.id); await f.refund(100);
  await db.transaction((tx) => cancelMarketingSettlementPayout(tx, { id: row.id, reason: "Bank confirms no transfer occurred", unpaidConfirmed: true, confirmed: true }, f.approverId));
  const revised = await f.prepare(); assert.notEqual(revised.id, row.id);
  assert.equal((await db.select().from(statements).where(eq(statements.id, revised.id)))[0].netCents, 23);
  await assert.rejects(f.pay(revised.id, 23), /approved/);
  await f.approve(revised.id); await f.pay(revised.id, 23);
  await assert.rejects(db.transaction((tx) => cancelMarketingSettlementPayout(tx, { id: revised.id, reason: "Cannot undo a confirmed bank transfer", unpaidConfirmed: true, confirmed: true }, f.approverId)), /unpaid payout/);
});

test("unpaid earlier statements carry into a later month without double allocation", async () => {
  const f = await ready(); const initial = await f.prepare();
  const revised = await db.transaction((tx) => prepareMarketingSettlement(tx, { ...period, month: "2099-02" }, f.staffId, new Date("2099-03-01T12:00:00Z")));
  assert.notEqual(initial.id, revised.id);
  const [allocation] = await sql`SELECT count(*)::int total FROM marketing_settlement_allocations`; assert.equal(allocation.total, 1);
  const [row] = await db.select().from(statements).where(eq(statements.id, revised.id)); assert.equal(row.netCents, 38);
  await assert.rejects(f.prepare(), /latest statement month/);
});

test("refund after payout becomes a carried debt and offsets later earnings", async () => {
  const f = await ready(); const paid = await f.prepare(); await f.approve(paid.id); await f.pay(paid.id); await f.refund(100);
  const debt = await f.prepare();
  assert.equal((await db.select().from(statements).where(eq(statements.id, debt.id)))[0].netCents, -15);
  await assert.rejects(f.approve(debt.id), /positive balance/);
  await addEarning(f, 200);
  const next = await f.prepare(); assert.equal((await db.select().from(statements).where(eq(statements.id, next.id)))[0].netCents, 15);
  await f.approve(next.id); await f.pay(next.id, 15, "transfer-next");
  const [total] = await sql`SELECT sum(amount_cents)::int cents FROM marketing_settlement_payouts`; assert.equal(total.cents, 53);
});

test("payout references cannot be reused across different representatives", async () => {
  const f = await ready(); const first = await f.prepare(); await f.approve(first.id); await f.pay(first.id);
  const other = await fixture(100, "REP-123456ABCDEF"); await other.snapshot(); await other.approve();
  const second = await db.transaction((tx) => prepareMarketingSettlement(tx, { ...period, code: "REP-123456ABCDEF" }, other.staffId, now));
  await f.approve(second.id);
  await assert.rejects(f.pay(second.id, 15), /reference is already recorded/);
  assert.equal((await db.select().from(payouts)).length, 1);
});

test("wrong amount, missing approval and invalid payment times never mark paid", async () => {
  const f = await ready(); const row = await f.prepare(); await assert.rejects(f.pay(row.id), /approved/); await f.approve(row.id);
  await assert.rejects(f.pay(row.id, 37), /full approved/);
  for (const paidAt of ["2099-02-01T11:59:59Z", "2099-02-01T12:00:01Z"]) await assert.rejects(db.transaction((tx) => recordMarketingSettlementPayout(tx, { id: row.id, amountCents: 38, method: "bank_transfer", reference: "test-time", paidAt, confirmed: true }, f.approverId, now)), /payment time/);
  assert.equal((await db.select().from(payouts)).length, 0);
});

test("notification failure rolls payout, paid status and audit back together", async () => {
  const f = await ready(); const row = await f.prepare(); await f.approve(row.id);
  await sql.unsafe("CREATE FUNCTION fixture_reject_payout_notice() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.type='marketing_payout_recorded' THEN RAISE EXCEPTION 'fixture notice failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER fixture_reject_payout_notice BEFORE INSERT ON notifications FOR EACH ROW EXECUTE FUNCTION fixture_reject_payout_notice()");
  try { await assert.rejects(f.pay(row.id)); assert.equal((await db.select().from(payouts)).length, 0); assert.equal((await db.select().from(statements))[0].status, "processing"); }
  finally { await sql.unsafe("DROP TRIGGER fixture_reject_payout_notice ON notifications; DROP FUNCTION fixture_reject_payout_notice()"); }
});

test("paid statements, payout records and allocated history cannot be edited or removed", async () => {
  const f = await ready(); const row = await f.prepare(); await f.approve(row.id); await f.pay(row.id);
  for (const query of ["UPDATE marketing_settlements SET status='prepared'", "DELETE FROM marketing_settlements", "DELETE FROM marketing_settlement_items", "DELETE FROM marketing_settlement_allocations", "UPDATE marketing_settlement_payouts SET amount_cents=1", "DELETE FROM marketing_settlement_payouts"]) await assert.rejects(sql.unsafe(query));
});

test("payout racing a refund serializes into a paid balance or a blocked stale statement", async () => {
  const f = await ready(); const row = await f.prepare(); await f.approve(row.id);
  const results = await Promise.allSettled([f.pay(row.id), f.refund(100)]);
  assert.equal(results[1].status, "fulfilled");
  const [statement] = await db.select().from(statements);
  assert.equal((await db.select().from(payouts)).length, statement.status === "paid" ? 1 : 0);
  assert.ok(["paid", "approved"].includes(statement.status));
  const debit = await f.prepare(); assert.equal((await db.select().from(statements).where(eq(statements.id, debit.id)))[0].netCents, statement.status === "paid" ? -15 : 23);
});

test("inactive representatives can settle existing earned commission", async () => {
  const f = await ready(); await db.update(reps).set({ isActive: false }).where(eq(reps.id, f.representativeId));
  const row = await f.prepare(); await f.approve(row.id); await f.pay(row.id);
  assert.equal((await db.select().from(payouts))[0].amountCents, 38);
});

test("statement queries isolate representative ownership and deny unprivileged admin reads", async () => {
  const f = await ready(); const row = await f.prepare();
  const owner = { id: f.staffId, isInternal: true }, stranger = { id: f.approverId, isInternal: true };
  assert.equal((await querySettlementReport({}, owner, [], true)).rows.length, 1);
  assert.equal((await querySettlementReport({ code: period.code }, stranger, [], true)).rows.length, 0);
  await assert.rejects(querySettlementDetails({ id: row.id }, stranger, []), /Forbidden/);
  await assert.rejects(querySettlementReport({}, owner, [], false), /Forbidden/);
  await assert.rejects(querySettlementDetails({ id: row.id }, { id: f.sellerId, isInternal: false }, []), /Forbidden/);
});

test("unlinked staff reports do not query settlement tables", async () => {
  const f = await ready();
  await sql.unsafe("ALTER TABLE marketing_settlements RENAME TO fixture_hidden_settlements");
  try {
    const data = await querySettlementReport({}, { id: f.approverId, isInternal: true }, [], true);
    assert.deepEqual(data.rows, []); assert.equal(data.totals.total, 0); assert.equal(data.code, null);
  } finally { await sql.unsafe("ALTER TABLE fixture_hidden_settlements RENAME TO marketing_settlements"); }
});

test("settlement tables deny client access and keep RLS even if read grants return", async () => {
  const f = await ready(); await f.prepare();
  for (const role of ["anon", "authenticated"]) for (const table of ["marketing_settlements", "marketing_settlement_items", "marketing_settlement_allocations", "marketing_settlement_payouts"]) {
    await assert.rejects(sql.begin(async (tx) => { await tx.unsafe(`SET LOCAL ROLE ${role}`); await tx.unsafe(`SELECT * FROM ${table}`); }), /permission denied/);
    await sql.unsafe(`GRANT SELECT ON ${table} TO ${role}`);
    await sql.begin(async (tx) => { await tx.unsafe(`SET LOCAL ROLE ${role}`); assert.equal((await tx.unsafe(`SELECT * FROM ${table}`)).length, 0); });
  }
});
