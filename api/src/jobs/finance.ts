import type { AppContext } from '../app/context.js';
import { logger } from '../logging/logger.js';
import type { PaymentGateway } from '../modules/payments/gateway.js';
import {
  expireStalePayments,
  reconcileFailedPayments,
} from '../modules/payments/payments.expiry.js';
import { reconcileRefundedCaptures } from '../modules/payments/payments.providerRefunds.js';
import { reconcilePendingRefunds } from '../modules/payments/payments.refunds.reconciliation.js';
import { reconcileMissingCreditNotes } from '../modules/finance/invoices/creditNotes.service.js';
import { reconcileMissingInvoices } from '../modules/finance/invoices/invoices.service.js';

const HOUR_MS = 60 * 60 * 1000;
// The first run waits a few minutes, so it never slows a cold start
const FIRST_RUN_DELAY_MS = 5 * 60 * 1000;

// Periodic finance maintenance jobs in the API process: payment expiry,
// refund reconciliation polling, capture/refund discovery, invoice issuance
// and credit note issuance (both do nothing until invoicing is activated). Run in strict
// order so expiry and refund discovery settle before invoicing checks
// eligibility; an in-process guard prevents overlapping ticks. Safe across
// instances via row locks and persistent cursors.
export const startFinanceJobs = (
  context: Pick<AppContext, 'db' | 'now' | 'config'>,
  gateway: PaymentGateway,
) => {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await expireStalePayments(context, gateway).catch(error => {
        logger.error('jobs.payment_expiry_failed', { error });
      });
      await reconcileFailedPayments(context, gateway).catch(error => {
        logger.error('jobs.failed_payment_reconciliation_failed', { error });
      });
      await reconcilePendingRefunds(context, gateway).catch(error => {
        logger.error('jobs.refund_reconciliation_failed', { error });
      });
      await reconcileRefundedCaptures(context, gateway).catch(error => {
        logger.error('jobs.refunded_captures_reconciliation_failed', { error });
      });
      await reconcileMissingInvoices(context).catch(error => {
        logger.error('jobs.invoice_reconciliation_failed', { error });
      });
      // After invoices, so a refund of a payment invoiced in this tick is
      // credited in the same tick; does nothing while invoicing is inactive
      await reconcileMissingCreditNotes(context).catch(error => {
        logger.error('jobs.credit_note_reconciliation_failed', { error });
      });
    } finally {
      running = false;
    }
  };

  const firstRun = setTimeout(() => void run(), FIRST_RUN_DELAY_MS);
  const hourly = setInterval(() => void run(), HOUR_MS);
  firstRun.unref();
  hourly.unref();

  return () => {
    clearTimeout(firstRun);
    clearInterval(hourly);
  };
};
