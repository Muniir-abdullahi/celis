import { check, index, integer, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { users } from "./users";
import { listings } from "./listings";
import { walletPayments } from "./payments";
import { salesRepresentatives } from "./marketing";

export const marketingCommissionSettings = pgTable("marketing_commission_settings", {
  id: integer("id").primaryKey().default(1), rateBps: integer("rate_bps").notNull().default(1500),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({ valid: check("marketing_commission_settings_valid", sql`${t.id} = 1 AND ${t.rateBps} BETWEEN 0 AND 10000`) })).enableRLS();

export const marketingCommissions = pgTable("marketing_commissions", {
  paymentId: uuid("payment_id").primaryKey().references(() => walletPayments.id),
  listingId: uuid("listing_id").notNull().references(() => listings.id),
  customerId: uuid("customer_id").notNull().references(() => users.id),
  representativeId: uuid("representative_id").notNull().references(() => salesRepresentatives.id),
  feeCents: integer("fee_cents").notNull(), rateBps: integer("rate_bps").notNull(), amountCents: integer("amount_cents").notNull(),
  refundedFeeCents: integer("refunded_fee_cents").notNull().default(0),
  creditedCents: integer("credited_cents").notNull().default(0), reversedCents: integer("reversed_cents").notNull().default(0),
  status: varchar("status", { length: 20 }).notNull().default("awaiting_listing"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  earnedAt: timestamp("earned_at", { withTimezone: true }),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }), cancellationReason: text("cancellation_reason"),
}, (t) => ({
  listing: index("marketing_commissions_listing").on(t.listingId),
  created: index("marketing_commissions_created_payment").on(t.createdAt, t.paymentId),
  representative: index("marketing_commissions_representative_created").on(t.representativeId, t.createdAt),
  valid: check("marketing_commissions_valid", sql`${t.feeCents} > 0 AND ${t.rateBps} BETWEEN 0 AND 10000 AND ${t.amountCents} >= 0 AND ${t.refundedFeeCents} BETWEEN 0 AND ${t.feeCents} AND ${t.creditedCents} BETWEEN 0 AND ${t.amountCents} AND ${t.reversedCents} BETWEEN 0 AND ${t.creditedCents} AND ${t.status} IN ('awaiting_listing', 'earned', 'cancelled')`),
})).enableRLS();

export const marketingCommissionEvents = pgTable("marketing_commission_events", {
  id: uuid("id").primaryKey().defaultRandom(), paymentId: uuid("payment_id").notNull().references(() => marketingCommissions.paymentId),
  eventKey: varchar("event_key", { length: 180 }).notNull().unique(),
  kind: varchar("kind", { length: 20 }).notNull(), amountCents: integer("amount_cents").notNull(),
  feeRefundCents: integer("fee_refund_cents").notNull().default(0), reference: varchar("reference", { length: 100 }), reason: text("reason"),
  actorId: uuid("actor_id").references(() => users.id), createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  payment: index("marketing_commission_events_payment_created").on(t.paymentId, t.createdAt),
  created: index("marketing_commission_events_created").on(t.createdAt),
  valid: check("marketing_commission_events_valid", sql`(${t.kind} = 'earning' AND ${t.amountCents} >= 0 AND ${t.feeRefundCents} = 0) OR (${t.kind} IN ('refund', 'chargeback') AND ${t.amountCents} <= 0 AND ${t.feeRefundCents} > 0 AND ${t.reference} IS NOT NULL AND ${t.reason} IS NOT NULL)`),
})).enableRLS();
