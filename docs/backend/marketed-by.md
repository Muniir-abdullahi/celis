# Marketed By sales attribution

## Scope and decisions

The Operations proposal `CELIS_Marketed_By_Feature_Request.docx` describes
attribution, commissions, reporting and settlement. Web phase one implements
representative management and customer attribution. Phase two adds listing-fee
commission snapshots, earnings, confirmed-refund adjustments and reporting.
Phase three adds [monthly statements and confirmed payout records](marketing-settlements.md).
Provider transfers remain external; mobile UI is unchanged.

The user confirmed on 2026-11-28 that representative deactivation stops new
earnings, including those from existing attributed customers. Historical earnings
and attribution must be retained. Deactivation blocks new registration codes and
new commission snapshots, and permanently cancels snapshots awaiting approval.
Reactivation never resurrects cancelled snapshots.

Phase two starts at 15%, with integer half-up rounding per transaction and a
configurable prospective rate. Actual collected USD listing fees after discounts
form the base. Current listing payments have no separate tax amount; a future
tax implementation must separate it before calculating commission. Ongoing
attribution and successful payment plus listing approval are required. The user
approved the month-end timezone, no minimum payout, independent approval and
externally confirmed payment recording for phase three. Paid refunds carry
forward as adjustments; see the settlement guide for the reservation workflow.
Representative codes never grant access to other customers' data.

## Routes and permissions

`/admin/marketing` reuses the admin shell, AdminTable, status badge, Pagination,
Radix dialogs and ConfirmDialog. Both lists paginate on the server (25 rows),
with bounded search and stable ordering. Search/filter state lives in the URL
so pagination preserves the selected searches. A loading boundary matches the
other admin tables.

- `marketing:read`: representative and customer attribution lists.
- `marketing:manage`: add a representative profile to an existing internal staff
  account; activate/deactivate codes; edit a code when there are no attributed customers.
- `marketing:attribution`: correct a customer's representative or make the
  account organic, with a mandatory 10–1000 character reason.

All server mutations validate input and enforce their permission independently
of the UI. Grant both read and the needed mutation permission to operational
roles. The migration adds a `sales_representative` internal role without any
automatic permissions. Super admins see newly registered permissions through
the existing super-admin policy.

Create a staff account under Users first, then enter its email in Add
representative. Each staff account has at most one representative profile and
one generated `REP-` code with six hexadecimal characters. Existing twelve-character
codes remain valid. An authorized manager can use Edit code only while the
representative has no attributed customers; profiles cannot be deleted through
this module. Deactivation retains customer
relationships. Names displayed publicly use the existing profile display name;
set that name appropriately before creating a representative.

### Short codes and edits (2026-12-01)

New codes look like `REP-A108CD` (10 total characters). Generation retries up to
eight uniqueness conflicts; duplicate staff profiles still fail immediately.
The existing varchar(16) and unique constraints support both lengths, so no
database migration or automatic truncation is needed. Used codes stay unchanged.

`changeRepresentativeCode` requires marketing:manage, a strict short code and
explicit confirmation. Its transaction locks the representative, checks for any
current customer attribution, checks uniqueness, updates the code and records
old/new codes in the audit log. Assignment paths acquire the same representative
lock, serializing first-customer assignment against edits. Unique-constraint
conflicts are sanitized; audit failure rolls back the update. Representative IDs
and historical financial records are retained. An edited code stops accepting its
old text; unchanged legacy codes continue working.

Web signup, corrections, settlement filters and mobile registration accept either
six or twelve hexadecimal characters after REP-. Update mobile validation before
issuing short codes to production users with older app binaries. Server lookup,
active-staff eligibility and rate limits remain required: a code is public
attribution information, not an authentication credential.

