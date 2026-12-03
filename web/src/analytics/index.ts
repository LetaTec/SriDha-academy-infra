// Google Analytics 4 and the Meta Pixel for SriDha Academy. See
// docs/analytics/GA4_IMPLEMENTATION.md and docs/analytics/META_PIXEL.md.
//
// initAnalytics is called once at start-up. With neither a Measurement ID
// nor a Pixel ID it does nothing at all: no script, no storage, no consent
// bar. With either, each configured service runs only while allowed: always
// when consent is not required, otherwise only after the visitor has
// accepted. A visitor who later declines gets Google's and Meta's cookies
// and the stored campaign removed and nothing more is sent.

import {
  captureLanding,
  clearAttribution,
  persistAttribution,
} from './attribution';
import {
  readAnalyticsConfig,
  readMetaPixelConfig,
  readTrackingConsentMode,
  type ConsentMode,
} from './config';
import { readConsent, subscribeToConsent } from './consent';
import { setAnalyticsActive, trackPageView } from './events';
import { loadGtag, unloadGtag } from './gtag';
import { loadMetaPixel, unloadMetaPixel } from './metaPixel';
import { startPageViews, type RouterLike } from './pageViews';
import { clearPurchaseMemory } from './purchaseDedupe';

export {
  trackAddPaymentInfo,
  trackBeginCheckout,
  trackLogin,
  trackPasswordReset,
  trackPurchase,
  trackSelectItem,
  trackSignUp,
  trackViewItem,
  trackViewItemList,
  type AnalyticsItem,
} from './events';
export {
  readAnalyticsConfig,
  readMetaPixelConfig,
  readTrackingConsentMode,
  type AnalyticsConfig,
} from './config';
export { itemFromPreview, itemFromTopicContext } from './items';
export {
  clearConsent,
  isConsentPromptRequested,
  readConsent,
  requestConsentPrompt,
  subscribeToConsent,
  writeConsent,
  type ConsentChoice,
} from './consent';

const isAllowed = (consentMode: ConsentMode) =>
  consentMode === 'not_required' || readConsent() === 'granted';

// Started at most once per page load: a second call returns the first one's
// stop function and changes nothing (so page views cannot be doubled).
// Returns that stop function (used by tests), or null when analytics is off.
let current: (() => void) | null = null;

export const initAnalytics = (router: RouterLike) => {
  if (current) return current;
  const consentMode = readTrackingConsentMode();
  if (!consentMode) return null;
  const google = readAnalyticsConfig();
  const meta = readMetaPixelConfig();

  // Read the campaign from the address the visitor arrived on, before the
  // app can change it. Kept in memory until consent lets it be stored.
  captureLanding(new URL(window.location.href));

  let stopPageViews: (() => void) | null = null;

  const enable = () => {
    if (stopPageViews) return;
    if (google) {
      loadGtag(google.measurementId);
      setAnalyticsActive(true);
    }
    if (meta) loadMetaPixel(meta.pixelId);
    persistAttribution();
    stopPageViews = startPageViews(router, trackPageView);
  };

  const disable = () => {
    if (!stopPageViews) return;
    stopPageViews();
    stopPageViews = null;
    if (google) {
      setAnalyticsActive(false);
      unloadGtag(google.measurementId);
    }
    if (meta) unloadMetaPixel();
    clearAttribution();
    clearPurchaseMemory();
  };

  const apply = () => (isAllowed(consentMode) ? enable() : disable());
  apply();
  const unsubscribe = subscribeToConsent(apply);

  current = () => {
    unsubscribe();
    disable();
    current = null;
  };
  return current;
};
