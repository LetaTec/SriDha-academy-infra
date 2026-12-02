// Where a visitor came from, for the campaigns SriDha runs (an Instagram
// creator's link, for instance). The model:
//
// - First touch: the first campaign that brought this browser to the site.
//   Kept for 90 days and never overwritten while it lasts.
// - Last touch: the most recent campaign. Replaced whenever the visitor
//   arrives through another campaign link, kept for 30 days. A direct
//   visit never replaces it, so a purchase made after coming back directly
//   still credits the campaign that brought the student.
//
// Both ride along as plain parameters on the events that matter (sign-up,
// login, checkout, purchase) so a purchase can be tied to its campaign
// even if Google's own session attribution lapsed. Campaign values are
// checked before they are kept: anything that looks like personal data
// (an email address, a phone number) or is not a plain label is dropped.
//
// A landing is always read into memory, so the first page view is
// attributed even before a choice about consent is made. It is written to
// storage only while analytics consent is granted.

export const ATTRIBUTION_PARAMS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
] as const;

export type CampaignTouch = {
  source: string;
  medium?: string;
  campaign?: string;
  content?: string;
  term?: string;
  // The path the visitor landed on (no query string)
  landingPath: string;
  capturedAt: number;
};

type StoredAttribution = {
  first?: CampaignTouch;
  last?: CampaignTouch;
};

export const ATTRIBUTION_STORAGE_KEY = 'sridha.attribution.v1';
const DAY_MS = 24 * 60 * 60 * 1000;
export const FIRST_TOUCH_DAYS = 90;
export const LAST_TOUCH_DAYS = 30;

const MAX_VALUE_LENGTH = 100;
// A plain label: letters, digits, space, underscore, dot and hyphen
const PLAIN_LABEL = /^[a-z0-9][a-z0-9 _.-]*$/;
// Eight digits in a row is a phone number, a card number or an id
const LONG_NUMBER = /\d{8,}/;

// A campaign value as it will be kept, or null when it must be dropped.
// Lower-cased because Google Analytics treats "Instagram" and "instagram"
// as different sources.
export const cleanCampaignValue = (raw: string | null | undefined) => {
  if (raw === null || raw === undefined) return null;
  const value = raw.trim().replace(/\s+/g, ' ').toLowerCase();
  if (
    value.length === 0 ||
    value.length > MAX_VALUE_LENGTH ||
    !PLAIN_LABEL.test(value) ||
    LONG_NUMBER.test(value.replaceAll(/[ _.-]/g, ''))
  ) {
    return null;
  }
  return value;
};

// The campaign in an address, or null when it names no valid source. A
// campaign link without a source is not attributable.
export const parseCampaign = (url: URL, now: number): CampaignTouch | null => {
  const read = (name: (typeof ATTRIBUTION_PARAMS)[number]) =>
    cleanCampaignValue(url.searchParams.get(name));
  const source = read('utm_source');
  if (!source) return null;
  const touch: CampaignTouch = {
    source,
    landingPath: url.pathname,
    capturedAt: now,
  };
  const medium = read('utm_medium');
  const campaign = read('utm_campaign');
  const content = read('utm_content');
  const term = read('utm_term');
  if (medium) touch.medium = medium;
  if (campaign) touch.campaign = campaign;
  if (content) touch.content = content;
  if (term) touch.term = term;
  return touch;
};

// This page load's campaign (if its address had one)
let landing: CampaignTouch | null = null;

const storage = () => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

const isFresh = (touch: CampaignTouch | undefined, days: number, now: number) =>
  touch !== undefined &&
  Number.isFinite(touch.capturedAt) &&
  now - touch.capturedAt >= 0 &&
  now - touch.capturedAt < days * DAY_MS;

const isTouch = (value: unknown): value is CampaignTouch => {
  if (typeof value !== 'object' || value === null) return false;
  const touch = value as Record<string, unknown>;
  return (
    cleanCampaignValue(touch.source as string) !== null &&
    typeof touch.landingPath === 'string' &&
    typeof touch.capturedAt === 'number'
  );
};

const readStored = (): StoredAttribution => {
  try {
    const raw = storage()?.getItem(ATTRIBUTION_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return {};
    const { first, last } = parsed as Record<string, unknown>;
    return {
      ...(isTouch(first) ? { first } : {}),
      ...(isTouch(last) ? { last } : {}),
    };
  } catch {
    return {};
  }
};

// Reads the campaign from the address the visitor arrived on
export const captureLanding = (
  url: URL,
  now: number = Date.now(),
): CampaignTouch | null => {
  landing = parseCampaign(url, now);
  return landing;
};

// Writes first and last touch to storage. Only called while consent is
// granted. The first touch is kept while it is fresh; the last is replaced
// by this page load's campaign when there is one.
export const persistAttribution = (now: number = Date.now()) => {
  const stored = readStored();
  const next: StoredAttribution = {};
  const first = isFresh(stored.first, FIRST_TOUCH_DAYS, now)
    ? stored.first
    : landing;
  if (first) next.first = first;
  const last =
    landing ??
    (isFresh(stored.last, LAST_TOUCH_DAYS, now) ? stored.last : null);
  if (last) next.last = last;
  try {
    if (next.first || next.last) {
      storage()?.setItem(ATTRIBUTION_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // storage blocked: this page's landing still counts from memory
  }
};

export const clearAttribution = () => {
  landing = null;
  try {
    storage()?.removeItem(ATTRIBUTION_STORAGE_KEY);
  } catch {
    // nothing stored
  }
};

export type Attribution = {
  first: CampaignTouch | null;
  last: CampaignTouch | null;
};

export const getAttribution = (now: number = Date.now()): Attribution => {
  const stored = readStored();
  return {
    first: isFresh(stored.first, FIRST_TOUCH_DAYS, now)
      ? (stored.first ?? null)
      : landing,
    last:
      landing ??
      (isFresh(stored.last, LAST_TOUCH_DAYS, now)
        ? (stored.last ?? null)
        : null),
  };
};

// The touches as flat event parameters, for the events that carry them
export const attributionParams = (now: number = Date.now()) => {
  const { first, last } = getAttribution(now);
  const params: Record<string, string> = {};
  const add = (prefix: string, touch: CampaignTouch | null) => {
    if (!touch) return;
    params[`${prefix}_source`] = touch.source;
    if (touch.medium) params[`${prefix}_medium`] = touch.medium;
    if (touch.campaign) params[`${prefix}_campaign`] = touch.campaign;
    if (touch.content) params[`${prefix}_content`] = touch.content;
    if (touch.term) params[`${prefix}_term`] = touch.term;
  };
  add('first_touch', first);
  add('last_touch', last);
  if (first) params.first_touch_landing_page = first.landingPath;
  return params;
};

// Test support: forget the page load's campaign
export const resetLandingForTests = () => {
  landing = null;
};
