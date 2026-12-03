// The events SriDha reports, as small typed functions. Components call
// these and never touch gtag. Every event passes through sendEvent, which
// sends nothing unless analytics is switched on (configured and, where
// required, consented to) and removes anything that looks personal.

import { attributionParams } from './attribution';
import { isMetaPixelActive, sendMetaEvent } from './metaPixel';
import { claimPurchase } from './purchaseDedupe';
import { scrubObject, type EventValue } from './scrub';

export const ANALYTICS_CURRENCY = 'INR';

let active = false;

export const setAnalyticsActive = (next: boolean) => {
  active = next;
};

// True while anything is measuring: Google Analytics or the Meta Pixel
export const isAnalyticsActive = () => active || isMetaPixelActive();

type EventParams = { [key: string]: EventValue };

// Analytics must never be able to break the site: a failure here (blocked
// storage, a script blocker replacing gtag) is swallowed, so a sign-up or a
// payment that has just succeeded is never reported to the student as an
// error.
export const sendEvent = (name: string, params: EventParams = {}) => {
  let clean: EventParams;
  try {
    clean = scrubObject(params);
  } catch {
    return;
  }
  try {
    if (active && typeof window.gtag === 'function') {
      window.gtag('event', name, clean);
    }
  } catch {
    // nothing to do
  }
  try {
    sendMetaEvent(name, clean);
  } catch {
    // nothing to do
  }
};

// What is sold. A class is a seat in a batch or a pre-registration for a
// topic; a test is one attempt at a topic's test.
export type AnalyticsItem = {
  id: string;
  name: string;
  kind: 'class' | 'test';
  // The subject key and the level, when known (not on every screen)
  subject?: string;
  level?: string | null;
  // The batch, when one is chosen
  batchName?: string | null;
  // The fee in paise; null when the topic has no fee yet
  pricePaise: number | null;
};

// Rupees from paise, to the paisa
export const toRupees = (paise: number) => Math.round(paise) / 100;

const toGa4Item = (
  item: AnalyticsItem,
  extra: EventParams = {},
): EventParams => ({
  item_id: item.id,
  item_name: item.name,
  item_category: item.kind === 'test' ? 'topic_test' : 'topic_class',
  ...(item.subject ? { item_category2: item.subject } : {}),
  ...(item.level ? { item_category3: item.level } : {}),
  ...(item.batchName ? { item_variant: item.batchName } : {}),
  ...(item.pricePaise !== null ? { price: toRupees(item.pricePaise) } : {}),
  quantity: 1,
  ...extra,
});

const valueOf = (items: readonly AnalyticsItem[]) =>
  items.reduce((sum, item) => sum + (item.pricePaise ?? 0), 0);

// ---------------------------------------------------------------------
// Page views (the caller has already cleaned the address)

export const trackPageView = (page: {
  location: string;
  path: string;
  title: string;
  referrer?: string;
}) =>
  sendEvent('page_view', {
    page_location: page.location,
    page_path: page.path,
    page_title: page.title,
    ...(page.referrer ? { page_referrer: page.referrer } : {}),
  });

// ---------------------------------------------------------------------
// Topics

const MAX_LISTED_ITEMS = 20;

export const trackViewItemList = (
  listId: string,
  listName: string,
  items: readonly AnalyticsItem[],
) => {
  if (items.length === 0) return;
  sendEvent('view_item_list', {
    item_list_id: listId,
    item_list_name: listName,
    items: items.slice(0, MAX_LISTED_ITEMS).map((item, index) =>
      toGa4Item(item, {
        index,
        item_list_id: listId,
        item_list_name: listName,
      }),
    ),
  });
};

export const trackSelectItem = (
  listId: string,
  listName: string,
  item: AnalyticsItem,
  index?: number,
) =>
  sendEvent('select_item', {
    item_list_id: listId,
    item_list_name: listName,
    items: [
      toGa4Item(item, {
        item_list_id: listId,
        item_list_name: listName,
        ...(index !== undefined ? { index } : {}),
      }),
    ],
  });

export const trackViewItem = (item: AnalyticsItem) =>
  sendEvent('view_item', {
    currency: ANALYTICS_CURRENCY,
    ...(item.pricePaise !== null ? { value: toRupees(item.pricePaise) } : {}),
    items: [toGa4Item(item)],
  });

// ---------------------------------------------------------------------
// Accounts. Only after the server has accepted the sign-up or sign-in.
// Nothing about the student is sent: no id, name, email or phone.

export const trackSignUp = (method: string) =>
  sendEvent('sign_up', { method, ...attributionParams() });

// A sign-in with an existing password. Only this is a login: session
// restore and a password reset are not, so login counts stay honest.
export const trackLogin = (method: string) =>
  sendEvent('login', { method, ...attributionParams() });

// A forgotten password was replaced. The reset also signs the student in,
// but that is reported as this event alone, never as a login.
export const trackPasswordReset = () =>
  sendEvent('password_reset_completed', { ...attributionParams() });

// ---------------------------------------------------------------------
// Checkout

export const trackBeginCheckout = (items: readonly AnalyticsItem[]) =>
  sendEvent('begin_checkout', {
    currency: ANALYTICS_CURRENCY,
    value: toRupees(valueOf(items)),
    items: items.map(item => toGa4Item(item)),
    ...attributionParams(),
  });

// The server has accepted the billing details and made the payment order;
// the payment window is about to open
export const trackAddPaymentInfo = (items: readonly AnalyticsItem[]) =>
  sendEvent('add_payment_info', {
    currency: ANALYTICS_CURRENCY,
    value: toRupees(valueOf(items)),
    payment_type: 'razorpay',
    items: items.map(item => toGa4Item(item)),
    ...attributionParams(),
  });

// ---------------------------------------------------------------------
// Purchase. Called only when the API has confirmed that Razorpay captured
// the payment. transaction_id is the payment's own id; the amount is what
// the API charged (paise from the server, never recomputed here).

export const trackPurchase = (purchase: {
  transactionId: string;
  amountPaise: number;
  items: readonly AnalyticsItem[];
  // A coupon's code, if one was used (none exists yet)
  coupon?: string;
}) => {
  if (!isAnalyticsActive()) return false;
  if (!claimPurchase(purchase.transactionId)) return false;
  sendEvent('purchase', {
    transaction_id: purchase.transactionId,
    currency: ANALYTICS_CURRENCY,
    value: toRupees(purchase.amountPaise),
    ...(purchase.coupon ? { coupon: purchase.coupon } : {}),
    items: purchase.items.map(item => toGa4Item(item)),
    ...attributionParams(),
  });
  return true;
};
