// Whether the site can be installed as an app on this device, and how.
//
// Chrome and Edge (Android, Windows, Mac) announce it with a
// "beforeinstallprompt" event, often before React has drawn the footer, so
// the event is caught here at start-up and kept until the visitor asks.
// Safari on iPhone and iPad has no such event: there the app is added with
// Share, then "Add to Home Screen", which the site can only explain.

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

export type InstallState = {
  // Already running as the installed app
  isInstalled: boolean;
  // The browser will show its own install dialog
  canPrompt: boolean;
  // iPhone or iPad Safari, where the steps must be shown instead
  isIos: boolean;
};

let deferred: InstallPromptEvent | null = null;
let installedNow = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(listener => listener());

const isStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches === true ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

const isIosDevice = () => {
  const { userAgent, maxTouchPoints } = navigator;
  // iPadOS reports itself as a Mac; a touch screen gives it away
  return (
    /iPhone|iPad|iPod/.test(userAgent) ||
    (/Macintosh/.test(userAgent) && (maxTouchPoints ?? 0) > 1)
  );
};

let snapshot: InstallState = {
  isInstalled: false,
  canPrompt: false,
  isIos: false,
};

const refresh = () => {
  const next: InstallState = {
    isInstalled: installedNow || isStandalone(),
    canPrompt: deferred !== null,
    isIos: isIosDevice(),
  };
  if (
    next.isInstalled !== snapshot.isInstalled ||
    next.canPrompt !== snapshot.canPrompt ||
    next.isIos !== snapshot.isIos
  ) {
    snapshot = next;
  }
  notify();
};

let started = false;

// Safe to call again: the browser's events are listened to once
export const startInstallPrompt = () => {
  if (started) {
    refresh();
    return;
  }
  started = true;
  window.addEventListener('beforeinstallprompt', event => {
    // Keep the browser's own mini-bar away; the footer offers it instead
    event.preventDefault();
    deferred = event as InstallPromptEvent;
    refresh();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    installedNow = true;
    refresh();
  });
  refresh();
};

export const getInstallState = () => snapshot;

export const subscribeToInstallState = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

// Shows the browser's install dialog. Each event can be used once; true when
// the visitor installed.
export const promptInstall = async () => {
  const event = deferred;
  if (!event) return false;
  deferred = null;
  refresh();
  try {
    await event.prompt();
    const { outcome } = await event.userChoice;
    return outcome === 'accepted';
  } catch {
    return false;
  }
};

// For tests: back to a fresh page
export const resetInstallPromptForTests = () => {
  deferred = null;
  installedNow = false;
  snapshot = { isInstalled: false, canPrompt: false, isIos: false };
};
