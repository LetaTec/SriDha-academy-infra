# LetEd

SriDha Academy (repository: LetEd): topic-wise online classes, AI test papers and AI model papers.

## What's built

### Homepage

Sections, in order:

1. **Hero** — "Big Subjects. _Broken Into_ Small Victories", a **Find your topic** search (matches topic names and subtopics; an open topic opens its batches) and the interactive book alongside.
2. **Topics to begin with** — one card per topic, with its own search. Open topics show their fee and next start date; hovering a card shows **What we will teach** with its four subtopics. A topic with batches opens its lessons and batches, the others show "Batches opening soon".
3. **AI Test Paper** — a five-question sample test (Accounts, Physics, Maths, Chemistry) with a five-minute timer and a score out of five.
4. **The three paths** — Online Classes, AI Test Paper and AI Model Paper. "Join waitlist" opens the AI model paper waitlist form.
5. **About**, **Team** and a closing call to action.

### Sign-in page

There is no student sign-in page any more: `/login`, `/register` and `/forgot-password` redirect to the homepage (`web/src/app/router.tsx`). The team signs in at `/admin-sign-in`.

Student counselling is not offered and has been removed from the site and the API.

### Interactive book

- Pages: an intro, one page per topic (title and lessons), a batch spread, then closing chapters on AI tests, AI model papers and getting started.
- **Batch spread:** two facing pages showing up to four batches, two per page. Each batch shows the topic and price, the schedule, the date, time and number of sessions, its availability, and a **Select batch** link.
- **Explore more batches** at the foot of the spread opens `/batches`.
- **Stable layout:** fixed proportions and a static tilt, with no pointer parallax or hover movement. Page turns are locked so rapid clicks can't break the page state.
- **Controls:** previous and next buttons, arrow keys, clicking either half of the book, and swiping on touch screens. Reduced-motion preferences are respected.

### Choosing a batch

1. A visitor opens a topic or selects a batch, from the topic cards, the book or the batches page.
2. The chosen topic and batch are kept in the URL (`/checkout?topic=…&batch=…`), so they survive a page refresh.
3. Paying needs no account: on the checkout page the buyer gives their name, email and mobile number and pays through Razorpay, and the seat belongs to that email (Verified in source: the comment above `routes` in `web/src/app/router.tsx`; `POST /api/payments/checkout` and `/verify` are public).
4. An unpaid seat is held for 30 minutes. A paid seat is confirmed, or, if it cannot be (a duplicate, a full or closed batch, a refund), becomes a payment exception for staff: see `docs/payment-operations.md`.

Full, closed, inactive and upcoming batches show their status and cannot be selected.

### Pages

The site is open to everyone and students never sign in. Only the team signs in, with an emailed link (Verified in source: `web/src/app/router.tsx`, `web/src/constants/routes.ts`).

| Path                                    | Who              | What                                                             |
| --------------------------------------- | ---------------- | ---------------------------------------------------------------- |
| `/`                                     | anyone           | Homepage: "Search your topic", topic details and batch selection |
| `/topics`                               | anyone           | Every topic, with search and filters                             |
| `/batches`                              | anyone           | Every topic batch with full details                              |
| `/about`                                | anyone           | Motive, inspiration, how we teach and the tutors                 |
| `/ai-test`                              | anyone           | AI test papers: coming soon                                      |
| `/topic-tests`, `/topic-tests/:topicId` | anyone           | Topic tests                                                      |
| `/checkout`                             | anyone           | Pay for a seat or a pre-registration, with no account            |
| `/terms`, `/contact`                    | anyone           | Policy pages                                                     |
| `/admin-sign-in`                        | team             | Request and use the emailed sign-in link                         |
| `/team/orders`, `/team/refunds`         | team (signed in) | Orders and the refunds desk                                      |

**Redirects.** `/login`, `/register`, `/forgot-password`, `/reset-password`, `/my-learning` and `/refund-policy` now redirect to `/`; `/model-paper` redirects to `/topic-tests`. Old emails and bookmarks therefore land on the homepage.

### Tests

- **API:** integration tests cover registration, login, sessions, password reset, staff sign-in, rate limits, the catalogue, enrolment rules, payments and refunds, and the waitlist.
- **Website:** Vitest covers the book, formatters and the selection-through-sign-in flow.
- **Browser:** Playwright runs the full student journey, the book's stability and the sign-in gate in Chrome at desktop and mobile sizes.

## Photo credits

Student photographs are used under [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/), which allows commercial use with credit. Each photo shows its credit on the page. The images are cropped and resized from the originals.

