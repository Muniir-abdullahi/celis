import { eq } from "drizzle-orm";
import { db } from "~/db";
import { auditLogs, customerAttributions, salesRepresentatives as reps } from "~/db/schema";
import { AdminInputError } from "~/lib/admin-mutation";
import { generateRepresentativeCode, representativeCodeChangeSchema } from "~/lib/marketing";
import { requirePermission } from "./auth.server";
import type { CommissionTransaction } from "./marketing-commission-ledger.server";

export async function insertRepresentativeWithCode(tx: CommissionTransaction, userId: string, actorId: string, generate = generateRepresentativeCode) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const [created] = await tx.insert(reps).values({ userId, code: generate(), createdBy: actorId }).onConflictDoNothing().returning({ id: reps.id, code: reps.code });
    if (created) return created;
    const [existing] = await tx.select({ id: reps.id }).from(reps).where(eq(reps.userId, userId)).limit(1);
    if (existing) throw new AdminInputError("This staff member already has a representative profile. Search the existing profiles.");
  }
  throw new AdminInputError("Could not allocate a unique code. Please try again.");
}

export async function updateRepresentativeCodeTransaction(tx: CommissionTransaction, actorId: string, input: { id: string; code: string }) {
  // All registration/attribution writers lock this representative before assigning.
  const [previous] = await tx.select({ id: reps.id, code: reps.code }).from(reps).where(eq(reps.id, input.id)).for("update");
  if (!previous) throw new AdminInputError("Representative not found.");
  const [customer] = await tx.select({ id: customerAttributions.customerId }).from(customerAttributions).where(eq(customerAttributions.representativeId, input.id)).limit(1);
  if (customer) throw new AdminInputError("Codes cannot be edited while the representative has attributed customers.");
  if (previous.code === input.code) return;
  const [duplicate] = await tx.select({ id: reps.id }).from(reps).where(eq(reps.code, input.code)).limit(1);
  if (duplicate) throw new AdminInputError("That code is already in use. Choose another.");
  await tx.update(reps).set({ code: input.code, updatedAt: new Date() }).where(eq(reps.id, input.id));
  await tx.insert(auditLogs).values({ actorId, action: "sales_representative_code_changed", resourceType: "sales_representative", resourceId: input.id, metadata: { previousCode: previous.code, code: input.code } });
}

function duplicateCode(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const detail = error as { code?: string; constraint_name?: string; cause?: unknown };
  return detail.code === "23505" && detail.constraint_name === "sales_representatives_code_unique" || !!detail.cause && duplicateCode(detail.cause);
}
export async function changeSalesRepresentativeCode(raw: unknown) {
  const actor = await requirePermission("marketing:manage");
  const input = representativeCodeChangeSchema.parse(raw);
  try { await db.transaction((tx) => updateRepresentativeCodeTransaction(tx, actor.id, input)); }
  catch (error) { if (duplicateCode(error)) throw new AdminInputError("That code is already in use. Choose another."); throw error; }
}
