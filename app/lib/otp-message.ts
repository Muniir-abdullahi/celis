import { z } from "zod";

export const OTP_MESSAGE_KEY = "whatsapp_otp_message";
export const DEFAULT_OTP_MESSAGE = "Your OTP is {{otp}}. Do not share this OTP with anyone! Celis  team will never ask for any code over the phone or email.";
export const otpMessageSchema = z.string().trim().min(10).max(1000)
  .refine((value) => value.split("{{otp}}").length === 2, "Include {{otp}} exactly once.")
  .refine((value) => !/[{}]/.test(value.replace("{{otp}}", "")), "Only the {{otp}} placeholder is supported.");
export function renderOtpMessage(template: unknown, otp: string): string {
  if (!/^\d{6,10}$/.test(otp)) throw new Error("Invalid OTP.");
  const parsed = otpMessageSchema.safeParse(template);
  return (parsed.success ? parsed.data : DEFAULT_OTP_MESSAGE).replace("{{otp}}", otp);
}
