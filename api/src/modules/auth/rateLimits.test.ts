import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import {
  startTestServer,
  TEST_SUPER_ADMIN_EMAIL,
  testStudent,
} from '../../test/testServer.js';

// Each endpoint purpose has its own limiter instance, so one flow can never
// spend another flow's per-IP budget.
describe('auth rate limits are independent per endpoint', () => {
  let server: Awaited<ReturnType<typeof startTestServer>>;

  before(async () => {
    server = await startTestServer({ enableRateLimiting: true });
  });

  after(async () => {
    await server.close();
  });

  const post = (path: string, body: unknown) =>
    server.createClient().request('POST', `/api/auth/${path}`, body);

  it('five password-reset requests do not block staff sign-in links', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      statuses.push(
        (await post('password-reset', { email: `x${i}@example.com` })).status,
      );
    }
    assert.deepEqual(statuses, [202, 202, 202, 202, 202]);
    assert.equal(
      (await post('password-reset', { email: 'x@e.com' })).status,
      429,
    );

    const link = await post('admin-sign-in', { email: TEST_SUPER_ADMIN_EMAIL });
    assert.equal(link.status, 202);
  });

  it('allows ten wrong reset confirmations before 429 (the sixth is not limited)', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      statuses.push(
        (
          await post('password-reset/confirm', {
            email: 'a@example.com',
            code: '000000',
            password: 'whatever-pass-1',
          })
        ).status,
      );
    }
    assert.deepEqual(statuses, [...Array(10).fill(400), 429]);
  });

  it('limits staff sign-in confirmation on its own budget', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      statuses.push(
        (await post('admin-sign-in/confirm', { token: 'x'.repeat(43) })).status,
      );
    }
    assert.equal(statuses[9], 400);
    assert.equal(statuses[10], 429);
    // Requesting a link is a different budget
    assert.equal(
      (await post('admin-sign-in', { email: TEST_SUPER_ADMIN_EMAIL })).status,
      202,
    );
  });

  it('keeps login and change-password budgets apart, and counts only failures', async () => {
    const student = testStudent({ email: 'limits@example.com' });
    const { client } = await server.signUpStudent(student);

    // Twelve successful sign-ins never exhaust the failed-attempt budget
    for (let i = 0; i < 12; i++) {
      const ok = await post('login', {
        email: student.email,
        password: student.password,
      });
      assert.equal(ok.status, 200, `login ${i}`);
    }

    // Ten wrong passwords are answered, the eleventh is limited
    const wrong: number[] = [];
    for (let i = 0; i < 11; i++) {
      wrong.push(
        (await post('login', { email: student.email, password: 'nope-nope-1' }))
          .status,
      );
    }
    assert.deepEqual(wrong, [...Array(10).fill(401), 429]);

    // Login being exhausted does not block change-password
    const change = await client.request('POST', '/api/auth/change-password', {
      currentPassword: 'wrong-current-1',
      newPassword: 'another-horse-2',
    });
    assert.equal(change.status, 400);
  });
});
