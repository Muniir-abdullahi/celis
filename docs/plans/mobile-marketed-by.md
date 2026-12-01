# Mobile Marketed By implementation plan

Status: Registration and representative screens implemented; device/release acceptance pending
Date: 2026-11-28
Updated: 2026-12-01

Progress and the API contract are recorded in
[Mobile representative API](../backend/mobile-marketing-api.md). The endpoint and
mobile marketing adapter remain read-only. The separate registration write API
and completion screen are implemented; see [registration contract](../backend/mobile-registration.md).
Representative navigation, dashboard and customer/commission/history screens are implemented.
Statement/payout screens and owned inbox routing are implemented.
Physical-device, deployed reconciliation and release acceptance remain pending.

## Objective and scope

Extend the Celis mobile app with customer acquisition attribution and a
representative dashboard. Reuse the web backend for commission accounting,
statement balances and payout history. Financial preparation, approval, payout
reservation and confirmed-payment recording remain on the web.

Repositories:

- Web/API: `C:/Users/muniir.THECHAIN/Documents/celis`
- Mobile: `C:/Users/muniir.THECHAIN/Documents/celis-mobile`

Existing backend references:

- [Representative attribution](../backend/marketed-by.md)
- [Commission accounting](../backend/marketing-commissions.md)
- [Monthly settlements](../backend/marketing-settlements.md)

The web implementation is committed. Production migration, deployment and
end-to-end acceptance must be confirmed before relying on these features in a
mobile release. Completing this plan does not authorize a store submission.

## Phase 1 Inspect mobile flows and define the API contract

- [x] Read the mobile repository guide and inspect current signup, OTP,
  Google/Apple sign-in, profile setup, staff routing, API authentication,
  pagination and notification behavior.
- [x] Identify the verified registration point for each supported signup method.
- [x] Confirm which signup methods will support attribution in the first release.
- [x] Define representative eligibility from the authenticated staff account and
  linked representative profile; do not rely on a client-selected role.
- [x] Define endpoint request/response shapes, safe projections, pagination,
  filters, errors and money/date serialization before implementing screens.
- [x] Define dashboard metrics with explicit periods and cohort semantics.
  Payment-cohort commission totals and monthly settlement totals must stay
  distinguishable. Do not calculate payable balances on the device.

Deliverable: a documented API contract and a screen/navigation map based on the
existing mobile patterns. Endpoint paths remain proposals until this inspection.

## Phase 2 Add secure mobile API access

- [x] Reuse the existing mobile bearer-token verification pattern for Next.js
  Route Handlers; verify tokens server-side rather than trusting decoded claims.
- [x] Add bounded representative-code validation returning only code and public
  display name. Apply suitable abuse controls without exposing staff details.
- [x] Add a verified-registration attribution flow through the trusted backend.
  Code validation alone must not grant permission to claim an account.
- [x] Persist the original registration intent so OTP retries and interrupted
  profile setup cannot replace it or claim an existing organic account.
- [x] Add server-paginated own-customer and own-commission reads with only the
  fields needed by the representative screens.
- [x] Add own-statement, statement-detail and confirmed-payout history reads.
- [x] Enforce ownership from the verified identity on every list and detail
  request; reject attempts to access another representative's records.
- [x] Keep marketing tables inaccessible through direct mobile Supabase queries.
  Never ship a service-role key, database URL or provider secret in the app.

Deliverable: documented and tested mobile endpoints using the existing server
rules. Do not introduce a second commission calculator or settlement ledger.

## Phase 3 Add customer registration attribution

- [x] Add an optional Marketed by field using existing mobile form components.
- [x] Validate the entered code and display the representative name for review.
- [x] Reject invalid/inactive codes on final submission as well as during lookup.
- [x] Support organic registration when no code is supplied.
- [x] Preserve intent across OTP verification, resends, navigation and retries.
- [x] Preserve existing attribution; only authorized web administrators may make
  reasoned, audited corrections.
- [x] Preserve working WhatsApp OTP and supported social sign-in flows. Add
  attribution only at the verified registration stage agreed in phase 1.

Acceptance: a valid new registration is attributed once; organic/existing users
cannot later claim themselves through signup. A changed code during retry does
not silently reassign the account.

## Phase 4 Build the representative dashboard

- [x] Add representative navigation without exposing administrative controls or
  disrupting buyer/seller navigation.
- [x] Show representative code, attributed-customer metrics and the minimal
  permitted customer list.
- [ ] Show earnings, reversals, prepared statements, approved unpaid amounts,
  payouts in progress and confirmed payouts using authoritative server values.
- [ ] Label net commission before payouts separately from amounts still payable.
- [x] Add date filters and pagination with the API's documented period semantics.
- [x] Add loading, empty, error, offline and retry states.
- [x] Handle unlinked staff accounts and inactive representatives. Inactive
  representatives retain permitted history but stop qualifying for new earnings.

Acceptance: dashboard figures reconcile with the web backend and a representative
can view only their own performance and financial history.

## Phase 5 Add statements and notifications

- [x] Add monthly statement list and paginated event details.
- [x] Show month, revision, status, original events, adjustments, net amount and
  confirmed payout evidence. Preserve superseded revisions in history.
- [x] Display prepared, approved, processing, paid and superseded states clearly.
  Processing must never appear as paid.
- [x] Explain that unpaid and negative balances carry forward; preserve the
  backend's Africa/Mogadishu calendar and statement as-of timestamps.
- [x] Surface existing statement-ready and payout-recorded in-app notifications.
- [x] Open the corresponding authorized mobile statement from a notification.
  Map web notification links to mobile destinations safely and recheck ownership.
- [x] Treat push delivery as separate scope: the current settlement workflow
  creates in-app notifications, not automatic push messages.

Acceptance: statement and payout history match the web records, and notification
navigation never bypasses authentication or ownership checks.

## Phase 6 Verify and prepare releases

- [ ] Test valid, invalid, inactive and organic attribution.
- [ ] Test interrupted registration, OTP resends, replayed requests, expired
  sessions and attempts to reassign existing accounts.
- [ ] Test cross-representative list/detail access and unlinked accounts.
- [ ] Verify the $1 fee at 15% yields $0.15 only after payment and approval;
  verify refunds, carried debt, statement revisions and payout states against
  server fixtures rather than calculating independent device balances.
- [ ] Test pagination, stale responses, offline errors, notification navigation
  and sign-out/account-switch cache cleanup.
- [ ] Run mobile typecheck, relevant tests and Expo Doctor. Run required web
  checks for API edits; document any unrelated existing failures separately.
- [ ] Update both repositories' relevant docs and changelogs.
- [ ] Commit by purpose: API/auth boundaries, registration attribution,
  representative dashboard, then statements/notifications.
- [ ] Build Android and iOS previews and verify on physical devices.
- [ ] After device acceptance, prepare release builds and obtain the intended
  store/test-track instruction before uploading or submitting them.

## Completion criteria

The mobile implementation is ready when verified new registrations can retain
their original attribution, representatives can view only their own customers,
earnings and statements, and financial values reconcile with the backend.
Documentation and automated checks must accompany the work; preview builds and
device acceptance are distinct from production deployment and store approval.
