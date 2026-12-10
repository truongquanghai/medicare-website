// Kiểm thử hộp trắng: utils/*, middleware/auth.js, errorHandler.js, validate.js
import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import jwt from 'jsonwebtoken';
import { body } from 'express-validator';
import { USERS, signToken, tokenOf, useDb } from './helpers.js';
import { authenticate, authorize } from '../../src/middleware/auth.js';
import { errorHandler, notFoundHandler } from '../../src/middleware/errorHandler.js';
import { validate } from '../../src/middleware/validate.js';
import { asyncHandler } from '../../src/utils/asyncHandler.js';
import { HttpError } from '../../src/utils/httpError.js';
import { comparePassword, hashPassword, toPublicUser } from '../../src/utils/user.js';

afterEach(() => mock.restoreAll());

const SECRET = process.env.JWT_SECRET;
const runMw = (mw, req) => new Promise((resolve) => mw(req, {}, resolve));
const fakeRes = () => {
  const res = { statusCode: null, payload: null };
  res.status = (code) => ((res.statusCode = code), res);
  res.json = (data) => ((res.payload = data), res);
  return res;
};

describe('HttpError & asyncHandler', () => {
  it('HttpError mang status, message, name và là instance của Error', () => {
    const err = new HttpError(418, 'ấm trà');
    assert.equal(err.status, 418);
    assert.equal(err.message, 'ấm trà');
    assert.equal(err.name, 'HttpError');
    assert.ok(err instanceof Error);
  });

  it('asyncHandler: handler resolve → next không bị gọi', async () => {
    const next = mock.fn();
    await asyncHandler(async () => {})({}, {}, next);
    await new Promise((r) => setImmediate(r));
    assert.equal(next.mock.callCount(), 0);
  });

  it('asyncHandler: handler reject → chuyển lỗi sang next', async () => {
    const boom = new Error('boom');
    const err = await new Promise((resolve) => asyncHandler(async () => { throw boom; })({}, {}, resolve));
    assert.equal(err, boom);
  });
});

describe('utils/user.js', () => {
  it('hashPassword tạo bcrypt hash khác bản rõ, mỗi lần khác nhau (salt)', async () => {
    const [a, b] = await Promise.all([hashPassword('123456'), hashPassword('123456')]);
    assert.match(a, /^\$2[aby]\$10\$/);
    assert.notEqual(a, '123456');
    assert.notEqual(a, b);
  });

  it('comparePassword đúng/sai', async () => {
    const hash = await hashPassword('123456');
    assert.equal(await comparePassword('123456', hash), true);
    assert.equal(await comparePassword('654321', hash), false);
  });

  it('toPublicUser chỉ giữ 5 trường công khai, loại password_hash', () => {
    const out = toPublicUser({ id: 1, full_name: 'A', email: 'a@x.vn', phone: '1', role: 'patient', password_hash: 'x', created_at: 'y' });
    assert.deepEqual(Object.keys(out).sort(), ['email', 'full_name', 'id', 'phone', 'role']);
  });
});

