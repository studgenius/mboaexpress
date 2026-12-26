# Security

No app can promise it will never be attacked. This page says what protects MboaExpress, what
was found in the review of 26 December 2026, and what must still be done before real customers.

**Found a weakness?** Write to contact.mboaexpress@gmail.com with the steps to repeat it. Please do
not test on other people's accounts and give us time to fix it before telling anyone else.

## What protects the app

| Risk | Protection | Checked by |
|---|---|---|
| Reading someone else's data | Row-level rules on every table; phone numbers and papers only for the people of the trip and the team | `tests/supabase/security_test.sql` |
| False payment | The wallet is credited only after the server asks the payment provider itself; each payment counts once | groups 12, 72 |
| Changing a price | Prices are worked out on the server from the coordinates | group 11 |
| Wrong person at the car or the door | Trip PIN, delivery codes, five attempts | handover groups |
| Stolen admin password | Two-step code for every admin rule; compulsory once test top-ups are off | group 78 |
| Script planted in a page | Only our own scripts run; the site cannot be shown inside another one | `tests/server/web-security.test.ts` |
| Bad files | Pictures and PDFs only, size limits, private folders; a checked paper cannot be swapped | group 78 |
| Lost phone | Sessions and devices can be ended; blocked devices | Security center |
| Quiet abuse | Security center: alerts, scans, a log that cannot be rewritten | groups 16, 78, 79 |
| Compromised build tool | Outside build tools at an exact version; no secret in the code | `web-security.test.ts` |

## Review of 26 December 2026

| Found | Severity | Fixed |
|---|---|---|
| Any signed-in user could rename or delete an approved driver through the view `public_driver_profiles` (ratings and approval were protected) | High | Read only |
| 34 admin rules looked at the role, not the two-step code: with an admin's password alone, complaints, papers and positions could be read | High | All use `is_admin()` |
| The accident-report message could carry a web address chosen by the caller | Medium | Only our addresses; 10 a day |
| No browser policy: the site could be framed, and a planted script would have run | Medium | CSP, HSTS, no framing |
| A driver could replace the file of a paper already checked | Medium | New copy = new file |
| No type or size limit on three file folders | Low | Limits |
| Visitors could call internal functions (security score, alert thresholds, is this account blocked) | Low | 15 functions and 3 tables stay open to visitors |
| Secrets in callback addresses compared letter by letter | Low | Constant time |
| Build tools followed a moving version | Low | Exact versions |

New tables and views are now closed to users until a migration opens them.

## The monthly attack test

`security-robot` (Edge Function, `_shared/siem/attack.ts`) attacks this project once a month, from the
database's nightly timer (`attack_test_due()`), or from Admin > Scans & isolation > **Test now**.

* It plays a **visitor** (private tables, admin pages, forged sessions, internal jobs), a **dishonest
  customer** (other people's data, promotion to admin, invented payments, erasing the log, someone else's
  papers) and looks at the **website** (headers, forgotten files, secret keys) and the **database's locks**.
* It uses two throwaway accounts, deleted at the end (and at the next start if a run was cut). It reads
  counts, never content, sends no message, books no ride, and attacks no other server.
* A hole becomes an alert in the Security center. The alert is resolved when a later test finds it closed.
  An attack that could not be tried is never shown as stopped, and a missing test is itself an alert.
* **AI attacker**, on when `ANTHROPIC_API_KEY` is set: it chooses up to 10 more doors to try, through two
  read-only tools that answer with a status, a count and column names. No personal data reaches the AI. Its
  findings are "medium, to check", and only for a door that really opened.
* When you add a table with personal data, add it to `PRIVATE_TABLES`; a new public function goes in the
  list of `attack_test_catalog()`.

It finds known kinds of mistakes, every month. It does not replace a person who invents new ones: keep the
yearly test by an independent expert.

## Before real customers

1. Supabase > Authentication: turn on leaked-password protection (paid plan), a minimum of 10 characters, and multi-factor (TOTP). Turn on two-step sign-in for every administrator: with test top-ups off, the administration stays shut without it.
2. A separate production project: no test accounts, `demo_wallet_topups` off, daily backups and one restore actually tried.
3. GitHub: two-step sign-in on the account, protected `main` branch, Dependabot alerts on. Same for Supabase, Vercel, Meta and the mailbox.
4. An independent penetration test, and a data-protection impact assessment (positions and identity papers).
5. A written plan for a data leak: who decides, who writes to the authority and the users, within which delay in each country.

## Rules for changes

* Access is decided in the database, never only on the screen.
* A new function: `SECURITY DEFINER SET search_path = public`, `REVOKE ... FROM PUBLIC, anon`, then grant only what is needed.
* A new view: `REVOKE ALL`, then `GRANT SELECT`.
* A new outside service in the browser: add it to the policy in `web/vercel.json`.
* A printed document uses the one print script already allowed.
