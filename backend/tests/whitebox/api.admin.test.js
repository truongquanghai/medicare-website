// Kiểm thử hộp trắng: routes/admin.routes.js + config/adminTables.js + controllers/admin.controller.js
import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it, mock } from 'node:test';
import { dbError, startServer, tokenOf, useDb } from './helpers.js';

let srv;
before(async () => { srv = await startServer(); });
after(() => srv.close());
afterEach(() => mock.restoreAll());

const ADMIN = tokenOf(1);
const DOCTOR_USER = tokenOf(2);
const PATIENT = tokenOf(3);

const routes = (over = {}) => [
  [/^SELECT role FROM users WHERE id = \?$/, over.roleRows ?? [{ role: 'doctor' }]],
  [/^INSERT INTO `/, over.insert ?? { insertId: 10 }],
  [/^UPDATE `/, over.update ?? { affectedRows: 1 }],
  [/^DELETE FROM `/, over.delete ?? { affectedRows: 1 }],
  [/^SELECT .* FROM `\w+` ORDER BY id DESC$/, over.list ?? [{ id: 1 }]],
];
const lastOf = (calls, prefix) => calls.filter((c) => c.sql.startsWith(prefix)).at(-1);

describe('xác thực & phân quyền toàn bộ /api/admin', () => {
  const endpoints = [['GET', '/api/admin/stats'], ['GET', '/api/admin/users'], ['POST', '/api/admin/users'], ['PUT', '/api/admin/users/3'], ['DELETE', '/api/admin/users/3']];
  for (const [method, path] of endpoints) {
    it(`${method} ${path}: không token → 401, bệnh nhân/bác sĩ → 403`, async () => {
      useDb(routes());
      const body = ['POST', 'PUT'].includes(method) ? {} : undefined;
      assert.equal((await srv.call(method, path, { body })).status, 401);
      assert.equal((await srv.call(method, path, { token: PATIENT, body })).status, 403);
      assert.equal((await srv.call(method, path, { token: DOCTOR_USER, body })).status, 403);
    });
  }
});

describe('GET /api/admin/stats', () => {
  it('tổng hợp số liệu, doanh thu ép sang Number, 6 tháng được đảo về thứ tự tăng dần', async () => {
    const calls = useDb([
      [/FROM users WHERE role = \?/, [{ total: 5 }]],
      [/FROM doctors$/, [{ total: 2 }]],
      [/COUNT\(\*\) AS total FROM appointments$/, [{ total: 9 }]],
      [/COALESCE\(SUM\(fee\), 0\)/, [{ total: '1500000.00' }]],
      [/DATE_FORMAT/, [{ month: '2026-11', total: 4 }, { month: '2026-10', total: 3 }]],
    ]);
    const res = await srv.call('GET', '/api/admin/stats', { token: ADMIN });
    assert.deepEqual(res.body, { patients: 5, doctors: 2, appointments: 9, revenue: 1500000, monthly: [{ month: '2026-10', total: 3 }, { month: '2026-11', total: 4 }] });
    assert.equal(typeof res.body.revenue, 'number');
    assert.deepEqual(calls.find((c) => c.sql.includes('FROM users WHERE role')).params, ['patient']);
    assert.deepEqual(calls.find((c) => c.sql.includes('SUM(fee)')).params, [['Đã xác nhận', 'Đã hoàn thành']]);
    assert.deepEqual(calls.find((c) => c.sql.includes('DATE_FORMAT')).params, [6]);
  });
});

describe('tableParam — danh sách bảng cho phép (chống SQL injection qua tên bảng)', () => {
  for (const table of ['appointments', 'information_schema', 'users%60%3B%20DROP%20TABLE%20users', 'USERS', 'user']) {
    it(`GET /admin/${table} → 400, không chạm DB ngoài authenticate`, async () => {
      const calls = useDb(routes());
      const res = await srv.call('GET', `/api/admin/${table}`, { token: ADMIN });
      assert.equal(res.status, 400);
      assert.equal(res.body.message, 'Bảng không hợp lệ.');
      assert.equal(calls.filter((c) => !c.sql.includes('SELECT id, role')).length, 0);
    });
  }

  for (const table of ['users', 'specialties', 'facilities', 'doctors']) {
    it(`GET /admin/${table} → 200 và truy vấn đúng danh sách cột cấu hình`, async () => {
      const calls = useDb(routes());
      assert.equal((await srv.call('GET', `/api/admin/${table}`, { token: ADMIN })).status, 200);
      const sql = lastOf(calls, 'SELECT').sql;
      assert.ok(sql.includes(`FROM \`${table}\` ORDER BY id DESC`));
    });
  }

  it('bảng users KHÔNG bao giờ trả cột password_hash', async () => {
    const calls = useDb(routes());
    await srv.call('GET', '/api/admin/users', { token: ADMIN });
    assert.doesNotMatch(lastOf(calls, 'SELECT id, full_name').sql, /password/);
  });
});

