import assert from "node:assert/strict";
import test from "node:test";
import { commissionCents, commissionPaymentEligible, commissionQuerySchema, commissionRateSchema, commissionRefundPlan, commissionRefundSchema, parseHundredths } from "../app/lib/marketing-commissions";

test("commission uses exact half-up cents for the Operations examples", () => {
  assert.equal(commissionCents(100, 1500), 15);
  assert.equal(commissionCents(250, 1500), 38);
  assert.equal(commissionCents(0, 1500), 0);
  assert.equal(commissionCents(1, 5000), 1);
  assert.equal(commissionCents(2147483647, 10000), 2147483647);
  assert.equal(commissionCents(100, 0), 0);
  for (const pair of [[-1, 1500], [1.5, 1500], [100, 10001], [100, -1], [NaN, 1500], [2147483648, 1500]]) assert.throws(() => commissionCents(pair[0], pair[1]));
});

test("decimal inputs never silently round fractions of a cent or basis point", () => {
  assert.equal(parseHundredths("2.50"), 250);
  assert.equal(parseHundredths("15.25"), 1525);
  assert.equal(parseHundredths("0.29"), 29);
  for (const value of ["2.505", "1e3", "-1", "NaN", "", "21474836.48"]) assert.throws(() => parseHundredths(value));
});

test("only matching, completed USD listing collections qualify", () => {
  const payment = { purpose: "listing_fee", status: "completed", amount: 100, currency: "USD", userId: "seller", listingId: "listing" };
  const listing = { id: "listing", sellerId: "seller" };
  assert.equal(commissionPaymentEligible(payment, listing), true);
  for (const change of [{ purpose: "feature_listing" }, { purpose: "order" }, { status: "failed" }, { status: "pending_reconciliation" }, { amount: 0 }, { currency: "EUR" }, { listingId: null }, { userId: "someone-else" }]) {
    assert.equal(commissionPaymentEligible({ ...payment, ...change }, listing), false);
  }
});

test("partial reversals use cumulative refunded fees and fully exhaust original commission", () => {
  let refundedFeeCents = 0, reversedCents = 0;
  const deltas: number[] = [];
  for (const refundCents of [1, 99, 150]) {
    const plan = commissionRefundPlan({ feeCents: 250, rateBps: 1500, creditedCents: 38, reversedCents, refundedFeeCents, refundCents, earned: true });
    refundedFeeCents = plan.refundedFeeCents; reversedCents += plan.reversalCents; deltas.push(plan.reversalCents);
  }
  assert.deepEqual(deltas, [1, 14, 23]); assert.equal(reversedCents, 38);
});

test("a refund before listing approval reduces future earning instead of creating negative credit", () => {
  const plan = commissionRefundPlan({ feeCents: 250, rateBps: 1500, creditedCents: 0, reversedCents: 0, refundedFeeCents: 0, refundCents: 100, earned: false });
  assert.equal(plan.reversalCents, 0);
  const creditedCents = commissionCents(250 - plan.refundedFeeCents, 1500);
  assert.equal(creditedCents, 23);
  assert.equal(commissionRefundPlan({ feeCents: 250, rateBps: 1500, creditedCents, reversedCents: 0, refundedFeeCents: 100, refundCents: 150, earned: true }).reversalCents, 23);
});

test("over-refunds, invalid increments and inconsistent ledger state fail closed", () => {
  const base = { feeCents: 100, rateBps: 1500, creditedCents: 15, reversedCents: 0, refundedFeeCents: 0, refundCents: 101, earned: true };
  assert.throws(() => commissionRefundPlan(base), /exceeds/);
  assert.throws(() => commissionRefundPlan({ ...base, refundCents: 0 }));
  assert.throws(() => commissionRefundPlan({ ...base, refundCents: 0.5 }));
  assert.throws(() => commissionRefundPlan({ ...base, creditedCents: 0, refundCents: 1 }), /reconciliation/);
});

test("financial writes require confirmation, bounded rates, references and reasons", () => {
  assert.equal(commissionRateSchema.safeParse({ rateBps: 1500, previousRateBps: 1500, confirmed: true }).success, true);
  for (const change of [{ rateBps: 10001 }, { rateBps: 0.5 }, { confirmed: false }, { isPaid: true }]) {
    assert.equal(commissionRateSchema.safeParse({ rateBps: 1500, previousRateBps: 1500, confirmed: true, ...change }).success, false);
  }
  const refund = { paymentId: crypto.randomUUID(), feeCents: 100, reference: "provider-123", reason: "Confirmed refund by Finance", kind: "refund", confirmed: true };
  assert.equal(commissionRefundSchema.safeParse(refund).success, true);
  for (const change of [{ feeCents: 0 }, { reference: "" }, { reference: "ref with spaces" }, { reason: "short" }, { kind: "paid" }, { confirmed: false }, { representativeId: crypto.randomUUID() }]) assert.equal(commissionRefundSchema.safeParse({ ...refund, ...change }).success, false);
});

test("cohort queries reject reversed, impossible dates and cap pagination", () => {
  assert.equal(commissionQuerySchema.parse({ page: 9999999 }).page, 1);
  assert.equal(commissionQuerySchema.safeParse({ from: "2026-11-30", to: "2026-11-01" }).success, false);
  assert.equal(commissionQuerySchema.safeParse({ from: "2026-02-30" }).success, false);
  assert.equal(commissionQuerySchema.safeParse({ from: "2026-11-01", to: "2026-11-28" }).success, true);
});
