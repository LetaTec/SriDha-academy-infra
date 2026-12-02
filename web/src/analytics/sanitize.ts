// What is allowed to leave the site in a page address. Analytics never
// receives the raw address: query strings carry sign-in and reset tokens,
// search text and the topics a student chose, so only the campaign
// parameters survive, and only on pages that are tracked at all.

import { APP_ROUTES } from '@constants/routes';

import { ATTRIBUTION_PARAMS, cleanCampaignValue } from './attribution';

// Staff pages and the staff sign-in (whose address holds a one-time token)
// are never reported, whatever the visitor's consent. Policy pages and the
// rest of the public site are. Old links that only redirect (to the
// homepage or the topic tests) are not pages either: reporting them would
// count a visit twice, once under a title that does not exist.
const UNTRACKED_PATH_PREFIXES = [
  '/team',
  '/admin-sign-in',
  APP_ROUTES.RESET_PASSWORD,
  APP_ROUTES.LOGIN,
  APP_ROUTES.REGISTER,
  APP_ROUTES.FORGOT_PASSWORD,
  APP_ROUTES.MY_LEARNING,
  APP_ROUTES.REFUNDS,
  APP_ROUTES.MODEL_PAPER,
];

// The router matches paths without regard to case and after decoding, so
// the check does too ("/TEAM/orders" and "/%74eam" are the staff pages).
const normalisedPath = (pathname: string) => {
  let path = pathname;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    // keep the raw path
  }
  return path.toLowerCase();
};

export const isTrackedPath = (pathname: string) => {
  const path = normalisedPath(pathname);
  return !UNTRACKED_PATH_PREFIXES.some(
    prefix => path === prefix || path.startsWith(`${prefix}/`),
  );
};

// origin + path + the valid campaign parameters, nothing else, no fragment
export const safePageLocation = (url: URL) => {
  const kept = new URLSearchParams();
  for (const name of ATTRIBUTION_PARAMS) {
    const value = cleanCampaignValue(url.searchParams.get(name));
    if (value) kept.set(name, value);
  }
  const query = kept.toString();
  return `${url.origin}${url.pathname}${query ? `?${query}` : ''}`;
};

// The referrer the way the page sees it: the site it came from, without a
// path or query (a search engine's address can hold the search text)
export const safeReferrer = (referrer: string) => {
  if (!referrer) return undefined;
  try {
    const url = new URL(referrer);
    if (url.origin === window.location.origin) return undefined;
    return `${url.origin}/`;
  } catch {
    return undefined;
  }
};