describe('POST /api/admin/users', () => {
  const body = (extra = {}) => ({ full_name: 'Lê B', email: 'B@Example.com', phone: '0912345678', role: 'patient', password: 'matkhau1', ...extra });

  it('tạo thành công → 201 + id; mật khẩu được băm; email chuẩn hóa chữ thường', async () => {
    const calls = useDb(routes());
    const res = await srv.call('POST', '/api/admin/users', { token: ADMIN, body: body() });
    assert.equal(res.status, 201);
    assert.equal(res.body.id, 10);
    const insert = lastOf(calls, 'INSERT INTO `users`');
    assert.ok(insert.sql.includes('`password_hash`'));
    assert.ok(insert.params.some((p) => /^\$2[aby]\$/.test(p)));
    assert.ok(!insert.params.includes('matkhau1'));
    assert.ok(insert.params.includes('b@example.com'));
  });

  it('mass-assignment: id, created_at, password_hash do client gửi bị bỏ qua (chỉ cột trong `fields`)', async () => {
    const calls = useDb(routes());
    await srv.call('POST', '/api/admin/users', { token: ADMIN, body: body({ id: 999, created_at: '2000-01-01', password_hash: 'x', is_super: true }) });
    const insert = lastOf(calls, 'INSERT INTO `users`');
    assert.doesNotMatch(insert.sql, /`id`|created_at|is_super/);
    assert.ok(!insert.params.includes('x'));
  });

  it('phone không gửi → cột phone không nằm trong INSERT', async () => {
    const calls = useDb(routes());
    const { phone, ...noPhone } = body(); // eslint-disable-line no-unused-vars
    await srv.call('POST', '/api/admin/users', { token: ADMIN, body: noPhone });
    assert.doesNotMatch(lastOf(calls, 'INSERT').sql, /`phone`/);
  });

  const invalid = [
    ['thiếu họ tên', { full_name: undefined }, /Thiếu trường full_name/],
    ['họ tên 121 ký tự', { full_name: 'a'.repeat(121) }, /Họ tên/],
    ['thiếu email', { email: undefined }, /Thiếu trường email/],
    ['email sai', { email: 'abc' }, /Email không hợp lệ/],
    ['phone 31 ký tự', { phone: '1'.repeat(31) }, /Số điện thoại/],
    ['thiếu vai trò', { role: undefined }, /Thiếu trường role/],
    ['vai trò lạ', { role: 'superadmin' }, /Vai trò không hợp lệ/],
    ['thiếu mật khẩu (không còn mật khẩu mặc định)', { password: undefined }, /6 đến 72/],
    ['mật khẩu 5 ký tự', { password: '12345' }, /6 đến 72/],
    ['mật khẩu 73 ký tự', { password: 'x'.repeat(73) }, /6 đến 72/],
  ];
  for (const [name, patch, message] of invalid) {
    it(`dữ liệu sai: ${name} → 400`, async () => {
      const calls = useDb(routes());
      const res = await srv.call('POST', '/api/admin/users', { token: ADMIN, body: body(patch) });
      assert.equal(res.status, 400);
      assert.match(res.body.message, message);
      assert.equal(calls.some((c) => c.sql.startsWith('INSERT')), false);
    });
  }

  it('email trùng → ER_DUP_ENTRY → 409', async () => {
    useDb(routes({ insert: () => { throw dbError('ER_DUP_ENTRY'); } }));
    assert.equal((await srv.call('POST', '/api/admin/users', { token: ADMIN, body: body() })).status, 409);
  });
});

describe('POST /api/admin/specialties & facilities', () => {
  it('specialties: tên bắt buộc, mô tả tùy chọn (cho phép null), cắt khoảng trắng', async () => {
    const calls = useDb(routes());
    assert.equal((await srv.call('POST', '/api/admin/specialties', { token: ADMIN, body: { name: '  Nhi  ', description: null } })).status, 201);
    assert.deepEqual(lastOf(calls, 'INSERT').params, ['Nhi', null]);
  });
  it('specialties: tên rỗng / > 100 ký tự / mô tả > 2000 → 400', async () => {
    useDb(routes());
    for (const body of [{ name: '' }, { name: 'a'.repeat(101) }, { name: 'ok', description: 'a'.repeat(2001) }, {}]) {
      assert.equal((await srv.call('POST', '/api/admin/specialties', { token: ADMIN, body })).status, 400, JSON.stringify(body));
    }
  });
  it('facilities: thiếu địa chỉ → 400; đủ → 201', async () => {
    useDb(routes());
    assert.equal((await srv.call('POST', '/api/admin/facilities', { token: ADMIN, body: { name: 'CS1' } })).status, 400);
    assert.equal((await srv.call('POST', '/api/admin/facilities', { token: ADMIN, body: { name: 'CS1', address: '1 Hàng Bài' } })).status, 201);
  });
});

