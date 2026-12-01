"use server";
import { adminMutation } from "~/lib/admin-mutation";
import { createSalesRepresentative, setSalesRepresentativeStatus, correctCustomerAttribution } from "./marketing-admin.server";
import { changeSalesRepresentativeCode } from "./marketing-code.server";

export async function createRepresentative(input: unknown) { return adminMutation(() => createSalesRepresentative(input)); }
export async function changeRepresentativeStatus(input: unknown) { return adminMutation(() => setSalesRepresentativeStatus(input)); }
export async function correctAttribution(input: unknown) { return adminMutation(() => correctCustomerAttribution(input)); }
export async function changeRepresentativeCode(input: unknown) { return adminMutation(() => changeSalesRepresentativeCode(input)); }
