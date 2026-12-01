# Payment operations runbook

Status: Current (2026-11-28, branch `chore/production-readiness`, HEAD `91b1335`). Owner: the finance admin on duty, with the engineer on call. Every statement was checked against the source named beside it; where a fact lives only in the Razorpay dashboard it is marked **Confirm in Razorpay dashboard**. Policies marked "engineering default" are not yet confirmed by the owner (`OWNER_DECISIONS_REQUIRED.md`, DEC-036 to DEC-038).

There is no web screen for payment exceptions or the reconciliation quarantine. Staff call the API from the browser console on a page of `https://sridhaacademy.com` (so the session cookie and the allowed origin are sent). Replace `API` with `https://api.sridhaacademy.com/api`. Who may call what: `viewPayments` (list), `manageRefunds` (resolve, refund), both for super admin and finance admin (`api/src/modules/auth/permissions.ts`).

## 1. What each exception kind means

A payment exception is a captured payment that could not simply confirm a seat. The money is recorded; the seat is not changed until staff decide. Each is opened once per payment and kind. Kinds are the `payment_exceptions.kind` values of migrations 030, 032, 033 and 035.

| Kind                                  | What happened                                                                                                                                                                                                   | Seat state while open                                            |
| :------------------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------- |
| `CAPTURED_FOR_CONFIRMED_SEAT`         | The buyer paid again for a seat that is already confirmed (a double payment).                                                                                                                                   | The existing seat stays confirmed.                               |
| `CAPTURED_FOR_FULL_BATCH`             | The payment was captured after the batch filled.                                                                                                                                                                | Not confirmed (payment pending).                                 |
| `CAPTURED_FOR_UNAVAILABLE_BATCH`      | The payment was captured for a batch that is inactive, upcoming or already started.                                                                                                                             | Not confirmed.                                                   |
| `CAPTURED_THEN_REFUNDED`              | When the capture was processed, Razorpay already reported money refunded (in full or in part), or a refund is on record, or a refund event arrived before the payment was known (engineering default, DEC-036). | Not confirmed.                                                   |
| `REFUNDED_AFTER_SEAT_CONFIRMED`       | A confirmed seat's payment was then refunded in full (processed refunds cover the amount).                                                                                                                      | Stays confirmed until staff decide; never revoked automatically. |
| `PARTIAL_REFUND_AFTER_SEAT_CONFIRMED` | A confirmed seat's payment was refunded in part (processed refunds above zero, below the amount). Added by migration 035.                                                                                       | Stays confirmed; staff can only acknowledge.                     |

The `details` field of each case carries the reason (for example `availability`, `batchId`, `capacity`, `seatsTaken`, and for refund kinds `providerRefundedPaise` and `fullyRefunded`, which are history, not input). Only **processed** refunds count as money returned: a pending refund (`PENDING` or `REQUIRES_REVIEW`) may still succeed or fail, and a `FAILED` refund never moved money (Verified in source: `paymentExceptions.service.ts:55-58`, `payments.lifecycle.ts:183-193`).

Until a case is resolved the buyer cannot start a new checkout for that seat: they get a neutral `409 CHECKOUT_UNAVAILABLE` (Verified in source: `payments.service.ts:244-293`).

## 2. Which resolutions are allowed

Copied from the comment at the top of `api/src/modules/finance/paymentExceptions.service.ts` (lines 55-80). All resolve only an **OPEN** exception, once, with a note of 3 to 1000 characters. Every resolution is final and audited (actor, time, reason, previous and new state, and the refund state it was judged on).

```
kind                            REFUNDED       SEAT_CONFIRMED          NO_ACTION  SEAT_REVOKED
CAPTURED_FOR_CONFIRMED_SEAT     processed>=amt no                      yes        no
CAPTURED_FOR_FULL_BATCH         processed>=amt seat waiting, no refund yes        no
                                               (processed or pending),
                                               batch open with room
CAPTURED_FOR_UNAVAILABLE_BATCH  processed>=amt no                      yes        no
CAPTURED_THEN_REFUNDED          processed>=amt see below               yes        no
REFUNDED_AFTER_SEAT_CONFIRMED   no             no                      yes        seat CONFIRMED, processed>=amt,
                                                                                  no blocking exception
PARTIAL_REFUND_AFTER_SEAT_      no             no                      yes (only) no
  CONFIRMED
```

