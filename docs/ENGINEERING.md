# Engineering notes

How Good Samaritan is put together, the trade-offs behind it, and what broke in production and how it was fixed.

## Design decisions

### A thin database adapter instead of an ORM

The app has to run on three databases: a SQLite file for zero-setup local development, Netlify DB (Neon Postgres) for the current deployment, and Turso (libSQL) for production later. `server/src/db.ts` exposes two calls, `execute` and `batch`, and picks a driver from the environment:

| Environment | Driver |
| --- | --- |
| `TURSO_DATABASE_URL` set | `@libsql/client/web` over HTTP |
| a `postgres://` URL in `NETLIFY_DATABASE_URL` (or `DATABASE_URL`, …) | `@neondatabase/serverless` over HTTP |
| neither, running locally | `@libsql/client` with a local file |

Queries are written once, SQLite-style, and `toPostgres()` rewrites the handful of differences: `?` → `$1…`, `CURRENT_TIMESTAMP` and `datetime('now', …)`, `DATETIME` columns, and `rowid` ordering. The app has about 100 SQL statements and only five kinds of dialect difference, so a 30-line translator was simpler than an ORM. It is unit-tested, and the full API suite runs on both databases in CI so a query that only works on one fails the build.

**Trade-off:** a new query that uses SQLite-only syntax needs either a translation rule or a portable rewrite. One already needed the latter: `INSERT … SELECT ?` gave Postgres an untyped parameter, so it became `CAST(? AS INTEGER)`, which both accept.

### Timestamps are UTC text everywhere

SQLite's `CURRENT_TIMESTAMP` produces `YYYY-MM-DD HH:MM:SS` in UTC with no zone marker. Rather than have the client parse two formats, Postgres stores the same text shape. Comparisons stay correct because the format sorts lexically.

### Concurrency: one conditional statement, not read-then-write

Two places handle something that must not happen twice:

- **Donating points.** `UPDATE users SET points = points - ? WHERE id = ? AND points >= ? RETURNING …` either deducts and returns the row, or touches nothing. The donation records are written afterwards in one batch, and the points are refunded if that write fails. The Neon HTTP driver has no interactive transactions, so this design works on every backend.
- **Claiming a venue tag.** `UPDATE tags SET owner_token = ? … WHERE code = ? AND owner_token IS NULL`. If two guests scan the same stub at once, exactly one row update succeeds; the other gets `409`.

Both have tests that fire simultaneous requests and assert exactly one success.

### The server owns every number that matters

Prices, Premium discounts, shipping, points and donation amounts are all computed on the server from `catalog.ts`. The client sends product IDs and quantities only. One test posts a fake `priceCents: 1` and checks it is ignored.

### Privacy

- Finders see the owner's first name, or nothing at all in anonymous mode (a Premium setting).
- Owner email and phone never appear in any public response. A test checks the public item payload contains no `@`.
- Venue guests manage their tag with an unguessable owner token rather than an account. The printed claim key only works while the tag is unclaimed.
- Configuration errors name missing settings, never their values.

### Abuse resistance

- The kindness donation is made once per finder per item, however many messages they send.
- Story points are awarded for the first story about an item only.
- Public tag scans are logged at most once per five minutes, so refreshing doesn't flood the owner's history.
- Points can't go negative.

## Incident log

Real failures from deploying this app, in order.

### 1. Every API request crashed on Netlify

**Symptom:** sign-up showed only "Registration failed. Please try again."

**Diagnosis:** that message is the client's fallback when the API returns no error body, which pointed at a server crash rather than a validation failure. I bundled `netlify/functions/api.ts` with esbuild the way Netlify does and invoked the handler directly with a fake sign-up event. It failed before running any app code: `Cannot find module '@libsql/linux-x64-gnu'`. The default `@libsql/client` entry loads a platform-specific native binary at import time, even when connecting over HTTP, and the function bundle doesn't include it.

**Fix:** import `@libsql/client/web` (pure HTTP) for remote databases, and load the native client lazily, only for the local SQLite file. Verified by rebundling and invoking the handler again.

### 2. Errors left requests hanging

**Symptom:** while investigating #1, a database error made the request hang until the function timed out, rather than return an error.

**Cause:** Express 4 doesn't catch rejected promises from async handlers.

**Fix:** `express-async-errors` plus a final error handler that always returns JSON. Schema setup on cold start is shared by concurrent requests and retried if it fails, instead of being marked done regardless.

### 3. "Database not configured"

**Symptom:** after #1, the deployed site reported that no database was configured.

**Fix:** this was configuration, not code, but the code made it easier to resolve. The error now says exactly which settings to add, and lists which database-related variable names the deploy *can* see (names only). The adapter also accepts the other names a Neon connection can use (`DATABASE_URL`, `NETLIFY_DATABASE_URL_UNPOOLED`, …).

**Lesson:** for a non-technical operator, a precise error message is the support channel. Each failure mode got a message saying what to do next.

### 4. Hard-coded fallback secret

**Found in review:** the JWT signing key fell back to a constant in the source, so a deploy without `JWT_SECRET` would issue tokens anyone could forge.

**Fix:** deployed builds refuse to start auth without `JWT_SECRET` and say so; local development uses a throwaway key. The minimum password length also went from 6 to 8.

## Testing strategy

- **Unit:** `server/test/sql.test.ts` covers the Postgres translator, including `?` inside string literals.
- **API integration:** `server/test/api.test.ts` starts the real Express app on a random port and drives it over HTTP. No mocks: every test hits a real database.
- **Matrix:** CI runs the suite on SQLite and on a Postgres 16 service container.
- **Mutation check:** removing the balance guard from the donation query makes two tests fail, which confirms the concurrency tests can actually catch a regression.

## What I'd do next

1. Stripe Checkout and a webhook for the shop and Premium (both in demo mode today).
2. Rate limiting on public write endpoints.
3. Browser end-to-end tests (Playwright) in CI. The screenshots in this repo were captured by driving the app with Playwright, so the groundwork is there.
4. A one-off data copy script for the planned Netlify DB → Turso move.
