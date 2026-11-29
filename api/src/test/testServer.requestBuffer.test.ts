import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { startTestServer } from './testServer.js';

describe('test client requestBuffer', () => {
  let server: Awaited<ReturnType<typeof startTestServer>>;
  before(async () => {
    server = await startTestServer();
  });
  after(async () => {
    await server.close();
  });

  it('returns the raw bytes, status and headers of a response', async () => {
    const response = await server
      .createClient()
      .requestBuffer('GET', '/api/health');
    assert.equal(response.status, 200);
    assert.ok(Buffer.isBuffer(response.body));
    assert.match(response.headers['content-type'], /json/);
    assert.ok(JSON.parse(response.body.toString('utf8')));
  });
});
