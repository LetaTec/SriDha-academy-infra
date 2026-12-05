import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ATTRIBUTION_STORAGE_KEY,
  attributionParams,
  captureLanding,
  clearAttribution,
  cleanCampaignValue,
  FIRST_TOUCH_DAYS,
  getAttribution,
  LAST_TOUCH_DAYS,
  parseCampaign,
  persistAttribution,
  resetLandingForTests,
} from './attribution';
import { readAnalyticsConfig } from './config';
import { clearConsent, CONSENT_STORAGE_KEY, writeConsent } from './consent';
import {
  sendEvent,
  setAnalyticsActive,
  toRupees,
  trackLogin,
  trackPurchase,
  trackSignUp,
  type AnalyticsItem,
} from './events';
import { initAnalytics } from './index';
import { clearPurchaseMemory } from './purchaseDedupe';
import type { RouterLike } from './pageViews';
import { scrubObject } from './scrub';
import { isTrackedPath, safePageLocation } from './sanitize';

const MEASUREMENT_ID = 'G-TJ2WX8BWE7';
const RASHI_CAMPAIGN =
  'https://sridhaacademy.com/?utm_source=instagram&utm_medium=influencer&utm_campaign=rashi_tyagi_dec2026&utm_content=reel_story_dm';
const DAY = 24 * 60 * 60 * 1000;

type GtagCall = unknown[];
type EventCall = { name: string; params: Record<string, unknown> };

const dataLayer = () => (window.dataLayer ?? []) as GtagCall[];

const eventsNamed = (name: string): EventCall[] =>
  dataLayer()
    .filter(entry => entry[0] === 'event' && entry[1] === name)
    .map(entry => ({
      name,
      params: entry[2] as Record<string, unknown>,
    }));

const gtagScripts = () =>
  document.querySelectorAll('script[src*="googletagmanager.com/gtag/js"]');

// A router the analytics layer can watch, that tests can move around
const fakeRouter = (url: string) => {
  const first = new URL(url, 'https://sridhaacademy.com');
  const state = {
    initialized: true,
    location: { pathname: first.pathname, search: first.search },
    navigation: { state: 'idle' },
  };
  const listeners = new Set<(next: typeof state) => void>();
  const router: RouterLike = {
    state,
    subscribe: listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const go = (to: string, navigation = 'idle') => {
    const next = new URL(to, 'https://sridhaacademy.com');
    state.location = { pathname: next.pathname, search: next.search };
    state.navigation = { state: navigation };
    for (const listener of listeners) listener(state);
  };
  return { router, go };
};

const arriveAt = (url: string) => {
  const parsed = new URL(url, 'https://sridhaacademy.com');
  window.history.replaceState(null, '', parsed.pathname + parsed.search);
};

const resetPage = () => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  document.head.querySelectorAll('script').forEach(node => node.remove());
  delete window.dataLayer;
  delete window.gtag;
  delete window[`ga-disable-${MEASUREMENT_ID}`];
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0]?.trim();
    if (name) document.cookie = `${name}=; Max-Age=0; Path=/`;
  }
  resetLandingForTests();
  clearPurchaseMemory();
  setAnalyticsActive(false);
  window.history.replaceState(null, '', '/');
  vi.unstubAllEnvs();
};

// Every analytics instance a test starts is stopped afterwards, even when
// the test fails half-way, so one failure cannot leak into the next test
const running: Array<() => void> = [];
const begin = (router: RouterLike) => {
  const stop = initAnalytics(router);
  if (stop) running.push(stop);
  return stop;
};

beforeEach(resetPage);
afterEach(() => {
  while (running.length > 0) running.pop()?.();
  resetPage();
});

const configure = (consentMode?: 'required' | 'not_required') => {
  vi.stubEnv('VITE_GA_MEASUREMENT_ID', MEASUREMENT_ID);
  vi.stubEnv('VITE_GA_CONSENT_MODE', consentMode ?? 'required');
};

