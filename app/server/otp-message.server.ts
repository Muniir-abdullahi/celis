import { eq } from "drizzle-orm";
import { db } from "~/db";
import { platformConfigs, auditLogs } from "~/db/schema";
import { DEFAULT_OTP_MESSAGE, OTP_MESSAGE_KEY, otpMessageSchema } from "~/lib/otp-message";
import { requirePermission } from "./auth.server";

export async function readOtpMessage() {
  const [row] = await db.select({ value: platformConfigs.value }).from(platformConfigs)
    .where(eq(platformConfigs.key, OTP_MESSAGE_KEY)).limit(1);
  const parsed = otpMessageSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : DEFAULT_OTP_MESSAGE;
}
export async function saveOtpMessage(template: unknown) {
  const actor = await requirePermission("settings:manage");
  const value = otpMessageSchema.parse(template);
  await db.transaction(async (tx) => {
    // Serialize first-time inserts and concurrent template edits with their audit history.
    await tx.insert(platformConfigs).values({ key: OTP_MESSAGE_KEY, value: DEFAULT_OTP_MESSAGE }).onConflictDoNothing();
    const [previous] = await tx.select({ value: platformConfigs.value }).from(platformConfigs)
      .where(eq(platformConfigs.key, OTP_MESSAGE_KEY)).for("update");
    await tx.update(platformConfigs).set({ value, updatedBy: actor.id, updatedAt: new Date(), effectiveFrom: null, effectiveUntil: null })
      .where(eq(platformConfigs.key, OTP_MESSAGE_KEY));
    await tx.insert(auditLogs).values({ actorId: actor.id, action: "config_updated", resourceType: "platform_config",
      resourceId: OTP_MESSAGE_KEY, metadata: { previous: previous.value, value } });
  });
  return { success: true };
}