describe('POST /api/admin/doctors', () => {
  const body = (extra = {}) => ({ user_id: 2, specialty_id: 1, facility_id: 1, fee: 250000, work_days: 'T2,T3', start_time: '08:00', end_time: '12:00', ...extra });

  it('tạo thành công khi user_id là tài khoản vai trò doctor; số được ép kiểu', async () => {
    const calls = useDb(routes());
    const res = await srv.call('POST', '/api/admin/doctors', { token: ADMIN, body: body({ user_id: '2', fee: '250000.5' }) });
    assert.equal(res.status, 201);
    const params = lastOf(calls, 'INSERT').params;
    assert.equal(params[0], 2);
    assert.ok(params.includes(250000.5));
  });

  it('user_id không tồn tại → 400 (assertDoctorAccount: !rows.length)', async () => {
    useDb(routes({ roleRows: [] }));
    const res = await srv.call('POST', '/api/admin/doctors', { token: ADMIN, body: body() });
    assert.equal(res.status, 400);
    assert.match(res.body.message, /không có vai trò bác sĩ/);
  });

  it('user_id là bệnh nhân → 400 (assertDoctorAccount: role !== doctor)', async () => {
    const calls = useDb(routes({ roleRows: [{ role: 'patient' }] }));
    assert.equal((await srv.call('POST', '/api/admin/doctors', { token: ADMIN, body: body() })).status, 400);
    assert.equal(calls.some((c) => c.sql.startsWith('INSERT')), false);
  });

  const invalid = [
    ['thiếu user_id', { user_id: undefined }],
    ['user_id = 0', { user_id: 0 }],
    ['specialty_id âm', { specialty_id: -1 }],
    ['facility_id không phải số', { facility_id: 'abc' }],
    ['phí âm', { fee: -1 }],
    ['phí không phải số', { fee: 'abc' }],
    ['ngày làm việc sai định dạng', { work_days: 'Mon,Tue' }],
    ['giờ bắt đầu sai', { start_time: '25:00' }],
    ['giờ kết thúc sai', { end_time: '12h' }],
    ['kết thúc == bắt đầu', { start_time: '08:00', end_time: '08:00' }],
    ['kết thúc < bắt đầu', { start_time: '12:00', end_time: '08:00' }],
    ['bio > 5000 ký tự', { bio: 'a'.repeat(5001) }],
  ];
  for (const [name, patch] of invalid) {
    it(`dữ liệu sai: ${name} → 400`, async () => {
      const calls = useDb(routes());
      assert.equal((await srv.call('POST', '/api/admin/doctors', { token: ADMIN, body: body(patch) })).status, 400);
      assert.equal(calls.some((c) => c.sql.startsWith('INSERT')), false);
    });
  }

  it('phí = 0 hợp lệ (biên isFloat min 0)', async () => {
    useDb(routes());
    assert.equal((await srv.call('POST', '/api/admin/doctors', { token: ADMIN, body: body({ fee: 0 }) })).status, 201);
  });

  it('chuyên khoa/cơ sở không tồn tại → ER_NO_REFERENCED_ROW_2 → 400', async () => {
    useDb(routes({ insert: () => { throw dbError('ER_NO_REFERENCED_ROW_2'); } }));
    assert.equal((await srv.call('POST', '/api/admin/doctors', { token: ADMIN, body: body() })).status, 400);
  });
});