describe('configuration', () => {
  it('is off without a Measurement ID', () => {
    expect(readAnalyticsConfig({})).toBeNull();
    expect(readAnalyticsConfig({ VITE_GA_MEASUREMENT_ID: '   ' })).toBeNull();
  });

  it('refuses anything that is not a GA4 Measurement ID', () => {
    for (const bad of [
      'UA-12345-1',
      'g-tj2wx8bwe7',
      'G-',
      '<script>',
      'G-TJ2WX8BWE7;alert(1)',
      'GTM-ABCDEFG',
    ]) {
      expect(
        readAnalyticsConfig({ VITE_GA_MEASUREMENT_ID: bad }),
        bad,
      ).toBeNull();
    }
  });

  it('does not require consent by default and supports explicit opt-in mode', () => {
    expect(
      readAnalyticsConfig({ VITE_GA_MEASUREMENT_ID: MEASUREMENT_ID }),
    ).toEqual({ measurementId: MEASUREMENT_ID, consentMode: 'not_required' });
    expect(
      readAnalyticsConfig({
        VITE_GA_MEASUREMENT_ID: MEASUREMENT_ID,
        VITE_GA_CONSENT_MODE: 'not_required',
      })?.consentMode,
    ).toBe('not_required');
    expect(
      readAnalyticsConfig({
        VITE_GA_MEASUREMENT_ID: MEASUREMENT_ID,
        VITE_GA_CONSENT_MODE: 'required',
      })?.consentMode,
    ).toBe('required');
    // A typo never lowers the protection
    expect(
      readAnalyticsConfig({
        VITE_GA_MEASUREMENT_ID: MEASUREMENT_ID,
        VITE_GA_CONSENT_MODE: 'not-required',
      })?.consentMode,
    ).toBe('required');
  });
});

