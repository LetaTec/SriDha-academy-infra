import { render, screen } from '@testing-library/react';
import { AxiosError, AxiosHeaders } from 'axios';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { catalogueFixture } from '@/test/catalogueFixture';
import { AuthProvider } from '@context/AuthContext';
import { ToastProvider } from '@context/ToastContext';
import { topicTestsFixture } from '@/test/topicTestsFixture';
import {
  AI_TEST_TEXT,
  BOOK_TEXT,
  LEARNING_JOURNEY_TEXT,
  TOPICS_TEXT,
} from '@constants/home';
import { APP_ROUTES } from '@constants/routes';
import { useInstallApp } from '@hooks/useInstallApp';
import { getCurrentSession } from '@services/auth/api';
import { getCatalogue, getTopicTests } from '@services/catalogue/api';

import HomePage from './HomePage';

vi.mock('@services/catalogue/api', () => ({
  getCatalogue: vi.fn(),
  getTopicTests: vi.fn(),
}));
vi.mock('@services/assessment/api', () => ({
  getWeekPaper: vi.fn().mockRejectedValue(new Error('PAPER_WEEK_NOT_READY')),
}));
vi.mock('@services/auth/api', () => ({
  getCurrentSession: vi.fn(),
  logoutStudent: vi.fn(),
}));
vi.mock('@hooks/useInstallApp', () => ({ useInstallApp: vi.fn() }));

// A visitor who is not signed in, as the API answers
const unauthenticated = () =>
  new AxiosError('Unauthorized', 'ERR_BAD_REQUEST', undefined, undefined, {
    status: 401,
    statusText: 'Unauthorized',
    headers: {},
    config: { headers: new AxiosHeaders() },
    data: {
      message: 'Please sign in to continue',
      code: 'UNAUTHENTICATED',
      details: null,
    },
  });

const renderHome = (isInstalled: boolean) => {
  vi.mocked(getCurrentSession).mockRejectedValue(unauthenticated());
  vi.mocked(getCatalogue).mockResolvedValue(catalogueFixture);
  vi.mocked(getTopicTests).mockResolvedValue(topicTestsFixture);
  vi.mocked(useInstallApp).mockReturnValue({
    isInstalled,
    canPrompt: false,
    isIos: false,
    promptInstall: async () => false,
  });
  const router = createMemoryRouter([{ path: '/', element: <HomePage /> }]);
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ToastProvider>
        <AuthProvider>
          <RouterProvider router={router} />
        </AuthProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
};

afterEach(() => {
  vi.clearAllMocks();
});

describe('HomePage', () => {
  it('shows the book and the story sections on the website', async () => {
    renderHome(false);
    expect(
      await screen.findByRole('group', { name: BOOK_TEXT.ariaLabel }),
    ).toBeInTheDocument();
    expect(screen.getByText(LEARNING_JOURNEY_TEXT.title)).toBeInTheDocument();
  });

  it('keeps the installed app simple: topics without the book or story sections', async () => {
    renderHome(true);
    expect(
      await screen.findByText(TOPICS_TEXT.titleEmphasis),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('group', { name: BOOK_TEXT.ariaLabel }),
    ).toBeNull();
    expect(screen.queryByText(LEARNING_JOURNEY_TEXT.title)).toBeNull();
    // The search, which is what the app is for, is still there
    expect(screen.getByRole('searchbox')).toBeInTheDocument();
    // The free paper opens on its own page instead of filling the homepage
    expect(
      screen.getByRole('link', { name: AI_TEST_TEXT.action }),
    ).toHaveAttribute('href', APP_ROUTES.AI_TEST);
  });
});
