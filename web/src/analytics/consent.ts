// The visitor's analytics choice, kept in first-party storage on their own
// device. Nothing is sent anywhere. 'unknown' (no choice yet) counts as no.

export type ConsentChoice = 'granted' | 'denied' | 'unknown';

export const CONSENT_STORAGE_KEY = 'sridha.analytics.consent';

type Listener = (choice: ConsentChoice) => void;
const listeners = new Set<Listener>();

// The footer's "Analytics choices" asks for the consent bar to be shown
// again, without taking back the current choice until a new one is made
let promptRequested = false;

// Storage can be blocked (private modes, strict settings): the choice then
// lasts for this page only
let memoryChoice: ConsentChoice = 'unknown';

const storage = () => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

export const readConsent = (): ConsentChoice => {
  try {
    const store = storage();
    if (store) {
      // Storage works, so it is the truth: clearing site data means no
      // choice any more, whatever this page remembers
      const stored = store.getItem(CONSENT_STORAGE_KEY);
      return stored === 'granted' || stored === 'denied' ? stored : 'unknown';
    }
  } catch {
    // storage failed while reading: use the in-memory choice
  }
  return memoryChoice;
};

export const writeConsent = (choice: 'granted' | 'denied') => {
  memoryChoice = choice;
  promptRequested = false;
  try {
    storage()?.setItem(CONSENT_STORAGE_KEY, choice);
  } catch {
    // kept in memory only
  }
  for (const listener of listeners) listener(choice);
};

export const isConsentPromptRequested = () => promptRequested;

export const requestConsentPrompt = () => {
  promptRequested = true;
  for (const listener of listeners) listener(readConsent());
};

// Forgets the choice, so the consent bar asks again
export const clearConsent = () => {
  memoryChoice = 'unknown';
  promptRequested = false;
  try {
    storage()?.removeItem(CONSENT_STORAGE_KEY);
  } catch {
    // nothing stored
  }
  for (const listener of listeners) listener('unknown');
};

export const subscribeToConsent = (listener: Listener) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

// A choice made in another tab of this browser reaches this one too, so
// withdrawing in one tab stops analytics in all of them (the storage event
// fires only in the other tabs). A null key means all site data was cleared.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.key !== null && event.key !== CONSENT_STORAGE_KEY) return;
    promptRequested = false;
    const choice = readConsent();
    for (const listener of listeners) listener(choice);
  });
}