describe('start-up and consent', () => {
  it('does nothing at all without a Measurement ID', () => {
    const { router } = fakeRouter('/');
    expect(begin(router)).toBeNull();
    expect(gtagScripts()).toHaveLength(0);
    expect(window.dataLayer).toBeUndefined();
    expect(window.localStorage.length).toBe(0);
  });

  it('loads and stores nothing until the visitor accepts', () => {
    configure();
    arriveAt('/?utm_source=instagram&utm_medium=influencer');
    const { router } = fakeRouter('/?utm_source=instagram');
    const stop = begin(router);

    expect(gtagScripts()).toHaveLength(0);
    expect(window.dataLayer).toBeUndefined();
    expect(window.localStorage.getItem(ATTRIBUTION_STORAGE_KEY)).toBeNull();
    expect(window.localStorage.getItem(CONSENT_STORAGE_KEY)).toBeNull();
    stop?.();
  });

  it('holds the campaign in memory only before consent: no cookie, no stored copy', () => {
    configure();
    arriveAt(RASHI_CAMPAIGN);
    const { router, go } = fakeRouter(RASHI_CAMPAIGN);
    const stop = begin(router);
    go('/topics');
    go('/checkout');

    expect(getAttribution().last?.campaign).toBe('rashi_tyagi_dec2026');
    expect(document.cookie).toBe('');
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
    expect(gtagScripts()).toHaveLength(0);
    stop?.();
  });

  it('keeps the campaign through in-site navigation until the visitor accepts', () => {
    configure();
    arriveAt(RASHI_CAMPAIGN);
    const { router, go } = fakeRouter(RASHI_CAMPAIGN);
    const stop = begin(router);
    go('/topics');
    go('/about');

    writeConsent('granted');
    const stored = JSON.parse(
      window.localStorage.getItem(ATTRIBUTION_STORAGE_KEY) ?? 'null',
    );
    expect(stored.first.campaign).toBe('rashi_tyagi_dec2026');
    expect(stored.last.content).toBe('reel_story_dm');
    stop?.();
  });

  it('recovers the campaign when the visitor reloads the campaign link before accepting', () => {
    configure();
    arriveAt(RASHI_CAMPAIGN);
    let session = fakeRouter(RASHI_CAMPAIGN);
    const stopBefore = begin(session.router);
    stopBefore?.();

    // A reload: memory is gone, the address still carries the campaign
    resetLandingForTests();
    arriveAt(RASHI_CAMPAIGN);
    session = fakeRouter(RASHI_CAMPAIGN);
    const stop = begin(session.router);

    expect(window.localStorage.length).toBe(0);
    writeConsent('granted');
    expect(eventsNamed('page_view')).toHaveLength(1);
    expect(
      JSON.parse(window.localStorage.getItem(ATTRIBUTION_STORAGE_KEY) ?? '{}')
        .first.campaign,
    ).toBe('rashi_tyagi_dec2026');
    stop?.();
  });

  it('cannot recover a campaign after a reload on another page, which is not stored without consent', () => {
    configure();
    arriveAt(RASHI_CAMPAIGN);
    const first = fakeRouter(RASHI_CAMPAIGN);
    const stopBefore = begin(first.router);
    first.go('/topics');
    stopBefore?.();

    resetLandingForTests();
    arriveAt('/topics');
    const second = fakeRouter('/topics');
    const stop = begin(second.router);
    writeConsent('granted');

    expect(window.localStorage.getItem(ATTRIBUTION_STORAGE_KEY)).toBeNull();
    stop?.();
  });

  it('treats "No thanks" like no choice: nothing loads', () => {
    configure();
    const { router } = fakeRouter('/');
    const stop = begin(router);
    writeConsent('denied');

    expect(gtagScripts()).toHaveLength(0);
    expect(eventsNamed('page_view')).toHaveLength(0);
    stop?.();
  });

  it('loads Google once, configures it safely and reports the first page when accepted', () => {
    configure();
    const { router } = fakeRouter('/');
    const stop = begin(router);
    writeConsent('granted');

    expect(gtagScripts()).toHaveLength(1);
    expect(gtagScripts()[0]?.getAttribute('src')).toBe(
      `https://www.googletagmanager.com/gtag/js?id=${MEASUREMENT_ID}`,
    );
    const config = dataLayer().find(entry => entry[0] === 'config');
    expect(config?.[1]).toBe(MEASUREMENT_ID);
    expect(config?.[2]).toEqual({
      send_page_view: false,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
    });
    expect(eventsNamed('page_view')).toHaveLength(1);
    stop?.();
  });

  it('pushes Arguments objects, which is what gtag.js reads', () => {
    configure('not_required');
    const { router } = fakeRouter('/');
    const stop = begin(router);

    const entry = dataLayer()[0];
    expect(Object.prototype.toString.call(entry)).toBe('[object Arguments]');
    expect(Array.isArray(entry)).toBe(false);
    stop?.();
  });

  it('is started once: a second call changes nothing and doubles nothing', () => {
    configure('not_required');
    const { router, go } = fakeRouter('/');
    const stop = begin(router);
    const again = begin(router);
    expect(again).toBe(stop);

    go('/topics');
    expect(gtagScripts()).toHaveLength(1);
    expect(dataLayer().filter(entry => entry[0] === 'config')).toHaveLength(1);
    expect(eventsNamed('page_view')).toHaveLength(2);
    stop?.();
  });

  it('runs for everyone by default when no consent mode is set', () => {
    vi.stubEnv('VITE_GA_MEASUREMENT_ID', MEASUREMENT_ID);
    vi.stubEnv('VITE_GA_CONSENT_MODE', '');
    const { router } = fakeRouter('/');
    const stop = begin(router);

    expect(gtagScripts()).toHaveLength(1);
    expect(eventsNamed('page_view')).toHaveLength(1);
    stop?.();
  });

  it('puts gtag back if something removed it, without a second script', () => {
    configure('not_required');
    const { router } = fakeRouter('/');
    const stop = begin(router);
    delete window.gtag;
    stop?.();
    const again = begin(fakeRouter('/').router);

    expect(typeof window.gtag).toBe('function');
    expect(gtagScripts()).toHaveLength(1);
    again?.();
  });

  it('stops, removes Google’s cookies and the stored campaign when consent is withdrawn', () => {
    configure();
    arriveAt(RASHI_CAMPAIGN);
    const { router, go } = fakeRouter('/?utm_source=instagram');
    const stop = begin(router);
    writeConsent('granted');
    document.cookie = '_ga=GA1.1.111.222; Path=/';
    document.cookie = `_ga_${MEASUREMENT_ID.slice(2)}=GS2.1.s1; Path=/`;
    expect(window.localStorage.getItem(ATTRIBUTION_STORAGE_KEY)).not.toBeNull();
    const before = eventsNamed('page_view').length;

    writeConsent('denied');
    go('/topics');

    expect(window[`ga-disable-${MEASUREMENT_ID}`]).toBe(true);
    expect(eventsNamed('page_view')).toHaveLength(before);
    expect(document.cookie).not.toContain('_ga');
    expect(window.localStorage.getItem(ATTRIBUTION_STORAGE_KEY)).toBeNull();
    stop?.();
  });

  it('asks again when the stored choice is cleared', () => {
    configure();
    const { router } = fakeRouter('/');
    const stop = begin(router);
    writeConsent('granted');
    expect(gtagScripts()).toHaveLength(1);

    clearConsent();
    expect(window[`ga-disable-${MEASUREMENT_ID}`]).toBe(true);
    stop?.();
  });
});

