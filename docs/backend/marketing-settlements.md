# Monthly commission statements and confirmed payouts

Phase three extends [commission accounting](marketing-commissions.md). It adds
monthly statements, independent approval, payout reservation, external payment
confirmation and in-app notifications. It does not call a bank or wallet transfer
API. The existing seller/order payout tables remain separate from representative
commission liabilities. Mobile screens are unchanged.

## Approved business rules

On 2026-11-28 the user approved calendar months in Africa/Mogadishu, no minimum
payout, preparation and approval by different authorized staff, and Finance
recording payment after external confirmation. Any positive USD cent balance is
eligible for approval. Zero and negative balances carry into later statements.

Monthly boundaries are midnight East Africa Time (UTC+03), with an exclusive end.
For example, November ends at 2026-11-30 21:00 UTC. Statements can only be prepared
after their month closes. Staff generate each representative's statement from
the UI; there is no automatic month-end scheduler in this phase.

## Statement contents and carry-forward

A statement reserves previously unallocated, nonzero commission events:

- Earnings before the selected month-end, including unpaid earlier earnings.
- Refund/chargeback commission debits recorded through preparation time, including
  post-period adjustments. The statement records an explicit as-of timestamp.
- No future-month earnings and no already-paid allocations. Zero-delta refund
  facts remain in commission history but do not affect payable statements.

The ledger is the accounting source, not mutable payment-cohort report totals.
Statement items refer to immutable ledger events and retain their original
amount/date. A representative has only one open prepared/approved/processing
statement. A newer prepared statement supersedes an unpaid older revision and
releases its active allocations; its historical items and approval remain.
Paid allocations are permanent, so paid earnings cannot be paid again.

Preparing the same month with unchanged included events returns the existing
statement without a second notification. New events or a later closed month
produce a numbered revision. A prior open month cannot be replaced by an older
month. Inactive representatives can still settle their earned historical balance.

## Staff workflow

1. An authorized preparer selects a representative code and closed month,
   reviews the events against successful listing collections, and confirms.
2. A different authorized staff member reviews and approves a positive statement.
   The preparer cannot approve it, including when they are a super admin.
3. Finance selects **Start payout before making the external transfer**. This
   reconciles any new eligible events and reserves the approved amount, recording
   who started it and when. It does not move money or mark the statement paid.
4. Finance transfers that exact amount using the approved external process.
5. After confirming receipt/provider success, Finance records the full amount,
   method, unique reference and payment time. The default time is record time;
   an entered time uses the operator's device zone and is stored as an instant.
   It must be after payout start and no later than now. Statement status becomes
   paid only with the confirmed immutable payout record.

Partial or excessive payout records are unsupported. Reconcile such discrepancies
outside this workflow rather than recording an incorrect full payment. References
are globally unique across representative payouts; use the exact provider
reference and case. Replaying the same confirmed payout is idempotent; changing
its amount, method, reference or explicit time is rejected.

If a transfer definitely did not occur, Finance can cancel the uncompleted payout
with a mandatory reason and explicit no-transfer confirmation. This supersedes
the statement and releases its allocations. Preparation and independent approval
must happen again. A paid record cannot be cancelled. Leave ambiguous, timed-out
or unreconciled transfers in processing; do not cancel them merely to retry.

## Refund timing and concurrency

Before approval or payout start, any newly eligible unallocated events block
the action. Regenerate and reapprove the revised amount. After payout start,
refund debits carry into the next statement: recording an actual external
transfer must remain possible even when a later refund arrives. This reservation
step closes the gap between a provider transfer and its local record.

Approval, preparation, payout start/record/cancel, commission earning and refund
recording serialize on the representative row. Refund recording now locks
representative → commission, matching earning/deactivation. Settlement operations
then lock the statement. The lock ensures a refund racing payout start either
blocks the stale start or becomes an unallocated debit for later settlement.

Recording payout writes payout, paid status, audit and representative notification
in one transaction. Preparation similarly writes revision, allocation, audit and
notification atomically. A failure rolls all those writes back. Notifications
are persisted in-app records, not email, WhatsApp or push delivery in this phase.

## Data and database safeguards

Migration **0044_marketing_monthly_settlements.sql** adds:

- marketing_settlements: representative, month, revision, financial snapshot,
  as-of/end timestamps, preparer, approver, payout starter and lifecycle status.
- marketing_settlement_items: immutable historical membership of a revision.
- marketing_settlement_allocations: one active allocation per ledger event.
  Only an unpaid superseded statement can release allocations.
