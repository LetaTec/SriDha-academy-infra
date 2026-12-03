// The only file that talks to Meta's Pixel script (Facebook and Instagram
// ads). Everything else calls the functions in events.ts, which forward the
// events Meta needs here. Meta's snippet for index.html is an inline script,
// which the site's Content-Security-Policy forbids, so the same steps are
// done here, from the site's own bundle.
//
// The Pixel reads the address of the page itself, which this site cannot
// clean the way it cleans Google's. So nothing is sent from a page that is
// not tracked (staff pages, sign-in links and password resets, whose
// addresses can hold one-time tokens).

import { isTrackedPath } from './sanitize';

type Fbq = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void;
  queue: unknown[];
  push: Fbq;
  loaded: boolean;
  version: string;
  disablePushState?: boolean;
};

declare global {
  interface Window {
    fbq?: Fbq;
    _fbq?: Fbq;
  }
}

const PIXEL_ORIGIN = 'https://connect.facebook.net';

export const metaPixelScriptSelector = `script[src^="${PIXEL_ORIGIN}/"]`;

let loadedId: string | null = null;
let active = false;

export const isMetaPixelActive = () => active;

// Loads Meta's script and starts the Pixel. Safe to call again: it never
// adds a second script or starts the Pixel twice; after a withdrawal it
// only gives consent back. Page views are sent by this site, so Meta's own
// history tracking is switched off (it would count every page twice), and so
// is its automatic set-up, which would report button clicks and page
// details on its own.
export const loadMetaPixel = (pixelId: string) => {
  // One Pixel per page load
  if (loadedId !== null && loadedId !== pixelId) return;

  if (typeof window.fbq !== 'function') {
    // Meta's stub: calls wait in a queue until the script has loaded. It
    // must keep `arguments`, which is what the script reads.
    const fbq = function () {
      // eslint-disable-next-line prefer-rest-params
      const args = arguments;
      if (fbq.callMethod) fbq.callMethod(...Array.from(args));
      else fbq.queue.push(args);
    } as Fbq;
    fbq.push = fbq;
    fbq.loaded = true;
    fbq.version = '2.0';
    fbq.queue = [];
    fbq.disablePushState = true;
    window.fbq = fbq;
    window._fbq = window._fbq ?? fbq;
  }

  if (loadedId === null) {
    window.fbq('set', 'autoConfig', false, pixelId);
    window.fbq('init', pixelId);
    loadedId = pixelId;
  } else {
    window.fbq('consent', 'grant');
  }
  active = true;

  if (!document.querySelector(metaPixelScriptSelector)) {
    const script = document.createElement('script');
    script.async = true;
    script.src = `${PIXEL_ORIGIN}/en_US/fbevents.js`;
    document.head.append(script);
  }
};

const expireCookie = (name: string, domain?: string) => {
  document.cookie = `${name}=; Max-Age=0; Path=/${domain ? `; Domain=${domain}` : ''}; SameSite=Lax`;
};

// Stops sending and removes Meta's cookies, when a visitor withdraws consent
export const unloadMetaPixel = () => {
  active = false;
  try {
    window.fbq?.('consent', 'revoke');
  } catch {
    // the script may have been blocked; there is nothing to stop
  }
  const host = window.location.hostname;
  const parts = host.split('.');
  const parent = parts.length > 2 ? parts.slice(-2).join('.') : host;
  for (const name of ['_fbp', '_fbc']) {
    expireCookie(name);
    expireCookie(name, host);
    expireCookie(name, `.${parent}`);
  }
};

type Params = Readonly<Record<string, unknown>>;

const contentIds = (params: Params) =>
  Array.isArray(params.items)
    ? params.items
        .map(item => (item as { item_id?: unknown }).item_id)
        .filter((id): id is string => typeof id === 'string')
    : [];

const commerce = (params: Params) => {
  const ids = contentIds(params);
  return {
    content_ids: ids,
    content_type: 'product',
    num_items: ids.length,
    currency: params.currency,
    ...(typeof params.value === 'number' ? { value: params.value } : {}),
  };
};

// The site's events (Google's names, already scrubbed of anything personal)
// as Meta's standard events. Events Meta has no use for are not sent.
const META_EVENTS: Readonly<
  Record<string, (params: Params) => [string, Params]>
> = {
  page_view: () => ['PageView', {}],
  view_item: params => ['ViewContent', commerce(params)],
  begin_checkout: params => ['InitiateCheckout', commerce(params)],
  add_payment_info: params => ['AddPaymentInfo', commerce(params)],
  purchase: params => ['Purchase', commerce(params)],
  sign_up: () => ['CompleteRegistration', {}],
};

export const sendMetaEvent = (name: string, params: Params) => {
  if (!active || typeof window.fbq !== 'function') return;
  if (!isTrackedPath(window.location.pathname)) return;
  const toMeta = META_EVENTS[name];
  if (!toMeta) return;
  const [metaName, metaParams] = toMeta(params);
  // A purchase carries the payment's id, so Meta counts it once even if it
  // is also reported from the server one day
  const options =
    name === 'purchase' && typeof params.transaction_id === 'string'
      ? { eventID: params.transaction_id }
      : undefined;
  if (options) window.fbq('track', metaName, metaParams, options);
  else window.fbq('track', metaName, metaParams);
};

// For tests: forget the Pixel, as on a fresh page load
export const resetMetaPixelForTests = () => {
  loadedId = null;
  active = false;
  delete window.fbq;
  delete window._fbq;
  document.querySelector(metaPixelScriptSelector)?.remove();
};