describe('page views', () => {
  it('reports the first page once, with a clean address', () => {
    configure('not_required');
    arriveAt('/');
    const { router } = fakeRouter('/');
    const stop = begin(router);

    const views = eventsNamed('page_view');
    expect(views).toHaveLength(1);
    expect(views[0]?.params).toMatchObject({
      page_location: 'https://localhost:3000/'.replace(
        'https://localhost:3000',
        window.location.origin,
      ),
      page_path: '/',
      page_title: 'SriDha Academy | Home',
    });
    stop?.();
  });

  it('reports each new page once, with the page before it as the referrer', () => {
    configure('not_required');
    const { router, go } = fakeRouter('/');
    const stop = begin(router);

    go('/topics');
    go('/checkout?topic=topic_accounts_gst_class_11');
    const views = eventsNamed('page_view');

    expect(views.map(view => view.params.page_path)).toEqual([
      '/',
      '/topics',
      '/checkout',
    ]);
    expect(views[1]?.params.page_referrer).toBe(`${window.location.origin}/`);
    expect(views[2]?.params.page_referrer).toBe(
      `${window.location.origin}/topics`,
    );
    stop?.();
  });

  it('sends nothing for changes to the query string or fragment alone', () => {
    configure('not_required');
    const { router, go } = fakeRouter('/topics');
    const stop = begin(router);

    go('/topics?topic=topic_accounts_gst_class_11');
    go('/topics?topic=topic_accounts_gst_class_11&batch=b1');
    go('/topics?q=gst');
    expect(eventsNamed('page_view')).toHaveLength(1);
    stop?.();
  });

  it('waits for a navigation to finish', () => {
    configure('not_required');
    const { router, go } = fakeRouter('/');
    const stop = begin(router);

    go('/topics', 'loading');
    expect(eventsNamed('page_view')).toHaveLength(1);
    go('/topics', 'idle');
    expect(eventsNamed('page_view')).toHaveLength(2);
    stop?.();
  });

  it('never reports staff pages or the staff sign-in, or its one-time token', () => {
    configure('not_required');
    const { router, go } = fakeRouter('/');
    const stop = begin(router);

    go('/admin-sign-in?token=ONE-TIME-SECRET-123');
    go('/team/orders');
    go('/team/refunds');
    go('/reset-password?token=RESET-SECRET-456');
    go('/about');

    expect(eventsNamed('page_view').map(view => view.params.page_path)).toEqual(
      ['/', '/about'],
    );
    const everything = JSON.stringify(dataLayer());
    expect(everything).not.toContain('ONE-TIME-SECRET');
    expect(everything).not.toContain('RESET-SECRET');
    stop?.();
  });

  it('keeps only the campaign parameters in the reported address', () => {
    configure('not_required');
    const landing =
      '/?utm_source=Instagram&utm_medium=influencer&utm_campaign=rashi_tyagi_dec2026&utm_content=reel_story_dm&token=abc123&email=asha%40example.com&q=private#section';
    arriveAt(landing);
    const { router } = fakeRouter(landing);
    const stop = begin(router);

    const location = String(eventsNamed('page_view')[0]?.params.page_location);
    const url = new URL(location);
    expect([...url.searchParams.keys()].sort()).toEqual([
      'utm_campaign',
      'utm_content',
      'utm_medium',
      'utm_source',
    ]);
    expect(url.searchParams.get('utm_source')).toBe('instagram');
    expect(location).not.toMatch(/token|email|private|section/);
    stop?.();
  });

  it('reports the visitor’s current page when they accept later', () => {
    configure();
    const { router, go } = fakeRouter('/');
    const stop = begin(router);
    go('/topics');
    expect(eventsNamed('page_view')).toHaveLength(0);

    writeConsent('granted');
    const views = eventsNamed('page_view');
    expect(views).toHaveLength(1);
    expect(views[0]?.params.page_path).toBe('/topics');
    stop?.();
  });
});

