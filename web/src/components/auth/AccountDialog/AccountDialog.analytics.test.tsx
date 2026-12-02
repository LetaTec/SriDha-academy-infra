import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { initAnalytics } from '@/analytics';
import { resetLandingForTests } from '@/analytics/attribution';
import { clearPurchaseMemory } from '@/analytics/purchaseDedupe';
import type { RouterLike } from '@/analytics/pageViews';
import { AuthProvider } from '@context/AuthContext';
import { ToastProvider } from '@context/ToastContext';
import {
  confirmSignUp,
  confirmPasswordReset,
  getCurrentSession,
  requestPasswordReset,
  requestSignUp,
  signInStudent,
} from '@services/auth/api';

import { AccountDialog } from './AccountDialog';

// Sign-up and login are reported only when the server has accepted them, and
// nothing about the student is in what is sent.

vi.mock('@services/auth/api', () => ({
  getCurrentSession: vi.fn(),
  logoutStudent: vi.fn(),
  signInStudent: vi.fn(),
  requestSignUp: vi.fn(),
  confirmSignUp: vi.fn(),
  requestPasswordReset: vi.fn(),
  confirmPasswordReset: vi.fn(),
}));

const student = {
  id: 'user_1',
  email: 'meera.iyer@example.com',
  role: 'STUDENT' as const,
  name: 'Meera Iyer',
  contact: null,
  student: null,
};

const rejected = (status: number, code: string, message: string) =>
  Object.assign(new Error(message), {
    isAxiosError: true,
    response: { status, data: { message, code, details: null } },
  });

const entries = () => (window.dataLayer ?? []) as unknown[][];
const eventsNamed = (name: string) =>
  entries()
    .filter(entry => entry[0] === 'event' && entry[1] === name)
    .map(entry => entry[2] as Record<string, unknown>);

const staticRouter: RouterLike = {
  state: {
    initialized: true,
    location: { pathname: '/', search: '' },
    navigation: { state: 'idle' },
  },
  subscribe: () => () => {},
};

let stopAnalytics: (() => void) | null = null;

const type = (field: HTMLElement, value: string) =>
  fireEvent.change(field, { target: { value } });

const press = async (dialog: HTMLElement, name: string) => {
  await act(async () => {
    fireEvent.click(within(dialog).getByRole('button', { name }));
  });
};

const renderDialog = () => {
  render(
    <ToastProvider>
      <AuthProvider>
        <AccountDialog open onClose={vi.fn()} onSignedIn={vi.fn()} />
      </AuthProvider>
    </ToastProvider>,
  );
  return screen.getByRole('dialog');
};

const fillSignUp = async (dialog: HTMLElement) => {
  type(within(dialog).getByLabelText('Full name'), 'Meera Iyer');
  type(within(dialog).getByLabelText('Email ID'), 'meera.iyer@example.com');
  type(within(dialog).getByLabelText('Mobile number'), '+91 98765 43210');
  fireEvent.change(within(dialog).getByLabelText('State'), {
    target: { value: 'Rajasthan' },
  });
  type(within(dialog).getByLabelText('City'), 'Jaipur');
  type(within(dialog).getByLabelText('PIN code'), '302006');
  type(within(dialog).getByLabelText('Create a password'), 'correct-horse-1');
  await press(dialog, 'Create account');
};

beforeEach(() => {
  window.localStorage.clear();
  delete window.dataLayer;
  delete window.gtag;
  resetLandingForTests();
  clearPurchaseMemory();
  vi.stubEnv('VITE_GA_MEASUREMENT_ID', 'G-TJ2WX8BWE7');
  vi.stubEnv('VITE_GA_CONSENT_MODE', 'not_required');
  stopAnalytics = initAnalytics(staticRouter);
  vi.mocked(getCurrentSession).mockRejectedValue(new Error('signed out'));
  vi.mocked(requestSignUp).mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  stopAnalytics?.();
  stopAnalytics = null;
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  window.localStorage.clear();
});

