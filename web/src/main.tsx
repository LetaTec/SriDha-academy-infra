import React from 'react';
import ReactDOM from 'react-dom/client';
import { RouterProvider } from 'react-router-dom';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { z } from 'zod';

import { initAnalytics } from '@/analytics';
import { AuthProvider } from '@context/AuthContext';
import { ToastProvider } from '@context/ToastContext';
import '@styles/tokens.css';
import '@styles/reset.css';
import '@styles/typography.css';

import { startDocumentTitles } from './app/documentTitle';
import { redirectToCanonicalHost } from './app/canonicalHost';
import { initErrorReporting } from './app/errorReporting';
import { startInstallPrompt } from './app/installPrompt';
import { preloadPriceFonts } from './app/preloadPriceFonts';
import {
  CATALOGUE_CACHE_MAX_AGE_MS,
  createQueryClient,
  QUERY_CACHE_VERSION,
  queryPersister,
  shouldPersistQuery,
} from './app/queryClient';
import { router } from './app/router';
import { registerServiceWorker } from './app/serviceWorker';

// Most visitors start on the homepage. Warming that chunk at boot means the
// page paints on the first frame instead of flashing a loader first.
void import('@pages/home/HomePage');

// The site's Content-Security-Policy forbids eval. Without this, zod probes
// for eval at start-up and every page load reports a (harmless) violation.
z.config({ jitless: true });

const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error('Root element not found');
}

if (!redirectToCanonicalHost()) {
  initErrorReporting();
  startDocumentTitles(router);
  // Google Analytics: does nothing without a Measurement ID, and nothing
  // until the visitor accepts when consent is required
  initAnalytics(router);
  preloadPriceFonts();
  // The installable app: caught before React draws the footer that offers
  // it, and the service worker registered once the page has loaded
  startInstallPrompt();
  registerServiceWorker();

  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <PersistQueryClientProvider
        client={createQueryClient()}
        persistOptions={{
          persister: queryPersister,
          maxAge: CATALOGUE_CACHE_MAX_AGE_MS,
          buster: QUERY_CACHE_VERSION,
          dehydrateOptions: { shouldDehydrateQuery: shouldPersistQuery },
        }}
      >
        <ToastProvider>
          <AuthProvider>
            <RouterProvider router={router} />
          </AuthProvider>
        </ToastProvider>
      </PersistQueryClientProvider>
    </React.StrictMode>,
  );
}