| File (`web/src/assets/photos/`) | Original                                                                                                   | Photographer             |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------ |
| `student-overwhelmed.webp`      | [Is education really a rat race in India?](https://www.flickr.com/photos/47850033@N08/41403332650)         | Nithi clicks             |
| `student-reading.webp`          | [Indian School Boy Reading the Book](https://www.flickr.com/photos/47850033@N08/40717134564)               | Nithi clicks             |
| `students-smiling.webp`         | [Colours of Rural life (School Life in Tamilnadu)](https://www.flickr.com/photos/47850033@N08/47393681652) | Nithi clicks             |
| `student-writing.webp`          | [\_L8V1571](https://www.flickr.com/photos/28032587@N06/10485308324)                                        | KMo Foto                 |
| `students-classroom.webp`       | [Indian children at school](https://www.flickr.com/photos/53620105@N06/6107977919)                         | José Morcillo Valenciano |
| `student-slate.webp`            | [math on slate](https://www.flickr.com/photos/29220600@N08/3448529469)                                     | { pranav }               |

## Structure

| Folder                        | What it is                                                                                                    |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `api/`                        | Node / Express 5 / TypeScript API on PostgreSQL. Auth, sessions, catalogue, checkout and payments, enquiries. |
| `web/`                        | Vite / React 19 / TypeScript / CSS Modules website.                                                           |
| `AGENTS.md`                   | Codebase rules (pro-web conventions adapted to SriDha Academy).                                               |
| `DEPLOYMENT.md`               | Production deployment guide for Cloudflare Pages and environment configuration.                               |
| `docs/`                       | Technical documents; start at `docs/README.md`. Payment operations: `docs/payment-operations.md`.             |
| `OWNER_DECISIONS_REQUIRED.md` | Open owner and CA decisions (tax, refunds, staff access).                                                     |

## Getting started

**Node version.** `.nvmrc` is `24` (CI uses it) and `package.json` engines require `>=22.13.0`; either works locally. The version used on Render and Cloudflare Pages is an owner/deploy decision (see `docs/deployment.md`).

```bash
npm install
cp api/.env.example api/.env   # placeholders only, adjust if needed
npm run dev:api                # http://localhost:4000 (in-memory PostgreSQL, seeded on start)
npm run dev:web                # http://localhost:5173 (proxies /api to the API)
```

With no `DATABASE_URL` the API runs PGlite, an in-memory PostgreSQL that starts empty and seeds itself. To use a real PostgreSQL database, set `DATABASE_URL` and run `npm run db:seed` once (it is safe to re-run).

## Scripts (from the repository root)

| Command                   | Does                                                          |
| ------------------------- | ------------------------------------------------------------- |
| `npm run lint`            | ESLint for api and web                                        |
| `npm run typecheck`       | TypeScript for api and web                                    |
| `npm run test`            | API integration tests (node:test) and web tests (Vitest)      |
| `npm run build`           | Builds `api/dist` and `web/dist`                              |
| `npm run test:e2e -w web` | Playwright browser tests in local Chrome (desktop and mobile) |
| `npm run format`          | Prettier                                                      |

GitHub Actions runs lint, typecheck, unit tests, the build and the browser tests on every pull request (`.github/workflows/checks.yml`).

## Learning model

The catalogue is stored as **Subject → Chapter → Topic → Lesson → Batch**, but students only ever see and choose topics; subjects are never shown or sold. The homepage book previews up to four batches (two per page); **Explore more batches** opens `/batches`, which is open to everyone. Students choose a batch of a single topic; each batch lists exactly which lessons it covers. A topic offering is never presented as a complete subject.

## Identity and data model

- `users.id` (UUID, generated by the API) is the canonical identity. It is the only ID the session resolves to.
- `student_profiles` holds the student details collected at registration. There is exactly one per user (`user_id UNIQUE`), created in the same transaction as the user.
- Catalogue entities (`subjects`, `chapters`, `topics`, `lessons`, `batches`) use stable, server-defined text IDs, for example `batch_gst_class_11_november`.
- The 156 topics are listed once, in `api/src/db/topicLibrary.ts` (name, class, lessons, and an icon and rank for featured topics). The seed writes them to the database and the website reads them from `GET /api/catalogue`.
- `enrolments` link `user_id` → `batch_id`, with `UNIQUE(user_id, batch_id)` and status `PENDING_PAYMENT | CONFIRMED | CANCELLED`.
- `pre_registrations` hold a student's paid place on a topic without batches yet. `payments` record each Razorpay order (`CREATED | PAID`) against one enrolment or pre-registration; card and UPI details never reach the API.
- An unpaid enrolment holds its seat for 30 minutes; after that it stops counting against the batch, and the buyer can start checkout again for the same seat (unless a payment for it is under review).
- `enquiries` store AI model paper waitlist sign-ups (type `MODEL_PAPER_WAITLIST`). They link to `user_id` when the visitor is signed in.
- Batch availability (`OPEN | FULL | CLOSED | UPCOMING | INACTIVE`) is computed on the server from the stored status, the start date and the live seat count.

## Authentication

- Staff (`SUPER_ADMIN`, `FINANCE_ADMIN`, `OPERATIONS_ADMIN`) sign in **only** with a one-time link emailed to them (`/admin-sign-in`). Password login and change-password are refused for staff with the same generic 401 as an unknown email. Staff emails come from `SUPER_ADMIN_EMAILS`, `FINANCE_ADMIN_EMAILS` and `OPERATIONS_ADMIN_EMAILS` (one role per email). Any role change deletes that user's sessions (Verified in source: `api/src/modules/auth/auth.service.ts`, `roles.ts`).
- Passwords (where an account has one) are hashed with **scrypt** (`api/src/modules/auth/password.ts`; not Argon2id). The website no longer offers student sign-in, but the API's sign-up, login and reset routes still exist.
- **Email is verified before an account exists.** `POST /api/auth/sign-up` emails a 6-digit code (valid 15 minutes, 5 tries) and creates nothing; `POST /api/auth/sign-up/confirm` creates the account and starts a session. This is built (DEC-031).
- **Password reset uses a 6-digit code emailed to the user, valid for 15 minutes with 5 tries**, claimed once atomically (`auth.service.ts:63-65`). A reset signs the account out everywhere.
- Sessions are opaque random tokens in an `httpOnly` cookie (`leta_session`). The `SameSite` attribute defaults to `None` in production (with `Secure` and `Partitioned`) and to `Lax` in development; `COOKIE_SAMESITE` overrides it. Only the token's SHA-256 is stored.
- Session lifetime is `SESSION_TTL_DAYS`, or `SESSION_REMEMBER_TTL_DAYS` with "Keep me signed in".
- An expired or revoked session answers `401 SESSION_EXPIRED`.
- State-changing requests from other origins are rejected (`ORIGIN_NOT_ALLOWED`).
- Each endpoint has its own rate limiter (15-minute windows); login and change-password count failed attempts only. `trust proxy` is `1` (see `docs/deployment.md` for the Cloudflare case).

## API

All errors use `{ message, code, details }`.

| Method   | Path                                          | Auth                                            | Purpose                                                                                    |
| -------- | --------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------ |
| GET      | `/api/health`                                 | –                                               | Health check                                                                               |
| POST     | `/api/auth/sign-up`                           | –                                               | Email a 6-digit code to a new email (always 202)                                           |
| POST     | `/api/auth/sign-up/confirm`                   | –                                               | Code and password: create account, start session                                           |
| POST     | `/api/auth/login`                             | –                                               | Start session (refused for staff roles)                                                    |
| POST     | `/api/auth/logout`                            | –                                               | End session                                                                                |
| GET      | `/api/auth/session`                           | session                                         | Current user (session restore)                                                             |
| POST     | `/api/auth/change-password`                   | session                                         | Change password (refused for staff roles)                                                  |
| POST     | `/api/auth/password-reset`                    | –                                               | Email a 6-digit reset code (always 202)                                                    |
| POST     | `/api/auth/password-reset/confirm`            | –                                               | Set a new password with the code                                                           |
| POST     | `/api/auth/admin-sign-in`                     | –                                               | Email a staff sign-in link                                                                 |
| POST     | `/api/auth/admin-sign-in/confirm`             | –                                               | Use the link's token, start a session                                                      |
| GET      | `/api/catalogue`                              | –                                               | Public catalogue tree with live availability                                               |
| GET      | `/api/enrolments`                             | session                                         | The signed-in user's enrolments                                                            |
| GET      | `/api/pre-registrations`                      | session                                         | The signed-in user's pre-registrations                                                     |
| POST     | `/api/payments/checkout`                      | – (public)                                      | Start a seat or pre-registration and its order (409 `CHECKOUT_UNAVAILABLE` when it cannot) |
| POST     | `/api/payments/verify`                        | – (public)                                      | Confirm a payment from Razorpay's signature                                                |
| POST     | `/api/payments/webhook`                       | signature                                       | Razorpay events (signed with `RAZORPAY_WEBHOOK_SECRET`)                                    |
| POST     | `/api/enquiries`                              | –                                               | Join the AI model paper waitlist                                                           |
| GET      | `/api/admin/orders`                           | `viewPayments`                                  | Every order, for the team                                                                  |
| POST     | `/api/finance/payments/:paymentId/refunds`    | `manageRefunds`                                 | Request a refund                                                                           |
| POST     | `/api/finance/refunds/reconcile`              | `manageRefunds`                                 | Reconcile pending refunds now                                                              |
| GET      | `/api/finance/refunds`, `/refunds/:id`        | `viewPayments`                                  | Refunds desk                                                                               |
| GET      | `/api/finance/refund-exceptions`              | `viewPayments`                                  | Refund exceptions                                                                          |
| POST     | `/api/finance/refund-exceptions/:id/resolve`  | `manageRefunds`                                 | Resolve a refund exception                                                                 |
| GET      | `/api/finance/payment-exceptions`             | `viewPayments`                                  | Captured payments that could not confirm a seat                                            |
| POST     | `/api/finance/payment-exceptions/:id/resolve` | `manageRefunds`                                 | Resolve a payment exception                                                                |
| GET      | `/api/finance/reconciliation-quarantine`      | `viewPayments`                                  | Payments background reconciliation gave up on                                              |
| GET      | `/api/finance/audit-log`                      | `viewAuditLog`                                  | Append-only audit trail (super admin)                                                      |
| GET      | `/api/finance/reports/historical-payments`    | `viewFinanceReports`                            | Historical payments report                                                                 |
| GET      | `/api/finance/invoices/:paymentId`            | `viewFinanceReports`                            | An issued invoice (none while invoicing is off)                                            |
| GET/POST | `/api/finance/tax-approvals`                  | `viewFinanceReports` / `manageTaxConfiguration` | Read, or record, the CA's tax approval                                                     |

Permissions (Verified in source: `api/src/modules/auth/permissions.ts`): `viewPayments`, `manageRefunds` and `viewFinanceReports` belong to super admin and finance admin; `viewAuditLog` and `manageTaxConfiguration` to super admin only; `OPERATIONS_ADMIN` holds none.

Request and response shapes are defined once in `api/src/contracts` and shared with the website. Every response carries an `X-Request-Id` header that matches the API's log lines.

## Environment

See `api/.env.example`, `web/.env.example` and the full reference in `docs/environment-variables.md`.

| Variable                                                                  | Required   | Notes                                                                                                      |
| ------------------------------------------------------------------------- | ---------- | ---------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                                                | yes        | `production` enables secure cookies and stricter checks                                                    |
| `PORT`                                                                    | no         | Default 4000                                                                                               |
| `DATABASE_URL`                                                            | production | PostgreSQL connection string. Unset: in-memory PGlite                                                      |
| `WEB_ORIGIN`                                                              | production | Public site origin, e.g. `https://sridhaacademy.com`. Used for the origin check and the staff sign-in link |
| `MIGRATION_DATABASE_URL`                                                  | production | Owner role for migrations; `DATABASE_URL` must be a different, restricted role (`docs/database-roles.md`)  |
| `SESSION_TTL_DAYS` / `SESSION_REMEMBER_TTL_DAYS`                          | no         | Defaults 1 / 30                                                                                            |
| `MAIL_TRANSPORT` / `RESEND_API_KEY` / `EMAIL_FROM`                        | for emails | `resend` sends sign-up and reset codes, admin sign-in links and payment confirmations                      |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET`                                 | production | Without them (development only) checkout runs in test mode                                                 |
| `RAZORPAY_WEBHOOK_SECRET`                                                 | production | Secret of the webhook for `/api/payments/webhook`                                                          |
| `SUPER_ADMIN_EMAILS` / `FINANCE_ADMIN_EMAILS` / `OPERATIONS_ADMIN_EMAILS` | no         | Comma-separated team emails per role; they sign in with an emailed link                                    |
| `FINANCE_NOTIFICATION_EMAILS`                                             | no         | Receive an internal copy of each payment confirmation                                                      |
| `INVOICING_ENABLED`                                                       | no         | Keep `false` (see `OWNER_DECISIONS_REQUIRED.md`)                                                           |
| `LOG_LEVEL`                                                               | no         | Default `info`                                                                                             |
| `SENTRY_DSN` / `VITE_SENTRY_DSN`                                          | no         | Error reports for the API / website. Unset: nothing is sent                                                |
| `SERVE_WEB_DIST`                                                          | no         | `true` serves `web/dist` from the API, so one origin is deployed                                           |
| `VITE_API_URL`                                                            | no         | Web build only. Default `/api`                                                                             |

In production the website is on Cloudflare Pages and the API on Render; see `DEPLOYMENT.md`.

## Not yet built

- **Teacher accounts.** Batches name their instructor as text; teachers do not sign in yet.
- **Real content.** Faculty names and lesson durations are not configured; the site shows "To be announced". Team profiles are placeholders.
- **AI test papers and AI model papers.** The site presents them as planned; only the waitlist is functional.
