# SriDha Academy (LetEd) — Environment Variable Reference

This document provides a comprehensive, authoritative reference for all configuration variables used by the SriDha Academy frontend and backend services.

---

## 1. Backend Runtime Variables (`api/`)

Configure these in the backend hosting environment (e.g. Render Dashboard under **Environment**) or in `api/.env` for local development.

| Variable                      | Scope   | Required / Optional                 | Default Value                                | Description & Security Notes                                                                                                                                                                                                                                                                                                                                                                                                          |
| :---------------------------- | :------ | :---------------------------------- | :------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `NODE_ENV`                    | Backend | Optional                            | `development`                                | Environment mode (`development`, `test`, `production`). In `production`, secure cookies and strict validation are enforced.                                                                                                                                                                                                                                                                                                           |
| `PORT`                        | Backend | Optional                            | `4000`                                       | HTTP port on which the Express server listens.                                                                                                                                                                                                                                                                                                                                                                                        |
| `DATABASE_URL`                | Backend | **Required in production**          | `null` (uses PGlite in-memory)               | PostgreSQL connection URI, e.g. `postgres://user:password@hostname:5432/dbname`. **Confidential — never commit to Git.**                                                                                                                                                                                                                                                                                                              |
| `WEB_ORIGIN`                  | Backend | **Required in production**          | `http://localhost:5173`                      | Canonical primary frontend origin (e.g. `https://sridhaacademy.com`). Validated by CORS middleware and OriginGuard.                                                                                                                                                                                                                                                                                                                   |
| `ALLOWED_ORIGINS`             | Backend | Optional                            | `""`                                         | Comma-separated list of additional permitted frontend origins (e.g. `https://www.sridhaacademy.com,https://sridha-academy.pages.dev`).                                                                                                                                                                                                                                                                                                |
| `SESSION_TTL_DAYS`            | Backend | Optional                            | `1`                                          | Session lifetime in days for regular student logins.                                                                                                                                                                                                                                                                                                                                                                                  |
| `SESSION_REMEMBER_TTL_DAYS`   | Backend | Optional                            | `30`                                         | Extended session lifetime in days when "Remember me" is checked.                                                                                                                                                                                                                                                                                                                                                                      |
| `COOKIE_SAMESITE`             | Backend | Optional                            | `none` (in prod), `lax` (in dev)             | Cookie SameSite policy (`none`, `lax`, `strict`). Production default `none` (with `Secure` and `Partitioned`), development default `lax`. `lax` is only safe when the web and API share a site.                                                                                                                                                                                                                                       |
| `COOKIE_DOMAIN`               | Backend | Optional                            | `undefined`                                  | Explicit cookie domain attribute (e.g. `.sridhaacademy.com`). Leave unset unless sharing cookies across subdomains.                                                                                                                                                                                                                                                                                                                   |
| `MAIL_TRANSPORT`              | Backend | Optional                            | `null`                                       | Mail delivery provider: `console` (development/test only) or `resend`. In production, `console` is forbidden. **Must be `resend` to send real email**: setting only `RESEND_API_KEY` is refused at start-up. Unset (with no key): sign-up answers `SIGN_UP_UNAVAILABLE` (it needs the emailed code), password recovery answers `PASSWORD_RECOVERY_UNAVAILABLE` and payment confirmations wait in the outbox.                          |
| `RESEND_API_KEY`              | Backend | Required if `MAIL_TRANSPORT=resend` | `null`                                       | Resend API key (`re_...`) for sign-up codes, password reset codes, staff sign-in links and payment confirmations. Needs Sending access only. A key without `MAIL_TRANSPORT=resend` stops start-up. **Confidential.**                                                                                                                                                                                                                  |
| `MAIL_CONSOLE_FILE`           | Backend | Optional                            | `null`                                       | Development and browser tests only: with `MAIL_TRANSPORT=console`, each email (including sign-up and reset codes) is also appended to this file as one JSON line. Playwright sets it to `web/e2e-mail.log` (ignored by git). Refused in production and with any other transport.                                                                                                                                                      |
| `EMAIL_FROM`                  | Backend | Optional                            | `SriDha Academy <noreply@sridhaacademy.com>` | Sender name and address for transactional emails. Must match verified domain in Resend.                                                                                                                                                                                                                                                                                                                                               |
| `PG_MAX_CONNECTIONS`          | Backend | Optional                            | `10`                                         | Maximum number of concurrent connections in the PostgreSQL pool.                                                                                                                                                                                                                                                                                                                                                                      |
| `SERVE_WEB_DIST`              | Backend | Optional                            | `false`                                      | When `true`, serves compiled static assets from `web/dist` directly. Disabled when frontend is on Cloudflare Pages.                                                                                                                                                                                                                                                                                                                   |
| `SUPER_ADMIN_EMAILS`          | Backend | Optional                            | none                                         | Comma-separated super admin emails, e.g. `owner@example.com`. They sign in at `/admin-sign-in` with a one-time emailed link (no password), so `MAIL_TRANSPORT=resend` is needed in production. Applied on every start; removing an email removes the role.                                                                                                                                                                            |
| `RAZORPAY_KEY_ID`             | Backend | **Required in production**          | none                                         | Razorpay public key id. Set both the id and the secret or neither (start-up refuses one without the other). Production refuses to start without them. Without both (development only), checkout runs in test mode and orders stay payment pending.                                                                                                                                                                                    |
| `RAZORPAY_KEY_SECRET`         | Backend | **Required in production**          | none                                         | Razorpay key secret, used to create orders and verify payment signatures. Keep it only in the hosting provider's secret settings.                                                                                                                                                                                                                                                                                                     |
| `RAZORPAY_WEBHOOK_SECRET`     | Backend | **Required in production**          | none                                         | Secret chosen in Razorpay → Settings → Webhooks for `https://<api host>/api/payments/webhook` (the events the code handles are listed in `docs/deployment.md`, Step 4). Lets Razorpay confirm a paid seat even if the student closes the page before the browser confirms it. Without it the webhook answers 503, and production refuses to start without it.                                                                         |
| `INVOICING_ENABLED`           | Backend | Optional                            | `false`                                      | GST tax invoices. Off unless exactly `true`. Even when `true`, nothing is issued until an approved tax configuration (SAC, rate, rounding policy, calculation version) is recorded in `tax_configuration_approvals` and a payment actually collected quoted GST. Leave `false` until the CA approval is recorded and the decisions in `OWNER_DECISIONS_REQUIRED.md` are made.                                                         |
| `MIGRATION_DATABASE_URL`      | Backend | **Required in production**          | none                                         | Connection URL of the role that **owns** the tables, used only for migrations, grants and seeding. When set, `DATABASE_URL` must be a restricted application role (see `docs/database-roles.md`). Unset: `DATABASE_URL` does both (local development and tests only; production refuses to start). Must sign in as a different role from `DATABASE_URL`: start-up checks the actual roles and stops on any problem. **Confidential.** |
| `DATABASE_SSL`                | Backend | Optional                            | `verify` (production), `disable` (otherwise) | `verify`: TLS with server certificate verification. `disable`: no TLS (local only; refused in production). TLS settings inside connection URLs are ignored.                                                                                                                                                                                                                                                                           |
| `DATABASE_SSL_CA`             | Backend | Optional                            | none                                         | PEM certificate of the database provider's CA when it is not publicly trusted (`\n` escapes allowed).                                                                                                                                                                                                                                                                                                                                 |
| `FINANCE_ADMIN_EMAILS`        | Backend | Optional                            | none                                         | Comma-separated finance admin emails. Staff sign in with an emailed link only (password login is refused for staff). An email may hold one staff role only; start-up stops on a duplicate across the three lists.                                                                                                                                                                                                                     |
| `OPERATIONS_ADMIN_EMAILS`     | Backend | Optional                            | none                                         | Comma-separated operations admin emails. The `OPERATIONS_ADMIN` role currently holds no permission (`api/src/modules/auth/permissions.ts`).                                                                                                                                                                                                                                                                                           |
| `FINANCE_NOTIFICATION_EMAILS` | Backend | Optional                            | none                                         | Comma-separated emails that receive an internal finance copy of each payment confirmation.                                                                                                                                                                                                                                                                                                                                            |
| `ENABLE_RATE_LIMIT`           | Backend | Optional                            | `true` (`false` when `NODE_ENV=test`)        | `true` or `false`. Turns the per-endpoint rate limiters off or on. Leave unset in production.                                                                                                                                                                                                                                                                                                                                         |
| `LOG_LEVEL`                   | Backend | Optional                            | `info` (`silent` when `NODE_ENV=test`)       | `debug`, `info`, `warn`, `error` or `silent`.                                                                                                                                                                                                                                                                                                                                                                                         |
| `SENTRY_DSN`                  | Backend | Optional                            | none                                         | Sentry project DSN for API errors. Unset: nothing is sent.                                                                                                                                                                                                                                                                                                                                                                            |
| `TEST_DATABASE_URL`           | Backend | Tests only                          | none                                         | Superuser URL of a throwaway PostgreSQL server for the real-PostgreSQL test suites (`api/src/test/postgres.ts`). Not read by the application.                                                                                                                                                                                                                                                                                         |
| `REQUIRE_POSTGRES_TESTS`      | Backend | Tests only                          | unset                                        | `1` makes a missing `TEST_DATABASE_URL` fail the suite instead of skipping it (`npm run test:postgres -w api` sets it).                                                                                                                                                                                                                                                                                                               |

