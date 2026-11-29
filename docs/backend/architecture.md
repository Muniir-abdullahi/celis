# Backend Architecture

This guide covers Next.js Server Actions and Route Handlers, Drizzle/Postgres,
Supabase storage, validation, and errors.

## Server Actions and Route Handlers

Verified mobile signup attribution uses the separate
[registration endpoint](mobile-registration.md) and migration 0045. Its private
provisioning marker and Auth creation time guard one-time acquisition decisions.

Sales representative management, web registration attribution and audited
corrections are documented in [Marketed By](marketed-by.md). Migration 0041 must
precede deployment of that signup flow. Phase-two
[commission accounting](marketing-commissions.md) adds frozen payment snapshots,
approval earnings, confirmed refunds, reports and migrations 0042–0043.
Phase-three [monthly settlements](marketing-settlements.md) adds event allocations,
independent approval, payout reservation/confirmation and in-app notifications.
Apply migration 0044 before deploying its server actions and reports.

Supabase phone OTP delivery can use Celis's signed webhook and encrypted outbox;
see [WhatsApp OTP delivery](whatsapp-otp.md) for migration 0040, workers and cutover.

Server/data behavior lives under `app/server`.

Patterns:

- `*.server.ts` for data access and server-side operations.
- `*.functions.ts` for exported Next.js Server Actions (`"use server"`).
- `app/api/**/route.ts` for HTTP integrations, mobile endpoints, and webhooks.
- `app/lib/supabase/server.ts` reads and writes Supabase auth cookies through
  Next.js `cookies()` in the action or route-handler request context.

Rules:

- Keep server files focused.
- Split large server modules into query and mutation modules when needed.
- Validate every Server Action input with Zod, even when called by our own UI.
- Zod 4 records declare both key and value schemas. Use `.prefault(...)` for
  partial object input defaults that must pass through parsing (for example,
  admin queries whose page/limit defaults must still be populated). `.default(...)`
  returns an already-valid output directly.
- Enforce RBAC on the server.
- Use transactions for multi-record writes.
- Return only the data the UI needs.
- Avoid unbounded queries.

## Cancellation and discount data foundation

Migration 0038 adds assignment cancellation metadata and listing usage counters
plus seller_package_usages, listing_discount_packages, seller_discount_assignments
and listing_fee_checkouts. New tables are RLS-protected for trusted server access.
The migration and 0038 snapshot/journal entry must stay together; historical
allowance usage is backfilled before the new consumers are deployed.

## Drizzle & Postgres

Internal staff identity fields, department configuration, actions and migration
0039 are documented in [Staff identity](staff-identity.md).

Key files:

- `app/db/schema/*.ts`
- `app/db/index.ts`
- `drizzle/*.sql`
- `drizzle/meta/*.json`
- `drizzle.config.ts`

Rules:

- Use Drizzle ORM and schema types.
- Avoid raw SQL unless documented.
- Add indexes for repeated filter/search/sort paths.
- Keep migrations committed with schema changes.
- Use transactions for order, payment, payout, package, moderation, and RBAC mutations.
- Update `docs/domain/marketplace.md` when tables or relationships change.

## Supabase Storage

The mobile account privacy boundary and limited public identity RPC are
documented in `docs/backend/mobile-account-privacy.md`.

Key files:

- `app/lib/supabase/client.ts`
- `app/lib/supabase/server.ts`
- `app/server/storage.server.ts`
- `app/server/storage.functions.ts`
- `scripts/create-storage-bucket.ts`
- `scripts/create-storage-bucket.mjs`

Rules:

- Keep storage operations in storage server modules.
- Validate file type, size, and ownership.
- Listing image changes should remain tied to listing ownership and moderation rules.
- Storage setup changes must update operations docs.

## Validation & Errors

