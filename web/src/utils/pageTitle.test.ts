import { describe, expect, it } from 'vitest';

import { pageTitleFor } from './pageTitle';

describe('page titles', () => {
  it.each([
    ['/', 'SriDha Academy | Home'],
    ['/topics', 'SriDha Academy | Topics'],
    ['/about', 'SriDha Academy | About'],
    ['/ai-test', 'SriDha Academy | Test Paper'],
    ['/topic-tests', 'SriDha Academy | Topic Test Paper'],
    ['/topic-tests/abc', 'SriDha Academy | Topic Test'],
    ['/checkout', 'SriDha Academy | Checkout'],
    ['/terms', 'SriDha Academy | Terms and Conditions'],
    ['/privacy', 'SriDha Academy | Privacy Policy'],
    ['/contact', 'SriDha Academy | Contact'],
    ['/no-such-page', 'SriDha Academy | Page not found'],
    ['/toString', 'SriDha Academy | Page not found'],
  ])('%s is %s', (path, title) => {
    expect(pageTitleFor(path)).toBe(title);
  });

  it('ignores a trailing slash', () => {
    expect(pageTitleFor('/about/')).toBe('SriDha Academy | About');
  });

  it('names the subject when the Topics page is filtered to one', () => {
    expect(pageTitleFor('/topics', '?subject=mathematics')).toBe(
      'SriDha Academy | Quantitative Aptitude',
    );
    expect(pageTitleFor('/topics', '?subject=accountancy&class=11')).toBe(
      'SriDha Academy | Accountancy',
    );
    expect(pageTitleFor('/topics', '?subject=businessStudies')).toBe(
      'SriDha Academy | Business Studies',
    );
  });

  it('falls back to Topics for an unknown subject and never echoes the query', () => {
    expect(pageTitleFor('/topics', '?subject=<script>')).toBe(
      'SriDha Academy | Topics',
    );
    expect(pageTitleFor('/topics', '?subject=constructor')).toBe(
      'SriDha Academy | Topics',
    );
    expect(pageTitleFor('/about', '?token=SECRET&subject=physics')).toBe(
      'SriDha Academy | About',
    );
  });
});
