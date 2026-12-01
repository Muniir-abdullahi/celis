# Verified mobile registration attribution

Implemented 2026-11-29. Apply migration **0045_mobile_registration_guard** before
deploying the endpoint, then release the mobile screen. Migrations 0041–0044
remain prerequisites. This task does not apply migrations to the live database.

## Authority and eligibility

`/api/mobile/registration` verifies the bearer token with Supabase Auth getUser.
The customer ID, Auth creation date, confirmed phone/email and trusted web signup
source come from that verified response. User metadata and client account-age or
new-user flags never establish eligibility. Customer role/internal flags come
from the application database. Existing attribution always wins, including
organic registration and subsequent authorized web corrections.

Migration 0045 records the rollout time and creates a private marker only on
future public.users inserts with a customer role. There is **no backfill**. A
new application row for an older Auth account cannot grant eligibility: both
creation times must be at or after rollout. Completion expires 24 hours after
the earlier Auth/marker creation time. Trusted web-marketing-v1 accounts use
the existing web signup capture; creating a marker does not create attribution
or interfere with that capture. Adding a phone to an old account cannot reopen
registration. Accounts provisioned before rollout remain ineligible.

The migration uses raw SQL for marker/immutability triggers, rollout seeding and
privilege revocation, which Drizzle table declarations cannot express. RLS and
revoked anon/authenticated grants prevent direct mobile access to both tables.
Marker identity/birth, monotonic attempts and completed timestamps are protected.

## HTTP contract

All responses are private/no-store; errors contain safe code/message fields.
GET returns `{ data: ... }` with one of:

- `{ state: "pending", expiresAt: ISO-date }`
- `{ state: "completed", representative: { code, name } | null }`
- `{ state: "expired" }` or `{ state: "not_eligible" }`

POST accepts application/json, at most 1024 streamed bytes, no query parameters
or customer selectors, with strict Zod schemas:

- `{ action: "check", representativeCode: "REP-ABCDEF123456" }` returns only
  `{ data: { code, name } }`, or the completed result if a concurrent request won.
- `{ action: "complete", representativeCode: "" | valid-code, confirmed: true }`
  returns the completed result. Empty code means organic registration.

Codes are trimmed/uppercased and accept REP- plus six hexadecimal characters for
new codes, or twelve for unchanged legacy codes. Mobile updates must ship before
issuing short codes to users on older binaries.
Each lookup or coded completion consumes one of twenty persisted attempts per
eligible account, including invalid/inactive codes. Expected errors return from
the transaction so the counter commits. At the limit, organic completion remains
available. Codes are checked again under a representative lock during completion.
Only active representatives linked to internal staff qualify.

Completion locks customer, marker and representative in that order and atomically
records attribution, completion time and an audit event. Parallel/replayed requests
return the original current association; another supplied code cannot replace it.
Audit failure rolls back the entire write. Corrections retain the existing
authorized, reasoned web workflow. No commission/payment behavior changes.

Errors: 401 invalid/missing session; 400 INVALID_REQUEST or INVALID_CODE;
403 REGISTRATION_CLOSED; 429 RATE_LIMITED; 500 UNAVAILABLE. Missing migration
fails closed with a sanitized server error.

## Mobile screen and retries

Phone verification and social sign-in with a verified phone enter
`/(auth)/complete-registration`; missing-phone accounts still enter add-phone
first. Server state bypasses the optional step for existing/noneligible accounts.
New customers tap Continue to check a code and confirm the public name in one
dialog, or explicitly tap Skip to finalize organic registration. Existing
WhatsApp delivery and verification stay
with the established Supabase flow.

The device stores only code/confirmation in AsyncStorage under the user UUID.
It persists the confirmed choice before sending and locks editing on ambiguous
timeouts/errors; retry submits that same choice. A definitive INVALID_CODE or
RATE_LIMITED response unlocks editing, preserving the organic option at the code
limit. Completed/closed eligibility state clears the draft. Every call
checks both the expected account before sending and current account after receiving;
responses after sign-out/account switch/cancellation are discarded. No OTP, phone,
token or provider secret is stored in this draft. Draft selection begins after
verification, so OTP resends cannot replace an acquisition choice.

Loading errors allow retry or browsing without finalizing organic attribution.
An older backend's 404 bypasses the screen for compatibility, so deploy backend
and migration first. Re-entering sign-in checks pending state again; there is no
mandatory global navigation gate after restarting directly into buyer tabs.

## Verification

Focused HTTP/eligibility tests cover verified metadata, strict bounded input,
forged customer selectors and sanitized errors. Disposable Postgres tests apply
the shipped migration and exercise concurrent completion, organic/replay/correction
preservation, old/missing/expired/unverified/web accounts, attempt limits,
inactive representatives, web capture compatibility, grants/immutability and audit
rollback. Mobile tests cover authenticated requests, account switches, persisted
retry intent, safe errors, cancellation, malformed success states and auth routing.

Live migrations, deployed bearer-token acceptance, phone/social flows on physical
Android/iOS devices, screen layout and a rebuilt app remain acceptance gates.
Representative dashboard, statement screens and notification navigation are next.

Local checks: six HTTP/eligibility tests, twenty Postgres cases (including twelve
existing commission cases), and twenty-nine mobile adapter/auth tests pass. Both
TypeScript checks, web production build and Drizzle migration check pass. Web
lint could not run because the checkout has no ESLint executable. The task-owned
Postgres fixture is removed after verification. Native builds and Expo Doctor
remain part of the later mobile release gate; this slice adds no native dependency.
