# Seller numbers

External sellers retain their unique eight-digit `profiles.seller_number`.
It is separate from the account UUID, internal staff ID and representative code.
Mobile previously promoted `users.role` directly and did not call the web
seller-number allocator, leaving some WhatsApp and social accounts without one.

Apply **0046_seller_number_assignment** before deploying this update. It repairs
existing external sellers whose profile number is null, preserves existing
numbers, and assigns missing numbers on profile creation/update or seller role
activation. Buyers, internal staff and super admins are excluded. No provider
distinction or auth/session change is made; existing profiles must exist.

The SQL-only migration uses a non-cycling eight-digit Postgres sequence and
triggers because mobile, web, administrative and provisioning writes have
different entry points. The existing unique index remains authoritative;
automatic concurrent allocations consume distinct sequence values and skip
already stored legacy numbers. Sequence exhaustion fails rather than reusing IDs.
Trigger functions use a fixed empty search path, qualified references, and no
PUBLIC execution grant. The snapshot has no table changes because these are
SQL-managed sequence/trigger objects. Run the migration through the usual
Drizzle migration process; do not run a data repair from route rendering.

`tests/integration/seller-numbers.integration.ts` uses only a marked disposable
Postgres fixture, covering backfill, legacy preservation, buyer/staff exclusion,
new profile creation, activation, renaming and concurrent upgrades.