describe('PUT /api/admin/:table/:id', () => {
  const put = (table, id, body) => srv.call('PUT', `/api/admin/${table}/${id}`, { token: ADMIN, body });

  it('id không hợp lệ → 400', async () => {
    useDb(routes());
    for (const id of ['abc', '0', '-1']) assert.equal((await put('users', id, { full_name: 'A' })).status, 400, id);
  });

  it('chỉ cập nhật các trường gửi lên (mọi trường tùy chọn khi update)', async () => {
    const calls = useDb(routes());
    assert.equal((await put('users', 3, { full_name: 'Tên mới' })).status, 200);
    const u = lastOf(calls, 'UPDATE');
    assert.equal(u.sql, 'UPDATE `users` SET `full_name` = ? WHERE id = ?');
    assert.deepEqual(u.params, ['Tên mới', 3]);
  });

  it('body rỗng / chỉ có trường lạ → 400 "Thiếu dữ liệu cần cập nhật"', async () => {
    const calls = useDb(routes());
    for (const body of [{}, { khong_co: 1, password_hash: 'x' }]) {
      const res = await put('specialties', 1, body);
      assert.equal(res.status, 400);
      assert.match(res.body.message, /Thiếu dữ liệu/);
    }
    assert.equal(calls.some((c) => c.sql.startsWith('UPDATE')), false);
  });

  it('bản ghi không tồn tại (affectedRows=0) → 404', async () => {
    useDb(routes({ update: { affectedRows: 0 } }));
    assert.equal((await put('facilities', 999, { name: 'X' })).status, 404);
  });

  it('users: có password → băm và cập nhật password_hash', async () => {
    const calls = useDb(routes());
    await put('users', 3, { password: 'matkhaumoi' });
    const u = lastOf(calls, 'UPDATE');
    assert.match(u.sql, /`password_hash` = \?/);
    assert.ok(u.params.some((p) => /^\$2[aby]\$/.test(p)));
    assert.ok(!u.params.includes('matkhaumoi'));
  });

  it('users: password quá ngắn → 400', async () => {
    useDb(routes());
    assert.equal((await put('users', 3, { password: '123' })).status, 400);
  });

  it('users: password rỗng "" → bỏ qua, không đổi mật khẩu (nhánh falsy)', async () => {
    const calls = useDb(routes());
    const res = await put('users', 3, { full_name: 'A', password: '' });
    // optional() mặc định chỉ bỏ qua undefined, nên "" bị isLength từ chối.
    assert.equal(res.status, 400);
    assert.equal(calls.some((c) => c.sql.startsWith('UPDATE')), false);
  });

  it('admin KHÔNG thể tự đổi vai trò của chính mình → 400', async () => {
    const calls = useDb(routes());
    const res = await put('users', 1, { role: 'patient' });
    assert.equal(res.status, 400);
    assert.match(res.body.message, /tự thay đổi vai trò/);
    assert.equal(calls.some((c) => c.sql.startsWith('UPDATE')), false);
  });

  it('admin gửi lại đúng vai trò hiện tại của mình → cho phép (không phải thay đổi)', async () => {
    useDb(routes());
    assert.equal((await put('users', 1, { role: 'admin', full_name: 'Admin' })).status, 200);
  });

  it('admin đổi vai trò của NGƯỜI KHÁC → cho phép', async () => {
    useDb(routes());
    assert.equal((await put('users', 3, { role: 'doctor' })).status, 200);
  });

  it('doctors: đổi user_id sang tài khoản không phải bác sĩ → 400', async () => {
    useDb(routes({ roleRows: [{ role: 'patient' }] }));
    assert.equal((await put('doctors', 7, { user_id: 3 })).status, 400);
  });

  it('doctors: không đổi user_id → không gọi assertDoctorAccount', async () => {
    const calls = useDb(routes());
    assert.equal((await put('doctors', 7, { fee: 100000 })).status, 200);
    assert.equal(calls.some((c) => c.sql.startsWith('SELECT role FROM users')), false);
  });

  it('doctors: chỉ gửi end_time sớm hơn start_time cùng body → 400; chỉ gửi một đầu → bỏ qua so sánh', async () => {
    useDb(routes());
    assert.equal((await put('doctors', 7, { start_time: '12:00', end_time: '08:00' })).status, 400);
    assert.equal((await put('doctors', 7, { end_time: '08:00' })).status, 200);
  });
});

describe('DELETE /api/admin/:table/:id', () => {
  const del = (table, id) => srv.call('DELETE', `/api/admin/${table}/${id}`, { token: ADMIN });

  it('xóa thành công → 200', async () => {
    const calls = useDb(routes());
    assert.equal((await del('specialties', 4)).status, 200);
    assert.deepEqual(lastOf(calls, 'DELETE').params, [4]);
  });
  it('không tồn tại → 404', async () => {
    useDb(routes({ delete: { affectedRows: 0 } }));
    assert.equal((await del('facilities', 999)).status, 404);
  });
  it('admin KHÔNG thể xóa chính mình → 400, không chạy DELETE', async () => {
    const calls = useDb(routes());
    const res = await del('users', 1);
    assert.equal(res.status, 400);
    assert.equal(calls.some((c) => c.sql.startsWith('DELETE')), false);
  });
  it('xóa user khác → 200 (id param được ép về số nên so sánh === với req.user.id chính xác)', async () => {
    useDb(routes());
    assert.equal((await del('users', 3)).status, 200);
  });
  it('xóa chuyên khoa/người dùng đang được tham chiếu → ER_ROW_IS_REFERENCED_2 → 409', async () => {
    useDb(routes({ delete: () => { throw dbError('ER_ROW_IS_REFERENCED_2'); } }));
    assert.equal((await del('specialties', 1)).status, 409);
  });
  it('id sai → 400', async () => {
    useDb(routes());
    assert.equal((await del('users', 'abc')).status, 400);
  });
});
