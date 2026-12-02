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

The consent bar is `components/analytics/ConsentBar`, mounted in `SiteShell` and `AuthShell` (the policy pages); the footer has an "Analytics choices" control that reopens it.

## 2. Initialisation and page views

- `initAnalytics(router)` returns without doing anything when no valid ID is configured.
- `gtag('config', id, { send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false })`. The site sends its own `page_view`, so there is exactly one per route change.
- A page view fires when the router is idle and the **path** changed. Query-only changes (topic dialog, filters) do not fire one.
- `/team*`, `/admin-sign-in` and `/reset-password` (one-time tokens) are never reported, matched case-insensitively and after decoding, as the router does. Old links that only redirect (`/login`, `/register`, `/forgot-password`, `/my-learning`, `/refund-policy`, `/model-paper`) are not reported either, so a visit is not counted twice under a title that does not exist.
- `page_location` keeps origin, path and valid `utm_*` parameters only. `page_referrer` is the external site's origin on the first page view (no path or query) and the previous page's clean address afterwards.
- Titles: every route has a real document title, `SriDha Academy | <page>` (Home, Topics, About, Test Paper, Topic Test Paper, Topic Test, Checkout, Terms and Conditions, Privacy Policy, Contact, Page not found). A subject filter on the Topics page names the subject (`SriDha Academy | Mathematics`). One pure function, `pageTitleFor` (`web/src/utils/pageTitle.ts`), feeds both `document.title` (`app/documentTitle.ts`, updated on every navigation) and the `page_view` `page_title`, so they always agree. Titles come only from the path and a validated subject value, never from other query text. The static title in `index.html` remains for crawlers and the moment before the app starts.

## 3. Consent

Default `required`: nothing loads, no cookie is set and nothing is stored until the visitor presses **Accept analytics**. `VITE_GA_CONSENT_MODE=not_required` loads analytics without asking. "No thanks", or withdrawing from the footer, sets `ga-disable-<id>`, expires the `_ga` cookies, clears stored attribution and purchase memory. The bar links to the privacy policy, and "Analytics choices" at the foot of **every** page (the main site and the policy pages) brings it back, so withdrawing is as easy as accepting. Whether `required` is the right default for Indian visitors, and the policy wording, need legal review before production (open decision O6 in `docs/finance-platform-architecture.md`).

### Before consent, and a reload

The campaign in the arrival address is read into memory only. Before a choice, nothing is written: no cookie, no `localStorage`, no `sessionStorage` (tests assert this). Consequences, by design:

| Visitor does                                           | Campaign kept?                                                                                                |
| :----------------------------------------------------- | :------------------------------------------------------------------------------------------------------------ |
| Browses the site in the same tab, then accepts         | Yes (memory)                                                                                                  |
| Reloads while still on the campaign link, then accepts | Yes (the address still carries it)                                                                            |
| Moves to another page, reloads, then accepts           | No (it was never stored; keeping it would need a cookie or `sessionStorage`, which is storage before consent) |
| Accepts on the campaign link                           | Yes, stored for 90 / 30 days                                                                                  |

Consent is shared across tabs: a choice made in one tab reaches the others through the `storage` event, so withdrawing stops analytics everywhere in that browser.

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

| Event                                       | Trigger                                                                              | Source              | Parameters                                                                           | Status                         |
| :------------------------------------------ | :----------------------------------------------------------------------------------- | :------------------ | :----------------------------------------------------------------------------------- | :----------------------------- |
| `page_view`                                 | Router idle, path changed                                                            | `pageViews.ts`      | `page_location`, `page_title`, `page_path`, `page_referrer`                          | Implemented                    |
| `view_item_list`                            | Topic cards first shown (home, Topics page), once per mount                          | `TopicPreviewGrid`  | `item_list_id`, `item_list_name`, `items` (max 20)                                   | Implemented                    |
| `select_item`                               | Topic card clicked                                                                   | `TopicPreviewGrid`  | list id and name, one item with `index`                                              | Implemented                    |
| `view_item`                                 | Topic dialog opened                                                                  | `HomePage`          | one item, `currency`, `value`                                                        | Implemented                    |
| `sign_up`                                   | Account created and confirmed                                                        | `SignUpForm`        | `method: email_code`, attribution                                                    | Implemented                    |
| `login`                                     | Password sign-in succeeded (and only that)                                           | `SignInForm`        | `method: password`, attribution                                                      | Implemented                    |
| `password_reset_completed`                  | A forgotten password was replaced (it also signs the student in, but is not a login) | `ResetPasswordForm` | attribution                                                                          | Implemented, custom event      |
| `begin_checkout`                            | Checkout is payable (once)                                                           | `CheckoutPage`      | items, `currency`, `value`, attribution                                              | Implemented                    |
| `add_payment_info`                          | Razorpay order created                                                               | `CheckoutPage`      | `payment_type: razorpay`, items, `value`, attribution                                | Implemented                    |
| `purchase`                                  | `/payments/verify` returned `status: PAID`                                           | `CheckoutPage`      | `transaction_id` (payment id), `value` (rupees), `currency: INR`, items, attribution | Implemented                    |
| `scroll`, `click` (outbound, file download) | Enhanced Measurement in GA4                                                          | GA4 admin           | n/a                                                                                  | Not coded, to avoid duplicates |
| `refund`                                    | -                                                                                    | -                   | -                                                                                    | Not implemented (section 7)    |

