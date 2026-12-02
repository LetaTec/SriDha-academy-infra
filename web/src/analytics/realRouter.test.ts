import { createMemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetLandingForTests } from './attribution';
import { setAnalyticsActive } from './events';
import { initAnalytics } from './index';

// Page views against React Router's own data router (the production router
// is createBrowserRouter; the memory router is the same implementation), not
// a stand-in: the shape of its state and its notifications are what the
// page-view tracking depends on.

const pages = () =>
  ((window.dataLayer ?? []) as unknown[][])
    .filter(entry => entry[0] === 'event' && entry[1] === 'page_view')
    .map(entry => entry[2] as Record<string, string>);

let stop: (() => void) | null = null;

beforeEach(() => {
  window.localStorage.clear();
  delete window.dataLayer;
  delete window.gtag;
  resetLandingForTests();
  vi.stubEnv('VITE_GA_MEASUREMENT_ID', 'G-TJ2WX8BWE7');
  vi.stubEnv('VITE_GA_CONSENT_MODE', 'not_required');
});

afterEach(() => {
  stop?.();
  stop = null;
  setAnalyticsActive(false);
  vi.unstubAllEnvs();
  document.head.querySelectorAll('script').forEach(node => node.remove());
});

const routes = [{ path: '*', element: null }];

describe('page views with the real router', () => {
  it('reports the first page, then each navigation to a new path, once', async () => {
    const router = createMemoryRouter(routes, { initialEntries: ['/'] });
    stop = initAnalytics(router);

    await router.navigate('/topics');
    await router.navigate('/checkout?topic=topic_accounts_gst_class_11');
    await router.navigate('/about');

    expect(pages().map(page => page.page_path)).toEqual([
      '/',
      '/topics',
      '/checkout',
      '/about',
    ]);
  });

  it('ignores the query string changing on the page it is already on', async () => {
    const router = createMemoryRouter(routes, { initialEntries: ['/topics'] });
    stop = initAnalytics(router);

    // What the topic dialog and the filters do: change only the query
    await router.navigate('/topics?topic=topic_accounts_gst_class_11', {
      replace: true,
    });
    await router.navigate(
      '/topics?topic=topic_accounts_gst_class_11&batch=b1',
      {
        replace: true,
      },
    );
    await router.navigate('/topics?q=gst', { replace: true });

    expect(pages()).toHaveLength(1);
  });

  it('keeps staff pages and their tokens out, and the path after them back in', async () => {
    const router = createMemoryRouter(routes, { initialEntries: ['/'] });
    stop = initAnalytics(router);

    await router.navigate('/admin-sign-in?token=ONE-TIME-SECRET');
    await router.navigate('/team/orders');
    await router.navigate('/about');

    expect(pages().map(page => page.page_path)).toEqual(['/', '/about']);
    expect(JSON.stringify(window.dataLayer)).not.toContain('ONE-TIME-SECRET');
  });

  it('counts an old redirect-only link once: the page it lands on, not the old path', async () => {
    const router = createMemoryRouter(routes, { initialEntries: ['/login'] });
    stop = initAnalytics(router);
    expect(pages()).toHaveLength(0);

    // What <Navigate replace> does
    await router.navigate('/', { replace: true });
    expect(pages().map(page => page.page_path)).toEqual(['/']);
  });

  it('does not report staff paths written in another case', async () => {
    const router = createMemoryRouter(routes, { initialEntries: ['/'] });
    stop = initAnalytics(router);
    await router.navigate('/TEAM/orders');
    await router.navigate('/Admin-Sign-In?token=ONE-TIME-SECRET');

    expect(pages().map(page => page.page_path)).toEqual(['/']);
    expect(JSON.stringify(window.dataLayer)).not.toContain('ONE-TIME-SECRET');
  });

  it('stops reporting navigation once stopped', async () => {
    const router = createMemoryRouter(routes, { initialEntries: ['/'] });
    stop = initAnalytics(router);
    stop?.();
    stop = null;

    await router.navigate('/topics');
    expect(pages()).toHaveLength(1);
  });
});
