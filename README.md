# Good Samaritan

[![CI](https://github.com/imkhoid-byte/Good-Samaritan-/actions/workflows/ci.yml/badge.svg)](https://github.com/imkhoid-byte/Good-Samaritan-/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
![Tested on](https://img.shields.io/badge/tested%20on-SQLite%20%7C%20Postgres-16a34a)

**Lost-item recovery through QR tags.** Owners tag their belongings. Whoever finds one scans the code with any phone camera and reaches the owner, with no app install and no personal details exchanged. Every return triggers a donation to a charity the finder picks.

<p align="center">
  <img src="docs/screenshots/finder-mobile.png" width="230" alt="The page a finder sees after scanning a tag" />
  &nbsp;
  <img src="docs/screenshots/dashboard.png" width="560" alt="Owner dashboard with registered items and unread finder messages" />
</p>

## What it does

- **For owners:** register an item, print its QR tag, get messaged when someone finds it, mark it returned.
- **For finders:** scan, write a note, pick a charity. That's it: no account, and they never see the owner's contact details.
- **For venues** (coat checks, hotels, events): print batches of blank tag pairs. Guests claim a tag by scanning their stub; staff scan to check items in and out, and tags reset for the next guest.

## Engineering highlights

| | |
| --- | --- |
| **One codebase, three databases** | The data layer picks Turso, Netlify DB (Neon Postgres) or a local SQLite file from the environment. Queries are written once; a small translator adapts them for Postgres. The same test suite runs against SQLite and a real Postgres server in CI. |
| **Debugged real serverless failures** | The first deploy crashed on every request. I reproduced the Netlify bundle locally, traced it to a native binary the bundler can't ship, and replaced the driver. Write-up in [docs/ENGINEERING.md](docs/ENGINEERING.md#incident-log). |
| **Correct under concurrency** | Points can't be double-spent and a venue tag can't be claimed twice: both are guarded by single conditional `UPDATE`s, and tests fire simultaneous requests to prove it. |
| **Never trust the client** | Shop prices, discounts and shipping are computed server-side; the tests send a fake price and check it is ignored. |
| **Privacy by default** | Finders see only the owner's first name, or nothing in anonymous mode. Contact details never leave the server. |
| **Fails loudly and helpfully** | Misconfiguration returns a clear message naming the missing setting (never its value) instead of a hung request. |

## Architecture

```mermaid
flowchart LR
  subgraph Phone["Any phone camera"]
    F[Finder scans QR]
  end
  subgraph Netlify
    SPA["React SPA<br/>(Vite, Tailwind)"]
    FN["API: Express app<br/>as a Netlify Function"]
  end
  DB[("Netlify DB (Postgres)<br/>or Turso (libSQL)")]
  N["Email (Resend)<br/>SMS (Twilio)"]

  F --> SPA
  Owner[Owner / venue staff] --> SPA
  SPA -- "/api/*" --> FN
  FN --> DB
  FN -. optional .-> N
```

- **Client** (`client/`): React 18 + TypeScript, React Router, Tailwind. Public scan pages render without app chrome so they load fast on a phone.
- **API** (`server/`): Express + TypeScript, JWT auth, wrapped with `serverless-http` for Netlify Functions; runs as a normal Node server locally.
- **Data** (`server/src/db.ts`): a minimal `execute` / `batch` interface with libSQL and Neon HTTP drivers. Schema is created and migrated on cold start.

More detail, trade-offs and the incident log: **[docs/ENGINEERING.md](docs/ENGINEERING.md)**.

## Screenshots

| Item page with its QR tag | Venue dashboard |
| --- | --- |
| ![Item detail](docs/screenshots/item-detail.png) | ![Venue dashboard](docs/screenshots/venue-dashboard.png) |
| **Community: stories and charity totals** | **Premium: privacy and loss-prevention tips** |
| ![Community](docs/screenshots/community.png) | ![Premium](docs/screenshots/premium.png) |

## Features

| Area | Route | What it does |
| --- | --- | --- |
| Items | `/dashboard`, `/items/:id` | Register items, download or print QR codes, mark lost or returned, read finder messages |
| Finder page | `/found/:id` | Public scan page; finder messages the owner and picks a charity for a $1 donation |
| Venue mode | `/venues`, `/t/:code` | Printable claim-on-scan tags, staff check-in and return, reusable every night |
| Tag shop | `/shop` | Eco-friendly tag catalog, cart, checkout and order history |
| Premium | `/premium` | Instant email alerts, anonymous mode, tips matched to your items, 15% off tags |
| Community | `/community` | Live impact stats, stories of returned items, donating points (100 pts = $1) |
| Partners | `/partners` | Inquiry form for CSR programs, schools, non-profits and sponsors |

## Run it locally

Requires Node 20+. No database or API keys needed: it uses a local SQLite file.

```bash
npm install && (cd server && npm install) && (cd client && npm install)
npm run dev:server   # API on http://localhost:5000
npm run dev:client   # app on http://localhost:3000
```

## Tests

```bash
npm test                                             # API tests on SQLite
TEST_PG_URL=postgres://user:pass@localhost/db npm test   # the same tests on Postgres
npm run typecheck                                    # server and client
```

The suite drives the real HTTP API: sign-up and auth, finder reports and the charity match, privacy rules, server-side pricing, concurrent double-spend and double-claim attempts, and venue tag lifecycles. CI runs it on both databases for every push.

## Deploy

`netlify.toml` builds the client and deploys the API as a Netlify Function. Set these in the site's environment variables, then deploy:

| Variable | |
| --- | --- |
| `NETLIFY_DATABASE_URL` | Set automatically when Netlify DB is enabled |
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | Use Turso instead (takes priority) |
| `JWT_SECRET` | Required in production: signs login tokens |
| `RESEND_API_KEY`, `NOTIFY_FROM_EMAIL` | Optional: email alerts |
| `TWILIO_*` | Optional: SMS for venue guests |

See [`server/.env.example`](server/.env.example) for the full list.

## Project structure

```
client/            React app (pages, components, auth context)
server/src/        Express API
  db.ts            database adapter: Turso / Neon Postgres / SQLite
  routes/          auth, items, messages, tags, orgs, shop, account, community, partners
  catalog.ts       products, charities, loss-prevention tips
server/test/       API and SQL-translation tests (Vitest)
netlify/functions/ serverless entry point
docs/              engineering notes and screenshots
```

## Status

Feature-complete and deployed to Netlify; currently in pilot testing. Honest gaps, in priority order:

- **Payments are in demo mode.** Checkout and Premium record the purchase without charging; next step is Stripe Checkout with a webhook confirming payment.
- **Donations are recorded as pledges** funded by sponsors; paying them out is a manual step.
- **No rate limiting yet** on public endpoints (finder messages, partner form).
