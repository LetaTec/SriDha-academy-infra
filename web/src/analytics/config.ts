// What the analytics layer is told by the build. Read once, here, so the
// Measurement ID is never written anywhere else in the code.

// A GA4 Measurement ID looks like G-XXXXXXXXXX. Anything else (a typo, a
// Universal Analytics "UA-" id, a script tag pasted by mistake) is refused,
// so a bad value turns analytics off instead of loading something unknown.
const MEASUREMENT_ID_PATTERN = /^G-[A-Z0-9]{6,20}$/;

// required: nothing is loaded or stored until the visitor accepts (the
// default). not_required: analytics runs for everyone, with no consent bar.
// The second is only for when the owner has decided no consent is needed.
export type ConsentMode = 'required' | 'not_required';

export type AnalyticsConfig = {
  measurementId: string;
  consentMode: ConsentMode;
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
    consentMode:
      env.VITE_GA_CONSENT_MODE?.trim() === 'not_required'
        ? 'not_required'
        : 'required',
  };
};
