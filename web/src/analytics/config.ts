// What the analytics layer is told by the build. Read once, here, so the
// Measurement ID is never written anywhere else in the code.

// A GA4 Measurement ID looks like G-XXXXXXXXXX. Anything else (a typo, a
// Universal Analytics "UA-" id, a script tag pasted by mistake) is refused,
// so a bad value turns analytics off instead of loading something unknown.
const MEASUREMENT_ID_PATTERN = /^G-[A-Z0-9]{6,20}$/;

// required: nothing is loaded or stored until the visitor accepts.
// not_required: analytics runs for everyone, with no consent bar (the
// default). Unknown values keep the consent bar enabled.
export type ConsentMode = 'required' | 'not_required';

export type AnalyticsConfig = {
  measurementId: string;
  consentMode: ConsentMode;
};

const readConsentMode = (value: string | undefined): ConsentMode => {
  const consentMode = value?.trim();
  if (consentMode === 'not_required' || !consentMode) return 'not_required';
  return 'required';
};

export const readAnalyticsConfig = (
  env: Pick<
    ImportMetaEnv,
    'VITE_GA_MEASUREMENT_ID' | 'VITE_GA_CONSENT_MODE'
  > = import.meta.env,
): AnalyticsConfig | null => {
  const measurementId = env.VITE_GA_MEASUREMENT_ID?.trim();
  if (!measurementId || !MEASUREMENT_ID_PATTERN.test(measurementId)) {
    return null;
  }
  return {
    measurementId,
    consentMode: readConsentMode(env.VITE_GA_CONSENT_MODE),
  };
};

// A Meta Pixel ID is a number of 15 or 16 digits. Anything else (a pasted
// script, a URL, a typo) is refused, so a bad value turns the Pixel off.
const META_PIXEL_ID_PATTERN = /^\d{10,20}$/;

export type MetaPixelConfig = { pixelId: string };

export const readMetaPixelConfig = (
  env: Pick<ImportMetaEnv, 'VITE_META_PIXEL_ID'> = import.meta.env,
): MetaPixelConfig | null => {
  const pixelId = env.VITE_META_PIXEL_ID?.trim();
  return pixelId && META_PIXEL_ID_PATTERN.test(pixelId) ? { pixelId } : null;
};

// Whether the visitor must accept first, for everything that measures the
// site (Google Analytics and the Meta Pixel share one choice). Null when
// neither is configured: then nothing runs and no consent bar is shown.
export const readTrackingConsentMode = (
  env: Pick<
    ImportMetaEnv,
    'VITE_GA_MEASUREMENT_ID' | 'VITE_GA_CONSENT_MODE' | 'VITE_META_PIXEL_ID'
  > = import.meta.env,
): ConsentMode | null =>
  readAnalyticsConfig(env) || readMetaPixelConfig(env)
    ? readConsentMode(env.VITE_GA_CONSENT_MODE)
    : null;