`CAPTURED_THEN_REFUNDED`, `SEAT_CONFIRMED` (the academy still holds the money):

- processed >= amount: refused (the `REFUNDED` path);
- any pending refund: refused, wait for Razorpay to settle it;
- unmatched refund events: refused until they are imported;
- no clean refund sync since the exception opened: refused;
- Razorpay reported a refund at capture (`providerRefundedPaise` in the case details) that is larger than the refunds on record (processed, pending and failed together): refused. Razorpay's payment record and its refund list disagree, which is an inconsistency to inspect in the Razorpay dashboard, not a case where the academy holds the money. A refund that later failed is still on record, so it does not trigger this (Verified in source: `paymentExceptions.service.ts`; added after the independent review);
- otherwise (every known refund `FAILED`, none, or only a partial one processed): allowed, then the same seat, batch and capacity gates as any seat confirmation.

Other facts about these resolutions (Verified in source: `paymentExceptions.service.ts`):

- `REFUNDED` needs processed refunds to cover the full payment. Request the refund first from the refunds desk (`POST ${API}/finance/payments/<paymentId>/refunds` with `{ "reason": "..." }`, optionally `amountPaise` and a `requestKey` UUID).
- `SEAT_CONFIRMED` locks the batch, needs the seat still waiting for payment, the batch open and with room. There is no admin screen for capacity. To add a seat, raise the batch's capacity first, which is a database change that needs owner approval. The student and finance receive the usual confirmation emails.
- `SEAT_REVOKED` locks the batch and the seat, requires the seat to be `CONFIRMED` and exactly one changed row. Otherwise it answers `409 PAYMENT_EXCEPTION_SEAT_CHANGED` and resolves nothing. It frees the seat. **No email is sent to the student**: that is not implemented (`OWNER_DECISIONS_REQUIRED.md`, R6).
- An invalid choice answers `400` with `PAYMENT_EXCEPTION_RESOLUTION_INVALID` and a message that says why.
- A payment with an open exception, or resolved other than `SEAT_CONFIRMED`, or with any refund that has not failed, is never invoiced (DEC-035, DEC-036). Invoicing is off in any case (`INVOICING_ENABLED=false`).

### Calls

List open cases, then resolve one:

```js
await (
  await fetch(`${API}/finance/payment-exceptions?status=OPEN`, {
    credentials: 'include',
  })
).json();

await fetch(`${API}/finance/payment-exceptions/<id>/resolve`, {
  method: 'POST',
  credentials: 'include',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ resolution: 'NO_ACTION', note: '<what was done>' }),
});
```

Query parameters: `status` (`OPEN` or `RESOLVED`), `limit` (1 to 200, default 50), `offset`. Reconcile pending refunds immediately with `POST ${API}/finance/refunds/reconcile` and body `{}`. Read the audit trail (super admin only) at `GET ${API}/finance/audit-log`.

## 3. Reading the reconciliation quarantine

`GET ${API}/finance/reconciliation-quarantine` (permission `viewPayments`; query `limit` and `offset`) lists payments that background reconciliation gave up on:

```js
await (
  await fetch(`${API}/finance/reconciliation-quarantine`, {
    credentials: 'include',
  })
).json();
```

Each entry: `paymentId`, `providerPaymentId` (Razorpay `pay_...`), `task`, `attempts`, `lastError`, `lastAttemptAt`, `quarantinedAt`, `amountPaise` (rupees = paise / 100) and `buyerEmail` (Verified in source: `api/src/contracts/finance.ts:252-262`).

