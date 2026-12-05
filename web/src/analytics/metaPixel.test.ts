import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetLandingForTests } from './attribution';
import { readMetaPixelConfig, readTrackingConsentMode } from './config';
import { CONSENT_STORAGE_KEY, writeConsent } from './consent';
import {
  setAnalyticsActive,
  trackAddPaymentInfo,
  trackBeginCheckout,
  trackLogin,
  trackPurchase,
  trackSignUp,
  trackViewItem,
  type AnalyticsItem,
} from './events';
import { initAnalytics } from './index';
import {
  isMetaPixelActive,
  metaPixelScriptSelector,
  resetMetaPixelForTests,
} from './metaPixel';
import type { RouterLike } from './pageViews';
import { clearPurchaseMemory } from './purchaseDedupe';

const PIXEL_ID = '1234567890123456';
const MEASUREMENT_ID = 'G-TJ2WX8BWE7';

// Sample items for the tests, one of each kind the site sells: an attempt
// at a topic test and a seat in a class. The real site sends whichever
// topic the student is looking at.
const TOPIC: AnalyticsItem = {
  id: 'topic_physics_motion_class_9',
  name: 'Describing motion',
  kind: 'test',
  subject: 'physics',
  level: 'Class 9',
  pricePaise: 500,
};

const CLASS_SEAT: AnalyticsItem = {
  id: 'topic_accounts_partnership_class_12',
  name: 'Partnership accounts',
  kind: 'class',
  subject: 'accountancy',
  level: 'Class 12',
  batchName: 'Weekend batch',
  pricePaise: 149900,
};

// Everything the page has asked Meta's Pixel to do, in order
const fbqCalls = () =>
  (window.fbq?.queue ?? []).map(args => [...(args as unknown[])]);

const tracked = (name: string) =>
  fbqCalls().filter(call => call[0] === 'track' && call[1] === name);

const pixelScripts = () => document.querySelectorAll(metaPixelScriptSelector);

const fakeRouter = (url: string) => {
  const first = new URL(url, 'https://sridhaacademy.com');
  window.history.replaceState(null, '', first.pathname + first.search);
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
  const go = (to: string) => {
    const next = new URL(to, 'https://sridhaacademy.com');
    window.history.replaceState(null, '', next.pathname + next.search);
    state.location = { pathname: next.pathname, search: next.search };
    for (const listener of listeners) listener(state);
  };
  return { router, go };
};

const resetPage = () => {
  window.localStorage.clear();
  document.head.querySelectorAll('script').forEach(node => node.remove());
  delete window.dataLayer;
  delete window.gtag;
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0]?.trim();
    if (name) document.cookie = `${name}=; Max-Age=0; Path=/`;
  }
  resetMetaPixelForTests();
  resetLandingForTests();
  clearPurchaseMemory();
  setAnalyticsActive(false);
  window.history.replaceState(null, '', '/');
  vi.unstubAllEnvs();
};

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

const configure = ({
  google = false,
  consentMode = 'required',
}: { google?: boolean; consentMode?: string } = {}) => {
  vi.stubEnv('VITE_META_PIXEL_ID', PIXEL_ID);
  vi.stubEnv('VITE_GA_MEASUREMENT_ID', google ? MEASUREMENT_ID : '');
  vi.stubEnv('VITE_GA_CONSENT_MODE', consentMode);
};

describe('Meta Pixel configuration', () => {
  it('is off without a Pixel ID, and refuses anything that is not one', () => {
    expect(readMetaPixelConfig({})).toBeNull();
    for (const bad of [
      '   ',
      'G-TJ2WX8BWE7',
      '<script>fbq()</script>',
      'https://connect.facebook.net/en_US/fbevents.js',
      '12345',
      '1234567890123456;alert(1)',
    ]) {
      expect(readMetaPixelConfig({ VITE_META_PIXEL_ID: bad }), bad).toBeNull();
    }
    expect(
      readMetaPixelConfig({ VITE_META_PIXEL_ID: ` ${PIXEL_ID} ` }),
    ).toEqual({ pixelId: PIXEL_ID });
  });

  it('does not require consent by default when only the Pixel is configured', () => {
    expect(readTrackingConsentMode({})).toBeNull();
    expect(readTrackingConsentMode({ VITE_META_PIXEL_ID: PIXEL_ID })).toBe(
      'not_required',
    );
    expect(
      readTrackingConsentMode({
        VITE_META_PIXEL_ID: PIXEL_ID,
        VITE_GA_CONSENT_MODE: 'required',
      }),
    ).toBe('required');
    expect(
      readTrackingConsentMode({
        VITE_META_PIXEL_ID: PIXEL_ID,
        VITE_GA_CONSENT_MODE: 'not_required',
      }),
    ).toBe('not_required');
  });
});

