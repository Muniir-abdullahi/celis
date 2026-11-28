import { z } from "zod";
import { AdminInputError } from "./admin-mutation";
import { representativeCodeSchema } from "./marketing";

export const settlementMonthSchema = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/, "Use a valid settlement month (YYYY-MM).");
export const prepareSettlementSchema = z.object({ code: representativeCodeSchema, month: settlementMonthSchema, confirmed: z.literal(true) }).strict();
export const approveSettlementSchema = z.object({ id: z.uuid(), confirmed: z.literal(true) }).strict();
export const cancelSettlementPayoutSchema = z.object({ id: z.uuid(), reason: z.string().trim().min(10).max(1000), unpaidConfirmed: z.literal(true), confirmed: z.literal(true) }).strict();
export const recordSettlementPayoutSchema = z.object({
  id: z.uuid(), amountCents: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  method: z.enum(["bank_transfer", "mobile_wallet"]), reference: z.string().trim().min(3).max(100).regex(/^[A-Za-z0-9._:/-]+$/),
  paidAt: z.iso.datetime({ offset: true }).optional(), confirmed: z.literal(true),
}).strict();
export const settlementQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).catch(1), code: z.string().trim().toUpperCase().max(16).catch(""),
  month: z.union([z.literal(""), settlementMonthSchema]).catch(""), status: z.enum(["open", "all", "prepared", "approved", "processing", "paid", "superseded"]).catch("open"),
});

/** Somalia is UTC+03 year-round; settlement boundaries are exclusive instants. */
export function settlementPeriod(month: string, now = new Date()) {
  const valid = settlementMonthSchema.parse(month);
  const [year, number] = valid.split("-").map(Number);
  const start = new Date(Date.UTC(year, number - 1, 1, -3));
  const end = new Date(Date.UTC(year, number, 1, -3));
  if (end > now) throw new AdminInputError("Generate statements only after the calendar month has closed in Africa/Mogadishu.");
  return { start, end };
}

export function lastClosedSettlementMonth(now = new Date()) {
  const local = new Date(now.getTime() + 3 * 3600000);
  const previous = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - 1, 1));
  return previous.toISOString().slice(0, 7);
}

export function safeSettlementCents(value: string | bigint | number) {
  if (typeof value === "string" && !/^-?\d+$/.test(value)) throw new AdminInputError("Settlement amount exceeds the supported accounting range.");
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw new AdminInputError("Settlement amount exceeds the supported accounting range.");
  return number;
}

export function assertSettlementApproval(input: { status: string; netCents: number; preparedBy: string }, actorId: string) {
  if (input.status !== "prepared") throw new AdminInputError("Only a prepared statement can be approved.");
  if (input.preparedBy === actorId) throw new AdminInputError("A different authorized staff member must approve this statement.");
  if (input.netCents <= 0) throw new AdminInputError("There is no positive balance to approve. Carry this balance into a later statement.");
}
