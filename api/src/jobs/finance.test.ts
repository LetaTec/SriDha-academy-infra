import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';

import { loadConfig } from '../config/env.js';
import { createScriptedRazorpay } from '../test/fakeRazorpay.js';
import {
  countRows,
  createInvoicedPayment,
  createTestRefund,
  recordTestApproval,
  TEST_LATER,
  TEST_PAID_AT,
} from '../test/invoicing.js';
import { startTestServer } from '../test/testServer.js';
import { startFinanceJobs } from './finance.js';

const tick = () => new Promise<void>(resolve => setImmediate(resolve));

describe('finance jobs', () => {
  it('never starts a tick while the previous one is still running (overlap guard)', async () => {
    const razorpay = createScriptedRazorpay();
    const server = await startTestServer({ paymentGateway: razorpay.gateway });
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    try {
      // The first statement of a tick (the expiry sweep) is held open
      let sweeps = 0;
      let release!: () => void;
      const gate = new Promise<void>(resolve => (release = resolve));
      const db = new Proxy(server.db, {
        get(target, prop, receiver) {
          if (prop === 'all') {
            return async (sql: string, params?: unknown[]) => {
              if (sql.includes("status IN ('CREATED', 'AUTHORIZED')")) {
                sweeps += 1;
                await gate;
              }
              return target.all(sql, params);
            };
          }
          const value = Reflect.get(target, prop, receiver);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
      const stop = startFinanceJobs(
        {
          db,
          now: () => server.clock.now(),
          config: loadConfig({ NODE_ENV: 'test' }),
        },
        razorpay.gateway,
      );

      // first run after the start-up delay, then the hourly interval while
      // that run is still held open
      mock.timers.tick(5 * 60 * 1000);
      await tick();
      assert.equal(sweeps, 1);
      mock.timers.tick(60 * 60 * 1000);
      await tick();
      mock.timers.tick(60 * 60 * 1000);
      await tick();
      assert.equal(sweeps, 1, 'later ticks are skipped while one is running');

      release();
      // let the held tick finish all of its steps
      for (let i = 0; i < 50; i += 1) await tick();
      mock.timers.tick(60 * 60 * 1000);
      await tick();
      assert.equal(sweeps, 2, 'the next tick runs once the first has ended');
      stop();
    } finally {
      mock.timers.reset();
      await server.close();
    }
  });

  it('credits processed refunds of invoiced payments in the hourly tick, once, and not while invoicing is off', async () => {
    const razorpay = createScriptedRazorpay();
    const server = await startTestServer({
      paymentGateway: razorpay.gateway,
      invoicingEnabled: true,
    });
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    try {
      await recordTestApproval(server.db);
      const { payment } = await createInvoicedPayment(
        server.db,
        server.config,
        {
          at: TEST_PAID_AT,
        },
      );
      await createTestRefund(server.db, {
        paymentId: payment.paymentId,
        amountPaise: 1500,
      });

      const settle = async () => {
        for (let i = 0; i < 100; i += 1) await tick();
      };
      const stop = startFinanceJobs(
        {
          db: server.db,
          now: () => TEST_LATER,
          config: { ...server.config, invoicingEnabled: false },
        },
        razorpay.gateway,
      );
      mock.timers.tick(5 * 60 * 1000);
      await settle();
      assert.equal(await countRows(server.db, 'credit_notes'), 0);
      stop();

      const stopOn = startFinanceJobs(
        { db: server.db, now: () => TEST_LATER, config: server.config },
        razorpay.gateway,
      );
      mock.timers.tick(5 * 60 * 1000);
      await settle();
      assert.equal(await countRows(server.db, 'credit_notes'), 1);
      mock.timers.tick(60 * 60 * 1000);
      await settle();
      assert.equal(await countRows(server.db, 'credit_notes'), 1);
      stopOn();
    } finally {
      mock.timers.reset();
      await server.close();
    }
  });
});