describe('page address cleaning', () => {
  it('tracks the public site and nothing under staff paths', () => {
    for (const path of ['/', '/topics', '/checkout', '/terms', '/about']) {
      expect(isTrackedPath(path), path).toBe(true);
    }
    for (const path of [
      '/team',
      '/team/orders',
      '/admin-sign-in',
      '/reset-password',
    ]) {
      expect(isTrackedPath(path), path).toBe(false);
    }
    // The router ignores case and decodes the path, so the check does too
    for (const path of ['/TEAM/orders', '/Admin-Sign-In', '/%74eam/orders']) {
      expect(isTrackedPath(path), path).toBe(false);
    }
    // Old links that only redirect are not pages
    for (const path of [
      '/login',
      '/register',
      '/forgot-password',
      '/my-learning',
      '/refund-policy',
      '/model-paper',
    ]) {
      expect(isTrackedPath(path), path).toBe(false);
    }
    // A path that merely starts with the same letters is a different page
    expect(isTrackedPath('/teamwork')).toBe(true);
  });

  it('drops invalid campaign values from the address too', () => {
    const location = safePageLocation(
      new URL(
        'https://sridhaacademy.com/topics?utm_source=instagram&utm_campaign=asha%40example.com',
      ),
    );
    expect(location).toBe(
      'https://sridhaacademy.com/topics?utm_source=instagram',
    );
  });
});

describe('campaign values', () => {
  it('reads the Rashi Tyagi campaign link', () => {
    const touch = parseCampaign(new URL(RASHI_CAMPAIGN), 1_000);
    expect(touch).toEqual({
      source: 'instagram',
      medium: 'influencer',
      campaign: 'rashi_tyagi_dec2026',
      content: 'reel_story_dm',
      landingPath: '/',
      capturedAt: 1_000,
    });
  });

  it('lower-cases values and reads utm_term', () => {
    const touch = parseCampaign(
      new URL('https://x.test/?utm_source=Instagram&utm_term=Topic+Tests'),
      1,
    );
    expect(touch?.source).toBe('instagram');
    expect(touch?.term).toBe('topic tests');
  });

  it('needs a valid source: a campaign link without one is not attributable', () => {
    expect(
      parseCampaign(new URL('https://x.test/?utm_medium=email'), 1),
    ).toBeNull();
    expect(parseCampaign(new URL('https://x.test/'), 1)).toBeNull();
    expect(
      parseCampaign(new URL('https://x.test/?utm_source=%3Cscript%3E'), 1),
    ).toBeNull();
  });

  it('drops values that look like personal data or are not plain labels', () => {
    for (const bad of [
      'asha@example.com',
      '+91 98765 43210',
      '9876543210',
      '98765-43210',
      '<script>alert(1)</script>',
      'a'.repeat(101),
      '',
      '   ',
      'javascript:alert(1)',
      'https://evil.test/path',
      'x=y&z=1',
    ]) {
      expect(cleanCampaignValue(bad), bad).toBeNull();
    }
    expect(cleanCampaignValue(null)).toBeNull();
    for (const good of [
      'instagram',
      'rashi_tyagi_dec2026',
      'reel_story_dm',
      'dec-2026',
      'a.b',
    ]) {
      expect(cleanCampaignValue(good), good).toBe(good);
    }
  });

  it('keeps the valid parts of a campaign when one part is invalid', () => {
    const touch = parseCampaign(
      new URL(
        'https://x.test/?utm_source=instagram&utm_medium=influencer&utm_campaign=9876543210',
      ),
      1,
    );
    expect(touch?.source).toBe('instagram');
    expect(touch?.medium).toBe('influencer');
    expect(touch?.campaign).toBeUndefined();
  });
});

