# Meta Pixel

The Meta Pixel tells Meta (Facebook and Instagram ads) which ads bring students to the site and which of them go on to pay, so ads can be measured and aimed at people likely to enrol. It sits beside Google Analytics in `web/src/analytics` and follows the same rules (see `GA4_IMPLEMENTATION.md`).

## Turning it on

1. In Meta Events Manager, copy the Pixel ID (a number of about 15 or 16 digits).
2. In Cloudflare Pages, set `VITE_META_PIXEL_ID` to that number and redeploy. The ID is public; it is not a secret.
3. In Events Manager, Settings, switch **Automatic advanced matching** off. The site sends no names, emails or phone numbers, and this stops Meta collecting them from forms by itself.

Unset or malformed (anything but digits), the Pixel is off: nothing is loaded.

## How it behaves

|            |                                                                                                                                                                                                                                                                                        |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Consent    | Shares the analytics choice. With `VITE_GA_CONSENT_MODE=required` (the default) nothing loads from Meta and no Meta cookie is set until the visitor presses **Accept analytics**. The consent bar names the Meta Pixel when it is switched on.                                         |
| Withdrawal | "No thanks", or "Analytics choices" in the footer, calls `fbq('consent', 'revoke')`, expires `_fbp` and `_fbc`, and nothing more is sent.                                                                                                                                              |
| Loading    | `metaPixel.ts` builds Meta's stub and loads `connect.facebook.net/en_US/fbevents.js` from the site's bundle; the CSP allows no inline script. Meta's automatic set-up (`autoConfig`) and its own history tracking are off, so only the events below are sent, and each page view once. |
| Pages      | Nothing is sent from pages that are not tracked (staff pages, sign-in, registration, password reset and the other paths in `sanitize.ts`), because the Pixel reads the page address itself and those addresses can hold one-time tokens.                                               |

## Events

Every event goes through `sendEvent` in `events.ts`, which scrubs anything personal, then to Google (if configured) and to Meta (if configured).

| Site event         | Meta standard event    | Sent with                                                                                             |
| ------------------ | ---------------------- | ----------------------------------------------------------------------------------------------------- |
| `page_view`        | `PageView`             | nothing                                                                                               |
| `view_item`        | `ViewContent`          | topic id, price in rupees, `INR`                                                                      |
| `begin_checkout`   | `InitiateCheckout`     | topic id, price, `INR`                                                                                |
| `add_payment_info` | `AddPaymentInfo`       | topic id, price, `INR`                                                                                |
| `purchase`         | `Purchase`             | topic id, amount charged, `INR`; `eventID` is the Razorpay payment id, and a payment is reported once |
| `sign_up`          | `CompleteRegistration` | nothing                                                                                               |

Sign-ins and password resets are not sent to Meta.

## Ads and the enrolment link

Point ads at the topic or checkout links on sridhaacademy.com and add UTM parameters as usual (for example `?utm_source=facebook&utm_medium=paid_social&utm_campaign=class9_dec2026`). Google Analytics reads those; the Pixel measures the same visits for Meta. In Ads Manager, choose **Purchase** as the conversion for enrolment campaigns.

## Checking it

1. Build with `VITE_META_PIXEL_ID` set and open the site in a clean browser: the bar names the Meta Pixel and DevTools Network shows no request to Facebook.
2. Accept: `fbevents.js` loads and a `PageView` goes to `www.facebook.com/tr`. Events Manager, Test events, shows it within a minute.
3. Open a topic (`ViewContent`), start a checkout (`InitiateCheckout`), pay a test amount (`Purchase` with the payment id).
4. Footer, Analytics choices, No thanks: `_fbp` is gone and nothing more is sent.
