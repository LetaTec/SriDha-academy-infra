import { useSyncExternalStore } from 'react';

import {
  isConsentPromptRequested,
  readTrackingConsentMode,
  readConsent,
  subscribeToConsent,
} from '@/analytics';

// Whether analytics asks for consent on this site at all: only when Google
// Analytics or the Meta Pixel is configured and the owner has not said
// consent is unnecessary
export const analyticsAsksForConsent = () =>
  readTrackingConsentMode() === 'required';

// The consent bar is shown while the visitor has made no choice, or when
// the footer asked for it again. The snapshot is a string so React can
// compare it.
export const useConsentBarVisible = () => {
  const snapshot = useSyncExternalStore(
    subscribeToConsent,
    () => `${readConsent()}:${isConsentPromptRequested()}`,
  );
  if (!analyticsAsksForConsent()) return false;
  const [choice, requested] = snapshot.split(':');
  return choice === 'unknown' || requested === 'true';
};
