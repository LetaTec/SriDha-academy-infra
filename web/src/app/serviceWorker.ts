// Registers the service worker (public/sw.js) that makes the site an
// installable app. Production builds only: in development it would keep
// stale copies of files the dev server changes. A browser without service
// workers, or a failed registration, leaves the site working as a website.

export const registerServiceWorker = ({
  isProduction = import.meta.env.PROD,
}: { isProduction?: boolean } = {}) => {
  if (!isProduction || !('serviceWorker' in navigator)) return;
  const register = () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .catch(() => {
        // the site works without it
      });
  };
  // After the page has loaded, so it never slows the first paint
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
};