describe('authenticate — mọi nhánh', () => {
  it('không có header Authorization → 401 "Vui lòng đăng nhập."', async () => {
    useDb();
    const err = await runMw(authenticate, { headers: {} });
    assert.equal(err.status, 401);
    assert.equal(err.message, 'Vui lòng đăng nhập.');
  });

  it('header chỉ có "Bearer " (token rỗng) → 401 chưa đăng nhập', async () => {
    useDb();
    const err = await runMw(authenticate, { headers: { authorization: 'Bearer ' } });
    assert.equal(err.status, 401);
    assert.equal(err.message, 'Vui lòng đăng nhập.');
  });

  it('scheme sai ("Basic xxx") → token không hợp lệ', async () => {
    useDb();
    const err = await runMw(authenticate, { headers: { authorization: 'Basic abc.def.ghi' } });
    assert.equal(err.status, 401);
    assert.match(err.message, /không hợp lệ hoặc đã hết hạn/);
  });

  it('"bearer" viết thường vẫn được chấp nhận (regex /i)', async () => {
    useDb();
    const req = { headers: { authorization: `bearer ${tokenOf(3)}` } };
    assert.equal(await runMw(authenticate, req), undefined);
    assert.deepEqual(req.user, USERS[3]);
  });

  it('token ký sai khóa → 401', async () => {
    useDb();
    const token = jwt.sign({ id: 1 }, 'khoa-khac');
    const err = await runMw(authenticate, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(err.status, 401);
  });

  it('token hết hạn → 401', async () => {
    useDb();
    const token = jwt.sign({ id: 1 }, SECRET, { expiresIn: -10 });
    const err = await runMw(authenticate, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(err.status, 401);
    assert.match(err.message, /hết hạn/);
  });

  it('token alg=none (không chữ ký) bị từ chối', async () => {
    useDb();
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const forged = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ id: 1 })}.`;
    const err = await runMw(authenticate, { headers: { authorization: `Bearer ${forged}` } });
    assert.equal(err.status, 401);
  });

  it('token hợp lệ nhưng tài khoản đã bị xóa → 401 "không còn tồn tại"', async () => {
    useDb();
    const err = await runMw(authenticate, { headers: { authorization: `Bearer ${signToken({ id: 999 })}` } });
    assert.equal(err.status, 401);
    assert.match(err.message, /không còn tồn tại/);
  });

  it('vai trò lấy từ DB, bỏ qua claim "role" giả trong token', async () => {
    useDb();
    const token = jwt.sign({ id: 3, role: 'admin' }, SECRET);
    const req = { headers: { authorization: `Bearer ${token}` } };
    await runMw(authenticate, req);
    assert.equal(req.user.role, 'patient');
  });

  it('signToken chỉ chứa id và có hạn 12h', () => {
    const { id, role, iat, exp } = jwt.verify(signToken({ id: 7, role: 'admin' }), SECRET);
    assert.equal(id, 7);
    assert.equal(role, undefined);
    assert.equal(exp - iat, 12 * 3600);
  });
});

describe('authorize', () => {
  it('vai trò nằm trong danh sách → next() không lỗi', async () => {
    assert.equal(await runMw(authorize('admin', 'doctor'), { user: { role: 'doctor' } }), undefined);
  });
  it('vai trò ngoài danh sách → 403', async () => {
    const err = await runMw(authorize('admin'), { user: { role: 'patient' } });
    assert.equal(err.status, 403);
  });
  it('req.user không tồn tại (optional chaining) → 403, không ném TypeError', async () => {
    const err = await runMw(authorize('admin'), {});
    assert.equal(err.status, 403);
  });
});

describe('errorHandler & notFoundHandler', () => {
  const handle = (err) => {
    const res = fakeRes();
    errorHandler(err, {}, res, () => {});
    return res;
  };

  it('HttpError → status & message của nó', () => {
    const res = handle(new HttpError(409, 'trùng'));
    assert.deepEqual([res.statusCode, res.payload], [409, { message: 'trùng' }]);
  });

  for (const [type, status] of [['entity.parse.failed', 400], ['entity.too.large', 413]]) {
    it(`lỗi body-parser ${type} → ${status}`, () => assert.equal(handle({ type }).statusCode, status));
  }

  for (const [code, status] of [['ER_DUP_ENTRY', 409], ['ER_ROW_IS_REFERENCED_2', 409], ['ER_NO_REFERENCED_ROW_2', 400]]) {
    it(`lỗi MySQL ${code} → ${status}`, () => assert.equal(handle({ code }).statusCode, status));
  }

  it('lỗi không xác định → 500, ghi log và KHÔNG lộ chi tiết lỗi ra ngoài', () => {
    const log = mock.method(console, 'error', () => {});
    const res = handle(new Error('mật khẩu DB là hunter2'));
    assert.equal(res.statusCode, 500);
    assert.equal(log.mock.callCount(), 1);
    assert.doesNotMatch(JSON.stringify(res.payload), /hunter2/);
  });

  it('notFoundHandler → 404', () => {
    const res = fakeRes();
    notFoundHandler({}, res);
    assert.equal(res.statusCode, 404);
  });
});

describe('validate', () => {
  it('không có lỗi → gọi next', async () => {
    const req = { body: { a: 'x' } };
    await body('a').isString().run(req);
    const next = mock.fn();
    validate(req, fakeRes(), next);
    assert.equal(next.mock.callCount(), 1);
  });

  it('có nhiều lỗi → trả 400 với thông báo đầu tiên', async () => {
    const req = { body: {} };
    await body('a').exists().withMessage('Lỗi A').run(req);
    await body('b').exists().withMessage('Lỗi B').run(req);
    const res = fakeRes();
    const next = mock.fn();
    validate(req, res, next);
    assert.equal(next.mock.callCount(), 0);
    assert.deepEqual([res.statusCode, res.payload], [400, { message: 'Lỗi A' }]);
  });
});