- `task: REFUND_SYNC`: reading this payment's refunds from Razorpay kept failing. It is quarantined after **5 consecutive failures**; if the failure is "Razorpay unreachable" it must also have been failing for **a day**, so an outage does not quarantine healthy payments. A rejected sync (Razorpay sent malformed or foreign refund data) counts at once (`payments.providerRefunds.ts:161-195`).
- `task: FAILED_CAPTURE_CHECK`: asking Razorpay whether a payment recorded `FAILED` was captured after all kept failing.
- `lastError` is a short code recorded by the job (for `REFUND_SYNC`, `REJECTED` or `UNREADABLE`), not Razorpay's raw text.
- Quarantining writes an audit entry `RECONCILIATION_QUARANTINED` and logs `payments.refund_sync_quarantined` at error level (Sentry when configured).
- **A quarantined payment is skipped by the hourly sweeps but is not abandoned** (DEC-038). Once a week the hourly job re-reads up to 20 quarantined `REFUND_SYNC` payments, and staff can retry one at once with `POST ${API}/finance/reconciliation-quarantine/<paymentId>/retry` (permission `manageRefunds`, optional body `{ "note": "..." }`; audited as `RECONCILIATION_RETRY_REQUESTED`; 404 if the payment is not quarantined for `REFUND_SYNC`). A clean read lifts the quarantine; a failed one keeps it and restarts the week without a new audit entry. Either way, check the payment under its `pay_...` id in the Razorpay dashboard (**Confirm in Razorpay dashboard**: its status and refunds). If a refund exists that this system does not know, record the money movement through the refunds desk and ask the engineer to look at why the data was rejected (`GET ${API}/finance/audit-log`, Sentry). Do not edit database rows by hand.
- While a payment is quarantined for `REFUND_SYNC`, a `CAPTURED_THEN_REFUNDED` case on it cannot get the clean refund sync that `SEAT_CONFIRMED` needs, so retry the quarantined payment first (above). Once that retry is clean, `SEAT_CONFIRMED` can be considered; otherwise resolve it as `REFUNDED` or `NO_ACTION`.

## 4. What the hourly jobs do

All run inside the API process. Verified in source: `api/src/jobs/finance.ts`, `api/src/jobs/cleanup.ts`, `api/src/jobs/outbox.ts`.

| Job                                                                             | When                                             | What                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| :------------------------------------------------------------------------------ | :----------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Finance jobs (strict order, one tick at a time; an overlapping tick is skipped) | First run 5 minutes after start, then hourly     | In order: `expireStalePayments`, `reconcileFailedPayments`, `reconcilePendingRefunds`, `reconcileRefundedCaptures`, `reconcileMissingInvoices` (does nothing while invoicing is off). A failing step is logged and the next still runs.                                                                                                                                                                                                 |
| `expireStalePayments`                                                           | hourly                                           | Marks abandoned payments `EXPIRED`, but only after asking Razorpay about the order: a captured payment found there is applied as a capture instead. Expiry is after 96 hours. A refunded payment counts as captured only if Razorpay's `captured` flag is true (`payments.expiry.ts:25-45`).                                                                                                                                            |
| `reconcileFailedPayments`                                                       | hourly (DEC-038 D3)                              | Looks at payments recorded `FAILED` within the last 7 days and older than 1 hour, asks about each at most every 6 hours, at most 100 per run. Exactly one captured payment on the order is applied through the normal capture path. More than one: nothing is applied, an error is logged and the audit log records it for a person. Razorpay unreachable counts as a failed attempt toward quarantine (`payments.expiry.ts:186-202`).  |
| `reconcilePendingRefunds`                                                       | hourly, and on `POST /finance/refunds/reconcile` | Polls refunds still `PENDING` after 30 minutes. A refund missing from Razorpay's list for over 24 hours becomes `REQUIRES_REVIEW`; absence never marks a refund failed (`payments.refunds.reconciliation.ts`).                                                                                                                                                                                                                          |
| `reconcileRefundedCaptures`                                                     | hourly                                           | Reads Razorpay refunds for open `CAPTURED_THEN_REFUNDED` cases first (up to 50), then a daily 90-day discovery window and a paginated historical sweep, records each refund through the same validated path as a webhook (no double records), and opens `REFUNDED_AFTER_SEAT_CONFIRMED` or `PARTIAL_REFUND_AFTER_SEAT_CONFIRMED` for confirmed seats. Failing payments count toward quarantine (`payments.providerRefunds.ts:386-420`). |
| Clean-up                                                                        | first run 1 minute after start, then hourly      | Deletes expired sessions, reset tokens, staff sign-in links and sign-up codes. It leaves unpaid seats alone.                                                                                                                                                                                                                                                                                                                            |
| Email outbox worker                                                             | every 15 seconds                                 | Sends queued emails (sign-up codes, confirmations, finance copies). Payment requests never send mail inline.                                                                                                                                                                                                                                                                                                                            |

Because the first finance run is five minutes after start, a deploy delays reconciliation slightly; it does not skip it.

## 5. Safe order for resolving `CAPTURED_THEN_REFUNDED` cases

The principle (DEC-038): decisions use the **current** refund state, never the snapshot from when the case opened. Do these steps in order, and stop at the first refusal; each refusal message says what is missing.

