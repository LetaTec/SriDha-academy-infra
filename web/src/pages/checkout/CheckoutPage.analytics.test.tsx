import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { QUERY_KEY } from '@/app/queryClient';
import { initAnalytics, writeConsent } from '@/analytics';
import { clearPurchaseMemory } from '@/analytics/purchaseDedupe';
import { resetLandingForTests } from '@/analytics/attribution';
import type { RouterLike } from '@/analytics/pageViews';
import { AuthProvider } from '@context/AuthContext';
import { ToastProvider } from '@context/ToastContext';
import { getCurrentSession } from '@services/auth/api';
import { getCatalogue, getTopicTests } from '@services/catalogue/api';
import { createCheckout, verifyPayment } from '@services/payments/api';
import { payWithRazorpay } from '@services/payments/razorpay';
import { catalogueFixture, openBatch } from '@/test/catalogueFixture';
import { topicTestsFixture } from '@/test/topicTestsFixture';

import CheckoutPage from './CheckoutPage';

// What the checkout reports to Google Analytics, through the real analytics
// code and the real page. Only Google's dataLayer is read; nothing leaves
// the test (jsdom does not run the script it is told to load).

vi.mock('@services/catalogue/api', () => ({
  getCatalogue: vi.fn(),
  getTopicTests: vi.fn(),
}));
vi.mock('@services/payments/api', () => ({
  createCheckout: vi.fn(),
  verifyPayment: vi.fn(),
}));
vi.mock('@services/payments/razorpay', () => ({ payWithRazorpay: vi.fn() }));
vi.mock('@services/auth/api', () => ({
  getCurrentSession: vi.fn(),
  logoutStudent: vi.fn(),
  signInStudent: vi.fn(),
  requestSignUp: vi.fn(),
  confirmSignUp: vi.fn(),
}));

const GST_TOPIC_ID = 'topic_accounts_gst_class_11';
const PAYMENT_ID = '3f6d2c1e-0b7a-4c55-9d1e-7a2b8c9d0e11';
const BUYER = {
  name: 'Asha Verma',
  email: 'asha.verma@example.com',
  mobile: '+91 98765 43210',
  city: 'Jaipur',
  pinCode: '302006',
};

const signedOut = () =>
  Object.assign(new Error('Unauthorized'), {
    isAxiosError: true,
    response: {
      status: 401,
      data: { message: 'Sign in', code: 'UNAUTHENTICATED', details: null },
    },
  });

const razorpayCheckout = (overrides = {}) => ({
  paymentId: PAYMENT_ID,
  status: 'CREATED' as const,
  kind: 'ENROLMENT' as const,
  amount: { amountPaise: 12900, currency: 'INR' as const, taxLabel: null },
  topic: {
    id: GST_TOPIC_ID,
    title: 'Learn GST for Class 11',
    level: 'Class 11',
  },
  batch: {
    id: openBatch.id,
    name: openBatch.name,
    scheduleLabel: openBatch.scheduleLabel,
  },
  provider: {
    name: 'RAZORPAY' as const,
    orderId: 'order_1',
    keyId: 'rzp_test_key',
  },
  ...overrides,
});

const signedRazorpayResult = {
  status: 'paid' as const,
  verification: {
    paymentId: PAYMENT_ID,
    providerOrderId: 'order_1',
    providerPaymentId: 'pay_rzp_1',
    signature: 'signature',
  },
};

const entries = () => (window.dataLayer ?? []) as unknown[][];
const eventsNamed = (name: string) =>
  entries()
    .filter(entry => entry[0] === 'event' && entry[1] === name)
    .map(entry => entry[2] as Record<string, unknown>);

const staticRouter: RouterLike = {
  state: {
    initialized: true,
    location: { pathname: '/checkout', search: '' },
    navigation: { state: 'idle' },
  },
  subscribe: () => () => {},
};

const startAnalytics = (mode: 'required' | 'not_required') => {
  vi.stubEnv('VITE_GA_MEASUREMENT_ID', 'G-TJ2WX8BWE7');
  vi.stubEnv('VITE_GA_CONSENT_MODE', mode);
  return initAnalytics(staticRouter);
};

let stopAnalytics: (() => void) | null = null;

const renderCheckout = (path = `/checkout?topic=${GST_TOPIC_ID}`) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  queryClient.setQueryData(QUERY_KEY.catalogue, catalogueFixture);
  const router = createMemoryRouter(
    [{ path: '/checkout', element: <CheckoutPage /> }],
    { initialEntries: [path] },
  );
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AuthProvider>
          <RouterProvider router={router} />
        </AuthProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
};

