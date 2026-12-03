import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

// The Content-Security-Policy Cloudflare Pages serves. Google Analytics must
// fit inside it without weakening it: the minimum Google origins, no
// 'unsafe-eval', no inline scripts, no wildcard that opens everything.

// Tests run from the web package, whichever way they are started
const headers = readFileSync(join(process.cwd(), 'public', '_headers'), 'utf8');
const policyLine = headers
  .split('\n')
  .find(line => line.trim().startsWith('Content-Security-Policy:'));

const directives = new Map<string, string[]>(
  (policyLine ?? '')
    .replace(/^\s*Content-Security-Policy:\s*/, '')
    .split(';')
    .map(part => part.trim())
    .filter(Boolean)
    .map(part => {
      const [name = '', ...sources] = part.split(/\s+/);
      return [name, sources] as [string, string[]];
    }),
);

const sourcesOf = (name: string) => directives.get(name) ?? [];

describe('Content-Security-Policy with Google Analytics', () => {
  it('has a policy to check', () => {
    expect(policyLine).toBeDefined();
    expect(directives.size).toBeGreaterThan(8);
  });

  it('lets Google’s script load from exactly one origin', () => {
    expect(sourcesOf('script-src')).toEqual([
      "'self'",
      'https://checkout.razorpay.com',
      'https://*.razorpay.com',
      'https://www.googletagmanager.com',
      'https://connect.facebook.net',
    ]);
  });

  it('lets the Meta Pixel reach only Meta’s two hosts', () => {
    expect(sourcesOf('connect-src')).toEqual(
      expect.arrayContaining([
        'https://www.facebook.com',
        'https://connect.facebook.net',
      ]),
    );
    expect(sourcesOf('img-src')).toContain('https://www.facebook.com');
    const metaSources = [...directives.values()]
      .flat()
      .filter(source => /facebook/.test(source));
    expect(metaSources.every(source => !source.includes('*'))).toBe(true);
  });

  it('lets measurement requests and image beacons reach only Google’s analytics hosts', () => {
    const analyticsHosts = [
      'https://*.google-analytics.com',
      'https://*.googletagmanager.com',
    ];
    for (const host of analyticsHosts) {
      expect(sourcesOf('connect-src'), host).toContain(host);
      expect(sourcesOf('img-src'), host).toContain(host);
    }
    expect(sourcesOf('connect-src')).toContain(
      'https://*.analytics.google.com',
    );
  });

  it('never allows eval, inline scripts or an open wildcard', () => {
    expect(policyLine).not.toContain("'unsafe-eval'");
    expect(sourcesOf('script-src')).not.toContain("'unsafe-inline'");
    for (const [name, sources] of directives) {
      for (const source of sources) {
        expect(source, `${name} ${source}`).not.toBe('*');
        expect(source, `${name} ${source}`).not.toBe('https:');
        expect(source, `${name} ${source}`).not.toBe('http:');
        expect(source, `${name} ${source}`).not.toBe('data:*');
      }
    }
    // The one inline allowance is the pre-existing one, for styles
    const withInline = [...directives.entries()]
      .filter(([, sources]) => sources.includes("'unsafe-inline'"))
      .map(([name]) => name);
    expect(withInline).toEqual(['style-src']);
  });

  it('keeps every other protection as it was', () => {
    expect(sourcesOf('default-src')).toEqual(["'self'"]);
    expect(sourcesOf('frame-ancestors')).toEqual(["'none'"]);
    expect(sourcesOf('object-src')).toEqual(["'none'"]);
    expect(sourcesOf('base-uri')).toEqual(["'self'"]);
    expect(sourcesOf('form-action')).toEqual(["'self'"]);
    expect(directives.has('upgrade-insecure-requests')).toBe(true);
    // Razorpay and Sentry still work
    expect(sourcesOf('frame-src')).toContain('https://checkout.razorpay.com');
    expect(sourcesOf('connect-src')).toContain('https://*.ingest.sentry.io');
  });

  it('adds no other host to frames or fonts for analytics', () => {
    expect(sourcesOf('frame-src').join(' ')).not.toMatch(
      /google|doubleclick|facebook/,
    );
    expect(sourcesOf('font-src').join(' ')).not.toMatch(/analytics|tagmanager/);
  });
});
