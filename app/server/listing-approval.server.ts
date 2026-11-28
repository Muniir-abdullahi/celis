import { eq } from "drizzle-orm";
import { db } from "~/db";
import { listings, users } from "~/db/schema";
import { CelisError } from "~/lib/errors";
import { createNotification } from "./notifications.server";
import { earnApprovedListingCommissions } from "./marketing-commission-ledger.server";

export async function approveListing(id: string, reviewerId: string) {
  const [source] = await db.select().from(listings).where(eq(listings.id, id)).limit(1);
  if (!source) throw new CelisError("Listing not found", "LISTING_NOT_FOUND", 404);
  let expiresAt = source.expiresAt;
  if (!expiresAt) {
    const { computeListingPricing } = await import("./config.server");
    expiresAt = (await computeListingPricing(source.price, source.categoryId)).expiresAt;
  }
  const { updated, changed } = await db.transaction(async (tx) => {
    // Matches payment/checkout/correction lock order and serializes approval retries.
    await tx.select({ id: users.id }).from(users).where(eq(users.id, source.sellerId)).for("update");
    const [listing] = await tx.select().from(listings).where(eq(listings.id, id)).for("update");
    if (!listing) throw new CelisError("Listing not found", "LISTING_NOT_FOUND", 404);
    const changed = listing.status !== "active";
    const [updated] = changed ? await tx.update(listings).set({ status: "active", reviewedAt: new Date(), reviewedBy: reviewerId,
      expiresAt: listing.expiresAt ?? expiresAt, updatedAt: new Date() }).where(eq(listings.id, id)).returning() : [listing];
    await earnApprovedListingCommissions(tx, id, reviewerId);
    return { updated, changed };
  });
  if (changed) {
    await createNotification({ userId: updated.sellerId, type: "listing_approved", title: "Your listing is live",
      body: `"${updated.title}" has been approved and is now visible to buyers.`, link: `/listings/${updated.id}`,
      metadata: { listingId: updated.id, title: updated.title } });
    const { sendPushToUser } = await import("~/lib/fcm");
    await sendPushToUser(updated.sellerId, { title: "Listing approved", body: `Your listing "${updated.title}" is now live.`, data: { type: "listing_approved", listing_id: updated.id } });
  }
  return updated;
}
