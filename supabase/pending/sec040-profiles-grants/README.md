# SEC-040 profiles grants (HapiEats TV, project hjvmpltmhxpvrewncnev): PENDING, not applied

Files: `up.sql`, `down.sql` (exact rollback of the live ACL read 2026-11-28: anon/authenticated = `arwdxtm`, no column ACLs).
Apply order: see **GO-LIVE RUNBOOK** at the bottom (STEP 0 -> preview -> walk -> promote -> up.sql -> probes; rollback per step).

## Live facts (read-only, 2026-11-28 ~19:20 ET)
- `has_column_privilege(anon|authenticated,'public.profiles','role','UPDATE')` = true; table INSERT/UPDATE/DELETE/SELECT = true for both.
- RLS on; policies: SELECT using(true); UPDATE own row; moderators_suspend_profiles. No INSERT/DELETE policy (RLS already denies them; the revoke is defense in depth).
- Trigger `profiles_guard_privileged` (live, not in repo migrations) already blocks authenticated writes to role, suspended_at, suspension_reason, is_verified_chef, stripe_account_id, stripe_connect_id, platform_subscription_*, follower_count. It does NOT cover stripe_customer_id, email, is_creator: up.sql closes those by column grant.
- Dependents (policy / non-definer fn / view reading the dropped columns): 0 rows. Only function writing profiles: sync_follower_count (SECURITY DEFINER).

## Client call sites that must change BEFORE up.sql (DONE on branch sec/040-phase-b-billing-rpc; list kept as the walk checklist) (session client reads/writes of columns authenticated loses)
Switch to `supabase.rpc('get_my_billing')` / `supabase.rpc('set_my_stripe_customer_id', {p_customer_id})`, or `createServiceClient()` after `auth.getUser()`:
- read stripe_customer_id + write (update own): api/classes/[classId]/enroll/checkout:71,82; api/academy/pro/subscribe:43,54; api/academy/programs/[programId]/enroll:67,78; api/academy/courses/[courseId]/enroll:159,170; api/courses/enroll:109,120; api/flavor/purchase:60,71; api/tokens/purchase:76,87; api/credits/checkout:116,127,237,248; api/stripe/checkout:55,68. (api/credits/repay already writes via service client; its read at :65 uses the session client.)
- read stripe_connect_id: (creator)/dashboard/monetize/page.tsx:20; api/stripe/connect/portal:17; api/stripe/connect/status:12; api/stripe/connect/onboard:20 (and its write :41 is ALREADY blocked by profiles_guard_privileged for the session role: use service client).
- read platform_subscription_status: (creator)/studio/go-live/page.tsx:22; api/livestreams/create:18; mobile/providers/AuthProvider.tsx:34.
- MOBILE (decided by Marlowe 11-28, final): `platform_subscription_status` is KEPT in BOTH the anon and authenticated SELECT lists (up.sql:18,21): installed builds embed it on other creators in signed-out feeds, and mobile has no OTA channel (no expo-updates). It is today's exposure of a Pro flag only. PHASE 2: drop it from both grants once the new mobile build (embeds removed, AuthProvider via get_my_billing) is widely installed. Original note: mobile/app/(tabs)/home.tsx:19, live.tsx:18, watch/[id].tsx:31, live-room/[id].tsx:42 embed `creator:creator_id(... platform_subscription_status)` for OTHER users (never displayed). Installed mobile builds would get 42501 on those feeds. Either ship a mobile build that drops the field first, or keep `platform_subscription_status` in the authenticated SELECT list (low sensitivity: a Pro flag) and treat the rest as the fix.

## Probes after apply (anon key, signed out; expect 42501 on every row)
`/rest/v1/profiles?select=email`, `?select=stripe_customer_id`, `?select=stripe_connect_id`, `?select=suspended_at`, `?select=*`; PATCH/POST/DELETE `/rest/v1/profiles`. Still 200: `?select=id,username,display_name,avatar_url,role`.
As signed-in user B: `?select=stripe_customer_id&id=eq.<A>` = 42501; `rpc/get_my_billing` returns only B's row; PATCH own `role` / `stripe_customer_id` = 42501.

