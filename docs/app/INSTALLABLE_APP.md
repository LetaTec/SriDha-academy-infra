# The installable app (PWA)

sridhaacademy.com can be installed as an app on phones and computers. It opens full screen with its own icon, starts faster on repeat visits and still opens when offline. It is the same website: one codebase, one release, nothing extra to keep in step.

## How students install it

- **Android (Chrome), Windows and Mac (Chrome, Edge):** "Install the app" at the foot of every page opens the browser's install dialog. Chrome may also offer it from its own menu (Install app, or Add to Home screen).
- **iPhone and iPad:** "Install the app" explains the steps: Share, Add to Home Screen, Add. Apple allows no install button for websites.
- The control is hidden once the app is installed, and in browsers that cannot install it.

## What is in the code

| File                                                             | What it does                                                                                                          |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `web/public/manifest.webmanifest`                                | Name, icons, colours, start page and shortcuts (Topics, Topic tests, Free weekly paper)                               |
| `web/public/icons/`                                              | 192 and 512 px icons, and a maskable 512 px icon with the mark inside Android's safe circle. Drawn from `favicon.svg` |
| `web/public/sw.js`                                               | The service worker (below)                                                                                            |
| `web/src/app/serviceWorker.ts`                                   | Registers it in production builds, after the page has loaded                                                          |
| `web/src/app/installPrompt.ts`, `web/src/hooks/useInstallApp.ts` | Catches the browser's install event at start-up and tells the footer what the device can do                           |
| `web/src/components/app/InstallAppControl/`                      | The footer control, and the iPhone steps                                                                              |
| `web/public/_headers`                                            | `sw.js` is served `no-cache`, so a new worker reaches phones on the next visit                                        |

## The service worker

It is deliberately small:

- **Pages** always come from the network, so every visit gets the newest release. Only when the network fails is the last copy of the app shown (it then shows its usual "could not load" states for data).
- **Built files** under `/assets/` (their names change with every release) are kept once fetched and reused, so the app opens quickly. At most 200 are kept.
- **Everything else is left alone:** the API, sign-in, payments (Razorpay), fonts, analytics and all other sites go to the network exactly as without the worker. Nothing personal is ever stored by it.

To change its behaviour, edit `sw.js` and raise `VERSION` if the caches' contents must be thrown away; old caches are deleted when the new worker starts.

## Putting it on the Play Store

Google Play accepts a PWA wrapped as a Trusted Web Activity (TWA): an Android app that opens sridhaacademy.com full screen, without a browser bar.

1. Create a Google Play developer account (a one-time US$25 fee).
2. Install Bubblewrap (`npm i -g @bubblewrap/cli`) and run `bubblewrap init --manifest https://sridhaacademy.com/manifest.webmanifest`. Use the package name `com.sridhaacademy.app`.
3. `bubblewrap build` produces the app bundle (`.aab`) and a signing key. Keep the key file and its passwords safe and out of the repository: every future update must be signed with it.
4. Bubblewrap prints the key's SHA-256 fingerprint. Publish it at `web/public/.well-known/assetlinks.json` so Android trusts the site and hides the browser bar:

   ```json
   [
     {
       "relation": ["delegate_permission/common.handle_all_urls"],
       "target": {
         "namespace": "android_app",
         "package_name": "com.sridhaacademy.app",
         "sha256_cert_fingerprints": ["<the fingerprint>"]
       }
     }
   ]
   ```

   If Play App Signing is used, add Google's app-signing fingerprint (Play Console, Setup, App integrity) as well.

5. Upload the `.aab` in the Play Console with screenshots, the privacy policy link (`https://sridhaacademy.com/privacy`) and the data-safety form.

**Payments:** Google Play's billing rules cover digital goods sold inside apps. Before publishing, decide with whoever handles policy whether topic tests are bought in the app (which may require Google Play Billing) or on the website. Live classes with a tutor are generally treated differently from digital content. Apple's App Store has stricter rules of the same kind; an iPhone store app is a separate project (see the options discussed: Capacitor or React Native).

## Checking it

1. `npm run build -w web && npm run preview -w web`, open the site in Chrome, DevTools, Application: the manifest shows no errors and the service worker is "activated and running".
2. Lighthouse, "Installable" passes.
3. DevTools, Network, Offline, reload: the app still opens.
4. On an Android phone, "Install the app" at the foot of the page installs it; on an iPhone it shows the three steps.
