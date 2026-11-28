# Marketed By sales attribution

This first web phase implements representative management and customer
attribution from the Operations proposal. Commission accounting, settlement,
payouts and mobile UI follow in separate phases. The approved future earnings
rule is that deactivation stops new earnings while retaining historical amounts.

## Management and permissions

/admin/marketing reuses the admin shell, server-paginated tables (25 rows),
search, status filters, dialogs, confirmation and pagination. Create an internal
staff account under Users first, then enter its email to generate a permanent
REP- code with 12 hexadecimal characters. One profile is allowed per staff
account. Codes are not editable and deactivation retains attribution.

Server permissions are marketing:read for lists, marketing:manage for profiles
and activation, and marketing:attribution for reasoned corrections. Grant read
and the appropriate mutation permission deliberately. The migration adds an
internal sales_representative role with no automatic permissions. Super admins
see the new permissions through the existing super-admin policy.

## Registration and corrections

/auth/sign-up has an optional Marketed by field. The Check action displays only
code and profile display name; it never returns staff email, UUID or customers.
Final signup always revalidates an active internal representative on the server.
Names should be suitable for public display before issuing codes.

The trusted Auth admin create API stores original representative intent in
app_metadata, never client-editable user_metadata. Every new web registration
records one customer_attributions row, with null representing organic signup.
Existing accounts without the trusted signup marker and phone/Google signups
are not claimed by this flow. Interrupted signup can be retried with the same
credentials; the original intent cannot be changed by submitting another code.
An inactive original representative during recovery requires staff assistance.

Retries and administrator corrections lock the customer row first. Assignment
also locks the representative against concurrent deactivation. Existing organic,
attributed and corrected relationships are preserved on signup retries.
Corrections require a 10–1000 character reason, an active internal representative
or an explicit organic selection, and transactional audit history containing old
and new representative IDs. Profile creation and activation are also audited.

## Data and rollout

0041_marketed_by_attribution.sql adds sales_representatives and
customer_attributions with unique identity constraints, foreign keys, query
indexes, RLS without client policies and explicit anon/authenticated revocations.
Only trusted server actions access them. Restrictive foreign keys retain history;
account deletion must follow the platform retention policy. Permission/role seed
inserts and grant revocations are maintained in migration SQL because Drizzle
does not model them. Staff email lookup is case-insensitive and parameterized.

Apply 0041 before deploying this signup flow, grant permissions and add a
representative. Verify a valid code, organic signup, invalid/inactive codes,
retry immutability and authorized attribution correction with audit history.
No production migration is applied by the implementation task.

The 10 focused attribution tests, TypeScript, production build and Drizzle
snapshot checks pass. Live Auth/DB and authenticated browser acceptance remain
rollout checks. Three unrelated pre-existing broad-suite tests fail on removed
route paths and the privacy SQL matcher; ESLint is not installed.