describe('attribution', () => {
  const t0 = Date.UTC(2026, 11, 1);
  const stored = () =>
    JSON.parse(window.localStorage.getItem(ATTRIBUTION_STORAGE_KEY) ?? 'null');

  it('is held in memory on landing and written to storage only when persisted', () => {
    captureLanding(new URL(RASHI_CAMPAIGN), t0);
    expect(window.localStorage.getItem(ATTRIBUTION_STORAGE_KEY)).toBeNull();
    expect(getAttribution(t0).first?.campaign).toBe('rashi_tyagi_dec2026');

    persistAttribution(t0);
    expect(stored().first.campaign).toBe('rashi_tyagi_dec2026');
    expect(stored().last.campaign).toBe('rashi_tyagi_dec2026');
  });

  it('keeps the first touch and replaces the last when another campaign brings the visitor back', () => {
    captureLanding(new URL(RASHI_CAMPAIGN), t0);
    persistAttribution(t0);

    resetLandingForTests();
    captureLanding(
      new URL(
        'https://x.test/topics?utm_source=youtube&utm_campaign=jan_launch',
      ),
      t0 + 3 * DAY,
    );
    persistAttribution(t0 + 3 * DAY);

    expect(stored().first.source).toBe('instagram');
    expect(stored().last.source).toBe('youtube');
    expect(stored().last.landingPath).toBe('/topics');
  });

  it('is not overwritten by a direct visit', () => {
    captureLanding(new URL(RASHI_CAMPAIGN), t0);
    persistAttribution(t0);

    resetLandingForTests();
    captureLanding(new URL('https://x.test/checkout'), t0 + 5 * DAY);
    persistAttribution(t0 + 5 * DAY);

    expect(stored().first.campaign).toBe('rashi_tyagi_dec2026');
    expect(stored().last.campaign).toBe('rashi_tyagi_dec2026');
    expect(getAttribution(t0 + 5 * DAY).last?.campaign).toBe(
      'rashi_tyagi_dec2026',
    );
  });

  it('lets the last touch lapse after 30 days and the first after 90', () => {
    captureLanding(new URL(RASHI_CAMPAIGN), t0);
    persistAttribution(t0);
    resetLandingForTests();

    const day31 = t0 + (LAST_TOUCH_DAYS + 1) * DAY;
    expect(getAttribution(day31).last).toBeNull();
    expect(getAttribution(day31).first?.source).toBe('instagram');

    const day91 = t0 + (FIRST_TOUCH_DAYS + 1) * DAY;
    expect(getAttribution(day91).first).toBeNull();
  });

  it('starts a new first touch once the old one has lapsed', () => {
    captureLanding(new URL(RASHI_CAMPAIGN), t0);
    persistAttribution(t0);

    const later = t0 + (FIRST_TOUCH_DAYS + 5) * DAY;
    resetLandingForTests();
    captureLanding(new URL('https://x.test/?utm_source=youtube'), later);
    persistAttribution(later);
    expect(stored().first.source).toBe('youtube');
  });

  it('ignores a damaged or hand-edited stored value', () => {
    window.localStorage.setItem(ATTRIBUTION_STORAGE_KEY, '{not json');
    expect(getAttribution(t0)).toEqual({ first: null, last: null });
    window.localStorage.setItem(
      ATTRIBUTION_STORAGE_KEY,
      JSON.stringify({
        first: { source: 'asha@example.com', landingPath: '/', capturedAt: t0 },
        last: 'nope',
      }),
    );
    expect(getAttribution(t0)).toEqual({ first: null, last: null });
  });

  it('sends utm_term with both touches when the link had one', () => {
    captureLanding(
      new URL('https://x.test/?utm_source=instagram&utm_term=topic+tests'),
      t0,
    );
    expect(attributionParams(t0)).toMatchObject({
      first_touch_term: 'topic tests',
      last_touch_term: 'topic tests',
    });
  });

  it('is flattened into plain event parameters for both touches', () => {
    captureLanding(new URL(RASHI_CAMPAIGN), t0);
    expect(attributionParams(t0)).toEqual({
      first_touch_source: 'instagram',
      first_touch_medium: 'influencer',
      first_touch_campaign: 'rashi_tyagi_dec2026',
      first_touch_content: 'reel_story_dm',
      last_touch_source: 'instagram',
      last_touch_medium: 'influencer',
      last_touch_campaign: 'rashi_tyagi_dec2026',
      last_touch_content: 'reel_story_dm',
      first_touch_landing_page: '/',
    });
  });

  it('is empty for a visitor with no campaign, and cleared on request', () => {
    expect(attributionParams(t0)).toEqual({});
    captureLanding(new URL(RASHI_CAMPAIGN), t0);
    persistAttribution(t0);
    clearAttribution();
    expect(window.localStorage.getItem(ATTRIBUTION_STORAGE_KEY)).toBeNull();
    expect(attributionParams(t0)).toEqual({});
  });
});

