// One page_view per page, for a single-page app. The router tells us when a
// navigation has finished; a page_view is sent when the *path* changes.
// Changes to the query string alone (the topic dialog opening, a search
// filter, a batch being chosen) are the same page and send nothing.

import { pageTitleFor } from '@utils/pageTitle';

import { isTrackedPath, safePageLocation, safeReferrer } from './sanitize';

export type RouterLike = {
  state: {
    initialized: boolean;
    location: { pathname: string; search: string };
    navigation: { state: string };
  };
  subscribe: (listener: (state: RouterLike['state']) => void) => () => void;
};

export type PageViewSender = (page: {
  location: string;
  path: string;
  title: string;
  referrer?: string;
}) => void;

// Starts reporting. The page the visitor is on now is reported at once
// (the first page view, or the current one when consent arrives later).
// Returns the function that stops it.
export const startPageViews = (router: RouterLike, send: PageViewSender) => {
  let lastPath: string | null = null;
  let previousLocation: string | undefined;
  let isFirst = true;

  const check = (state: RouterLike['state']) => {
    if (!state.initialized || state.navigation.state !== 'idle') return;
    const { pathname, search } = state.location;
    if (pathname === lastPath) return;
    lastPath = pathname;
    if (!isTrackedPath(pathname)) return;

    const location = safePageLocation(
      new URL(`${pathname}${search}`, window.location.origin),
    );
    send({
      location,
      path: pathname,
      title: pageTitleFor(pathname, search),
      referrer: isFirst ? safeReferrer(document.referrer) : previousLocation,
    });
    isFirst = false;
    previousLocation = location;
  };

  check(router.state);
  return router.subscribe(check);
};