Verification for the short-code change: 17 focused web tests, 20 mobile
registration/adapter tests and 19 disposable Postgres cases pass (the database
runner includes 12 existing ledger cases). Both TypeScript checks, the web
production build and Drizzle metadata check pass. Database cases cover public
short-code lookup, collision retries, duplicate/racing edits, first-customer
assignment and audit rollback. The available browser is unauthenticated, so the
authenticated edit-dialog walkthrough and mobile device acceptance remain open.
No live data or production schema is modified by this task.

## Registration and corrections

`/auth/sign-up` adds an optional Marketed by field and a Check action displaying
the representative's name. Public validation returns only code and display name,
never email, staff ID, UUID or customer data. The final signup always validates
the code again and does not trust a client-side check.

The trusted Auth admin create call stores the original representative UUID (or
explicit null for organic) in **app_metadata**, not user-editable user_metadata.
After local user provisioning, attribution is written transactionally with an
audit event. Signup retries use the original app_metadata intent; existing
accounts without that marker are never claimed by signup. Auth creation and
Postgres cannot share a transaction: an interrupted first signup can be retried
with the same credentials. An inactive representative at retry requires staff
assistance; a different submitted code cannot replace the original intent.

Every new web registration has one `customer_attributions` row, including
organic registrations. Existing accounts and phone/Google registrations remain
unattributed until an authorized correction; this phase does not add marketing
fields to those flows. The customer row is locked before checking attribution,
serializing retries and admin corrections. Representative rows are locked before
assignment, serializing assignment against deactivation. Existing attribution,
including organic and corrections, is preserved on retry.

Corrections lock the customer, validate an active internal representative, and
write attribution plus an audit event atomically. Audit metadata contains the
old and new representative IDs and reason. These corrections will affect future
confirmed payment snapshots only. Phase two freezes the representative and rate
on each payment snapshot; it never derives historical earnings from the current
customer attribution.

## Data and rollout

Migration **0041_marketed_by_attribution.sql** adds:

- `sales_representatives`: unique staff account and code, active flag, creator,
  timestamps and status/creation index.
- `customer_attributions`: one row per customer, nullable representative,
  registration/correction source, timestamps and representative/creation index.

Both tables enable RLS without client policies and explicitly revoke anon and
authenticated access. Only trusted server modules access them. Restrictive
foreign keys preserve attribution history; account deletion must explicitly
resolve these records under the platform's retention policy.

The migration also registers the three permissions and the internal role.
The custom permission/role inserts and grant revocations require SQL because
Drizzle schema generation does not model seed data or database grants. Email
lookup uses parameterized lower(email) to match existing mixed-case staff emails.

Generate with `pnpm db:generate --name marketed_by_attribution`. Review and apply
0041 through the normal migration process **before deploying** the new signup
code. No migration is applied to a live database by this implementation task.
Assign operational permissions, add a representative, check its code on signup,
then verify the new customer in the admin table and the audit log. Check invalid
codes, organic signup, deactivation and correction permissions as well.

Automated tests cover code normalization, strict admin input, reason bounds,
query limits, trusted-intent parsing, organic registration, retry immutability,
inactive/deleted/self representatives, staff exclusion and persistence failures.
Live Auth/DB integration, concurrent row-lock behavior, RLS access and browser
acceptance require a migrated test database and signed-in accounts; unit tests
do not establish those runtime guarantees.

Initial phase-one verification on 2026-11-28: all 10 focused attribution tests, `pnpm typecheck`,
`pnpm build`, `pnpm exec drizzle-kit check`, and `git diff --check` pass. The
broader unit run reports three failures in unchanged tests: category and package
management still read removed `app/routes/admin` files, and the mobile privacy
RPC signature matcher fails against its existing SQL file. `pnpm lint` cannot
run because ESLint is not installed. A disposable Docker database was unavailable
(Docker Desktop's Linux engine was not running), so that phase claimed no live
migration or concurrent transaction proof. Phase two subsequently verifies the
shipped feature migrations and accounting boundaries in disposable Postgres;
see [commission accounting](marketing-commissions.md).