Seller-package cancellation and listing-fee discounts use focused server modules
and assignment-bound transactional usage. The web and mobile listing-fee entry
points share checkout preparation/finalization; source-of-truth fees are never
accepted from clients. See [discount and cancellation architecture](listing-discounts.md)
for policies, RLS, payment reservations, reconciliation and migration 0038.

### Internal staff and role creation

`createAdminInternalUser`, `createRoleFn`, and `updateRoleFn` return
`{ success: true, data }` or `{ success: false, error }`. Expected validation,
duplicate identity/key, and authorization failures produce readable messages;
unexpected failures return generic messages without SQL, credentials, or
provider response bodies. Clients refresh only after success.

`admin-internal-users.server.ts` requires `users:manage`, validates bounded
email/password/department fields, and rejects missing or customer-domain roles
before creating Auth. User/profile upserts tolerate Supabase provisioning
triggers. The local writes and `internal_user_created` audit event share one
transaction. If it fails, the newly created Auth identity is deleted; a failed
cleanup returns its ID for manual support cleanup. Existing emails are never
reused, overwritten, or deleted. Passwords are neither returned nor audited.

Role creation/editing requires a super admin with `settings:manage`, matching
the Roles UI. Keys normalize before validation; duplicate creation uses the
unique key index with conflict handling. Role writes and their audit events
share a transaction. Editing locks the role row; system role domains and
domains of assigned roles cannot change. New roles start with no permissions;
select and save permissions explicitly before assigning staff.

No schema migration is required. Focused automated coverage exercises staff
validation, provisioning order, compensation, safe errors, and role input
normalization. Live Supabase provisioning and database-trigger integration
require configured development credentials and remain unverified locally.

2026-11-23 verification: 14 focused account/role checks and `pnpm typecheck`
pass. The full suite has 111 passing checks and the same three pre-existing
failures (obsolete category/package route references and the public-profile
SQL assertion). Production compilation and build TypeScript checks pass;
page-data collection requires missing local database/Supabase variables.
Lint remains unavailable because the repository does not install ESLint.

Sign-in returns a discriminated success/error result for validation and Supabase
authentication failures. The form shows the returned message and does not
refresh or navigate on failure. Network failures and provider outages show a
retry message; invalid credentials, rate limits, and unconfirmed email addresses
have separate messages. Provider internals are not returned. Unexpected local
database failures still propagate as server errors.

Sign-up also returns a success/error result so the form can show recoverable
setup failures without exposing a framework error digest. If Supabase Auth
created an account before local `users`/`profiles` provisioning failed, a retry
must authenticate with that account's password before repairing the local
records. Existing profile data is preserved during that recovery path.

### Password recovery

Password recovery uses Supabase Auth `resetPasswordForEmail` with the
application's configured SMTP provider (Brevo). Configure the production
Supabase Auth SMTP settings and allowlist
`https://www.celis.so/auth/callback` as a redirect
URL (the production recovery link uses the canonical `www` host).
Keep the Supabase Site URL set to `https://www.celis.so` as well. The request action always returns the same success response so
unknown addresses cannot be enumerated. The recovery link establishes a
short-lived Supabase recovery session via the server callback; the reset form
changes the password through `auth.updateUser`, so no browser Supabase
configuration or app-generated reset token or email address is
returned in a URL or stored in the legacy `password_resets` table. Provider
errors are logged server-side and the UI remains generic.

The cookie-based Supabase server client uses `app/lib/supabase/fetch.ts` with
`cache: no-store`. It retries one transport failure for auth GET requests and
password token exchanges, retaining the request body and headers. It does not
retry HTTP responses, canceled requests, refresh-token exchanges, or account
writes. Network logs contain only an error code and retry flag, never credentials.

Rules:

- Use Zod for user input.
- Validate route params, search params, and form data.
- Keep validation close to the Server Action or shared when reused.
- Return clear user-facing errors for recoverable marketplace actions.
- Do not leak secrets, database internals, or stack traces.
- Payment/payout errors need enough logging/audit context for support.
