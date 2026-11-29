"use server";
import { db } from "~/db";
import { adminMutation } from "~/lib/admin-mutation";
import { approveSettlementSchema, cancelSettlementPayoutSchema, prepareSettlementSchema, recordSettlementPayoutSchema } from "~/lib/marketing-settlements";
import { requirePermission } from "./auth.server";
import { approveMarketingSettlement, cancelMarketingSettlementPayout, prepareMarketingSettlement, recordMarketingSettlementPayout, startMarketingSettlementPayout } from "./marketing-settlement-write.server";
import { getSettlementDetails } from "./marketing-settlement-queries.server";
export async function prepareSettlement(raw: unknown) { return adminMutation(async () => {
  const actor = await requirePermission("marketing:prepare_settlements"); const input = prepareSettlementSchema.parse(raw);
  if (!actor.isInternal && !actor.isSuperAdmin) throw new Error("Forbidden");
  return db.transaction((tx) => prepareMarketingSettlement(tx, input, actor.id));
}); }
export async function approveSettlement(raw: unknown) { return adminMutation(async () => {
  const actor = await requirePermission("marketing:approve_settlements"); const input = approveSettlementSchema.parse(raw);
  if (!actor.isInternal && !actor.isSuperAdmin) throw new Error("Forbidden");
  return db.transaction((tx) => approveMarketingSettlement(tx, input.id, actor.id));
}); }
export async function recordSettlementPayout(raw: unknown) { return adminMutation(async () => {
  const actor = await requirePermission("marketing:record_payouts"); const input = recordSettlementPayoutSchema.parse(raw);
  if (!actor.isInternal && !actor.isSuperAdmin) throw new Error("Forbidden");
  return db.transaction((tx) => recordMarketingSettlementPayout(tx, input, actor.id));
}); }
export async function startSettlementPayout(raw: unknown) { return adminMutation(async () => {
  const actor = await requirePermission("marketing:record_payouts"); const input = approveSettlementSchema.parse(raw);
  if (!actor.isInternal && !actor.isSuperAdmin) throw new Error("Forbidden");
  return db.transaction((tx) => startMarketingSettlementPayout(tx, input.id, actor.id));
}); }
export async function cancelSettlementPayout(raw: unknown) { return adminMutation(async () => {
  const actor = await requirePermission("marketing:record_payouts"); const input = cancelSettlementPayoutSchema.parse(raw);
  if (!actor.isInternal && !actor.isSuperAdmin) throw new Error("Forbidden");
  return db.transaction((tx) => cancelMarketingSettlementPayout(tx, input, actor.id));
}); }
export async function fetchSettlementDetails(raw: unknown) { return adminMutation(() => getSettlementDetails(raw)); }
