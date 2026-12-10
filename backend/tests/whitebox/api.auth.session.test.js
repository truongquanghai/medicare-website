// Kiểm thử hộp trắng: login, /me, /profile (auth.controller.js)
import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it, mock } from 'node:test';
import jwt from 'jsonwebtoken';
import { startServer, tokenOf, useDb } from './helpers.js';
import { hashPassword } from '../../src/utils/user.js';

let srv;
let passwordHash;
before(async () => {
  srv = await startServer();
  passwordHash = await hashPassword('123456');
});
after(() => srv.close());
afterEach(() => mock.restoreAll());

describe('POST /api/auth/login', () => {
  const user = () => ({ id: 3, full_name: 'BN', email: 'patient@medicare.vn', phone: '', role: 'patient', password_hash: passwordHash });
  const routes = (rows) => [[/^SELECT \* FROM users WHERE email = \?$/, rows]];

  it('đúng thông tin → 200 + token ký cho id người dùng', async () => {
    useDb(routes([user()]));
    const res = await srv.call('POST', '/api/auth/login', { body: { email: 'PATIENT@medicare.vn', password: '123456' } });
    assert.equal(res.status, 200);
    assert.equal(jwt.decode(res.body.token).id, 3);
    assert.equal(res.body.user.password_hash, undefined);
  });

  it('sai mật khẩu → 401', async () => {
    useDb(routes([user()]));
    const res = await srv.call('POST', '/api/auth/login', { body: { email: 'patient@medicare.vn', password: 'sai-mat-khau' } });
    assert.equal(res.status, 401);
  });

  it('email không tồn tại → 401, cùng thông báo với sai mật khẩu (không lộ tài khoản có tồn tại hay không)', async () => {
    useDb(routes([user()]));
    const wrongPass = await srv.call('POST', '/api/auth/login', { body: { email: 'patient@medicare.vn', password: 'sai-mat-khau' } });
    useDb(routes([]));
    const noUser = await srv.call('POST', '/api/auth/login', { body: { email: 'khong@co.vn', password: '123456' } });
    assert.equal(noUser.status, 401);
    assert.equal(noUser.body.message, wrongPass.body.message);
  });

  it('thiếu mật khẩu / mật khẩu rỗng / email sai → 400', async () => {
    useDb(routes([user()]));
    for (const body of [{ email: 'a@b.vn' }, { email: 'a@b.vn', password: '' }, { email: 'xxx', password: '1' }, {}]) {
      const res = await srv.call('POST', '/api/auth/login', { body });
      assert.equal(res.status, 400, JSON.stringify(body));
    }
  });

  it('truy vấn tham số hóa: chuỗi SQL injection chỉ là giá trị email', async () => {
    const calls = useDb(routes([]));
    const res = await srv.call('POST', '/api/auth/login', { body: { email: "x@y.vn' OR '1'='1", password: '1' } });
    assert.equal(res.status, 400); // không qua được isEmail
    assert.equal(calls.length, 0);
  });
});

describe('GET /api/auth/me & PATCH /api/auth/profile', () => {
  const profile = { id: 3, full_name: 'BN', email: 'p@x.vn', phone: '0912345678', role: 'patient' };

  it('/me không token → 401', async () => {
    useDb();
    assert.equal((await srv.call('GET', '/api/auth/me')).status, 401);
  });

  it('/me có token → trả hồ sơ của chính người gọi', async () => {
    const calls = useDb([[/^SELECT id, full_name, email, phone, role FROM users WHERE id = \?$/, [profile]]]);
    const res = await srv.call('GET', '/api/auth/me', { token: tokenOf(3) });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, profile);
    assert.deepEqual(calls.at(-1).params, [3]);
  });

  it('PATCH /profile cập nhật theo id trong token, không theo body (chặn sửa hồ sơ người khác)', async () => {
    const calls = useDb([
      [/^UPDATE users SET full_name = \?, phone = \? WHERE id = \?$/, { affectedRows: 1 }],
      [/^SELECT id, full_name/, [profile]],
    ]);
    const res = await srv.call('PATCH', '/api/auth/profile', {
      token: tokenOf(3),
      body: { full_name: ' Tên mới ', phone: '0912345678', id: 1, role: 'admin', email: 'hack@x.vn' },
    });
    assert.equal(res.status, 200);
    const update = calls.find((c) => c.sql.startsWith('UPDATE users'));
    assert.deepEqual(update.params, ['Tên mới', '0912345678', 3]);
  });

  it('PATCH /profile: phone bỏ trống → lưu chuỗi rỗng', async () => {
    const calls = useDb([[/^UPDATE users/, { affectedRows: 1 }], [/^SELECT id, full_name/, [profile]]]);
    await srv.call('PATCH', '/api/auth/profile', { token: tokenOf(3), body: { full_name: 'A', phone: '' } });
    assert.equal(calls.find((c) => c.sql.startsWith('UPDATE users')).params[1], '');
  });

  it('PATCH /profile dữ liệu sai → 400; không token → 401', async () => {
    useDb();
    assert.equal((await srv.call('PATCH', '/api/auth/profile', { token: tokenOf(3), body: { full_name: '' } })).status, 400);
    assert.equal((await srv.call('PATCH', '/api/auth/profile', { body: { full_name: 'A' } })).status, 401);
  });
});
