import assert from "node:assert/strict";
import test from "node:test";
import { approveSettlementSchema, assertSettlementApproval, cancelSettlementPayoutSchema, lastClosedSettlementMonth, prepareSettlementSchema, recordSettlementPayoutSchema, safeSettlementCents, settlementPeriod, settlementQuerySchema } from "../app/lib/marketing-settlements";

test("monthly periods use exclusive Mogadishu midnight boundaries", () => {
  const period = settlementPeriod("2026-11", new Date("2026-11-30T21:00:00Z"));
  assert.equal(period.start.toISOString(), "2026-10-31T21:00:00.000Z");
  assert.equal(period.end.toISOString(), "2026-11-30T21:00:00.000Z");
  assert.throws(() => settlementPeriod("2026-11", new Date("2026-11-30T20:59:59Z")), /closed/);
  assert.equal(settlementPeriod("2024-02", new Date("2024-03-01")).end.toISOString(), "2024-02-29T21:00:00.000Z");
});
test("last closed month handles local month edges and year rollover", () => {
  assert.equal(lastClosedSettlementMonth(new Date("2026-11-30T20:59:59Z")), "2026-10");
  assert.equal(lastClosedSettlementMonth(new Date("2026-11-30T21:00:00Z")), "2026-11");
  assert.equal(lastClosedSettlementMonth(new Date("2027-01-01T00:00:00Z")), "2026-12");
});
test("money totals fail closed instead of silently losing integer precision", () => {
  assert.equal(safeSettlementCents("-15"), -15);
  assert.equal(safeSettlementCents("9007199254740991"), Number.MAX_SAFE_INTEGER);
  for (const value of ["9007199254740992", "-9007199254740992", "9007199254740990.1", "1.5", "bad"]) assert.throws(() => safeSettlementCents(value), /range/);
});
test("approval requires another staff member and positive prepared balance", () => {
  const row = { status: "prepared", netCents: 1, preparedBy: "preparer" };
  assert.doesNotThrow(() => assertSettlementApproval(row, "approver"));
  assert.throws(() => assertSettlementApproval(row, "preparer"), /different/);
  for (const change of [{ status: "paid" }, { status: "approved" }, { status: "superseded" }, { netCents: 0 }, { netCents: -1 }]) assert.throws(() => assertSettlementApproval({ ...row, ...change }, "approver"));
});
test("financial actions reject unconfirmed writes and client supplied status or identity", () => {
  const prepare = { code: "REP-ABCDEF123456", month: "2026-11", confirmed: true };
  assert.equal(prepareSettlementSchema.safeParse(prepare).success, true);
  for (const change of [{ month: "2026-13" }, { month: "2026-1" }, { confirmed: false }, { preparedBy: crypto.randomUUID() }, { netCents: 999 }]) assert.equal(prepareSettlementSchema.safeParse({ ...prepare, ...change }).success, false);
  assert.equal(approveSettlementSchema.safeParse({ id: crypto.randomUUID(), confirmed: false }).success, false);
  const payout = { id: crypto.randomUUID(), amountCents: 15, reference: "provider-123", method: "mobile_wallet", confirmed: true };
  assert.equal(recordSettlementPayoutSchema.safeParse(payout).success, true);
  for (const change of [{ confirmed: false }, { amountCents: 0 }, { amountCents: 1.5 }, { reference: " " }, { paidAt: "yesterday" }, { status: "paid" }, { method: "cash" }]) assert.equal(recordSettlementPayoutSchema.safeParse({ ...payout, ...change }).success, false);
  const cancel = { id: crypto.randomUUID(), reason: "Bank confirms no transfer occurred", unpaidConfirmed: true, confirmed: true };
  assert.equal(cancelSettlementPayoutSchema.safeParse(cancel).success, true);
  assert.equal(cancelSettlementPayoutSchema.safeParse({ ...cancel, unpaidConfirmed: false }).success, false);
  assert.equal(cancelSettlementPayoutSchema.safeParse({ ...cancel, reason: "short" }).success, false);
});
test("statement searches bound pagination and unsupported filters", () => {
  const query = settlementQuerySchema.parse({ page: 999999, month: "bad", status: "cancelled" });
  assert.equal(query.page, 1); assert.equal(query.month, ""); assert.equal(query.status, "open");
});
