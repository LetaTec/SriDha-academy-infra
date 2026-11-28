import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import {
  startTestServer,
  TEST_SUPER_ADMIN_EMAIL,
  testStudent,
} from '../../test/testServer.js';

// Staff sign in only with an emailed one-time link. A student who becomes
// staff loses password login and every existing session at that moment.
describe('staff accounts have no password sign-in', () => {
  let server: Awaited<ReturnType<typeof startTestServer>>;

  before(async () => {
    server = await startTestServer();
  });

  after(async () => {
    await server.close();
  });

  const login = (email: string, password: string) =>
    server.createClient().request('POST', '/api/auth/login', {
      email,
      password,
    });

  const countSessions = async (email: string) =>
    Number(
      (
        await server.db.get<{ n: string | number }>(
          `SELECT COUNT(*) AS n FROM sessions
           WHERE user_id IN (SELECT id FROM users WHERE email = $1)`,
          [email],
        )
      )?.n ?? 0,
    );

  it('refuses password login after promotion, revokes sessions, and audits it', async () => {
    const student = testStudent({ email: 'promoted@example.com' });
    const { client } = await server.signUpStudent(student);
    assert.equal(
      (await client.request('GET', '/api/auth/session')).status,
      200,
    );
    assert.equal((await login(student.email, student.password)).status, 200);
    assert.ok((await countSessions(student.email)) >= 2);

    await server.syncStaff({
      superAdminEmails: [TEST_SUPER_ADMIN_EMAIL, student.email],
    });

    assert.equal(await countSessions(student.email), 0);
    assert.equal(
      (await client.request('GET', '/api/auth/session')).status,
      401,
    );

    const refused = await login(student.email, student.password);
    const unknown = await login('nobody@example.com', student.password);
    assert.equal(refused.status, 401);
    assert.equal(unknown.status, 401);
    assert.deepEqual(refused.body, unknown.body);
    assert.equal(refused.setCookie ?? null, null);

    const audit = await server.db.get<{ details: unknown }>(
      `SELECT details FROM finance_audit_log
       WHERE action = 'ROLE_GRANTED' AND details::text LIKE $1`,
      ['%promoted@example.com%'],
    );
    const details =
      typeof audit?.details === 'string'
        ? JSON.parse(audit.details)
        : audit?.details;
    assert.ok((details as { sessionsRevoked: number }).sessionsRevoked >= 2);

    // The password hash is untouched
    const row = await server.db.get<{ password_hash: string | null }>(
      'SELECT password_hash FROM users WHERE email = $1',
      [student.email],
    );
    assert.ok(row?.password_hash);

    // Staff still sign in with the emailed link
    const link = await server.signInStaff(student.email);
    assert.equal(
      (await link.request('GET', '/api/auth/session')).body.user.role,
      'SUPER_ADMIN',
    );
  });

  it('refuses change-password for staff', async () => {
    const student = testStudent({ email: 'cp-staff@example.com' });
    await server.signUpStudent(student);
    await server.syncStaff({
      superAdminEmails: [TEST_SUPER_ADMIN_EMAIL, student.email],
    });
    const staff = await server.signInStaff(student.email);
    const response = await staff.request('POST', '/api/auth/change-password', {
      currentPassword: student.password,
      newPassword: 'another-horse-2',
    });
    assert.equal(response.status, 400);
    assert.equal(response.body.code, 'CURRENT_PASSWORD_INCORRECT');
    await server.syncStaff({ superAdminEmails: [TEST_SUPER_ADMIN_EMAIL] });
  });

  it('revokes sessions when staff go back to being students, then allows password login again', async () => {
    const student = testStudent({ email: 'demoted@example.com' });
    await server.signUpStudent(student);
    await server.syncStaff({
      superAdminEmails: [TEST_SUPER_ADMIN_EMAIL, student.email],
    });
    const staff = await server.signInStaff(student.email);
    assert.equal((await staff.request('GET', '/api/auth/session')).status, 200);

    await server.syncStaff({ superAdminEmails: [TEST_SUPER_ADMIN_EMAIL] });

    assert.equal((await staff.request('GET', '/api/auth/session')).status, 401);
    assert.equal(await countSessions(student.email), 0);
    assert.equal((await login(student.email, student.password)).status, 200);
  });

  it('leaves normal student login unaffected and unchanged by an unrelated sync', async () => {
    const student = testStudent({ email: 'plain@example.com' });
    const { client } = await server.signUpStudent(student);
    await server.syncStaff({ superAdminEmails: [TEST_SUPER_ADMIN_EMAIL] });
    assert.equal(
      (await client.request('GET', '/api/auth/session')).status,
      200,
    );
    assert.equal((await login(student.email, student.password)).status, 200);
  });
});
