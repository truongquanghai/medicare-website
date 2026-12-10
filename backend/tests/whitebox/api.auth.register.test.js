// Kiểm thử hộp trắng: POST /api/auth/register (routes/auth.routes.js + auth.controller.js)
// Tách file riêng với login để không vượt hạn mức rate limit 30 yêu cầu/15 phút.
import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it, mock } from 'node:test';
import jwt from 'jsonwebtoken';
import { startServer, useDb } from './helpers.js';
//import { hashPassword } from '../../src/utils/user.js';

let srv;
//let passwordHash; 
before(async () => {
  srv = await startServer();
  /*passwordHash = await hashPassword('123456');*/
});
after(() => srv.close());
afterEach(() => mock.restoreAll());

const registerBody = (extra = {}) => ({ full_name: 'Nguyễn Văn A', email: 'a@example.com', password: '123456', ...extra });

describe('POST /api/auth/register', () => {
  const okRoutes = (existing = []) => [
    [/^SELECT id FROM users WHERE email = \?$/, existing],
    [/^INSERT INTO users/, { insertId: 50 }],
  ];

  it('thành công → 201, trả token + user công khai, không lộ password_hash', async () => {
    useDb(okRoutes());
    const res = await srv.call('POST', '/api/auth/register', { body: registerBody({ phone: '0912 345 678' }) });
    assert.equal(res.status, 201);
    assert.equal(res.body.user.id, 50);
    assert.equal(res.body.user.role, 'patient');
    assert.equal(res.body.user.password_hash, undefined);
    assert.equal(jwt.decode(res.body.token).id, 50);
  });

  it('chống leo thang đặc quyền: body role=admin bị bỏ qua, luôn lưu "patient"', async () => {
    const calls = useDb(okRoutes());
    const res = await srv.call('POST', '/api/auth/register', { body: registerBody({ role: 'admin' }) });
    assert.equal(res.status, 201);
    const insert = calls.find((c) => c.sql.startsWith('INSERT INTO users'));
    assert.equal(insert.params.at(-1), 'patient');
    assert.equal(res.body.user.role, 'patient');
  });

  it('mật khẩu được băm bcrypt trước khi lưu', async () => {
    const calls = useDb(okRoutes());
    await srv.call('POST', '/api/auth/register', { body: registerBody() });
    const insert = calls.find((c) => c.sql.startsWith('INSERT INTO users'));
    assert.ok(insert.params.some((p) => /^\$2[aby]\$/.test(p)));
    assert.ok(!insert.params.includes('123456'));
  });

  it('email được trim + chuyển thường trước khi tra/lưu', async () => {
    const calls = useDb(okRoutes());
    await srv.call('POST', '/api/auth/register', { body: registerBody({ email: '  A@Example.COM ' }) });
    assert.deepEqual(calls.find((c) => c.sql.startsWith('SELECT id FROM users')).params, ['a@example.com']);
  });

  it('phone không gửi → mặc định chuỗi rỗng', async () => {
    const calls = useDb(okRoutes());
    const res = await srv.call('POST', '/api/auth/register', { body: registerBody() });
    assert.equal(res.body.user.phone, '');
    assert.equal(calls.find((c) => c.sql.startsWith('INSERT')).params[3], '');
  });

  it('email đã tồn tại → 409 và KHÔNG chạy INSERT', async () => {
    const calls = useDb(okRoutes([{ id: 1 }]));
    const res = await srv.call('POST', '/api/auth/register', { body: registerBody() });
    assert.equal(res.status, 409);
    assert.equal(calls.some((c) => c.sql.startsWith('INSERT')), false);
  });

  it('hai người đăng ký cùng lúc: INSERT báo ER_DUP_ENTRY → 409 (qua errorHandler)', async () => {
    const { dbError } = await import('./helpers.js');
    useDb([
      [/^SELECT id FROM users WHERE email/, []],
      [/^INSERT INTO users/, () => { throw dbError('ER_DUP_ENTRY'); }],
    ]);
    const res = await srv.call('POST', '/api/auth/register', { body: registerBody() });
    assert.equal(res.status, 409);
  });

  const invalid = [
    ['thiếu họ tên', { full_name: undefined }, /./],
    ['họ tên rỗng sau trim', { full_name: '   ' }, /họ tên/],
    ['họ tên 121 ký tự', { full_name: 'a'.repeat(121) }, /họ tên/],
    ['họ tên không phải chuỗi', { full_name: 123 }, /./],
    ['email sai định dạng', { email: 'khong-phai-email' }, /Email không hợp lệ/],
    ['email không phải chuỗi', { email: ['a@b.vn'] }, /./],
    ['mật khẩu 5 ký tự', { password: '12345' }, /6 đến 72/],
    ['mật khẩu 73 ký tự', { password: 'x'.repeat(73) }, /6 đến 72/],
    ['mật khẩu không phải chuỗi', { password: 123456 }, /./],
    ['số điện thoại có chữ', { phone: 'abc123456' }, /Số điện thoại/],
    ['số điện thoại quá ngắn', { phone: '12345' }, /Số điện thoại/],
  ];
  for (const [name, patch, message] of invalid) {
    it(`dữ liệu sai: ${name} → 400, không chạm DB`, async () => {
      const calls = useDb(okRoutes());
      const res = await srv.call('POST', '/api/auth/register', { body: registerBody(patch) });
      assert.equal(res.status, 400);
      assert.match(res.body.message, message);
      assert.equal(calls.length, 0);
    });
  }

  // PHÁT HIỆN: .withMessage() chỉ gắn vào validator đứng ngay trước (isLength/isEmail), nên khi trường thiếu hoặc sai kiểu
  // thì isString() thất bại và trả thông báo mặc định "Invalid value" (tiếng Anh). Sửa: thêm .withMessage() sau isString().
  for (const [name, patch] of [
    ['thiếu họ tên', { full_name: undefined }],
    ['email không phải chuỗi', { email: ['a@b.vn'] }],
    ['mật khẩu không phải chuỗi', { password: 123456 }],
  ]) {
    it(`thông báo lỗi tiếng Việt khi ${name}`, /*{ todo: 'Hiện trả "Invalid value"' }*/ async () => {
      useDb(okRoutes());
      const res = await srv.call('POST', '/api/auth/register', { body: registerBody(patch) });
      assert.notEqual(res.body.message, 'Invalid value');
    });
  }

  it('mật khẩu đúng 6 và đúng 72 ký tự (biên) đều hợp lệ', async () => {
    useDb(okRoutes());
    for (const password of ['123456', 'x'.repeat(72)]) {
      const res = await srv.call('POST', '/api/auth/register', { body: registerBody({ password }) });
      assert.equal(res.status, 201);
    }
  });
});