const fillAndPay = async (user: ReturnType<typeof userEvent.setup>) => {
  await screen.findByText('Billing details');
  await user.type(
    screen.getByRole('textbox', { name: /Full name/i }),
    BUYER.name,
  );
  await user.type(
    screen.getByRole('textbox', { name: /Email ID/i }),
    BUYER.email,
  );
  await user.type(
    screen.getByRole('textbox', { name: /Mobile number/i }),
    BUYER.mobile,
  );
  await user.selectOptions(
    screen.getByRole('combobox', { name: /State/i }),
    'Rajasthan',
  );
  await user.type(screen.getByRole('textbox', { name: /City/i }), BUYER.city);
  await user.type(
    screen.getByRole('textbox', { name: /PIN code/i }),
    BUYER.pinCode,
  );
  await user.click(screen.getByRole('checkbox', { name: /I agree to the/i }));
  await user.click(screen.getByRole('button', { name: /Pay ₹129/i }));
};

beforeEach(() => {
  window.localStorage.clear();
  delete window.dataLayer;
  delete window.gtag;
  resetLandingForTests();
  clearPurchaseMemory();
  vi.mocked(getCurrentSession).mockRejectedValue(signedOut());
  vi.mocked(getCatalogue).mockResolvedValue(catalogueFixture);
  vi.mocked(getTopicTests).mockResolvedValue(topicTestsFixture);
  vi.mocked(createCheckout).mockResolvedValue(razorpayCheckout());
  vi.mocked(payWithRazorpay).mockResolvedValue(signedRazorpayResult);
  vi.mocked(verifyPayment).mockResolvedValue({
    paymentId: PAYMENT_ID,
    status: 'PAID',
    seatConfirmed: true,
  });
});

afterEach(() => {
  cleanup();
  stopAnalytics?.();
  stopAnalytics = null;
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  window.localStorage.clear();
});

