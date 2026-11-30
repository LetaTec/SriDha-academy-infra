import pg from 'pg';

// Real-PostgreSQL test suites need TEST_DATABASE_URL (a superuser URL to a
// disposable server's maintenance database; the suites create and drop
// their own databases and roles). Without it a suite is reported as
// "NOT RUN", never as passed. With REQUIRE_POSTGRES_TESTS=1 (CI, and
// `npm run test:postgres -w api`) a missing URL fails the run instead.
export const POSTGRES_ADMIN_URL = process.env.TEST_DATABASE_URL;

export const postgresSuite = (name: string): { skip: string | false } => {
  if (POSTGRES_ADMIN_URL) return { skip: false };
  if (process.env.REQUIRE_POSTGRES_TESTS === '1') {
    throw new Error(
      `${name}: REQUIRE_POSTGRES_TESTS=1 but TEST_DATABASE_URL is not set; this mandatory real-PostgreSQL suite cannot run`,
    );
  }
  return {
    skip: `NOT RUN: ${name} needs TEST_DATABASE_URL (a disposable PostgreSQL server)`,
  };
};

// Runs SQL as the server's administrator (create/drop databases and roles)
export const asPostgresAdmin = async (sql: string) => {
  const client = new pg.Client({ connectionString: POSTGRES_ADMIN_URL });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
};

// A URL to `database` on the test server, optionally as another role
export const postgresUrl = (
  database: string,
  user?: { name: string; password: string },
) => {
  const url = new URL(POSTGRES_ADMIN_URL!);
  url.pathname = `/${database}`;
  if (user) {
    url.username = user.name;
    url.password = user.password;
  }
  return url.toString();
};

// Drops a database a suite created, after its own pools are closed.
//
// `pool.end()` resolves once every client has been told to quit, but the
// server-side sessions can take a few milliseconds longer to exit.
// `DROP DATABASE ... WITH (FORCE)` in that gap kills sessions whose sockets
// are still open, and each such client emits an "error" event ("terminating
// connection due to administrator command") that nothing listens for: Node's
// test runner reports it as asynchronous activity after the test ended.
// So this waits until the database has no sessions left (a condition, not a
// fixed delay) and then drops it WITHOUT force. A session that really is
// still in use fails the teardown loudly instead of being killed.
const DROP_WAIT_LIMIT_MS = 15_000;
const DROP_POLL_MS = 20;

export const dropTestDatabase = async (database: string) => {
  const started = Date.now();
  for (;;) {
    const client = new pg.Client({ connectionString: POSTGRES_ADMIN_URL });
    await client.connect();
    let sessions: number;
    try {
      const result = await client.query<{ n: string }>(
        'SELECT COUNT(*) AS n FROM pg_stat_activity WHERE datname = $1',
        [database],
      );
      sessions = Number(result.rows[0]?.n ?? 0);
    } finally {
      await client.end();
    }
    if (sessions === 0) break;
    if (Date.now() - started > DROP_WAIT_LIMIT_MS) {
      throw new Error(
        `${database} still has ${sessions} open session(s) ${DROP_WAIT_LIMIT_MS} ms after its pools were closed: a connection was left open`,
      );
    }
    await new Promise(resolve => setTimeout(resolve, DROP_POLL_MS));
  }
  await asPostgresAdmin(`DROP DATABASE IF EXISTS ${database}`);
};