## Dry run (PGlite on Rolandas-MacBook, model schema + the live guard trigger copied from the live DB, NOT the live DB): 66/66 pass at a643b03 (signed-out creator embed with platform_subscription_status = 200; email, stripe_*, suspension_* = 42501 for anon; rollback restores `anon=arwdxtm authenticated=arwdxtm` and drops both functions).

## DOCUMENTED EXCEPTION: `role` readable by anon + authenticated (Marlowe decision 11-28)
Live already exposes every column and RLS policies on other tables (stations, moderator, creator_ecosystem) read `profiles.role` as the caller, so it stays granted. Role values are not secret; writes are blocked (no column UPDATE grant + guard trigger).
PHASE 2 (own task): add `public.is_admin()` / `is_moderator()` SECURITY DEFINER helpers (search_path pinned, auth.uid() based, EXECUTE to authenticated), rewrite those policies to call them, probe with the preflight query, then `REVOKE SELECT (role)` from anon and authenticated.

## Phase 2 list
1. Drop `platform_subscription_status` from the anon AND authenticated SELECT grants (after the new mobile build is widely installed).
2. `is_admin()` / `is_moderator()` helpers, then drop `role` from both grants (see exception above).
3. Move `is_creator` writes to a service route.

## Open risks
1. `is_creator` stays self-writable (api/channels/create sets it through the session client; open channel posting). Phase 2: move to service client / definer function.
2. `role` readable: documented exception above.
3. moderators_suspend_profiles UPDATE policy cannot work for the API role (guard trigger + no column grant); admin suspend goes through service-role routes already.
4. Apply requires the live up.sql after client; mobile compatibility above.

