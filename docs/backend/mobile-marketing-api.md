# Mobile representative API contract

Status: own-read foundation implemented. Separate verified registration attribution
is implemented in [mobile registration](mobile-registration.md); representative
dashboard, customer, commission and statement screens and owned inbox links are
implemented. Device/deployed acceptance remains pending.
Date: 2026-11-29

This extends [Marketed By](marketed-by.md), [commission accounting](marketing-commissions.md)
and [settlements](marketing-settlements.md) for the mobile app. It reuses existing
trusted own-data queries and introduces no second financial ledger or calculator.
The backend work is on dev, which contains web phases one through three; main
must receive those changes before this endpoint can be deployed from main.

## Inspection findings and navigation plan

Mobile uses direct Supabase passwordless phone auth for both new and existing
numbers. startPhoneAuth calls signInWithOtp with shouldCreateUser enabled;
confirmPhoneAuth verifies the code and resolves the application profile.
verify-otp now checks the separate [registration completion](mobile-registration.md)
screen before buyer tabs. Google and Apple exchange
native credentials for Supabase sessions; adding a phone is a separate flow.
Existing auth metadata/profile mapping collapses staff roles to buyer/seller.
It must not be used to authorize representative reads.

The API profile view supplies the authenticated representative capability.
The mobile representative dashboard, paginated customer/commission lists and
commission event history use that verified capability, with uncached account-scoped
requests, response validation and cancellation on blur. Monthly statement lists,
detail and confirmed payout history are implemented. Statement-ready and payout-recorded
notifications map metadata.settlementId to fixed authorized mobile routes, never raw
web URLs; invalid IDs fall back to My statements. Buyer/seller navigation is preserved.

## HTTP boundary

GET /api/mobile/marketing requires Authorization: Bearer followed by the current
Supabase access token. Supabase auth.getUser verifies the token on the server.
The application users/roles tables determine internal eligibility; JWT decoding,
user_metadata, client-selected roles and supplied owner IDs are not trusted.
Financial/customer reads also require a representative profile linked to that
verified internal account. Inactive representatives retain permitted history.

Successful responses have the envelope { data: ... }. Dates serialize as ISO
strings, amounts are exact integer USD cents and rates are integer basis points.
Results use fixed 25-row pages, bounded page numbers and stable ordering. Dates
and query keys are validated; duplicate/unknown keys are rejected. There are no
representativeId, userId, ownerId, code, limit or write-operation parameters.
Responses are private/no-store and vary by Authorization. CORS allows GET and
OPTIONS, with bearer authentication rather than credential cookies. No marketing
table client policies are added and mobile must not query those tables directly.

| view | Parameters | Data |
| --- | --- | --- |
| profile | view only | isRepresentative false, or code/active flag and current customer counts |
| customers | page (default 1) | rows, page, total, totalPages |
| commissions | page, optional from/to YYYY-MM-DD | rows, pagination, effective dates, earnedCents, reversedCents, periodBasis |
| commission-history | paymentId UUID, page | owned event rows, page, totalPages |
| statements | page, optional month YYYY-MM, status (default all) | safe statement rows, pagination, preparedCents, approvedUnpaidCents, paidCents, periodBasis |
| statement-details | id UUID, page | owned statement snapshot, event rows, confirmed payout evidence, page, totalPages |

Statement status filters are open, all, prepared, approved, processing, paid and
superseded. Processing never means paid. Each detail lookup rechecks ownership,
even when its UUID originated in an earlier authorized list.

Profile counts describe current attribution. Paying customers have at least one
positive, completed USD listing-fee payment with a listing ID. This is lifetime
customer activity, not a registration-cohort conversion metric or a claim that
all that customer's past fees earned commission for the current representative.
Customers expose only UUID, displayName, attributedAt (last attribution update)
and paying flag. Rows order by original attribution-record creation and UUID.
Email, phone, business address and staff data are not returned.

Commission periods use payment_snapshot_utc: default current UTC month through
today. Supply both dates to select a historical interval. Invalid/reversed
intervals return 400, including an end date before the default month's start.
Totals show earnings/reversals before payouts. Statement totals instead use
statement_month_africa_mogadishu and apply to the selected statement filters.
Do not subtract these different cohort totals to invent a device-side balance.

Statement list/detail projections omit preparer/approver/owner IDs and permission
flags. Confirmed payout reference/method/time remain available to its owner.
Read calls create no audit events, assignments, notifications or financial writes.

Errors return { code, message }: 400 INVALID_REQUEST, 401 UNAUTHENTICATED,
403 FORBIDDEN, or 500 UNAVAILABLE. Errors never return SQL, tokens or provider
response bodies. Temporary authentication-service failures are unavailable
responses, rather than assertions that the user's credentials are invalid.

## Mobile client foundation

lib/marketing-api.ts provides the pure typed, read-only adapter; lib/marketing.ts
binds it to the current Supabase session and EXPO_PUBLIC_CELIS_API_URL. The adapter
does not cache data, sends no target identity, supports cancellation/20-second
timeouts and discards in-flight responses after sign-out/account switching.
It distinguishes an undeployed endpoint (404) and sanitizes error messages.
Response-envelope checks do not replace server authorization or device acceptance.
The profile, customer, commission and event-history views are connected to mobile
screens. Profile navigation uses the verified capability; direct links recheck it.

## Verified registration completion

Do not implement a generic authenticated set-my-representative endpoint. The
current unified OTP flow can create an Auth account before verification, and
checking a recent last_sign_in_at or client-side is-new flag cannot distinguish
an existing organic account from a legitimate new registration.

The separate registration endpoint uses a server-owned, one-time eligibility
record created during trusted provisioning after rollout. Combine that marker
with verified Auth identity/birth time, a bounded completion window and existing
attribution checks. A verified new user can confirm code or organic once; retries
return the original result and cannot change it. Existing accounts, expired
windows and web-finalized accounts remain unclaimable. Admin corrections continue
through the existing audited web action. The web signup's app_metadata path must
keep working and must not be short-circuited by a new provisioning marker.

Migration 0045 and its protocol are implemented with automated coverage. The
mobile entry point is after identity verification, shared by phone and supported
social signup, before registration completion. Adding a phone to an existing
social account is not a new acquisition. Do not put representative decisions in
user-editable Auth metadata or accept an arbitrary customer UUID. Code validation
returns only display name/code with bounded abuse protection. These guard
requirements are now implemented by the separate registration endpoint and
migration 0045; this marketing endpoint remains read-only.

## Verification and rollout

The API and client use the existing public API URL and Supabase session. No
additional secrets or schema migration are introduced by this read-only slice.
The deployed backend still needs web migrations 0041–0044 and the completed dev
code. No production database, Auth user, OTP delivery, payout or store release is
modified by this task.

Verification: eight HTTP-boundary tests and seven adapter tests pass. The mobile
and web TypeScript checks and web production build pass. Disposable Postgres
tests cover capability derivation, minimal projections, date serialization,
cross-representative records, inactive access and read-only behavior. The runner
passes 17 cases, including the twelve existing ledger integration cases. The
task-created database container was stopped and removed after testing. Live bearer-session
acceptance and mobile screen/device verification remain pending.

Run the marked localhost fixture with CELIS_TEST_DATABASE_URL and
node --import tsx --test tests/integration/mobile-marketing.integration.ts.
It inherits the safety checks/reset behavior of the existing marketing fixture.
