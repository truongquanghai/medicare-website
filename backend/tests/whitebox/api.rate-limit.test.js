// Kiểm thử hộp trắng: credentialsLimiter (30 yêu cầu / 15 phút / IP). Tách file riêng để bộ đếm không ảnh hưởng test khác.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { startServer, useDb } from './helpers.js';

let srv;
before(async () => {
  useDb();
  srv = await startServer();
});
after(() => srv.close());

describe('rate limit đăng nhập/đăng ký', () => {
  it('30 yêu cầu đầu được xử lý, yêu cầu thứ 31 bị 429 với thông báo tiếng Việt', async () => {
    for (let i = 1; i <= 30; i += 1) {
      const res = await srv.call('POST', '/api/auth/login', { body: {} });
      assert.equal(res.status, 400, `yêu cầu #${i}`); // lỗi validate nhưng vẫn được tính vào hạn mức
    }
    const blocked = await srv.call('POST', '/api/auth/login', { body: {} });
    assert.equal(blocked.status, 429);
    assert.match(blocked.body.message, /quá nhiều lần/);
    assert.ok(blocked.headers.get('retry-after'));
  });

  it('hạn mức dùng chung giữa /login và /register (cùng một limiter)', async () => {
    const res = await srv.call('POST', '/api/auth/register', { body: {} });
    assert.equal(res.status, 429);
  });

  it('endpoint không gắn limiter (/health) không bị ảnh hưởng', async () => {
    assert.equal((await srv.call('GET', '/api/health')).status, 200);
  });
});
