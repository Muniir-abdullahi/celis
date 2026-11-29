import { bigint, check, index, integer, pgTable, primaryKey, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { users } from "./users";
import { salesRepresentatives } from "./marketing";
import { marketingCommissionEvents } from "./marketing-commissions";

export const marketingSettlements = pgTable("marketing_settlements", {
  id: uuid("id").primaryKey().defaultRandom(), representativeId: uuid("representative_id").notNull().references(() => salesRepresentatives.id),
  month: varchar("month", { length: 7 }).notNull(), version: integer("version").notNull(),
  periodEnd: timestamp("period_end", { withTimezone: true }).notNull(), asOf: timestamp("as_of", { withTimezone: true }).notNull(),
  netCents: bigint("net_cents", { mode: "number" }).notNull(), eventCount: integer("event_count").notNull(),
  status: varchar("status", { length: 20 }).notNull().default("prepared"), preparedBy: uuid("prepared_by").notNull().references(() => users.id),
  approvedBy: uuid("approved_by").references(() => users.id), approvedAt: timestamp("approved_at", { withTimezone: true }),
  payoutStartedBy: uuid("payout_started_by").references(() => users.id), payoutStartedAt: timestamp("payout_started_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  revision: uniqueIndex("marketing_settlement_revision").on(t.representativeId, t.month, t.version),
  oneOpen: uniqueIndex("marketing_settlement_one_open").on(t.representativeId).where(sql`${t.status} IN ('prepared', 'approved', 'processing')`),
  browse: index("marketing_settlement_month_status").on(t.month, t.status, t.createdAt),
  representative: index("marketing_settlement_representative_created").on(t.representativeId, t.createdAt),
  valid: check("marketing_settlement_valid", sql`${t.version} > 0 AND ${t.eventCount} >= 0 AND ${t.netCents} BETWEEN -9007199254740991 AND 9007199254740991 AND ${t.status} IN ('prepared', 'approved', 'processing', 'paid', 'superseded') AND (${t.approvedBy} IS NULL OR ${t.approvedBy} <> ${t.preparedBy}) AND (${t.status} NOT IN ('approved', 'processing', 'paid') OR (${t.approvedBy} IS NOT NULL AND ${t.approvedAt} IS NOT NULL AND ${t.netCents} > 0)) AND (${t.status} NOT IN ('processing', 'paid') OR (${t.payoutStartedBy} IS NOT NULL AND ${t.payoutStartedAt} IS NOT NULL))`),
})).enableRLS();

export const marketingSettlementItems = pgTable("marketing_settlement_items", {
  settlementId: uuid("settlement_id").notNull().references(() => marketingSettlements.id), eventId: uuid("event_id").notNull().references(() => marketingCommissionEvents.id),
}, (t) => ({ primary: primaryKey({ columns: [t.settlementId, t.eventId] }) })).enableRLS();

// Historical statement items remain; only unpaid superseded allocations release.
export const marketingSettlementAllocations = pgTable("marketing_settlement_allocations", {
  eventId: uuid("event_id").primaryKey().references(() => marketingCommissionEvents.id), settlementId: uuid("settlement_id").notNull().references(() => marketingSettlements.id),
}, (t) => ({ statement: index("marketing_settlement_allocation_statement").on(t.settlementId) })).enableRLS();

export const marketingSettlementPayouts = pgTable("marketing_settlement_payouts", {
  id: uuid("id").primaryKey().defaultRandom(), settlementId: uuid("settlement_id").notNull().unique().references(() => marketingSettlements.id),
  amountCents: bigint("amount_cents", { mode: "number" }).notNull(), method: varchar("method", { length: 20 }).notNull(), reference: varchar("reference", { length: 100 }).notNull().unique(),
  paidAt: timestamp("paid_at", { withTimezone: true }).notNull(), recordedBy: uuid("recorded_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({ valid: check("marketing_settlement_payout_valid", sql`${t.amountCents} BETWEEN 1 AND 9007199254740991 AND ${t.method} IN ('bank_transfer', 'mobile_wallet')`) })).enableRLS();