Session restore and password reset never fire `login`, so login counts are honest. Items use `item_category` `topic_class` or `topic_test`, `item_category2` subject slug, `item_category3` level, `item_variant` batch name.

## 6. Purchase tracking and Razorpay

`purchase` fires only where the API has confirmed Razorpay's record: `POST /payments/verify` returns `status: PAID`. `AUTHORIZED` (still confirming), `FAILED` and errors never fire it. `value` is the amount the API charged (`checkout.amount.amountPaise`, including any discount) converted to rupees. `transaction_id` is the API's payment id, deduplicated per browser, so a reload, retry or second tab does not double count. Order creation, signature verification, webhooks, persistence and coupons are untouched.

Known gap, accepted for now by the owner (2 December 2026) provided it is documented: a student who pays and closes the tab before `/payments/verify` returns is confirmed by the webhook on the server but never reported to GA4. See section 7.

## 7. Evaluated, not implemented

- **Measurement Protocol (server-side purchase).** It would close the gap above and enable refunds, but needs a GA4 API secret (kept on the API only) and each visitor's `client_id` stored with the payment, which is a database migration and a new piece of stored identifier. Both affect payment records and student data, so it needs an owner decision. Until then browser-side `purchase` undercounts, and revenue in GA4 is not a ledger: use the payments tables for money.
- **Refunds.** Same dependency. Refunds happen server-side with no browser present.
- **Webhook-only captures** are not reported, for the same reason.

## 8. Privacy and security

- Never sent: name, email, phone, password, OTP, JWT, tokens, addresses, user ids. `scrub.ts` drops forbidden keys and values that look like emails, Indian mobile numbers or JWTs from every payload; tests cover it.
- Google Signals and ad personalisation are off in the tag.
- CSP (`web/public/_headers`): `script-src` gains `https://www.googletagmanager.com`; `img-src` gains `https://*.google-analytics.com` and `https://*.googletagmanager.com`; `connect-src` gains `https://*.google-analytics.com`, `https://*.analytics.google.com` and `https://*.googletagmanager.com`. No `unsafe-eval`, no new `unsafe-inline`, no bare wildcards. A test pins this.
- Analytics failures are swallowed; the site works with analytics blocked.
- The privacy policy page (`/privacy`) explains Google Analytics, the cookies and storage keys, and how to withdraw. It was written from what the code does and has not had legal review. The Terms (section 13) already refer to a Privacy Policy that did not exist as a page before this change.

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
- Consent default and wording need legal review.
- Attribution is stored only with consent. Before consent a campaign survives in-site browsing and a reload of the campaign link itself, but not a reload from another page (see section 3).
- `begin_checkout` is not replayed if it fires before consent; a purchase is marked as seen when it is sent, so a blocker removing `gtag` mid-session loses it for good.
- Titles are per route and subject filter, not per topic.

## 14. Next steps

Later: server-side Measurement Protocol with deduplication against the browser `purchase` (same `transaction_id`) and the visitor's consent recorded with the payment, so verified revenue is complete and refunds can be reported. The longer aim is one funnel from campaign to verified revenue (marketing, traffic, topic interest, sign-up, checkout, paid, retention), so each creator can be judged by paying students and revenue, not visits.

Owner decisions: consent default and wording; Measurement Protocol and refunds (migration for `client_id`); legal review of the privacy policy and consent bar wording. Then set the Cloudflare variable and apply the GA4 admin settings above.
