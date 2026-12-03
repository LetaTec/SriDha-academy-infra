import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { registerServiceWorker } from './serviceWorker';

// public/sw.js runs in the browser's worker, not in the app bundle. It is
// loaded here into a small fake worker, with fake caches and network, to
// check what it does with each kind of request.

const ORIGIN = 'https://sridhaacademy.com';
const source = readFileSync(join(process.cwd(), 'public', 'sw.js'), 'utf8');

type FakeResponse = {
  ok: boolean;
  type: string;
  redirected: boolean;
  body: string;
  headers: { get: (name: string) => string | null };
  clone: () => FakeResponse;
};

const response = (body: string, contentType = 'text/html'): FakeResponse => {
  const made: FakeResponse = {
    ok: true,
    type: 'basic',
    redirected: false,
    body,
    headers: {
      get: name => (name.toLowerCase() === 'content-type' ? contentType : null),
    },
    clone: () => made,
  };
  return made;
};

type FakeRequest = { url: string; method: string; mode: string };
const keyOf = (request: FakeRequest | string) =>
  typeof request === 'string' ? request : request.url;

const startWorker = () => {
  const stores = new Map<string, Map<string, FakeResponse>>();
  const storeFor = (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name)!;
  };
  const caches = {
    open: async (name: string) => {
      const store = storeFor(name);
      return {
        put: async (request: FakeRequest | string, value: FakeResponse) => {
          store.set(keyOf(request), value);
        },
        add: async (url: string) => {
          store.set(url, await network(url));
        },
        keys: async () => [...store.keys()],
        delete: async (key: string) => store.delete(key),
      };
    },
    match: async (
      request: FakeRequest | string,
      { cacheName }: { cacheName: string },
    ) => storeFor(cacheName).get(keyOf(request)),
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
  };
  let online = true;
  const fetched: string[] = [];
  const network = vi.fn(async (request: FakeRequest | string) => {
    fetched.push(keyOf(request));
    if (!online) throw new TypeError('Failed to fetch');
    const url = keyOf(request);
    return url.includes('/assets/')
      ? response(`asset ${url}`, 'text/javascript')
      : response(`page ${url}`);
  });
  const handlers = new Map<string, (event: unknown) => void>();
  const self = {
    location: new URL(ORIGIN),
    addEventListener: (type: string, handler: (event: unknown) => void) =>
      handlers.set(type, handler),
    skipWaiting: vi.fn(async () => undefined),
    clients: { claim: vi.fn(async () => undefined) },
  };
  new Function('self', 'caches', 'fetch', source)(self, caches, network);

  // Sends a request through the worker. Null: the worker left it alone.
  const request = async (
    url: string,
    { method = 'GET', mode = 'cors' }: { method?: string; mode?: string } = {},
  ) => {
    let answer = null as Promise<FakeResponse> | null;
    handlers.get('fetch')!({
      request: { url: new URL(url, ORIGIN).href, method, mode },
      respondWith: (value: Promise<FakeResponse>) => {
        answer = value;
      },
    });
    if (!answer) return null;
    const result = await answer;
    // let the copies the worker stores in the background land
    await new Promise(resolve => setTimeout(resolve, 0));
    return result;
  };

  const lifecycle = async (type: 'install' | 'activate') => {
    let wait: Promise<unknown> = Promise.resolve();
    handlers.get(type)!({
      waitUntil: (value: Promise<unknown>) => {
        wait = value;
      },
    });
    await wait;
  };

  return {
    request,
    lifecycle,
    fetched,
    stores,
    self,
    goOffline: () => {
      online = false;
    },
  };
};

describe('the service worker', () => {
  it('never touches the API, other sites, or anything but GET', async () => {
    const worker = startWorker();
    expect(await worker.request('/api/auth/session')).toBeNull();
    expect(
      await worker.request('/api/payments/orders', { method: 'POST' }),
    ).toBeNull();
    expect(
      await worker.request('https://api.sridhaacademy.com/api/catalogue'),
    ).toBeNull();
    expect(
      await worker.request('https://checkout.razorpay.com/v1/checkout.js'),
    ).toBeNull();
    expect(
      await worker.request('https://fonts.googleapis.com/css2?family=DM+Sans'),
    ).toBeNull();
    expect(await worker.request('/sw.js')).toBeNull();
    expect(await worker.request('/favicon.svg')).toBeNull();
    expect(worker.fetched).toEqual([]);
  });

  it('always fetches pages from the network, so every visit gets the newest site', async () => {
    const worker = startWorker();
    const first = await worker.request('/topics', { mode: 'navigate' });
    const second = await worker.request('/topics', { mode: 'navigate' });
    expect(first?.body).toBe(`page ${ORIGIN}/topics`);
    expect(second?.body).toBe(`page ${ORIGIN}/topics`);
    expect(worker.fetched).toEqual([`${ORIGIN}/topics`, `${ORIGIN}/topics`]);
  });

  it('shows the last copy of the app when offline', async () => {
    const worker = startWorker();
    await worker.request('/topic-tests', { mode: 'navigate' });
    worker.goOffline();
    const offline = await worker.request('/checkout?topic=x', {
      mode: 'navigate',
    });
    expect(offline?.body).toBe(`page ${ORIGIN}/topic-tests`);
  });

  it('reuses a built file once fetched', async () => {
    const worker = startWorker();
    const url = '/assets/HomePage-Ab12Cd34.js';
    await worker.request(url);
    await worker.request(url);
    expect(worker.fetched).toEqual([`${ORIGIN}${url}`]);
  });

  it('caches the app shell on install and clears old releases on activate', async () => {
    const worker = startWorker();
    worker.stores.set('sridha-assets-v0', new Map());
    worker.stores.set('someone-elses-cache', new Map());
    await worker.lifecycle('install');
    expect(worker.fetched).toEqual(['/']);
    expect(worker.self.skipWaiting).toHaveBeenCalled();
    await worker.lifecycle('activate');
    expect([...worker.stores.keys()]).toEqual([
      'someone-elses-cache',
      'sridha-shell-v1',
    ]);
    expect(worker.self.clients.claim).toHaveBeenCalled();
  });
});

describe('registering the service worker', () => {
  const register = vi.fn(async () => ({}));

  beforeEach(() => {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { register },
    });
  });

  afterEach(() => {
    register.mockClear();
    delete (navigator as { serviceWorker?: unknown }).serviceWorker;
  });

  it('registers in production builds only', () => {
    registerServiceWorker({ isProduction: false });
    expect(register).not.toHaveBeenCalled();
    registerServiceWorker({ isProduction: true });
    expect(register).toHaveBeenCalledWith('/sw.js', {
      scope: '/',
      updateViaCache: 'none',
    });
  });
});
