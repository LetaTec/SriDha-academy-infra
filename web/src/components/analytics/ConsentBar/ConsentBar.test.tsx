import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readConsent, requestConsentPrompt, clearConsent } from '@/analytics';
import { ConsentBar } from './ConsentBar';

const ID = 'G-TJ2WX8BWE7';

beforeEach(() => {
  window.localStorage.clear();
  clearConsent();
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  window.localStorage.clear();
  clearConsent();
});

const stubAnalytics = (mode?: string) => {
  vi.stubEnv('VITE_GA_MEASUREMENT_ID', ID);
  vi.stubEnv('VITE_GA_CONSENT_MODE', mode ?? '');
};

describe('ConsentBar', () => {
  it('is not shown when analytics is not configured', () => {
    render(<ConsentBar />, { wrapper: MemoryRouter });
    expect(
      screen.queryByRole('region', { name: 'Analytics choice' }),
    ).toBeNull();
  });

  it('is not shown when consent is not required', () => {
    stubAnalytics('not_required');
    render(<ConsentBar />, { wrapper: MemoryRouter });
    expect(
      screen.queryByRole('region', { name: 'Analytics choice' }),
    ).toBeNull();
  });

  it('asks, in plain words, before anything is collected', () => {
    stubAnalytics();
    render(<ConsentBar />, { wrapper: MemoryRouter });

    const bar = screen.getByRole('region', { name: 'Analytics choice' });
    expect(bar).toHaveTextContent('Google Analytics');
    expect(bar).toHaveTextContent(
      'never receives your name, email or phone number',
    );
    expect(
      screen.getByRole('button', { name: 'Accept analytics' }),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'No thanks' })).toBeVisible();
    expect(readConsent()).toBe('unknown');
  });

  it('remembers acceptance and goes away', async () => {
    stubAnalytics();
    const user = userEvent.setup();
    render(<ConsentBar />, { wrapper: MemoryRouter });

    await user.click(screen.getByRole('button', { name: 'Accept analytics' }));

    expect(readConsent()).toBe('granted');
    expect(
      screen.queryByRole('region', { name: 'Analytics choice' }),
    ).toBeNull();
  });

  it('remembers a refusal and goes away', async () => {
    stubAnalytics();
    const user = userEvent.setup();
    render(<ConsentBar />, { wrapper: MemoryRouter });

    await user.click(screen.getByRole('button', { name: 'No thanks' }));

    expect(readConsent()).toBe('denied');
    expect(
      screen.queryByRole('region', { name: 'Analytics choice' }),
    ).toBeNull();
  });

  it('stays away on a later visit once a choice is stored', () => {
    stubAnalytics();
    window.localStorage.setItem('sridha.analytics.consent', 'denied');
    render(<ConsentBar />, { wrapper: MemoryRouter });
    expect(
      screen.queryByRole('region', { name: 'Analytics choice' }),
    ).toBeNull();
  });

  it('comes back when the footer asks, without taking the choice back first', () => {
    stubAnalytics();
    window.localStorage.setItem('sridha.analytics.consent', 'granted');
    render(<ConsentBar />, { wrapper: MemoryRouter });
    expect(
      screen.queryByRole('region', { name: 'Analytics choice' }),
    ).toBeNull();

    act(() => requestConsentPrompt());

    expect(
      screen.getByRole('region', { name: 'Analytics choice' }),
    ).toBeVisible();
    expect(readConsent()).toBe('granted');
  });
});
