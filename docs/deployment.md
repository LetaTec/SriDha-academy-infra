# SriDha Academy (LetEd) — Production Deployment Guide

This guide outlines the exact, verified procedure for provisioning and deploying the SriDha Academy backend API on **Render**, managed **PostgreSQL**, and linking it to the live **Cloudflare Pages** frontend.

---

## 1. Target Infrastructure Topology

```
Frontend (Live)              Backend API (Render)              Managed PostgreSQL
https://sridhaacademy.com ──► https://api.sridhaacademy.com ──► Private Connection
(Cloudflare Pages)           (Node: see Phase B / Express 5)  (PostgreSQL 16+)
```

---

## 2. Phase A: Provisioning Managed PostgreSQL

### Step 1: Create PostgreSQL Database on Render

1. Log in to your [Render Dashboard](https://dashboard.render.com/).
2. Click **New +** → **PostgreSQL**.
3. Fill in the database specifications:
   - **Name**: `sridha-academy-db`
   - **Database**: `sridha_production`
   - **User**: `sridha_user`
   - **Region**: Singapore or Frankfurt (choose the region closest to India/target audience).
   - **PostgreSQL Version**: `16`.
   - **Plan**: **Starter** ($7/month) or higher.
     _(Note: Do not use the Free tier for production because free databases expire after 30 days and lack persistent automated backups)._
4. Click **Create Database**.
5. Once created, copy the **Internal Database URL** (for services running on Render) and **External Database URL** (for remote admin/migration tools).

---

## 3. Phase B: Deploying the Backend API on Render

### Step 1: Create Web Service

1. In the Render Dashboard, click **New +** → **Web Service**.
2. Connect your GitHub repository: **`LetaTec/LetEd`**.
3. Configure service details:
   - **Name**: `sridha-academy-api`
   - **Region**: Same region as your PostgreSQL database.
   - **Branch**: `main` (after merging the reviewed feature branch).
   - **Root Directory**: `.` (leave at repository root for npm workspaces).
   - **Runtime**: `Node`.
   - **Build Command**: `npm ci --include=dev && npm run build -w api` (**Confirm in Render dashboard**: what the service has today; see "Why the build installs dev dependencies" below).
   - **Start Command**: `npm run start -w api`
   - **Instance Type**: **Starter** ($7/month) or higher.
     _(Free web services sleep after 15 minutes of inactivity, causing 50-second cold starts that break student login UX)._
   - **Node version**: a deploy decision for the owner, not chosen here. The repository says three different things (Verified in source): `.nvmrc` is `24` (CI reads it: `.github/workflows/checks.yml` uses `node-version-file: .nvmrc`), `package.json` and `api/package.json` engines say `>=22.13.0`, and older documents said 22. Either satisfies the engines range. Set the same major version on Render and on Cloudflare Pages, and make it the one CI tests (`.nvmrc`). **Confirm in Render dashboard** (for example a `NODE_VERSION` environment variable) which version the service runs.

**Why the build installs dev dependencies.** `npm run build -w api` runs `tsc -p tsconfig.build.json` (`api/package.json`), and `typescript` and the `@types/*` packages are `devDependencies`. With `NODE_ENV=production` set when `npm install` runs, npm omits dev dependencies and the build fails. Also, `api/src/db/client.ts:2` imports `@electric-sql/pglite` at the top of the file, and `@electric-sql/pglite` is a `devDependency`, so the compiled API needs it at start-up even though production uses PostgreSQL. Do not prune dev dependencies after the build. This is why the Build Command above installs them explicitly. **Confirm in Render dashboard** whether `NODE_ENV` is set at build time and what the Build Command is today.

### Step 2: Configure Environment Variables

Under the **Environment** tab of your new Web Service, add:

All names and rules below are checked against `api/src/config/env.ts` (start-up refuses to run in production if a required one is missing). Full reference: `docs/environment-variables.md`. Values are never written in this repository.

| Key                       | Value                                                            | Required in production | Notes                                                                                                               |
| :------------------------ | :--------------------------------------------------------------- | :--------------------- | :------------------------------------------------------------------------------------------------------------------ |
| `NODE_ENV`                | `production`                                                     | yes                    | Enforces secure cookies and validation                                                                              |
| `PORT`                    | `4000`                                                           | no                     | Render assigns port or sets PORT automatically                                                                      |
| `DATABASE_URL`            | `<Internal Database URL>` of the **restricted application role** | yes                    | From the Render PostgreSQL service. Must be a different role from `MIGRATION_DATABASE_URL`                          |
| `MIGRATION_DATABASE_URL`  | `<URL of the role that owns the tables>`                         | yes                    | Used for migrations only. Production refuses to start without it (`docs/database-roles.md`)                         |
| `DATABASE_SSL`            | `verify` (the default in production)                             | no                     | `disable` is refused in production                                                                                  |
| `DATABASE_SSL_CA`         | PEM CA certificate                                               | no                     | Only if the provider's certificate is not signed by a public CA (`\n` escapes allowed)                              |
| `WEB_ORIGIN`              | `https://sridhaacademy.com`                                      | yes                    | Primary production domain                                                                                           |
| `ALLOWED_ORIGINS`         | `https://www.sridhaacademy.com,https://sridha-academy.pages.dev` | no                     | Allowed subdomains. The apex and `www` forms of `sridhaacademy.com` are paired automatically                        |
| `MAIL_TRANSPORT`          | `resend`                                                         | for email              | `console` is refused in production. See the mail provider note below                                                |
| `RESEND_API_KEY`          | `re_...`                                                         | with `resend`          | From Resend dashboard                                                                                               |
| `EMAIL_FROM`              | `SriDha Academy <noreply@sridhaacademy.com>`                     | no                     | Verified sender address (also the default)                                                                          |
| `RAZORPAY_KEY_ID`         | `rzp_...`                                                        | yes                    | Production refuses to start without it. Set together with the secret                                                |
| `RAZORPAY_KEY_SECRET`     | secret                                                           | yes                    | Keep only in the host's secret settings                                                                             |
| `RAZORPAY_WEBHOOK_SECRET` | secret                                                           | yes                    | Production refuses to start without it. Must equal the secret entered on the Razorpay webhook (Step 4 below)        |
| `SUPER_ADMIN_EMAILS`      | comma-separated emails                                           | no                     | Staff sign in only with an emailed link. Also `FINANCE_ADMIN_EMAILS`, `OPERATIONS_ADMIN_EMAILS`; one role per email |
| `INVOICING_ENABLED`       | `false`                                                          | no                     | Keep `false`: see `OWNER_DECISIONS_REQUIRED.md`                                                                     |
| `PG_MAX_CONNECTIONS`      | `10`                                                             | no                     | Pool sizing                                                                                                         |

**Cookie SameSite.** With `NODE_ENV=production` the default is `none` (not `lax`), cookies are `Secure` and, for `none`, `Partitioned` (Verified in source: `api/src/config/env.ts` `cookieSameSite = env.COOKIE_SAMESITE ?? (isProduction ? 'none' : 'lax')` and `api/src/modules/auth/session.ts:28-36`). Set `COOKIE_SAMESITE=lax` only if the web and API share a site (for example `sridhaacademy.com` and `api.sridhaacademy.com`); the choice is a deploy decision.

**Mail provider.** The only providers in code are `console` (development and tests; forbidden in production) and `resend` (`MAIL_TRANSPORT` in `api/src/config/env.ts`; the sender is `api/src/mail/mailer.ts`). No other provider exists.

### Step 3: Health Check Endpoint

In the Render Service Settings:

- **Health Check Path**: `/api/health`
  Render will verify this path before routing production traffic. The endpoint verifies active PostgreSQL connectivity.

### Step 4: Razorpay webhook

Point a webhook in the Razorpay dashboard at `https://<api host>/api/payments/webhook` (Verified in source: `api/src/app/app.ts` mounts the raw-body webhook route under `/api/payments/webhook`) and enter the same secret as `RAZORPAY_WEBHOOK_SECRET`. The signature is HMAC-SHA256 over the raw body (`payments.webhook.ts`).

Events the code handles (Verified in source: `payments.webhook.ts:91-95` and `payments.lifecycle.ts:125-127`, `:538-542`, `:479-505`):

| Event                                                       | What the code does                                                      |
| :---------------------------------------------------------- | :---------------------------------------------------------------------- |
| `payment.authorized`                                        | Moves the payment to authorised                                         |
| `payment.captured`                                          | Captures: confirms the seat, or opens a payment exception               |
| `order.paid`                                                | Treated as a capture                                                    |
| `payment.failed`                                            | Records the failure (a later capture on the same order still ends PAID) |
| `refund.created`, `refund.processed`, `refund.failed`       | Records the refund state (pending, processed, failed)                   |
| `payment.dispute.*` (open, under_review, won, lost, closed) | Records the dispute's latest state                                      |

Any other event is stored and acknowledged without changing a payment. **Confirm in Razorpay dashboard** that these events are enabled and the webhook URL and secret are set; the repository cannot show them. (The comment in `api/.env.example` still lists only `payment.captured` and `order.paid`; it is source and was not changed here.)

---

## 4. Phase C: Custom Domain Configuration (`api.sridhaacademy.com`)

1. In Render, open your Web Service → **Settings** → **Custom Domains**.
2. Click **Add Custom Domain** and enter: `api.sridhaacademy.com`.
3. Render will provide a DNS verification target (e.g. `sridha-academy-api.onrender.com`).
4. In your **Cloudflare Dashboard** (where DNS for `sridhaacademy.com` is hosted):
   - Navigate to **DNS** → **Records**.
   - Click **Add record**:
     - **Type**: `CNAME`
     - **Name**: `api`
     - **Target**: `sridha-academy-api.onrender.com`
     - **Proxy status**: **DNS only** (Gray cloud), or **Proxied** (Orange cloud) with SSL mode set to **Full (strict)**. **Confirm in Cloudflare dashboard** which is set. It changes the proxy setting below.
5. Wait 2–5 minutes for Render to verify DNS and provision the Let's Encrypt SSL/TLS certificate.
6. Verify via terminal:
   ```bash
   curl -I https://api.sridhaacademy.com/api/health
   ```
   Expected response: `200 OK` with JSON `{"status":"ok","database":"connected"}`.

**Trust proxy.** `api/src/app/app.ts:99` sets `app.set('trust proxy', 1)`. That is correct for exactly one proxy in front of the API, which is Render's own router (DNS only). If `api.sridhaacademy.com` is Cloudflare-proxied (orange cloud), there are two hops (Cloudflare, then Render), and `trust proxy` must be `2`: with `1`, `req.ip` is a Cloudflare address, so every visitor shares one rate-limit budget and the per-IP limits (login, sign-up, payments) become a global limit. The setting is code, not an environment variable; it is not changed by this document. Decide the proxy mode first (OWNER_DECISIONS_REQUIRED.md, S5), then change the code if needed.

---

## 5. Phase D: Seeding Catalogue Data

Once the backend is live and connected to PostgreSQL:
Run the seed script against the database. It uses the migration role when `MIGRATION_DATABASE_URL` is set (Verified in source: `docs/database-roles.md` step 4), so set both URLs, with the external host name:

```bash
DATABASE_URL="<External URL, application role>" MIGRATION_DATABASE_URL="<External URL, owner role>" npm run db:seed
```

This populates the initial subject topics, lessons, and batch cohorts into production.

---

## 6. Phase E: Connecting Cloudflare Pages Frontend

1. Go to **Cloudflare Dashboard** → **Workers & Pages** → click your `sridha-academy` Pages project.
2. Navigate to **Settings** → **Environment variables**.
3. Under **Production**, set:
   - `VITE_API_URL` = `https://api.sridhaacademy.com/api`
4. Trigger a fresh deployment:
   - Go to **Deployments** tab → click **Retry deployment** on the latest build, or push a commit to `main`.
5. Once complete, visit `https://sridhaacademy.com/batches` and verify that live topics and batches load seamlessly.

---

## 7. Production Smoke-Test Checklist

Verify each critical path after deployment:

- [ ] **Health Check**: `GET https://api.sridhaacademy.com/api/health` returns `status: ok` and `database: connected`.
- [ ] **CORS Preflight**: `OPTIONS https://api.sridhaacademy.com/api/auth/login` with `Origin: https://sridhaacademy.com` returns `204 No Content`, `Access-Control-Allow-Credentials: true` and `Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS` (Verified in source: `api/src/app/app.ts:64-87`).
- [ ] **Catalogue Discovery**: Visiting `https://sridhaacademy.com/batches` renders live topics without error alerts.
- [ ] **Staff sign-in**: Request a link at `/admin-sign-in` with a staff email, open it, and verify the session cookie (`leta_session`) is received with `HttpOnly`, `Secure` and, with the production default, `SameSite=None; Partitioned`.
- [ ] **Session Restoration**: Refresh the browser; the staff member stays signed in and `/team/orders` loads.
- [ ] **Checkout**: A test-mode or small real checkout reaches "Payment received" without an account (checkout and verify are public: `/api/payments/checkout`, `/api/payments/verify`).
- [ ] **Waitlist**: Submit the enquiry form; verify the confirmation.
- [ ] **Sign out**: verify the session cookie is cleared.
