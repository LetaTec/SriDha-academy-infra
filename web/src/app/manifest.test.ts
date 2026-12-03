import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

// The installable app's details. Browsers refuse to offer installation if
// the name, start page, display mode or the 192 and 512 icons are missing.

const publicDir = join(process.cwd(), 'public');
const manifest = JSON.parse(
  readFileSync(join(publicDir, 'manifest.webmanifest'), 'utf8'),
) as {
  name: string;
  short_name: string;
  start_url: string;
  scope: string;
  display: string;
  theme_color: string;
  background_color: string;
  icons: { src: string; sizes: string; type: string; purpose: string }[];
  shortcuts: { name: string; url: string }[];
};
const indexHtml = readFileSync(join(process.cwd(), 'index.html'), 'utf8');
const headers = readFileSync(join(publicDir, '_headers'), 'utf8');

// Width and height from a PNG's header
const pngSize = (file: string) => {
  const bytes = readFileSync(join(publicDir, file));
  expect(bytes.subarray(1, 4).toString('ascii')).toBe('PNG');
  return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`;
};

describe('the app manifest', () => {
  it('names the app and opens it full screen on the homepage', () => {
    expect(manifest.name).toBe('SriDha Academy');
    expect(manifest.short_name.length).toBeLessThanOrEqual(12);
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.display).toBe('standalone');
  });

  it('uses the colours of the site', () => {
    expect(indexHtml).toContain(
      `<meta name="theme-color" content="${manifest.theme_color}" />`,
    );
    const tokens = readFileSync(
      join(process.cwd(), 'src', 'styles', 'tokens.css'),
      'utf8',
    );
    expect(tokens).toContain(`--color-bg-page: ${manifest.background_color};`);
  });

  it('has 192 and 512 icons and a maskable one, each the size it claims', () => {
    for (const icon of manifest.icons) {
      expect(existsSync(join(publicDir, icon.src)), icon.src).toBe(true);
      expect(pngSize(icon.src), icon.src).toBe(icon.sizes);
      expect(icon.type).toBe('image/png');
    }
    const sizes = manifest.icons.map(icon => `${icon.sizes} ${icon.purpose}`);
    expect(sizes).toEqual(
      expect.arrayContaining([
        '192x192 any',
        '512x512 any',
        '512x512 maskable',
      ]),
    );
  });

  it('offers shortcuts only to public pages', () => {
    expect(manifest.shortcuts.map(shortcut => shortcut.url)).toEqual([
      '/topics',
      '/topic-tests',
      '/ai-test',
    ]);
  });

  it('is linked from every page', () => {
    expect(indexHtml).toContain(
      '<link rel="manifest" href="/manifest.webmanifest" />',
    );
  });

  it('serves the service worker uncached, so updates reach phones at once', () => {
    expect(headers).toMatch(/\/sw\.js\n {2}Cache-Control: no-cache\n/);
    expect(headers).toMatch(
      /\/manifest\.webmanifest\n {2}Content-Type: application\/manifest\+json\n/,
    );
  });
});
