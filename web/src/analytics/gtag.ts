// The only file that talks to Google's script. Everything else calls the
// functions in events.ts. The snippet Google gives for index.html is an
// inline script, which the site's Content-Security-Policy forbids, so the
// same steps are done here, from the site's own bundle.

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
    // Google's own switch: set true, it sends nothing for that property
    [disableKey: `ga-disable-${string}`]: boolean | undefined;
  }
}

const GTAG_ORIGIN = 'https://www.googletagmanager.com';

export const gtagScriptSelector = `script[src^="${GTAG_ORIGIN}/gtag/js"]`;

let loadedId: string | null = null;

// Loads Google's script and configures the property. Safe to call again: it
// never adds a second script or a second configuration, and it puts gtag
// back if something removed it. Page views are sent by this site
// (send_page_view: false) so each carries a cleaned address, and Google's
// advertising features are switched off: this is measurement of the site,
// not ad targeting.
export const loadGtag = (measurementId: string) => {
  // One property per page load
  if (loadedId !== null && loadedId !== measurementId) return;
  loadedId = measurementId;
  window[`ga-disable-${measurementId}`] = false;

  if (typeof window.gtag !== 'function') {
    window.dataLayer = window.dataLayer ?? [];
    // gtag.js reads the dataLayer entries as Arguments objects; an array
    // pushed instead is ignored. So this must use `arguments`.
    window.gtag = function gtag() {
      // eslint-disable-next-line prefer-rest-params
      window.dataLayer?.push(arguments);
    };
    window.gtag('js', new Date());
    window.gtag('config', measurementId, {
      send_page_view: false,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
    });
  }

  if (!document.querySelector(gtagScriptSelector)) {
    const script = document.createElement('script');
    script.async = true;
    script.src = `${GTAG_ORIGIN}/gtag/js?id=${encodeURIComponent(measurementId)}`;
    document.head.append(script);
  }
};

// Google's cookies for this property: _ga and _ga_<id without "G-">
const gaCookieNames = (measurementId: string) => [
  '_ga',
  `_ga_${measurementId.replace(/^G-/, '')}`,
];

const expireCookie = (name: string, domain?: string) => {
  document.cookie = `${name}=; Max-Age=0; Path=/${domain ? `; Domain=${domain}` : ''}; SameSite=Lax`;
};

// Stops sending and removes Google's cookies, when a visitor withdraws consent
export const unloadGtag = (measurementId: string) => {
  window[`ga-disable-${measurementId}`] = true;
  const host = window.location.hostname;
  const parts = host.split('.');
  const parent = parts.length > 2 ? parts.slice(-2).join('.') : host;
  for (const name of gaCookieNames(measurementId)) {
    expireCookie(name);
    expireCookie(name, host);
    expireCookie(name, `.${parent}`);
  }
};
