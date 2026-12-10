// Kiểm thử hộp trắng: app.js (helmet, cors, body parser, 404) và routes/index.js
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { startServer, useDb } from './helpers.js';
import { env } from '../../src/config/env.js';

let srv;
before(async () => {
  useDb();
  srv = await startServer();
});
after(() => srv.close());

describe('app', () => {
  it('GET /api/health → 200', async () => {
    const res = await srv.call('GET', '/api/health');
    assert.deepEqual(res.body, { status: 'ok', name: 'MediCare API' });
  });

  it('đường dẫn /api/* không tồn tại → 404 JSON', async () => {
    const res = await srv.call('GET', '/api/khong-ton-tai');
    assert.equal(res.status, 404);
    assert.match(res.body.message, /Không tìm thấy đường dẫn/);
  });

  it('helmet thêm header bảo mật', async () => {
    const res = await srv.call('GET', '/api/health');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-powered-by'), null);
  });

  it('CORS chỉ cho phép đúng origin của client', async () => {
    const ok = await srv.call('GET', '/api/health', { headers: { origin: env.clientUrl } });
    assert.equal(ok.headers.get('access-control-allow-origin'), env.clientUrl);
    const other = await srv.call('GET', '/api/health', { headers: { origin: 'https://evil.example' } });
    assert.notEqual(other.headers.get('access-control-allow-origin'), 'https://evil.example');
  });

  it('JSON sai cú pháp → 400', async () => {
    const res = await srv.call('POST', '/api/auth/login', { body: '{"email": ' });
    assert.equal(res.status, 400);
    assert.match(res.body.message, /không phải JSON/);
  });

  it('body > 100kb → 413', async () => {
    const res = await srv.call('POST', '/api/auth/login', { body: { email: 'a@b.vn', password: 'x'.repeat(120 * 1024) } });
    assert.equal(res.status, 413);
  });
});