describe('checkout analytics', () => {
  it('reports the beginning of checkout once, with the item and its fee', async () => {
    stopAnalytics = startAnalytics('not_required');
    const user = userEvent.setup();
    renderCheckout();
    await screen.findByText('Billing details');

    const [begun] = eventsNamed('begin_checkout');
    expect(eventsNamed('begin_checkout')).toHaveLength(1);
    expect(begun).toMatchObject({ currency: 'INR', value: 129 });
    expect(begun?.items).toEqual([
      expect.objectContaining({
        item_id: GST_TOPIC_ID,
        item_category: 'topic_class',
        item_variant: openBatch.name,
        price: 129,
      }),
    ]);

    // Choosing another batch or typing does not begin checkout again
    await user.type(
      screen.getByRole('textbox', { name: /Full name/i }),
      'Asha',
    );
    expect(eventsNamed('begin_checkout')).toHaveLength(1);
  });

  it('reports payment info only after the server has made the payment order', async () => {
    stopAnalytics = startAnalytics('not_required');
    renderCheckout();
    await screen.findByText('Billing details');
    expect(eventsNamed('add_payment_info')).toHaveLength(0);

    await fillAndPay(userEvent.setup());
    await waitFor(() =>
      expect(eventsNamed('add_payment_info')).toHaveLength(1),
    );

    expect(eventsNamed('add_payment_info')[0]).toMatchObject({
      currency: 'INR',
      value: 129,
      payment_type: 'razorpay',
    });
    expect(createCheckout).toHaveBeenCalledTimes(1);
  });

  it('reports no payment info and no purchase when the server refuses the checkout', async () => {
    stopAnalytics = startAnalytics('not_required');
    vi.mocked(createCheckout).mockRejectedValue(
      Object.assign(new Error('refused'), {
        isAxiosError: true,
        response: {
          status: 409,
          data: {
            message: 'Unavailable',
            code: 'CHECKOUT_UNAVAILABLE',
            details: null,
          },
        },
      }),
    );
    renderCheckout();
    await fillAndPay(userEvent.setup());
    await screen.findByText(/Unavailable/);

    expect(eventsNamed('add_payment_info')).toHaveLength(0);
    expect(eventsNamed('purchase')).toHaveLength(0);
    expect(payWithRazorpay).not.toHaveBeenCalled();
  });

  it('reports one purchase, after the API has confirmed the capture', async () => {
    stopAnalytics = startAnalytics('not_required');
    renderCheckout();
    await fillAndPay(userEvent.setup());
    await screen.findByText('Payment received');

    expect(eventsNamed('purchase')).toHaveLength(1);
    const [purchase] = eventsNamed('purchase');
    expect(purchase).toMatchObject({
      transaction_id: PAYMENT_ID,
      currency: 'INR',
      value: 129,
    });
    expect(purchase?.items).toEqual([
      expect.objectContaining({
        item_id: GST_TOPIC_ID,
        price: 129,
        quantity: 1,
      }),
    ]);
    // The payment was verified by the API before the event was sent
    expect(verifyPayment).toHaveBeenCalledWith(
      signedRazorpayResult.verification,
    );
  });

  it('reports a purchase for money collected even when the seat could not be confirmed', async () => {
    stopAnalytics = startAnalytics('not_required');
    vi.mocked(verifyPayment).mockResolvedValue({
      paymentId: PAYMENT_ID,
      status: 'PAID',
      seatConfirmed: false,
    });
    renderCheckout();
    await fillAndPay(userEvent.setup());
    await screen.findByText('Payment received, seat not confirmed');

    expect(eventsNamed('purchase')).toHaveLength(1);
  });

  it('reports no purchase for a payment still being confirmed', async () => {
    stopAnalytics = startAnalytics('not_required');
    vi.mocked(verifyPayment).mockResolvedValue({
      paymentId: PAYMENT_ID,
      status: 'AUTHORIZED',
      seatConfirmed: false,
    });
    renderCheckout();
    await fillAndPay(userEvent.setup());
    await screen.findByText('Confirming your payment');

    expect(eventsNamed('purchase')).toHaveLength(0);
  });

  it('reports no purchase when the payment window is closed after a failed attempt', async () => {
    stopAnalytics = startAnalytics('not_required');
    vi.mocked(payWithRazorpay).mockResolvedValue({
      status: 'closed',
      failureReason: 'Card declined by the bank',
    });
    renderCheckout();
    await fillAndPay(userEvent.setup());
    await screen.findByText(/Card declined by the bank/);

    expect(eventsNamed('purchase')).toHaveLength(0);
    expect(verifyPayment).not.toHaveBeenCalled();
    // The student reached the payment step, so that much is reported
    expect(eventsNamed('add_payment_info')).toHaveLength(1);
  });

  it('reports no purchase when the payment window is cancelled', async () => {
    stopAnalytics = startAnalytics('not_required');
    vi.mocked(payWithRazorpay).mockResolvedValue({
      status: 'closed',
      failureReason: null,
    });
    renderCheckout();
    await fillAndPay(userEvent.setup());
    await waitFor(() => expect(payWithRazorpay).toHaveBeenCalled());

    expect(eventsNamed('purchase')).toHaveLength(0);
  });

  it('reports no purchase when the API cannot verify the payment', async () => {
    stopAnalytics = startAnalytics('not_required');
    vi.mocked(verifyPayment).mockRejectedValue(new Error('network'));
    renderCheckout();
    await fillAndPay(userEvent.setup());
    await screen.findByText(/could not confirm this payment/i);

    expect(eventsNamed('purchase')).toHaveLength(0);
  });

  it('reports no purchase for a payment that is not on Razorpay (test mode)', async () => {
    stopAnalytics = startAnalytics('not_required');
    vi.mocked(createCheckout).mockResolvedValue(
      razorpayCheckout({
        provider: { name: 'TEST', orderId: 'order_test_1', keyId: null },
      }),
    );
    renderCheckout();
    await fillAndPay(userEvent.setup());
    await screen.findByText('Seat saved');

    expect(eventsNamed('purchase')).toHaveLength(0);
    expect(eventsNamed('add_payment_info')).toHaveLength(0);
    expect(verifyPayment).not.toHaveBeenCalled();
  });

  it('sends nothing, and still takes the payment, without the visitor’s consent', async () => {
    stopAnalytics = startAnalytics('required');
    renderCheckout();
    await fillAndPay(userEvent.setup());
    await screen.findByText('Payment received');

    expect(window.dataLayer).toBeUndefined();
    expect(verifyPayment).toHaveBeenCalledTimes(1);
  });

  it('reports a purchase made after consent was given on the checkout page', async () => {
    stopAnalytics = startAnalytics('required');
    renderCheckout();
    await screen.findByText('Billing details');
    expect(eventsNamed('begin_checkout')).toHaveLength(0);

    writeConsent('granted');
    await fillAndPay(userEvent.setup());
    await screen.findByText('Payment received');

    expect(eventsNamed('purchase')).toHaveLength(1);
  });

  it('puts nothing about the student in anything it sends', async () => {
    stopAnalytics = startAnalytics('not_required');
    renderCheckout();
    await fillAndPay(userEvent.setup());
    await screen.findByText('Payment received');

    const everything = JSON.stringify(entries());
    for (const personal of [
      BUYER.name,
      'Asha',
      BUYER.email,
      'asha.verma',
      BUYER.mobile,
      '98765',
      BUYER.city,
      BUYER.pinCode,
      'signature',
      'pay_rzp_1',
      'order_1',
      'rzp_test_key',
    ]) {
      expect(everything, personal).not.toContain(personal);
    }
    // The events themselves are all there
    for (const name of ['begin_checkout', 'add_payment_info', 'purchase']) {
      expect(everything).toContain(name);
    }
  });
});