describe('Meta Pixel and consent', () => {
  it('loads nothing from Meta until the visitor accepts', () => {
    configure();
    const { router } = fakeRouter('/topics');
    begin(router);

    expect(pixelScripts()).toHaveLength(0);
    expect(window.fbq).toBeUndefined();
    expect(window.localStorage.getItem(CONSENT_STORAGE_KEY)).toBeNull();
  });

  it('starts the Pixel once, without Meta’s automatic set-up, on accept', () => {
    configure();
    const { router } = fakeRouter('/topics');
    begin(router);
    writeConsent('granted');

    expect(pixelScripts()).toHaveLength(1);
    expect(window.fbq?.disablePushState).toBe(true);
    expect(fbqCalls().slice(0, 2)).toEqual([
      ['set', 'autoConfig', false, PIXEL_ID],
      ['init', PIXEL_ID],
    ]);
    expect(tracked('PageView')).toHaveLength(1);
    // Google Analytics is not configured, so Google gets nothing
    expect(window.dataLayer).toBeUndefined();
  });

  it('sends one PageView per page, and none for a query-string change', () => {
    configure({ consentMode: 'not_required' });
    const { router, go } = fakeRouter('/');
    begin(router);
    go('/topics');
    go('/topics?topic=topic_physics_motion_class_9');
    go('/checkout?test=topic_physics_motion_class_9');

    expect(tracked('PageView')).toHaveLength(3);
  });

  it('sends nothing from pages whose address can hold a token', () => {
    configure({ consentMode: 'not_required' });
    const { router, go } = fakeRouter('/reset-password?code=123456');
    begin(router);
    trackSignUp('email_code');
    go('/team/orders');
    trackViewItem(TOPIC);

    expect(tracked('PageView')).toHaveLength(0);
    expect(tracked('CompleteRegistration')).toHaveLength(0);
    expect(tracked('ViewContent')).toHaveLength(0);
  });

  it('stops, and removes Meta’s cookies, when the visitor withdraws', () => {
    configure();
    const { router, go } = fakeRouter('/');
    begin(router);
    writeConsent('granted');
    document.cookie = '_fbp=fb.1.1700000000000.123; Path=/';
    document.cookie = '_fbc=fb.1.1700000000000.abc; Path=/';

    writeConsent('denied');
    expect(isMetaPixelActive()).toBe(false);
    expect(fbqCalls()).toContainEqual(['consent', 'revoke']);
    expect(document.cookie).not.toMatch(/_fbp|_fbc/);

    const before = fbqCalls().length;
    go('/topics');
    trackViewItem(TOPIC);
    expect(fbqCalls()).toHaveLength(before);

    // Accepting again gives consent back, without starting the Pixel twice
    writeConsent('granted');
    expect(fbqCalls()).toContainEqual(['consent', 'grant']);
    expect(fbqCalls().filter(call => call[0] === 'init')).toHaveLength(1);
    expect(pixelScripts()).toHaveLength(1);
  });
});

describe('Meta Pixel events', () => {
  it('reports a topic view as ViewContent, with the price and nothing personal', () => {
    configure({ consentMode: 'not_required' });
    const { router } = fakeRouter('/topics');
    begin(router);
    trackViewItem(TOPIC);

    expect(tracked('ViewContent')).toEqual([
      [
        'track',
        'ViewContent',
        {
          content_ids: ['topic_physics_motion_class_9'],
          content_type: 'product',
          num_items: 1,
          currency: 'INR',
          value: 5,
        },
      ],
    ]);
  });

  it('reports a payment once, as Purchase carrying the payment id', () => {
    configure({ consentMode: 'not_required' });
    const { router } = fakeRouter(
      '/checkout?test=topic_physics_motion_class_9',
    );
    begin(router);
    const purchase = {
      transactionId: 'pay_Pq1Rs2Tu3Vw4Xy',
      amountPaise: 500,
      items: [TOPIC],
    };
    expect(trackPurchase(purchase)).toBe(true);
    expect(trackPurchase(purchase)).toBe(false);

    expect(tracked('Purchase')).toEqual([
      [
        'track',
        'Purchase',
        {
          content_ids: ['topic_physics_motion_class_9'],
          content_type: 'product',
          num_items: 1,
          currency: 'INR',
          value: 5,
        },
        { eventID: 'pay_Pq1Rs2Tu3Vw4Xy' },
      ],
    ]);
  });

  it('reports the two checkout steps for a class seat, with its fee', () => {
    configure({ consentMode: 'not_required' });
    const { router } = fakeRouter(
      '/checkout?topic=topic_accounts_partnership_class_12',
    );
    begin(router);
    trackBeginCheckout([CLASS_SEAT]);
    trackAddPaymentInfo([CLASS_SEAT]);

    const seat = {
      content_ids: ['topic_accounts_partnership_class_12'],
      content_type: 'product',
      num_items: 1,
      currency: 'INR',
      value: 1499,
    };
    expect(tracked('InitiateCheckout')).toEqual([
      ['track', 'InitiateCheckout', seat],
    ]);
    expect(tracked('AddPaymentInfo')).toEqual([
      ['track', 'AddPaymentInfo', seat],
    ]);
  });

  it('reports a new account as CompleteRegistration, and nothing for a sign-in', () => {
    configure({ consentMode: 'not_required' });
    const { router } = fakeRouter('/topics');
    begin(router);
    trackSignUp('email_code');
    trackLogin('password');

    expect(tracked('CompleteRegistration')).toEqual([
      ['track', 'CompleteRegistration', {}],
    ]);
    expect(fbqCalls().filter(call => call[0] === 'track')).toHaveLength(2);
  });

  it('sends each event to Google and to Meta when both are configured', () => {
    configure({ google: true, consentMode: 'not_required' });
    const { router } = fakeRouter('/topics');
    begin(router);
    trackViewItem(TOPIC);

    const googleEvents = (window.dataLayer ?? [])
      .map(entry => [...(entry as unknown[])])
      .filter(entry => entry[0] === 'event')
      .map(entry => entry[1]);
    expect(googleEvents).toEqual(['page_view', 'view_item']);
    expect(tracked('PageView')).toHaveLength(1);
    expect(tracked('ViewContent')).toHaveLength(1);
  });
});
