# Google Analytics 4 implementation

Property: SriDha Academy. Measurement ID `G-TJ2WX8BWE7`, web stream `16463155127`, timezone Asia/Kolkata, currency INR. The website is `https://sridhaacademy.com`.

## 1. Architecture

Everything is in `web/src/analytics/`. Nothing in `api/` changed.

| File                | Role                                                                                                        |
| :------------------ | :---------------------------------------------------------------------------------------------------------- |
| `config.ts`         | Reads `VITE_GA_MEASUREMENT_ID` and `VITE_GA_CONSENT_MODE`; an absent or malformed ID means analytics is off |
| `consent.ts`        | The visitor's choice (`granted`, `denied`, `unknown`) in `localStorage` key `sridha.analytics.consent`      |
| `gtag.ts`           | Loads `gtag.js` once from the site's bundle (the CSP forbids inline scripts); unloads on withdrawal         |
| `sanitize.ts`       | Which paths are reported, and a safe page address and referrer                                              |
| `attribution.ts`    | Campaign capture, first and last touch                                                                      |
| `scrub.ts`          | Drops personal keys and values from every payload before it is sent                                         |
| `events.ts`         | The tracking functions; every send is wrapped so analytics can never throw into the site                    |
| `pageViews.ts`      | Page views from the router's `subscribe`, outside React                                                     |
| `purchaseDedupe.ts` | One purchase per `transaction_id`, remembered in memory and `localStorage` (last 100)                       |
| `items.ts`          | Maps catalogue previews to GA4 items                                                                        |
| `index.ts`          | `initAnalytics(router)`, called once from `main.tsx`; idempotent                                            |

The consent bar is `components/analytics/ConsentBar`, mounted in `SiteShell`; the footer has an "Analytics choices" control that reopens it.

## 2. Initialisation and page views

- `initAnalytics(router)` returns without doing anything when no valid ID is configured.
- `gtag('config', id, { send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false })`. The site sends its own `page_view`, so there is exactly one per route change.
- A page view fires when the router is idle and the **path** changed. Query-only changes (topic dialog, filters) do not fire one.
- `/team`, `/admin-sign-in` and `/reset-password` are never reported (they can carry one-time tokens).
- `page_location` keeps origin, path and valid `utm_*` parameters only. `page_referrer` is an external origin only.
- Titles: the site has one document title, so every page reports it. Per-page titles are a follow-up.

## 3. Consent

Default `required`: nothing loads, no cookie is set and nothing is stored until the visitor presses **Accept analytics**. `VITE_GA_CONSENT_MODE=not_required` loads analytics without asking. "No thanks", or withdrawing from the footer, sets `ga-disable-<id>`, expires the `_ga` cookies, clears stored attribution and purchase memory. Whether `required` is the right default for Indian visitors is a legal decision for the owner (open decision O6 in `docs/finance-platform-architecture.md`).

## 4. Campaign attribution

Parameters: `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`. A link counts as a campaign only when `utm_source` is valid.

| Touch | Kept    | Rule                                                                      |
| :---- | :------ | :------------------------------------------------------------------------ |
| First | 90 days | Written once, never overwritten while valid                               |
| Last  | 30 days | Replaced by each new valid campaign link; a direct visit does not replace |

Values are lower-cased and limited to plain labels (letters, digits, `_`, `-`, `.`). Emails, phone-like values and runs of eight or more digits are dropped. The landing URL is read into memory; storage (`sridha.attribution.v1`) is written only with consent.

Both touches are attached to `sign_up`, `login`, `begin_checkout`, `add_payment_info` and `purchase` as flat parameters: `first_touch_source|medium|campaign|content|term`, `last_touch_*`, `first_touch_landing_page`. Register them as **event-scoped custom dimensions** in GA4 or they will not appear in reports.

Rashi Tyagi campaign link:
`https://sridhaacademy.com/?utm_source=instagram&utm_medium=influencer&utm_campaign=rashi_tyagi_dec2026&utm_content=reel_story_dm`

## 5. Event matrix

| Event                                       | Trigger                                                     | Source                            | Parameters                                                                           | Status                         |
| :------------------------------------------ | :---------------------------------------------------------- | :-------------------------------- | :----------------------------------------------------------------------------------- | :----------------------------- |
| `page_view`                                 | Router idle, path changed                                   | `pageViews.ts`                    | `page_location`, `page_title`, `page_path`, `page_referrer`                          | Implemented                    |
| `view_item_list`                            | Topic cards first shown (home, Topics page), once per mount | `TopicPreviewGrid`                | `item_list_id`, `item_list_name`, `items` (max 20)                                   | Implemented                    |
| `select_item`                               | Topic card clicked                                          | `TopicPreviewGrid`                | list id and name, one item with `index`                                              | Implemented                    |
| `view_item`                                 | Topic dialog opened                                         | `HomePage`                        | one item, `currency`, `value`                                                        | Implemented                    |
| `sign_up`                                   | Account created and confirmed                               | `SignUpForm`                      | `method: email_code`, attribution                                                    | Implemented                    |
| `login`                                     | Password sign-in or password reset succeeded                | `SignInForm`, `ResetPasswordForm` | `method: password` or `password_reset`, attribution                                  | Implemented                    |
| `begin_checkout`                            | Checkout is payable (once)                                  | `CheckoutPage`                    | items, `currency`, `value`, attribution                                              | Implemented                    |
| `add_payment_info`                          | Razorpay order created                                      | `CheckoutPage`                    | `payment_type: razorpay`, items, `value`, attribution                                | Implemented                    |
| `purchase`                                  | `/payments/verify` returned `status: PAID`                  | `CheckoutPage`                    | `transaction_id` (payment id), `value` (rupees), `currency: INR`, items, attribution | Implemented                    |
| `scroll`, `click` (outbound, file download) | Enhanced Measurement in GA4                                 | GA4 admin                         | n/a                                                                                  | Not coded, to avoid duplicates |
| `refund`                                    | -                                                           | -                                 | -                                                                                    | Not implemented (section 7)    |

