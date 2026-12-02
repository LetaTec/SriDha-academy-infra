import { expect, test } from '@playwright/test';

// The test site runs without a Google Analytics Measurement ID, as every
// environment does until one is set. That must mean nothing at all: no
// request to Google, no consent bar, nothing kept on the visitor's device,
// even when they arrive from a campaign link.

const GOOGLE_ANALYTICS =
  /google-analytics\.com|googletagmanager\.com|analytics\.google\.com/;
const RASHI_CAMPAIGN =
  '/?utm_source=instagram&utm_medium=influencer&utm_campaign=rashi_tyagi_dec2026&utm_content=reel_story_dm';

test.describe('analytics, with no Measurement ID configured', () => {
  test('sends nothing, asks nothing and keeps nothing', async ({ page }) => {
    const googleRequests: string[] = [];
    page.on('request', request => {
      if (GOOGLE_ANALYTICS.test(request.url())) {
        googleRequests.push(request.url());
      }
    });

    await page.goto(RASHI_CAMPAIGN);
    await expect(
      page.getByRole('heading', { level: 1, name: /Search your topic/ }),
    ).toBeVisible();
    await page.goto('/topics');
    await expect(
      page.getByRole('heading', { level: 1, name: /every topic/i }),
    ).toBeVisible();

    await expect(
      page.getByRole('region', { name: 'Analytics choice' }),
    ).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'Analytics choices' }),
    ).toHaveCount(0);
    expect(
      await page.evaluate(() => ({
        gtag: typeof (window as { gtag?: unknown }).gtag,
        dataLayer: (window as { dataLayer?: unknown }).dataLayer ?? null,
        keys: Object.keys(window.localStorage).filter(key =>
          /^sridha\.(analytics|attribution)/.test(key),
        ),
        cookies: document.cookie,
      })),
    ).toEqual({ gtag: 'undefined', dataLayer: null, keys: [], cookies: '' });
    expect(googleRequests).toEqual([]);
  });
});