- marketing_settlement_payouts: one immutable full payout per statement, unique
  transfer reference, method, amount, payment time and recording staff identity.

Headers use exact safe integer cent amounts backed by Postgres bigint; unsafe
totals fail rather than silently rounding. Unique revision/open-statement and
allocation constraints prevent duplicate liabilities and payouts. Database checks
require independent approval and valid positive amounts. Custom triggers freeze
original snapshots, approvals, payout reservations, statement items and confirmed
payouts; they enforce lifecycle transitions and reconcile allocated count/sum
before approval, processing and paid status. Paid status requires its payout row.
RLS is enabled without client policies, with explicit anon/authenticated revokes.
The custom trigger/permission SQL is maintained with the generated migration,
because Drizzle does not model immutable-table policies or seed data.

Status lifecycle: prepared → approved → processing → paid. Prepared/approved may
be superseded by a new revision; processing may be superseded only through the
confirmed no-transfer cancellation action. Paid and superseded history is terminal.

## Routes and permissions

- /admin/marketing/settlements: staff management, preparation, approval and payout
  controls. Every financial write requires confirmation and server-side RBAC.
- /admin/marketing/my-settlements: only the signed-in internal user's linked
  representative. Inactive representatives retain access. Arbitrary code filters
  cannot switch this scope. Unlinked staff see no statements.

Both reuse AdminTable, Pagination, KpiCard, Radix dialogs and ConfirmDialog.
Unlinked staff visiting My statements directly receive an empty unassigned
profile state without querying settlement tables. This is not a migration
fallback for actual representatives: migration 0044 remains required for their
statement history and for the staff settlement permission/menu.
Header and detail lists paginate at 25 rows, with stable ordering. Filters use
month, status and representative code on the server. CSV export is the current
authorized statement page; references are escaped against spreadsheet formulas.
Statement dialogs show paginated original events and confirmed payout evidence.
The existing parent marketing loading boundary covers these routes.

Permissions are separate and not automatically assigned to operational roles:

- marketing:settlements: read all statements and details.
- marketing:prepare_settlements: prepare/supersede unpaid revisions.
- marketing:approve_settlements: approve another preparer's statement.
- marketing:record_payouts: reserve, confirm or explicitly cancel an unpaid payout.

Grant read plus the relevant action permissions to Operations/Finance. Financial
actions additionally require an internal or super-admin account. marketing:own
shows representative statement navigation, but actual read access also checks
authenticated profile ownership. The old commission report now labels net amounts
as before payouts, so settled earnings are not advertised as still payable.

## Rollout and verification

Apply 0044 after 0041–0043 before deploying this code. This implementation task
does not run production migrations, prepare production statements, send external
messages or execute/record production transfers. Grant permissions deliberately
to at least two separate staff accounts, then verify the complete workflow in a
test environment. The first new commission payments from November 2026 can be
settled only after November closes; generation does not bypass that boundary.

Focused tests cover timezone/month boundaries, year rollover, safe cent totals,
independent approval and strict financial confirmation input. The disposable
Postgres integration suite runs actual shipped 0041–0044 SQL against the prior
minimal base fixture. It refuses any database other than the specifically marked
localhost:55439/celis_marketing_test fixture. Run with CELIS_TEST_DATABASE_URL set:
`node --import tsx --test tests/integration/marketing-settlements.integration.ts`.
This runner also reruns the twelve existing ledger integration cases.

Cases cover concurrent generation/payment records, unpaid carry-forward,
independent approval, revision reapproval, refunds before/after reservation,
refund debt after paid statements, duplicate references, cancellation, payment
times, atomic notification rollback, immutable paid history, inactive staff
earnings, own-data boundaries and RLS even if SELECT grants are restored.
The helper clock permits closed-period fixtures; public actions never accept a
client-supplied clock. No live provider calls occur in tests.

Local verification on 2026-11-28: 32 focused unit/pricing tests, 29 Postgres
integration cases (including the 12 ledger regressions), `pnpm typecheck`,
`pnpm build`, Drizzle snapshot checks and diff whitespace checks pass. The
captured-clock regression also proves payout start checks every committed debit,
including one timestamped after the clock captured before acquiring its lock.
The focused settlement tests were rerun after tightening integer parsing.
The full broad suite was not rerun; the three previously reported unrelated
route/privacy test failures remain unresolved. ESLint is still not installed.
Authenticated browser acceptance and production rollout remain unverified.
