// Google Analytics 4 for SriDha Academy. See docs/analytics/GA4_IMPLEMENTATION.md.
//
// initAnalytics is called once at start-up. With no Measurement ID it does
// nothing at all: no script, no storage, no consent bar. With one, analytics
// runs only while allowed: always when consent is not required, otherwise
// only after the visitor has accepted. A visitor who later declines gets
// Google's cookies and the stored campaign removed and nothing more is sent.

import {
  captureLanding,
  clearAttribution,
  persistAttribution,
} from './attribution';
import { readAnalyticsConfig, type AnalyticsConfig } from './config';
import { readConsent, subscribeToConsent } from './consent';
import { setAnalyticsActive, trackPageView } from './events';
import { loadGtag, unloadGtag } from './gtag';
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
export { readAnalyticsConfig, type AnalyticsConfig } from './config';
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

const isAllowed = (config: AnalyticsConfig) =>
  config.consentMode === 'not_required' || readConsent() === 'granted';

// Started at most once per page load: a second call returns the first one's
// stop function and changes nothing (so page views cannot be doubled).
// Returns that stop function (used by tests), or null when analytics is off.
let current: (() => void) | null = null;

export const initAnalytics = (router: RouterLike) => {
  if (current) return current;
  const config = readAnalyticsConfig();
  if (!config) return null;

  // Read the campaign from the address the visitor arrived on, before the
  // app can change it. Kept in memory until consent lets it be stored.
  captureLanding(new URL(window.location.href));

  let stopPageViews: (() => void) | null = null;

  const enable = () => {
    if (stopPageViews) return;
    loadGtag(config.measurementId);
    setAnalyticsActive(true);
    persistAttribution();
    stopPageViews = startPageViews(router, trackPageView);
  };

  const disable = () => {
    if (!stopPageViews) return;
    stopPageViews();
    stopPageViews = null;
    setAnalyticsActive(false);
    unloadGtag(config.measurementId);
    clearAttribution();
    clearPurchaseMemory();
  };

  const apply = () => (isAllowed(config) ? enable() : disable());
  apply();
  const unsubscribe = subscribeToConsent(apply);

  current = () => {
    unsubscribe();
    disable();
    current = null;
  };
  return current;
};
