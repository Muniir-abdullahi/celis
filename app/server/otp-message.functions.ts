"use server";
import { z } from "zod";
import { requirePermission } from "./auth.server";
import { readOtpMessage, saveOtpMessage } from "./otp-message.server";
import { otpMessageSchema } from "~/lib/otp-message";
export async function fetchAdminOtpMessage() {
  await requirePermission("settings:manage");
  return readOtpMessage();
}
export async function updateAdminOtpMessage(input: { data: unknown }) {
  const data = z.object({ template: otpMessageSchema, confirmed: z.literal(true) }).strict().parse(input.data);
  return saveOtpMessage(data.template);
}
