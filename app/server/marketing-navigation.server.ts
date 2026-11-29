import { eq } from "drizzle-orm";
import { db } from "~/db";
import { salesRepresentatives } from "~/db/schema";

export async function hasRepresentativeProfile(userId: string) {
  const [row] = await db.select({ id: salesRepresentatives.id }).from(salesRepresentatives).where(eq(salesRepresentatives.userId, userId)).limit(1);
  return !!row; // Inactive representatives retain access to historical records.
}
