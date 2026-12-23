# One database per country

Each country has its own Supabase project: its data authority approves one clearly bounded system, and an incident stays in one country. The code and migrations are the same everywhere. Cost: about $10 a month per extra project in the same Supabase organisation (December 2026).

## Create a country database (Gabon as the example)

Do it once the data authority has accepted the storage location.

1. Supabase > New project, in the approved region. Keep the database password.
2. GitHub > Settings > Secrets and variables > Actions, add
   `SUPABASE_PROJECT_ID_GA` (the project ref) and `SUPABASE_DB_PASSWORD_GA`.
   `SUPABASE_ACCESS_TOKEN` is shared; it must be allowed to manage the new project.
3. Actions > Deploy Supabase > Run workflow. The job "deploy GA" applies every migration, deploys the functions and calls `country_database_setup('GA')`: Gabon becomes "Preparing", every other country is closed. It refuses a database that already has accounts, or that belongs to another country.
4. Set the function secrets in that Supabase project (payments, SMS, WhatsApp, email).
5. Vercel > New project on the same repository, root `web`, with that project's `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`, plus `VITE_HOME_COUNTRY`, and its own address.
6. Create the admin accounts, with two-step verification.
7. Admin > Countries: finish the checklist, then open the pilot. Gabon becomes the default country by itself.

From then on every push to `main` updates every country that has its secrets. A country without them is skipped. For a country that is not in the list, add its two-letter code to `matrix.country` in `.github/workflows/supabase-deploy.yml`.

Never run the test seeds on these projects.

## Currency

One database holds one currency, the one of its country (`currencies`, `home_country()`).

* Every amount column is a whole number of the **smallest unit**: 2500 is 2 500 FCFA in Cameroon (no cents), EC$25.00 in Grenada, Bds$25.00 in Barbados.
* Screens show amounts with `formatMoney()` and read them with `<MoneyInput>` (`web/src/lib/money.ts`). Texts may keep the word FCFA: outside the CFA zone it is replaced on screen and in messages.
* A country with another currency cannot be opened in this database: it gets its own.
* On Vercel, add `VITE_HOME_COUNTRY` (for example `GD`) so the first screen already has the right currency.
* The starting prices are the Cameroonian numbers read as cents (a base fare of 4000 becomes 40.00). They only make testing possible: set the real ones on the Pricing page before the pilot.
* Mobile money (MTN, Orange) is refused outside the CFA zone. Cards need a local provider, still to be connected.

## Cities

`country_cities` holds the cities of each country: region, position, wave, status (planned, preparing, pilot, open, paused), target date, opening date, team notes. The team edits it in Admin > Countries > a country > Cities.

* A city opens only when its country is a pilot or live, and needs a position.
* `countries.cities` (the short list on the country card) follows by itself: wave 1 and open cities.
* The first list holds 53 cities in seven countries. Wave numbers are a proposal; change them as plans change.
* City status is for planning and for the help message on WhatsApp. It does not yet stop a booking outside open cities.

Until a country has its own project, edit its cities in the Cameroon database; the new project starts with the list from the migration.
