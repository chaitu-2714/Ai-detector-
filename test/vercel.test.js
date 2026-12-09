'use strict';

const test = require('node:test');
const assert = require('node:assert');
const handler = require('../api/index');

test('Vercel function handles health checks', async () => {
  const req = {
    url: '/healthz',
    method: 'GET',
    headers: { host: 'localhost' }
  };
  const res = {
    headersSent: false,
    writeHead(status, headers) {
      this.statusCode = status;
      this.headers = headers;
      this.headersSent = true;
    },
    end(body) {
      this.body = body;
    }
  };

  await handler(req, res);

  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(JSON.parse(res.body).ok, true);
});