---
# GO-LIVE RUNBOOK (exact; nothing below has been run)
Project hjvmpltmhxpvrewncnev (HapiEats TV Supabase, org Mtutt02's Org, SQL editor: https://supabase.com/dashboard/project/hjvmpltmhxpvrewncnev/sql/new). Vercel team `melivate`. Current prod deployment = ROLLBACK TARGET: `dpl_3LGqGJ5X8` (handoff 11-28; read the full id with `vercel ls --scope melivate` before step 3 and write it on the task). Branch: `sec/040-phase-b-billing-rpc` (contains up.sql, down.sql, up/down-step0, the client). Executor: Marlowe or Haaylo; Kennedy's own message approves the prod deploy + migration unless the standing god-mode/4-gate rule covers it (rules in AGENTS.md); sign-in prompts: I sign in, Kennedy taps Yes. Never print keys, tokens or JWTs; never complete a Stripe payment in the walk (money red line: stop at the hosted Checkout URL).

## 0. Gates before anything (all on the task, quoted)
- Separate PRIVACY/IDOR reader passed the Phase B diff (done 11-28 for 1732f20; re-read the rebased tip). `SECURITY:` proof line posted (AUTH pass / DATA pass / SECRETS pass / ABUSE na / PRIVACY = probe output path of step 6).
- Tests green at the tip being deployed: `tsc --noEmit`, `node --test tests/billing.test.mjs` (8/8), `next build` on Rolandas-MacBook (done at 4b448cb, re-run if the tip differs).
- Backup + written rollback: the ACL snapshot of step 1 below (saved to backups/priv-fix-1128/hapieats-profiles-acl-<time>.txt) and this runbook's rollbacks.
- No hub deploy freeze. Both sign-in test users exist: user A (creator, has a channel, ideally an active or inactive Pro flag), user B (plain viewer). Admin user for the admin smoke.

## 1. Snapshot + pre-check (read-only, SQL editor, own tab)
1. `select relacl::text from pg_class where oid='public.profiles'::regclass;` expect `{postgres=arwdDxtm/postgres,anon=arwdxtm/postgres,authenticated=arwdxtm/postgres,service_role=arwdDxtm/postgres}`. Save the line to the backup file. (down.sql restores exactly this.)
2. Run `sec040-pgproc-check.sql`: expect 0 rows (verified 0 rows at 11-28 ~20:20 ET; re-run, a row = STOP).
3. Baseline leak count (before): signed-out `curl -s "$SUPA/rest/v1/profiles?select=email&email=not.is.null&limit=1000" -H "apikey: $ANON" -H "Authorization: Bearer $ANON" | jq length` expect 27 (the number this fixes). `$SUPA`/`$ANON` = the project URL and public anon key from the site's own client bundle (public by design; not a secret). Save output path.

## 2. STEP 0 SQL (additive: two functions, no grant changes)
- Apply: paste `up-step0-functions.sql` in the SQL editor, Run.
- Verify: `select proname, prosecdef, proacl::text from pg_proc where proname in ('get_my_billing','set_my_stripe_customer_id');` expect 2 rows, prosecdef true, acl without anon (`=X` PUBLIC entry absent), authenticated has X.
- Verify as anon: `curl -s -X POST "$SUPA/rest/v1/rpc/get_my_billing" -H "apikey: $ANON" -H "Authorization: Bearer $ANON"` expect 401/403 / code 42501.
- ROLLBACK 2: paste `down-step0-functions.sql` (only after any client calling the functions is reverted; the old client does not call them, so it is safe once step 3 is rolled back).

## 3. Phase B client to a Vercel PREVIEW (never --prod)
- `cd` a clean checkout of `sec/040-phase-b-billing-rpc` (iMac does edits/git only; build on MacBook or Vercel). `vercel link --scope melivate` to the HapiEats TV project (confirm the project name with `vercel project ls --scope melivate`; the earlier SEC-040 preview was hapieats-nerpm5782-melivate.vercel.app, dpl_63s2JD7wCL4HBMhv7wFQ9jH6z8eH).
- `vercel deploy --scope melivate` (no `--prod`; prints a preview URL; record deployment id + URL on the task). Preview env must carry the same Supabase + Stripe NAMES as prod (`vercel env ls preview --scope melivate`; names only; no values printed).
- Signed-out smoke on the preview: `/`, `/watch/<id>`, `/channel/<username>`, `/browse` = 200 with profile avatars/names.
- ROLLBACK 3: nothing is live; `vercel remove <preview-url> --scope melivate` optional.

## 4. Signed-in walk on the PREVIEW as user A, then user B (DB still has the old grants, STEP 0 functions present)
Run each in a browser signed in as that user (browser desk: `scripts/gui-lock.sh acquire`, close only your own tabs; clear the session between A and B). Capture screenshots/JSON to backups/priv-fix-1128/walk-phaseb-<time>/.
User A (creator):
- Settings save: /settings (and /dashboard/settings): change display name + bio, Save, reload, values persist (UPDATE of allowed columns).
- Go-live page: /studio/go-live loads, shows the Pro upgrade wall or the studio exactly as the Pro flag says (get_my_billing path); admin user bypasses.
- Checkout start (stop at the Stripe hosted page, do NOT pay): start a token purchase (api/tokens/purchase) -> response has a `url` on checkout.stripe.com. Then SQL (read-only): A's `stripe_customer_id` is now a `cus_...` (check with `select stripe_customer_id is not null from profiles where id='<A id>'`, never print the value). Start checkout a second time: the SAME customer is reused (Stripe dashboard customer list count for A's email stays 1; also covers set-once).
- Stripe portal: /dashboard/monetize loads; "Open Stripe dashboard" (api/stripe/connect/portal) returns a login link or the clean 400 "No Stripe account connected" if A has none; Connect status (api/stripe/connect/status) answers `connected:false` or true without a 500.
User B (viewer): repeat settings save + one checkout start (api/stripe/checkout or tokens) = `url` returned; /studio/go-live shows the upgrade wall; /dashboard/monetize for a non-creator redirects or renders empty without a 500.
Admin: /admin and /admin/users list users (service client) = 200.
Pass = every step above behaves as before, no 500, no 42501 in the Vercel function logs for the preview (`vercel logs <preview-url> --scope melivate`).
FAIL anywhere = stop; fix on the branch; do not promote.

