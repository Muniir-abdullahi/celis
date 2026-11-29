# Sales commission ledger

This is web phase two of [Marketed By](marketed-by.md). It adds commission
accounting and reporting. Phase three adds [monthly statements and confirmed
payout records](marketing-settlements.md); neither phase executes provider
transfers. The mobile binary and its sign-in UI are unchanged; mobile listing
payments already use the shared Next.js payment service and therefore participate
in commission accounting for customers with recorded attribution.

## Financial rules

- Initial rate: 1500 basis points (15%). The rate is configurable from 0–100% in
  increments of 0.01%. A confirmed rate change affects future confirmed payment
  snapshots only. An expected previous rate prevents stale edits overwriting a
  concurrent rate change.
- The base is the persisted amount of a successfully completed USD `listing_fee`
  payment, after any checkout discount. Provider fees are not deducted. Current
  listing payments do not model tax separately. Free listings, allowance/package
  credits, featured fees, order payments, failed/uncertain collections, mismatched
  listing/customer payments and organic registrations produce no snapshot.
- Payments initiated before the settings row's `started_at` rollout boundary
  are excluded. There is no historical backfill on migration or listing approval.
- At confirmed collection, freeze customer, listing, representative, fee, rate
  and rounded commission. The existing seller lock serializes this against
  attribution corrections. The representative must still be active internal staff.
- Credit an earning only when the listing is approved/active and payment remains
  completed. The representative must still be eligible. Original attribution and
  rate remain frozen even if corrected before listing approval.
- Half-up integer cent rounding uses BigInt arithmetic: $1 × 15% = $0.15 and
  $2.50 × 15% = $0.38. Decimal form input never silently rounds sub-cent amounts.
- Representative deactivation cancels snapshots awaiting listing approval in
  the same transaction. Existing earnings remain. Reactivation cannot earn those
  cancelled snapshots retroactively. The confirmation dialog explains this.

## Transactions and storage

Migration 0042 adds three RLS-enabled tables without client policies:

- `marketing_commission_settings`: singleton rate and rollout start time.
- `marketing_commissions`: one frozen snapshot per wallet payment, original
  financial terms, credited/reversed/refunded counters, earning/cancellation
  timestamps and cancellation reason. Status is awaiting_listing, earned or
  cancelled; earned does not mean approved for settlement or paid.
- `marketing_commission_events`: append-only earning/refund/chargeback entries,
  signed commission amounts, refunded fee, event key, reference, reason and actor.

Unique payment/event keys, row locks and transactional audit writes prevent
duplicate snapshots, earning credits and same-reference refund adjustments.
Database checks bound amounts/rates/counters. Triggers prohibit editing/deleting
events, rewriting frozen original terms, decreasing refunds/reversals or
resurrecting a terminal snapshot. These triggers and seed/grant SQL are maintained
in the migration because Drizzle does not model immutability policies or seed data.

`payments.server.ts` calls `snapshotPaidListingCommission` inside its confirmed
payment-result transaction. Commission persistence failure rolls that transaction
back; the existing payment handler records pending_reconciliation rather than
claiming certainty after provider approval. Reconciliation requires operator
follow-up; no new automated provider reconciliation endpoint is introduced here.

`listing-approval.server.ts` owns the extracted approval behavior. It locks
seller → listing, updates listing approval and credits commission in one
transaction. Notification behavior remains after commit; repeated approval does
not duplicate commission or approval notifications. Admin status activation
already enters the same approval function.

Lock order for accounting is seller → listing (when approving) → representative
→ commission. Deactivation uses representative → commission. Refund adjustment
locks only its commission row and writes event, counters and audit atomically.
Settings changes lock the singleton; snapshots take a shared settings lock.

Migration 0043 widens wallet payment status to varchar(32), since the existing
pending_reconciliation value exceeds varchar(20), and adds the created/payment
index used by administrator cohort reports. No payment status values are renamed.

## Confirmed refunds and chargebacks

There is no existing provider refund callback integration. Finance can **record
an already confirmed refund/chargeback** from the commission report. This does
not issue a refund, call Waafi, change the original payment amount/status or
prove that the provider transferred money. Staff must reconcile the provider
reference first and then confirm the adjustment dialog.

