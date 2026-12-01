# Celis Documentation

This documentation helps AI agents and developers work on Celis without scanning the whole repository.

Source of truth is code. Product source is `somalia-p2p-marketplace-prd.md`; design source is `celis-design-system.md`. When docs and code disagree, fix the docs or the code deliberately.

## Start Here

| File                               | Purpose                                                                                      |
| :--------------------------------- | :------------------------------------------------------------------------------------------- |
| `../AGENTS.md`                     | Root AI guide, rules, hot paths                                                              |
| `../CONTEXT.md`                    | Compact domain glossary                                                                      |
| `../PRODUCT.md`                    | Product summary and PRD pointer                                                              |
| `../DESIGN.md`                     | Design summary and design-system pointer                                                     |
| `domain/marketplace.md`            | Marketplace terms, listings, orders, payments, packages, moderation, RBAC, audit             |
| `backend/architecture.md`          | Server functions, Drizzle/Postgres, Supabase storage, validation, errors                     |
| `backend/staff-identity.md`        | Staff IDs, names, departments, identity display and migration                                |
| `backend/seller-numbers.md`        | Stable seller numbers, mobile activation and migration 0046 backfill                        |
| `backend/marketed-by.md`           | Representative codes, web signup attribution, audited corrections and phased rollout         |
| `backend/marketing-commissions.md` | Sales commission accounting, refunds, own reporting and migrations 0042–0043                 |
| `backend/marketing-settlements.md` | Monthly statements, independent approval, payout reservation/confirmation and migration 0044 |
| `backend/mobile-marketing-api.md`  | Mobile bearer-authenticated own-data API, client contract and verified-signup dependencies   |
| `backend/mobile-registration.md`   | One-time verified mobile attribution, migration 0045, confirmation and retry contract        |
| `backend/whatsapp-otp.md`          | Signed Supabase hook, encrypted delivery queue, WAHA and Edge Function cutover               |
| `backend/waafi-payments.md`        | Encrypted WaafiPay configuration and server-side purchase boundary                           |
| `backend/listing-discounts.md`     | Seller cancellation, discount assignments, checkout reservations and rollout                 |
| `frontend/ui.md`                   | Routing, listing UI, admin UI, forms, dialogs, tables, design-system pointer                 |
| `operations/runbook.md`            | Local commands, migrations, seeding, storage, listing expiry cron                            |
| `operations/nextjs-vercel.md`      | Next.js migration status, Vercel settings, and required environment variables                |
| `plans/documentation-hardening.md` | Forward-looking documentation and refactor plan                                              |
| `plans/mobile-marketed-by.md`      | Mobile attribution, representative dashboard, API access and release plan                    |