## 5. PROMOTE the client to production
- Record the id of the current prod deployment first (rollback target, `dpl_3LGqGJ5X8` or the id from `vercel ls`).
- `vercel promote <preview-url-or-id> --scope melivate`. Verify live as a user: signed out `/` 200; signed in as A: settings save + `/studio/go-live` load; Vercel prod logs clean for 5 min.
- ROLLBACK 5: `vercel promote dpl_3LGqGJ5X8 --scope melivate` (or `vercel rollback dpl_3LGqGJ5X8 --scope melivate`). If up.sql (step 6) is already applied, run ROLLBACK 6 FIRST (the old client reads stripe_customer_id with the session client and would 500 after the lock).

## 6. up.sql (the lock) via SQL editor, own tab
- Paste `up.sql` (one transaction), Run. Expect `Success. No rows returned`.
- Verify ACL: `select relacl::text from pg_class where oid='public.profiles'::regclass;` expect `{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres}` (anon/authenticated gone from the table ACL; column ACLs now carry the grants); column-level: `select grantee, privilege_type, column_name from information_schema.column_privileges where table_schema='public' and table_name='profiles' and grantee in ('anon','authenticated') and column_name in ('email','stripe_customer_id','stripe_connect_id','suspended_at','suspension_reason','stripe_account_id','platform_subscription_id');` expect 0 rows (neither role holds any privilege on those columns).
- ROLLBACK 6 (immediate, one paste): `down.sql`; then re-run the relacl query: must equal the step-1 snapshot.

## 7. Probes after the lock (signed out = public anon key; then signed in)
Anon (expect HTTP 401/403 with code 42501 and NO row data):
- `curl -s "$SUPA/rest/v1/profiles?select=email&limit=1" -H "apikey: $ANON" -H "Authorization: Bearer $ANON"` and the same for `stripe_customer_id`, `stripe_connect_id`, `suspended_at`, `suspension_reason`, `select=*`.
- 0 emails: the step-1 count query now returns an error object, not rows (`jq length` of an array = 0 / `.code=="42501"`). Save to backups/priv-fix-1128/hapieats-anon-probe-<time>.txt. This is the check-5 PRIVACY proof line.
- Writes: `curl -s -X PATCH "$SUPA/rest/v1/profiles?id=eq.<any>" -d '{"bio":"x"}' -H ...anon...` expect 401/403/42501; POST + DELETE likewise.
- Still 200 (public by design): `profiles?select=id,username,display_name,avatar_url,role,platform_subscription_status&limit=3`, `channels?select=id,name,creator:creator_id(id,username,avatar_url,platform_subscription_status)&limit=3` (the signed-out mobile feed shape), and `...creator:creator_id(email)` = 42501.
Signed in as B (token read in-page, never printed): `profiles?select=stripe_customer_id&id=eq.<A id>` = 42501; PATCH own `role` / `stripe_customer_id` / `email` = 42501; `rpc/get_my_billing` returns only B's row; settings save still works.
Post-lock smoke as A (same as step 4: settings save, go-live page, checkout start to the hosted URL, portal, monetize) and as admin (/admin, /admin/users): all behave as in step 4, Vercel logs clean (a 42501 in the logs = a missed call site: ROLLBACK 6 now, then fix).
Any FAIL = ROLLBACK 6 immediately (the lock is one paste to undo; no data is changed by up.sql or down.sql).

## 8. Close-out
- `scripts/privacy-watch.mjs`: remove HapiEats `profiles.email` from KNOWN (the watcher must now show it clean); run it once and save output. Close DL-mx0m2gv0 / the hub task with the probe file path; update knowledge/open-items.md; log in memory/YYYY-MM-DD.md.
- Phase 2 (own tasks, listed above): drop `platform_subscription_status` from both grants once the new mobile build (embeds removed, AuthProvider via get_my_billing) is widely installed; `is_admin()` helpers then drop `role`; `is_creator` write via service route; keep a store build of mobile on the queue (no OTA channel exists).

