import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  resetInstallPromptForTests,
  startInstallPrompt,
} from '@/app/installPrompt';
import { INSTALL_APP_TEXT } from '@constants/app';

import { InstallAppControl } from './InstallAppControl';

const ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

const setDevice = (userAgent: string, standalone = false) => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
  window.matchMedia = vi.fn().mockReturnValue({ matches: standalone });
};

// What Chrome fires when the site can be installed
const announceInstall = (outcome: 'accepted' | 'dismissed' = 'accepted') => {
  const event = new Event('beforeinstallprompt', { cancelable: true });
  const prompt = vi.fn(async () => undefined);
  Object.assign(event, { prompt, userChoice: Promise.resolve({ outcome }) });
  act(() => {
    window.dispatchEvent(event);
  });
  return { event, prompt };
};

const button = () =>
  screen.queryByRole('button', { name: INSTALL_APP_TEXT.footerControl });

beforeEach(resetInstallPromptForTests);
afterEach(() => {
  vi.restoreAllMocks();
});

describe('InstallAppControl', () => {
  it('stays hidden until the browser says the site can be installed', () => {
    setDevice(ANDROID);
    startInstallPrompt();
    render(<InstallAppControl />);
    expect(button()).toBeNull();

    const { event } = announceInstall();
    // The browser's own mini-bar is kept away; the footer offers it instead
    expect(event.defaultPrevented).toBe(true);
    expect(button()).not.toBeNull();
  });

  it('opens the browser’s install dialog once, then hides', async () => {
    setDevice(ANDROID);
    startInstallPrompt();
    render(<InstallAppControl />);
    const { prompt } = announceInstall();

    await userEvent.click(button()!);
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(button()).toBeNull();
  });

  it('hides for good once the app is installed', () => {
    setDevice(ANDROID);
    startInstallPrompt();
    render(<InstallAppControl />);
    announceInstall();
    act(() => {
      window.dispatchEvent(new Event('appinstalled'));
    });
    expect(button()).toBeNull();
  });

  it('explains Add to Home Screen on an iPhone', async () => {
    setDevice(IPHONE);
    startInstallPrompt();
    render(<InstallAppControl />);

    await userEvent.click(button()!);
    expect(
      screen.getByRole('heading', { name: INSTALL_APP_TEXT.iosTitle }),
    ).toBeInTheDocument();
    for (const step of INSTALL_APP_TEXT.iosSteps) {
      expect(screen.getByText(step)).toBeInTheDocument();
    }
  });

  it('shows nothing inside the installed app', () => {
    setDevice(IPHONE, true);
    startInstallPrompt();
    render(<InstallAppControl />);
    expect(button()).toBeNull();
  });
});