Session restore does not fire `login`. Items use `item_category` `topic_class` or `topic_test`, `item_category2` subject slug, `item_category3` level, `item_variant` batch name.

## 6. Purchase tracking and Razorpay

`purchase` fires only where the API has confirmed Razorpay's record: `POST /payments/verify` returns `status: PAID`. `AUTHORIZED` (still confirming), `FAILED` and errors never fire it. `value` is the amount the API charged (`checkout.amount.amountPaise`, including any discount) converted to rupees. `transaction_id` is the API's payment id, deduplicated per browser, so a reload, retry or second tab does not double count. Order creation, signature verification, webhooks, persistence and coupons are untouched.

Known gap: a student who pays and closes the tab before `/payments/verify` returns is confirmed by the webhook on the server but never reported to GA4. See section 7.

## 7. Evaluated, not implemented

- **Measurement Protocol (server-side purchase).** It would close the gap above and enable refunds, but needs a GA4 API secret (kept on the API only) and each visitor's `client_id` stored with the payment, which is a database migration and a new piece of stored identifier. Both affect payment records and student data, so it needs an owner decision. Until then browser-side `purchase` undercounts, and revenue in GA4 is not a ledger: use the payments tables for money.
- **Refunds.** Same dependency. Refunds happen server-side with no browser present.
- **Webhook-only captures** are not reported, for the same reason.

## 8. Privacy and security

- Never sent: name, email, phone, password, OTP, JWT, tokens, addresses, user ids. `scrub.ts` drops forbidden keys and values that look like emails, Indian mobile numbers or JWTs from every payload; tests cover it.
- Google Signals and ad personalisation are off in the tag.
- CSP (`web/public/_headers`): `script-src` gains `https://www.googletagmanager.com`; `img-src` gains `https://*.google-analytics.com` and `https://*.googletagmanager.com`; `connect-src` gains `https://*.google-analytics.com`, `https://*.analytics.google.com` and `https://*.googletagmanager.com`. No `unsafe-eval`, no new `unsafe-inline`, no bare wildcards. A test pins this.
- Analytics failures are swallowed; the site works with analytics blocked.
- The privacy policy should mention Google Analytics and the cookies (owner/legal task).

## 9. Configuration

| Variable                 | Meaning                                                                                            |
| :----------------------- | :------------------------------------------------------------------------------------------------- |
| `VITE_GA_MEASUREMENT_ID` | `G-TJ2WX8BWE7`. Public by nature. Unset means analytics off. Set in Cloudflare Pages, then rebuild |
| `VITE_GA_CONSENT_MODE`   | `required` (default) or `not_required`                                                             |

## 10. GA4 admin settings code cannot control

1. Data stream > Enhanced measurement: turn **off** "Page changes based on browser history events" (it would double our `page_view`). Leave scrolls, outbound clicks and file downloads on.
2. Admin > Data collection: review Google signals (off in the tag) and set data retention (14 months recommended).
3. Register custom dimensions (event scope): `first_touch_source`, `first_touch_medium`, `first_touch_campaign`, `first_touch_content`, `first_touch_term`, `last_touch_*` (same five), `first_touch_landing_page`.
4. Mark `purchase` as a key event (it is by default) and confirm the currency is INR.

## 11. Testing

- Unit and component: `web/src/analytics/*.test.ts`, `ConsentBar.test.tsx`, `CheckoutPage.analytics.test.tsx`, `AccountDialog.analytics.test.tsx`.
- Browser: `web/e2e/analytics.spec.ts` (off by default: no Google request, no bar, nothing stored, even on a campaign link).
- Guards proven by temporarily breaking each and watching tests fail: paid-only purchase, purchase dedupe, consent gate, CSP list.
- Manual: see the checklist below. Run it with the ID set locally and DebugView open.

## 12. Manual verification checklist

1. Build with `VITE_GA_MEASUREMENT_ID` set. Open the campaign link in a clean browser: the bar shows, DevTools Network shows no Google request.
2. Accept: one `gtag/js?id=G-TJ2WX8BWE7` request and one `page_view` (GA4 DebugView, or the `/g/collect` request).
3. Browse topics: `view_item_list`, `select_item`, `view_item`. Changing a filter or opening a dialog adds no `page_view`.
4. Sign up and sign in: one `sign_up` / `login` each; refresh while signed in adds no `login`.
5. Checkout with Razorpay test mode: `begin_checkout`, `add_payment_info`, then one `purchase` with a unique `transaction_id` and INR value. Reload the success page: no second `purchase`.
6. Fail a payment: no `purchase`.
7. "Analytics choices" in the footer > No thanks: no further requests, `_ga` cookies gone.
8. Visit `/admin-sign-in?token=x`: nothing reported, token not in any request.

## 13. Known limitations

- Browser-side only: ad blockers and declined consent lose events; closing the tab before verification loses a purchase (section 7).
- One document title for all pages.
- Consent default and wording need legal review.
- Attribution is stored only with consent. The landing campaign is held in memory until the visitor accepts, so a reload before accepting loses it.

## 14. Next steps

Owner decisions: consent default and wording; Measurement Protocol and refunds (migration for `client_id`); privacy policy text; per-page titles. Then set the Cloudflare variable and apply the GA4 admin settings above.