1. **List the open case** (section 2) and note `id`, `paymentId`, `providerPaymentId`, `amountPaise` and `buyerEmail`.
2. **Check the quarantine** (section 3) for that `paymentId`. If it is there, handle that first.
3. **Check the payment in the Razorpay dashboard** under its `pay_...` id: how much was refunded and whether each refund is processed, pending or failed. **Confirm in Razorpay dashboard**; the repository only holds what Razorpay reported.
4. **Bring this system up to date.** `POST ${API}/finance/refunds/reconcile` with `{}` updates refunds this system already knows are pending. Refunds it does not yet know come from the hourly `reconcileRefundedCaptures` job, which handles open `CAPTURED_THEN_REFUNDED` cases first. Wait for the next hourly run before resolving (the first run after a start is 5 minutes in).
5. **Look at the refund state** on the refunds desk (`GET ${API}/finance/refunds` and `/finance/refunds/<id>`) for this payment. Then pick the path:
   - **Money fully returned** (processed refunds cover the amount): resolve `REFUNDED`. This is the usual end of a double payment or a cancelled order.
   - **Some refund still pending:** wait. Neither `REFUNDED` nor `SEAT_CONFIRMED` will be accepted while a refund is pending.
   - **Every refund failed, or no refund exists, or only part was returned,** and the academy decides the student keeps the seat (engineering default allows it; owner confirmation pending, R3): resolve `SEAT_CONFIRMED`. The batch must be open with room (raise the capacity first if staff agree), the seat must still be waiting, and the refund sync must have run cleanly since the case opened.
   - **The academy decides the student should be refunded after all:** request the full refund from the refunds desk, wait until it is processed, then resolve `REFUNDED`. A refund that fails leaves the case open and resolvable: look again from step 3.
   - **Settled outside this system:** resolve `NO_ACTION` with a note that says how. This blocks invoicing for the payment.
6. **Write a specific note.** It is kept in the audit log with the refund state the decision was judged on.
7. **Do not edit the database** to move a case along. If a step is refused in a way the message does not explain, stop and ask engineering.

For `REFUNDED_AFTER_SEAT_CONFIRMED` the choice is `SEAT_REVOKED` (frees the seat; the student is not emailed) or `NO_ACTION` (they keep it). For `PARTIAL_REFUND_AFTER_SEAT_CONFIRMED` the only choice is `NO_ACTION` (acknowledge).

## 6. Webhook events

The events the code handles are listed in `docs/deployment.md` (Step 4: Razorpay webhook). **Confirm in Razorpay dashboard** that they are enabled. A webhook whose money fields are unusable (missing, negative, fractional, beyond a safe integer) on a payment-state event (`payment.authorized`, `payment.captured`, `payment.failed`, `order.paid`) is stored with outcome `REJECTED_MISMATCH` and applied to nothing; it is not an error for Razorpay (Verified in source: `payments.webhook.ts:86-96`, `:160-188`).

## 7. Migrations behind these features

| Migration                         | What it does                                                                                                                                                                        | Lock impact                                                                       |
| :-------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------- |
| 033 `payment_exceptions_refunds`  | Widens the `payment_events` outcome check and the `payment_exceptions` kind and resolution checks (adds `CAPTURED_THEN_REFUNDED`, `REFUNDED_AFTER_SEAT_CONFIRMED`, `SEAT_REVOKED`). | Brief exclusive lock on `payment_events`; `lock_timeout = '10s'`.                 |
| 034 `refund_reconciliation_state` | New tables `finance_job_cursors` and `payment_refund_syncs`, and index `payments_paid_at_id_idx`.                                                                                   | `lock_timeout = '10s'`; the foreign key and index take brief locks on `payments`. |
| 035 `payment_hardening`           | Widens the kind check (adds `PARTIAL_REFUND_AFTER_SEAT_CONFIRMED`); new table `payment_reconciliation_attempts` and a partial index on quarantined rows.                            | `lock_timeout = '10s'`; the foreign key takes a brief share lock on `payments`.   |

All three are additive and keep every existing row; they run at API start-up as the migration role. Undo steps are in the comments in `api/src/db/migrations.ts` (033 and 035 cannot be undone while rows use the new values). Do not revert in production; fix forward. Full deploy and rollback guidance: `docs/milestone-a-security-payment-integrity.md`.
