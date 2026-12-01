import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { describe, it } from 'node:test';

import { openDatabase } from './client.js';
import {
  asPostgresAdmin,
  dropTestDatabase,
  postgresSuite,
  postgresUrl,
} from '../test/postgres.js';

// Regression for the CI failure on PR #52: after a pool is closed, dropping
// its database used to kill sessions that had not finished exiting, and each
// client emitted an "error" event ("terminating connection due to
// administrator command") that nothing listened for. Node's test runner
// reported it as asynchronous activity after a test ended, in whichever file
// happened to be running. Closing a pool and dropping its database through
// dropTestDatabase must raise nothing, however wide the pool was.
describe(
  'closing a pool and dropping its database',
  postgresSuite('teardown.postgres'),
  () => {
    it('raises no uncaught error, over many rounds with many connections', async () => {
      const uncaught: string[] = [];
      const record = (error: Error) => uncaught.push(error.message);
      process.on('uncaughtException', record);
      try {
        for (let round = 0; round < 40; round += 1) {
          const database = `sridha_teardown_${randomBytes(5).toString('hex')}`;
          await asPostgresAdmin(`CREATE DATABASE ${database}`);
          const db = await openDatabase(postgresUrl(database), 20, {
            mode: 'disable',
            ca: null,
          });
          await Promise.all(
            Array.from({ length: 20 }, () =>
              db.query('SELECT pg_sleep(0.005)'),
            ),
          );
          await db.close();
          await dropTestDatabase(database);
        }
        // Let any late socket event surface before judging
        await new Promise(resolve => setImmediate(resolve));
      } finally {
        process.off('uncaughtException', record);
      }
      assert.deepEqual(uncaught, []);
    });
  },
);