describe('consent in other tabs', () => {
  it('stops this tab when consent is withdrawn in another tab', () => {
    configure();
    const { router } = fakeRouter('/');
    const stop = begin(router);
    writeConsent('granted');
    expect(gtagScripts()).toHaveLength(1);

    // Another tab withdrew: only the storage changed here
    window.localStorage.setItem(CONSENT_STORAGE_KEY, 'denied');
    window.dispatchEvent(
      new StorageEvent('storage', { key: CONSENT_STORAGE_KEY }),
    );

    expect(window[`ga-disable-${MEASUREMENT_ID}`]).toBe(true);
    const sent = dataLayer().length;
    trackLogin('password');
    expect(dataLayer().length).toBe(sent);
    stop?.();
  });

  it('starts this tab when consent is given in another tab', () => {
    configure();
    const { router } = fakeRouter('/');
    const stop = begin(router);
    expect(gtagScripts()).toHaveLength(0);

    window.localStorage.setItem(CONSENT_STORAGE_KEY, 'granted');
    window.dispatchEvent(
      new StorageEvent('storage', { key: CONSENT_STORAGE_KEY }),
    );
    expect(gtagScripts()).toHaveLength(1);
    stop?.();
  });
});

describe('events', () => {
  const item: AnalyticsItem = {
    id: 'topic_accounts_gst_class_11',
    name: 'Learn GST for Class 11',
    kind: 'class',
    subject: 'accounts',
    level: 'Class 11',
    batchName: 'December batch',
    pricePaise: 12_900,
  };

  const start = (mode: 'required' | 'not_required' = 'not_required') => {
    configure(mode);
    arriveAt(RASHI_CAMPAIGN);
    const { router } = fakeRouter('/?utm_source=instagram');
    return begin(router);
  };

  it('sends a purchase once, in rupees, with the payment as the transaction', () => {
    const stop = start();
    const sent = trackPurchase({
      transactionId: '3f6d2c1e-0b7a-4c55-9d1e-7a2b8c9d0e11',
      amountPaise: 12_900,
      items: [item],
    });

    expect(sent).toBe(true);
    const [purchase] = eventsNamed('purchase');
    expect(purchase?.params).toMatchObject({
      transaction_id: '3f6d2c1e-0b7a-4c55-9d1e-7a2b8c9d0e11',
      currency: 'INR',
      value: 129,
      first_touch_campaign: 'rashi_tyagi_dec2026',
      last_touch_content: 'reel_story_dm',
    });
    expect(purchase?.params.items).toEqual([
      {
        item_id: 'topic_accounts_gst_class_11',
        item_name: 'Learn GST for Class 11',
        item_category: 'topic_class',
        item_category2: 'accounts',
        item_category3: 'Class 11',
        item_variant: 'December batch',
        price: 129,
        quantity: 1,
      },
    ]);
    stop?.();
  });

  it('never repeats a purchase: a repeated callback, a retry or a new tab', async () => {
    const stop = start();
    const input = {
      transactionId: 'pay-1',
      amountPaise: 12_900,
      items: [item],
    };
    expect(trackPurchase(input)).toBe(true);
    expect(trackPurchase(input)).toBe(false);
    expect(trackPurchase(input)).toBe(false);
    expect(eventsNamed('purchase')).toHaveLength(1);

    // Another page load of the same browser: a fresh copy of the code, with
    // only what storage remembers
    vi.resetModules();
    const { claimPurchase } = await import('./purchaseDedupe');
    expect(claimPurchase('pay-1')).toBe(false);
    expect(claimPurchase('pay-2')).toBe(true);
    stop?.();
  });

  it('sends no purchase while analytics is off or not consented to', () => {
    const stop = start('required');
    expect(
      trackPurchase({
        transactionId: 'pay-3',
        amountPaise: 12_900,
        items: [item],
      }),
    ).toBe(false);
    expect(eventsNamed('purchase')).toHaveLength(0);

    // …and the payment is not "used up": consent later still lets it count
    writeConsent('granted');
    expect(
      trackPurchase({
        transactionId: 'pay-3',
        amountPaise: 12_900,
        items: [item],
      }),
    ).toBe(true);
    stop?.();
  });

  it('keeps a coupon off the purchase unless one was used', () => {
    const stop = start();
    trackPurchase({
      transactionId: 'pay-4',
      amountPaise: 10_965,
      items: [item],
    });
    expect(eventsNamed('purchase')[0]?.params).not.toHaveProperty('coupon');
    trackPurchase({
      transactionId: 'pay-5',
      amountPaise: 10_965,
      items: [item],
      coupon: 'CAVJ',
    });
    expect(eventsNamed('purchase')[1]?.params.coupon).toBe('CAVJ');
    expect(eventsNamed('purchase')[1]?.params.value).toBe(109.65);
    stop?.();
  });

  it('carries only the method, and the campaign, on sign-up and login', () => {
    const stop = start();
    trackSignUp('email_code');
    trackLogin('password');

    const [signUp] = eventsNamed('sign_up');
    const [login] = eventsNamed('login');
    expect(Object.keys(signUp?.params ?? {}).sort()).toEqual(
      [
        'first_touch_campaign',
        'first_touch_content',
        'first_touch_landing_page',
        'first_touch_medium',
        'first_touch_source',
        'last_touch_campaign',
        'last_touch_content',
        'last_touch_medium',
        'last_touch_source',
        'method',
      ].sort(),
    );
    expect(login?.params.method).toBe('password');
    stop?.();
  });

  it('removes anything personal from an event before it is sent', () => {
    const stop = start();
    sendEvent('test_event', {
      email: 'asha@example.com',
      phone: '+91 98765 43210',
      full_name: 'Asha Verma',
      password: 'correct-horse-1',
      otp: '042917',
      auth_token: 'abc',
      note: 'write to asha@example.com please',
      call_me: '98765 43210',
      jwt_value: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig',
      topic: 'GST',
      nested: { contact_email: 'a@b.co', fine: 'yes' },
    });

    const [event] = eventsNamed('test_event');
    expect(event?.params).toEqual({ topic: 'GST', nested: { fine: 'yes' } });
    stop?.();
  });

  it('keeps ids with long digit runs and topic names, which are not personal', () => {
    expect(
      scrubObject({
        transaction_id: '1234567890123456',
        item_id: '9876543210',
        item_name: 'Class 12 · 2026-27 Accounts',
        value: 129,
      }),
    ).toEqual({
      transaction_id: '1234567890123456',
      item_id: '9876543210',
      item_name: 'Class 12 · 2026-27 Accounts',
      value: 129,
    });
  });

  it('never throws into the page when Google’s script misbehaves', () => {
    const stop = start();
    window.gtag = () => {
      throw new Error('blocked');
    };
    expect(() => trackSignUp('email_code')).not.toThrow();
    expect(() =>
      trackPurchase({
        transactionId: 'pay-6',
        amountPaise: 100,
        items: [item],
      }),
    ).not.toThrow();
    stop?.();
  });

  it('converts paise to rupees to the paisa', () => {
    expect(toRupees(12_900)).toBe(129);
    expect(toRupees(10_965)).toBe(109.65);
    expect(toRupees(500)).toBe(5);
  });
});