describe('sign-up and login analytics', () => {
  it('reports a sign-up only after the emailed code is accepted', async () => {
    vi.mocked(confirmSignUp).mockResolvedValue(student);
    const dialog = renderDialog();

    await fillSignUp(dialog);
    // The code has been asked for, not accepted: not a sign-up yet
    expect(eventsNamed('sign_up')).toHaveLength(0);

    type(within(dialog).getByLabelText('6-digit code'), '042917');
    await press(dialog, 'Confirm and sign in');

    expect(eventsNamed('sign_up')).toHaveLength(1);
    expect(eventsNamed('sign_up')[0]).toMatchObject({ method: 'email_code' });
  });

  it('reports no sign-up when the code is wrong', async () => {
    vi.mocked(confirmSignUp).mockRejectedValue(
      rejected(400, 'SIGN_UP_CODE_INVALID', 'That code is not right'),
    );
    const dialog = renderDialog();

    await fillSignUp(dialog);
    type(within(dialog).getByLabelText('6-digit code'), '000000');
    await press(dialog, 'Confirm and sign in');

    expect(await screen.findByText(/not right/i)).toBeInTheDocument();
    expect(eventsNamed('sign_up')).toHaveLength(0);
    expect(eventsNamed('login')).toHaveLength(0);
  });

  it('reports a login only when the server accepts the password', async () => {
    vi.mocked(signInStudent).mockResolvedValue(student);
    const dialog = renderDialog();

    await press(dialog, 'Sign in');
    type(within(dialog).getByLabelText('Email ID'), 'meera.iyer@example.com');
    type(within(dialog).getByLabelText('Password'), 'correct-horse-1');
    await press(dialog, 'Sign in');

    expect(eventsNamed('login')).toHaveLength(1);
    expect(eventsNamed('login')[0]).toMatchObject({ method: 'password' });
  });

  it('reports no login for a wrong password', async () => {
    vi.mocked(signInStudent).mockRejectedValue(
      rejected(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect'),
    );
    const dialog = renderDialog();

    await press(dialog, 'Sign in');
    type(within(dialog).getByLabelText('Email ID'), 'meera.iyer@example.com');
    type(within(dialog).getByLabelText('Password'), 'wrong-password-9');
    await press(dialog, 'Sign in');

    expect(await screen.findByText(/incorrect/i)).toBeInTheDocument();
    expect(eventsNamed('login')).toHaveLength(0);
  });

  it('reports a password reset as its own event and never as a login', async () => {
    vi.mocked(requestPasswordReset).mockResolvedValue(undefined);
    vi.mocked(confirmPasswordReset).mockResolvedValue(student);
    const dialog = renderDialog();

    await press(dialog, 'Sign in');
    await press(dialog, 'Forgot password?');
    type(within(dialog).getByLabelText('Email ID'), 'meera.iyer@example.com');
    await press(dialog, 'Email me a code');
    // The code has been asked for, not used: nothing reported yet
    expect(eventsNamed('password_reset_completed')).toHaveLength(0);

    type(within(dialog).getByLabelText('6-digit code'), '042917');
    type(within(dialog).getByLabelText('New password'), 'new-horse-battery-2');
    await press(dialog, 'Set password and sign in');

    expect(eventsNamed('password_reset_completed')).toHaveLength(1);
    expect(eventsNamed('login')).toHaveLength(0);
    expect(eventsNamed('sign_up')).toHaveLength(0);
    const everything = JSON.stringify(entries());
    for (const personal of ['meera.iyer', '042917', 'new-horse', 'user_1']) {
      expect(everything, personal).not.toContain(personal);
    }
  });

  it('reports no password reset when the code is wrong', async () => {
    vi.mocked(requestPasswordReset).mockResolvedValue(undefined);
    vi.mocked(confirmPasswordReset).mockRejectedValue(
      rejected(400, 'RESET_CODE_INVALID', 'That code is not right'),
    );
    const dialog = renderDialog();

    await press(dialog, 'Sign in');
    await press(dialog, 'Forgot password?');
    type(within(dialog).getByLabelText('Email ID'), 'meera.iyer@example.com');
    await press(dialog, 'Email me a code');
    type(within(dialog).getByLabelText('6-digit code'), '000000');
    type(within(dialog).getByLabelText('New password'), 'new-horse-battery-2');
    await press(dialog, 'Set password and sign in');

    expect(await screen.findByText(/not right/i)).toBeInTheDocument();
    expect(eventsNamed('password_reset_completed')).toHaveLength(0);
    expect(eventsNamed('login')).toHaveLength(0);
  });

  it('does not report the session being restored on a page load as a login', async () => {
    vi.mocked(getCurrentSession).mockResolvedValue(student);
    renderDialog();
    await act(async () => {});

    expect(eventsNamed('login')).toHaveLength(0);
    expect(eventsNamed('sign_up')).toHaveLength(0);
  });

  it('puts nothing about the student in what it sends', async () => {
    vi.mocked(confirmSignUp).mockResolvedValue(student);
    vi.mocked(signInStudent).mockResolvedValue(student);
    const dialog = renderDialog();

    await fillSignUp(dialog);
    type(within(dialog).getByLabelText('6-digit code'), '042917');
    await press(dialog, 'Confirm and sign in');

    const everything = JSON.stringify(entries());
    for (const personal of [
      'Meera',
      'Iyer',
      'meera.iyer',
      'example.com',
      '98765',
      'Jaipur',
      '302006',
      'correct-horse',
      '042917',
      'user_1',
    ]) {
      expect(everything, personal).not.toContain(personal);
    }
    expect(everything).toContain('sign_up');
  });
});