---

## 2. Frontend Build-Time Variables (`web/`)

Configure these in the Cloudflare Pages Dashboard under **Settings** → **Environment variables**.

> [!IMPORTANT]
> All variables prefixed with `VITE_` are embedded directly into compiled JavaScript assets during `npm run build`. Never put secret keys, database credentials, or private tokens in `VITE_*` variables.

| Variable                 | Scope    | Required / Optional        | Default Value | Description                                                                                                                                                                                                                |
| :----------------------- | :------- | :------------------------- | :------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VITE_API_URL`           | Frontend | **Required in production** | `/api`        | Base URL of the backend API, including `/api` suffix: `https://api.sridhaacademy.com/api` or `https://sridha-academy-api.onrender.com/api`.                                                                                |
| `NODE_VERSION`           | Frontend | Recommended                | none          | Node version of the Cloudflare Pages build container. The repository has `.nvmrc` = `24` and engines `>=22.13.0`; the choice is a deploy decision (`docs/deployment.md`). **Confirm in Cloudflare dashboard** what is set. |
| `VITE_SENTRY_DSN`        | Frontend | Optional                   | none          | Sentry DSN for browser errors, read at build time (`web/.env.example`). Unset: nothing is sent and Sentry is not downloaded. A DSN is not a secret, but use a separate Sentry project from the API.                        |
| `VITE_GA_MEASUREMENT_ID` | Frontend | Optional                   | none          | GA4 Measurement ID (`G-TJ2WX8BWE7`), read at build time. Unset: analytics is off. Public by nature, not a secret. See `docs/analytics/GA4_IMPLEMENTATION.md`.                                                              |
| `VITE_GA_CONSENT_MODE`   | Frontend | Optional                   | `required`    | `required`: nothing loads until the visitor accepts. `not_required`: loads without asking (legal sign-off first).                                                                                                          |
| `VITE_META_PIXEL_ID`     | Frontend | Optional                   | none          | Meta Pixel ID (digits only), read at build time. Unset: the Pixel is off. Shares the `VITE_GA_CONSENT_MODE` choice. Public, not a secret. See `docs/analytics/META_PIXEL.md`.                                              |

