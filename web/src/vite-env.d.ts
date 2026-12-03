/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  // Sentry project DSN; without it no errors are reported
  readonly VITE_SENTRY_DSN?: string;
  // Google Analytics 4 Measurement ID (G-XXXXXXXXXX). Without it analytics
  // is off: no script, no storage, no consent bar.
  readonly VITE_GA_MEASUREMENT_ID?: string;
  // "required" (default): nothing runs until the visitor accepts.
  // "not_required": analytics runs for everyone, with no consent bar.
  readonly VITE_GA_CONSENT_MODE?: string;
  // Meta Pixel ID (digits only), for Facebook and Instagram ads. Without it
  // the Pixel is off. It follows the same consent choice as analytics.
  readonly VITE_META_PIXEL_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
