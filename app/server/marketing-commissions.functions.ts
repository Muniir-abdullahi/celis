"use server";
import { adminMutation } from "~/lib/admin-mutation";
import { updateMarketingCommissionRate, recordMarketingCommissionRefund } from "./marketing-commission-admin.server";
import { getCommissionHistory } from "./marketing-commission-queries.server";
export async function saveCommissionRate(raw: unknown) { return adminMutation(() => updateMarketingCommissionRate(raw)); }
export async function recordCommissionRefund(raw: unknown) { return adminMutation(() => recordMarketingCommissionRefund(raw)); }
export async function fetchCommissionHistory(raw: unknown) { return adminMutation(() => getCommissionHistory(raw)); }