---

## 3. Safe Example Files

### Safe `api/.env.example`

A copy of `api/.env.example` with placeholders only (no real secret; the example admin address is replaced by `owner@example.com`). The file in the repository is the source of truth.

```env
# Runtime environment: development | test | production
NODE_ENV=development

# Port the API listens on
PORT=4000

# PostgreSQL connection URL (Required in production)
# In development, if omitted or set to :memory:, an in-memory PostgreSQL instance is used automatically.
DATABASE_URL=postgres://postgres:postgres@localhost:5432/sridha_dev

# Primary public origin of the website (Required in production)
WEB_ORIGIN=http://localhost:5173

# Comma-separated list of additional permitted frontend origins (e.g. preview deploys, www subdomain)
ALLOWED_ORIGINS=http://localhost:5173,http://localhost:4173

# Session lifetime in days (default and "remember me")
SESSION_TTL_DAYS=1
SESSION_REMEMBER_TTL_DAYS=30

# Transactional mail delivery:
#   console - logs reset links to console (development/test only; forbidden in production)
#   resend  - sends transactional emails via Resend API (requires RESEND_API_KEY)
#   (unset) - responds with PASSWORD_RECOVERY_UNAVAILABLE
MAIL_TRANSPORT=console

# Resend API key (Required if MAIL_TRANSPORT=resend)
# RESEND_API_KEY=re_your_api_key_here

# Verified sender email address
EMAIL_FROM=SriDha Academy <noreply@sridhaacademy.com>

# Maximum PostgreSQL connection pool size
PG_MAX_CONNECTIONS=10

# Serve the built website (web/dist) directly from Express (disabled when frontend is on Cloudflare Pages)
SERVE_WEB_DIST=false

# Session cookie SameSite policy (lax | none | strict)
# Defaults to "none" in production (with Secure and Partitioned for cross-site support between sridhaacademy.com and onrender.com)
# Set to "lax" once custom domain api.sridhaacademy.com is mapped
COOKIE_SAMESITE=none

# Optional domain attribute for cookies (leave unset for host-only cookies)
# COOKIE_DOMAIN=.sridhaacademy.com

# Comma-separated emails of super admins. They sign in without a password,
# using a one-time link emailed to them (needs MAIL_TRANSPORT). Applied on
# every start: removing an email here removes that account's admin role.
SUPER_ADMIN_EMAILS=owner@example.com

# Razorpay API keys from the Razorpay dashboard (Settings → API Keys). Set
# both or neither; production refuses to start without them. Without them
# (development) checkout runs in test mode: orders are saved
# as payment pending and nothing is charged or confirmed.
# RAZORPAY_KEY_ID=rzp_test_xxxxxxxxxxxx
# RAZORPAY_KEY_SECRET=

# Webhook secret you choose in Razorpay (Settings → Webhooks) for
# https://<api host>/api/payments/webhook with the payment.captured and
# order.paid events. Confirms seats even if the student closes the page.
# Required in production, like the API keys above.
# RAZORPAY_WEBHOOK_SECRET=

# Log level: debug | info | warn | error | silent (default info; tests are
# silent). Production logs one JSON object per line, each request with its
# X-Request-Id.
# LOG_LEVEL=info

# Sentry project DSN (sentry.io → Project settings → Client keys). When set,
# every error the API logs is reported there, without student data. Leave
# unset to send nothing.
# SENTRY_DSN=
```

### Safe `web/.env.example`

```env
# Base URL of the SriDha Academy API.
# - Local development: /api (the Vite dev server proxies /api to http://localhost:4000)
# - Production on Cloudflare Pages: set to your deployed API origin (e.g. https://api.yourdomain.com/api),
#   or /api if serving both behind a reverse proxy / Cloudflare route on the same origin.
VITE_API_URL=/api

# Sentry project DSN for browser errors (a separate Sentry project from the
# API is clearest). Read at build time: set it in Cloudflare Pages and
# redeploy. Leave unset to send nothing; Sentry is then not even downloaded.
# VITE_SENTRY_DSN=
```
