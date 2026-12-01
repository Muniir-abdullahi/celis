# Frontend UI

This guide covers the Next.js App Router, listing UI, admin UI, forms, dialogs,
tables, and the design-system pointer.

## Next.js Migration Status

- Vercel and local `dev`/`build`/`start` commands use Next.js 16 App Router.
- The build script applies a guarded patch to Next.js 16.4.6 so its synthetic
  `/_global-error` route is not scheduled for static prerendering. This works
  around the framework's null `useContext` crash on Vercel. Remove the patch
  after upgrading to a Next.js release that fixes that route.
- The root layout is request-rendered to avoid a separate Next.js prerender
  failure in its client providers. Unmatched URLs use a standalone
  `app/global-not-found.tsx` page that bypasses those providers.
- `app/layout.tsx` owns the document shell and global stylesheet.
- Define document metadata and viewport settings through Next.js exports in
  `app/layout.tsx`. Keep font loading in the global stylesheet; do not render a
  manual `<head>` in the root layout.
- All marketplace screens and the mobile payment endpoint use native App Router
  pages and Route Handlers. There is no catch-all compatibility router.
- Next public Supabase settings use `NEXT_PUBLIC_SUPABASE_URL` and
  `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Keep service-role and provider secrets
  server-only.

## Routing & Pages

Settings includes a lazy-loaded WhatsApp tab for editing the sign-in message,
with the required `{{otp}}` placeholder, example preview, reload/default controls
and confirmed save. Server-side `settings:manage` and an atomic audit apply.

The staff sidebar groups permitted marketing pages into one Marketing entry,
active throughout the marketing workspace. Section links appear inside that
workspace and use the longest matching path boundary, including detail pages.
The entry opens Representatives when permitted, otherwise an allowed marketing
page; it never redirects finance or representative-only staff to a forbidden
landing page. Ordinary package/listing details retain their parent highlight.
Desktop and mobile web navigation use the same grouped links and aria-current.
My commissions and My statements sections require marketing:own plus a linked
representative profile, including inactive profiles for historical access.
An all-permission administrator without that profile does not see the own menus.
These visibility rules do not replace server permission/ownership checks.
The representative page uses shorter introductory copy; existing paginated
tables, correction reasons and action confirmation dialogs are retained.

`/admin/marketing` manages staff-linked representative profiles and customer
attribution using shared tables, dialogs, confirmation and pagination. The web
signup form supports optional representative-code validation. See
[Marketed By](../backend/marketed-by.md) for permissions, rollout and phase scope.
`/admin/marketing/commissions` and `/admin/marketing/my-commissions` reuse the
same report/table/history UI with separate server scopes. The admin version adds
confirmed rate/refund dialogs; the representative version can only read its own
data. Date filters are UTC payment cohorts; CSV export contains the displayed
page. See [sales commissions](../backend/marketing-commissions.md).
`/admin/marketing/settlements` and `/admin/marketing/my-settlements` add shared
statement tables and paginated detail dialogs. Staff confirm preparation,
independent approval, payout start and confirmed transfer recording. Uncompleted
payout cancellation requires a no-transfer confirmation and reason. Representative
views are read-only and ownership-scoped. See [monthly settlements](../backend/marketing-settlements.md).

The staff shell shows signed-in identity in its expanded sidebar and a dropdown
on mobile/collapsed views. Internal users can be given a full name and managed
department; see [Staff identity](../backend/staff-identity.md).

On `/admin/users`, the internal-user form lives in
`app/components/admin/create-internal-user-dialog.tsx`. It lists current
internal roles, disables creation when none exist, bounds inputs, confirms the
email/role before provisioning, prevents dismissal while saving, and displays
returned action errors inline. No role key is hard-coded as the default.

On `/admin/roles`, super admins confirm role creation/editing and permission
saves. Failed role saves retain the form; a newly created role is selected so
its permissions can be configured. Duplicate and invalid keys display inline
errors. New roles have no permissions until explicitly configured.

### Roles workspace

The workspace follows Diiwaan's module grouping using Celis tokens and Radix
controls. The searchable role list separates internal staff from customers;
selected-role actions replace the old row of role/edit/delete buttons.
Permission groups expose counts and search. Technical keys remain searchable
without being displayed as form copy. The sticky bar reports unsaved changes,
loading, errors and save results.

`app/admin/roles/use-role-permissions.ts` separates drafts from baselines,
ignores stale requests, clears stale data after load errors and preserves edits
after save errors. Read-only/loading states disable edits. Switching roles asks
before discarding edits; browser close/reload warns while dirty. This does not
intercept every client-side navigation link. Server permission policy is unchanged.

Verification: Production build, TypeScript and four focused roles tests pass.
Authenticated visual QA remains pending because local Chrome was signed out.

### Admin loading states

Every admin page now has an App Router `loading.tsx` boundary. The shell remains
around page transitions after its authorization loader has resolved. Loading
UI uses `admin-page-skeleton.tsx` and `roles-skeleton.tsx`: dashboard cards/charts,
tables, detail/settings forms, and the roles workspace match their broad content
shapes. Role permission changes use the same grouped-permission skeleton;
AdminTable's loading prop and category dialogs also render structured skeletons.
Existing lazy settings and payment-gateway skeletons remain in use. All skeletons
respect reduced motion; loading regions expose accessible busy/status labels.

Verification: Production build, TypeScript and the rendered loading-state test pass.

Key files:

- `app/layout.tsx`
- `app/api/**/route.ts`
- `app/page.tsx` and route-specific `page.tsx` files
- `app/components/layout/site-footer.tsx` (shared footer and Celis contact details)

Rules:

- Keep route files as route shells plus page composition.
- Move large sections into components.
- Move data queries/mutations into server modules.
- Lazy-load secondary panels and expensive route data.

## Listings UI

Key files:

- `app/components/listings/listing-card.tsx`
- `app/components/listings/listing-grid.tsx`
- `app/components/listings/listing-wizard.tsx`
- `app/components/listings/metadata-field-input.tsx` (renders every category-detail field type)
- Listing wizard edit mode: pass `editListing` (from `getSellerListingForEdit`);
  category pickers are disabled, live listings show a "back to review" notice,
  and the final button becomes "Save changes" (drafts keep the publish flow).
- `app/components/listings/search-filters.tsx`
- `app/components/listings/payment-modal.tsx`
- `app/components/listings/image-uploader.tsx`
- `app/components/listings/image-gallery.tsx`

Rules:

- Listing cards should show clear price, title, image, location, and seller context.
- Search filters should map to server-side query parameters.
- Listing wizard sections should be split if the file grows.
- Category details: required fields are checked when leaving the Details step
  and on publish (the wizard jumps back to the step with the error). The review
  step and listing detail page hide empty optional fields and show option
  labels, not stored codes. Number fields display normalized values ("012" → "12").
- Payment modal changes are high-risk and require docs/changelog updates.

## Admin UI

`/admin/discount-packages` manages listing-fee discounts from the admin navigation
and Settings → Listing pricing tiers. It provides paginated definitions and
assignments, server search/status filtering, a configured-tier calculator,
seller search with batch selection, confirmed edits/activation/replacement,
cancellation reasons/history and a route skeleton. Existing assignments retain
their snapshots when definitions change. The package detail sellers table also
has a seller-specific cancellation action, reason and acknowledgement dialog.

The listing wizard previews seller discounts; checkout revalidates them. If
the fee changes before payment, the modal displays the updated amount and
requires another confirmation. A zero-fee checkout hides wallet controls and
submits for review without payment. Refer to `../backend/listing-discounts.md`.

- Admin listing detail (`app/admin/listings/[id]`) includes an "Activity log"
  card (`listing-activity.tsx`) reusing `AdminTable` and `Pagination`.


Key files:

- `app/admin/**`
- `app/components/admin/admin-table.tsx`
- `app/components/admin/confirm-dialog.tsx`
- `app/components/admin/status-badge.tsx`
- `app/components/admin/admin-shell.tsx`
- `app/components/admin/admin-chart.tsx`

Rules:

- Reuse admin table, status badge, confirmation dialog, and page header components.
- Admin tables must use server-side pagination/filtering for real data.
- Destructive, moderation, RBAC, package, payment, payout, and status actions require confirmation.
- Admin charts should load scoped data and avoid unbounded aggregates.
- Admin settings are split into Fees, WaafiPay gateway, Features & payments,
  Listing pricing tiers, and Audit log tabs. A tab requests its protected server
  data only when selected; hidden settings panels are not loaded by the route.
- The WaafiPay settings tab uses a form-shaped loading skeleton and closes its
  confirmation dialog only after the protected save succeeds. Fees can be saved
  individually or with the tab-level save action.

## Forms, Dialogs & Tables

Rules:

- Use existing UI primitives.
- Validate user input with Zod on the server.
- Keep long forms split into sections.
- Dialogs must name the record and consequence.
- Use `app/components/admin/confirm-dialog.tsx` or an equivalent shared confirmation pattern for high-risk actions.
- Server-side pagination/filtering is required for large datasets.
- Empty states, pagination, status badges, and row actions should be reusable.

## Design System

The full design source is `celis-design-system.md`.

Rules:

- Read `celis-design-system.md` before UI changes.
- Reuse established tokens, components, motion, and layout rules.
- Do not introduce another design language.
- Keep admin UI dense and listing UI marketplace-friendly.
- Admin category management uses a master-detail hierarchy: root categories load
  first in an expandable tree, subcategories load on expansion, and listing
  Conditions/Fields are configured from subcategory rows. Each row also carries
  an activate/deactivate switch and up/down reorder controls; deactivating a
  category that still has listings or children first asks for confirmation.
  Related actions only re-run the loader, so the expanded selection is kept.
- Admin package management (`/admin/packages`) gates create/edit/archive/delete
  on `settings:manage`. The Active switch is driven by freshly loaded data (not
  a stale dialog snapshot); turning it off, plus Archive and Delete, open a
  confirm dialog that names the package. Delete is blocked server-side for
  packages referenced by any subscription — archive instead.

## Approved logo assets

`app/components/branding/celis-logo.tsx` renders `logo-assets/LOGO PNG 1.png`,
published as `public/branding/celis-logo.png`. Headers, auth screens, admin
navigation, and the footer share this component, so replacing this asset updates
the logo throughout the app. Full logos render at 1.5 times the requested size in
height to keep the supplied stacked artwork readable in headers and auth screens. Root metadata
uses the supplied favicon and application icon for browser and Apple icons.
These approved assets supersede the procedural logo in the original design
specification. Logo changes are verified by typecheck and production build;
visual sizing should also be checked in the browser.

## Customer account creation

Admin → Users → Customers → Create customer provisions buyers or sellers through the permission-checked admin-customers Server Action. The dialog supports individual/shop profiles and a server-controlled Google Play reviewer setting. See ../operations/google-play-reviewers.md for setup and mobile sign-in instructions.


## Account deletion information

The public /delete-account route reads public/delete-account/index.html on the
server and renders its English and Somali content through LegalDocument, matching
Privacy and Terms with shared navigation, theme tokens, and language controls.
The generated HTML remains the content source; do not hand-edit it. Shared legal
prose styles preserve ordered steps, bullet lists, and the irreversible-deletion
warning. The shared footer Account column links to this page for signed-in and
signed-out visitors. This is an information page, not a web deletion action.