The action requires amount, exact provider reference, kind, reason and confirmation.
The payment plus reference is an idempotency key: matching retries do nothing;
conflicting amounts/kinds are rejected. Cumulative refunded fees cannot exceed
the original collected fee. Keep the original provider reference and case when
retrying; different references are treated as separate financial facts.

Reversals use the original rate and the rounded commission on the cumulative
remaining fee, avoiding rounding drift across partial refunds. A complete refund
fully reverses credited commission. A refund before listing approval reduces
future credit; a complete pre-approval refund cancels the snapshot without an
earning. Refund events before earning have a zero commission delta but retain
the refunded fee and audit context. Events and original terms cannot be deleted.

## Reporting and permissions

- `/admin/marketing/commissions`: all representative snapshots, rate controls,
  confirmed adjustments and paginated event history.
- `/admin/marketing/my-commissions`: only the signed-in staff account's linked
  representative; no supplied representative UUID is accepted. Inactive
  representatives retain access to their history. Unlinked staff see no data.
- Server-side date filters use UTC payment snapshot cohorts, defaulting to the
  current month. These are current totals for that payment cohort, **not** a
  monthly financial statement by earning/refund event date. Refunds recorded
  later update the original cohort's current totals.
- Both snapshot and history lists paginate at 25 rows with stable ordering.
  Export page (CSV) exports only the displayed authorized snapshot page, not the
  entire dataset. Earnings, reversals and net pending settlement are separate.
The commission report does not claim balances have been approved or paid;
use the separate settlement report for those states.

Permissions registered by 0042:

- `marketing:commissions`: view all representative commission data/history.
- `marketing:configure`: change future rate (also grant report read for the UI).
- `marketing:finance`: record confirmed adjustments (also grant report read).
- `marketing:own`: show the My commissions navigation item and default landing
  page for representatives without admin dashboard access. Granted only to the
  sales_representative role by migration. Other staff roles need an explicit
  grant for this navigation. Actual own-data access additionally requires the
  authenticated internal user to own the representative profile.

All public server actions enforce authentication/permission before writes.
History access checks payment ownership or all-commission read permission.
Trusted transaction/query primitives are server modules, not Server Actions.
RLS and explicit grant revocation block direct anon/authenticated table access.

## Rollout and verification

Apply **0041 → 0042 → 0043** before deploying the phase-two code (skip 0041 only
if already applied). Use the normal reviewed migration process. No production
migration, payment, refund or payout is executed by this implementation task.
Grant report/configure/Finance permissions deliberately, configure the rate,
and verify a new attributed $1 payment followed by listing approval yields $0.15.

Unit coverage is in `tests/marketing-commissions.test.ts` and
`tests/marketing.test.ts`. The existing pricing regression test follows the
extracted approval module. `tests/integration/marketing-commissions.integration.ts`
now applies the actual 0041–0044 SQL to minimal pre-feature base tables derived from
the existing snapshot. The base fixture omits unrelated production constraints;
this proves the new feature's SQL and transactions, not every old migration.

The integration runner refuses anything except the localhost:55439 database
`celis_marketing_test` with the comment `codex-celis-marketing-disposable`.
Run with CELIS_TEST_DATABASE_URL pointing to that disposable database:
`node --import tsx --test tests/integration/marketing-commissions.integration.ts`.
It resets only that marked database's public schema, never production. Provider
calls are not made. Cases include duplicate snapshots/approvals/refunds,
approval racing deactivation, refunds before/after approval, atomic audit-failure
rollback, frozen terms, append-only triggers, own-data boundaries and RLS even
if SELECT grants are accidentally restored.

Local verification on 2026-11-28: 26 focused tests (including the existing pricing
regressions), 12 Postgres integration tests and the production build pass.
Final `pnpm typecheck`, Drizzle snapshot checks and diff whitespace checks also
pass. The task-created disposable Postgres container was stopped and removed
after testing; no production database was changed.
Three unrelated pre-existing broad-suite failures remain: removed category and
package route paths and the privacy SQL matcher. ESLint remains unavailable.
Production provider acceptance and authenticated browser/device review remain
deployment acceptance gates. Phase three now adds monthly statement approval,
confirmed payout records and in-app notifications; conversion/performance
comparisons and automated provider transfers remain outside these phases.
