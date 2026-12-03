import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PAGE_TEXT } from '@constants/pages';

import { RouteErrorBoundary } from './RouteErrorBoundary';

vi.mock('@/app/errorReporting', () => ({ reportError: vi.fn() }));

const { reportError } = await import('@/app/errorReporting');

// A page whose code fails to load, as when its file cannot be downloaded
const renderFailingPage = () => {
  const router = createMemoryRouter(
    [
      {
        path: '/topics',
        errorElement: <RouteErrorBoundary />,
        lazy: () => Promise.reject(new TypeError('Failed to fetch')),
      },
    ],
    { initialEntries: ['/topics'] },
  );
  render(<RouterProvider router={router} />);
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(reportError).mockClear();
});

describe('RouteErrorBoundary', () => {
  it('tells an offline student to reconnect, and reports nothing', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderFailingPage();

    expect(
      await screen.findByText(PAGE_TEXT.offlineMessage),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: PAGE_TEXT.tryAgain }),
    ).toBeInTheDocument();
    expect(reportError).not.toHaveBeenCalled();
  });

  it('reports a real failure when online', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderFailingPage();

    expect(
      await screen.findByText(PAGE_TEXT.routeErrorMessage),
    ).toBeInTheDocument();
    expect(reportError).toHaveBeenCalled();
  });
});
