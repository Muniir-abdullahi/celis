import { z } from "zod";

export const commissionRateSchema = z.object({ rateBps: z.number().int().min(0).max(10000), previousRateBps: z.number().int().min(0).max(10000), confirmed: z.literal(true) }).strict();
export const commissionRefundSchema = z.object({
  paymentId: z.uuid(), feeCents: z.number().int().positive().max(2147483647),
  reference: z.string().trim().min(3).max(100).regex(/^[A-Za-z0-9._:/-]+$/, "Use the payment provider's reference without spaces."),
  kind: z.enum(["refund", "chargeback"]), reason: z.string().trim().min(10).max(1000), confirmed: z.literal(true),
}).strict();
export const commissionQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).catch(1),
  code: z.string().trim().toUpperCase().max(16).catch(""),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value).optional(),
}).refine((value) => !value.from || !value.to || value.from <= value.to, "The end date must be on or after the start date.");

export function parseHundredths(value: string) {
  if (!/^\d+(\.\d{1,2})?$/.test(value)) throw new Error("Enter a positive number with at most two decimal places.");
  const [whole, fraction = ""] = value.split(".");
  const result = Number(BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0")));
  if (!Number.isSafeInteger(result) || result > 2147483647) throw new Error("Amount is too large.");
  return result;
}

/** Integer USD cents; half-up per transaction, never floating point money. */
export function commissionCents(feeCents: number, rateBps: number) {
  if (!Number.isSafeInteger(feeCents) || feeCents < 0 || feeCents > 2147483647 || !Number.isInteger(rateBps) || rateBps < 0 || rateBps > 10000) throw new Error("Invalid commission inputs");
  return Number((BigInt(feeCents) * BigInt(rateBps) + 5000n) / 10000n);
}

export function commissionRefundPlan(input: {
  feeCents: number; rateBps: number; refundedFeeCents: number; refundCents: number;
  creditedCents: number; reversedCents: number; earned: boolean;
}) {
  const refundedFeeCents = input.refundedFeeCents + input.refundCents;
  if (!Number.isInteger(input.refundCents) || input.refundCents <= 0 || refundedFeeCents > input.feeCents) throw new Error("Refund exceeds the remaining collected listing fee.");
  const remainingCommission = commissionCents(input.feeCents - refundedFeeCents, input.rateBps);
  const reversalCents = input.earned ? input.creditedCents - input.reversedCents - remainingCommission : 0;
  if (reversalCents < 0) throw new Error("Commission ledger needs reconciliation.");
  return { refundedFeeCents, reversalCents };
}

export function commissionPaymentEligible(payment: { purpose: string; status: string; amount: number; currency: string; userId: string; listingId: string | null }, listing: { id: string; sellerId: string }) {
  return payment.purpose === "listing_fee" && payment.status === "completed" && payment.amount > 0 && payment.currency === "USD" && payment.listingId === listing.id && payment.userId === listing.sellerId;
}
