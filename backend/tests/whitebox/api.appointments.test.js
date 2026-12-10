// Kiểm thử hộp trắng: routes/appointment.routes.js + controllers/appointment.controller.js
import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it, mock } from 'node:test';
import { dbError, startServer, tokenOf, useDb } from './helpers.js';
import { APPOINTMENT_STATUS as S } from '../../src/constants/appointment.js';

let srv;
before(async () => { srv = await startServer(); });
after(() => srv.close());
afterEach(() => mock.restoreAll());

const ADMIN = tokenOf(1);
const DOCTOR_USER = tokenOf(2);
const PATIENT = tokenOf(3);
const OTHER_PATIENT = tokenOf(4);
const OTHER_DOCTOR = tokenOf(5);

const FUTURE = '2099-06-15';
const DOCTOR = { id: 7, user_id: 2, fee: '300000.00', work_days: 'T2,T3,T4,T5,T6,T7,CN', start_time: '08:00:00', end_time: '10:00:00' };

const bookRoutes = ({ doctor = [DOCTOR], booked = [], insert = { insertId: 99 } } = {}) => [
  [/FROM doctors d JOIN users u .* WHERE d\.id = \?/, doctor],
  [/^SELECT start_time FROM appointments/, booked],
  [/^INSERT INTO appointments/, insert],
];
const bookBody = (extra = {}) => ({ doctor_id: 7, appointment_date: FUTURE, start_time: '08:30', reason: 'Đau đầu', ...extra });
const insertOf = (calls) => calls.find((c) => c.sql.startsWith('INSERT INTO appointments'));

describe('POST /api/appointments — phân quyền & validate', () => {
  it('không token → 401; admin/bác sĩ → 403 (chỉ bệnh nhân được đặt)', async () => {
    useDb(bookRoutes());
    assert.equal((await srv.call('POST', '/api/appointments', { body: bookBody() })).status, 401);
    assert.equal((await srv.call('POST', '/api/appointments', { token: ADMIN, body: bookBody() })).status, 403);
    assert.equal((await srv.call('POST', '/api/appointments', { token: DOCTOR_USER, body: bookBody() })).status, 403);
  });

  const invalid = [
    ['doctor_id thiếu', { doctor_id: undefined }, /chọn bác sĩ/],
    ['doctor_id = 0', { doctor_id: 0 }, /chọn bác sĩ/],
    ['doctor_id không phải số', { doctor_id: 'abc' }, /chọn bác sĩ/],
    ['ngày sai định dạng', { appointment_date: '15/06/2099' }, /Ngày khám/],
    ['ngày không tồn tại', { appointment_date: '2099-02-30' }, /Ngày khám/],
    ['ngày thiếu', { appointment_date: undefined }, /Ngày khám/],
    ['giờ 24:00', { start_time: '24:00' }, /Giờ khám/],
    ['giờ thiếu số 0', { start_time: '8:30' }, /Giờ khám/],
    ['lý do rỗng sau trim', { reason: '   ' }, /lý do khám/],
    ['lý do 1001 ký tự', { reason: 'a'.repeat(1001) }, /lý do khám/],
    ['phương thức thanh toán lạ', { payment_method: 'Bitcoin' }, /Phương thức thanh toán/],
  ];
  for (const [name, patch, message] of invalid) {
    it(`dữ liệu sai: ${name} → 400, không chạm DB ngoài authenticate`, async () => {
      const calls = useDb(bookRoutes());
      const res = await srv.call('POST', '/api/appointments', { token: PATIENT, body: bookBody(patch) });
      assert.equal(res.status, 400);
      assert.match(res.body.message, message);
      assert.equal(calls.filter((c) => !c.sql.includes('FROM users')).length, 0);
    });
  }

  it('lý do đúng 1000 ký tự (biên) hợp lệ', async () => {
    useDb(bookRoutes());
    const res = await srv.call('POST', '/api/appointments', { token: PATIENT, body: bookBody({ reason: 'a'.repeat(1000) }) });
    assert.equal(res.status, 201);
  });
});

describe('POST /api/appointments — logic nghiệp vụ (từng nhánh của createAppointment)', () => {
  it('bác sĩ không tồn tại → 404', async () => {
    useDb(bookRoutes({ doctor: [] }));
    assert.equal((await srv.call('POST', '/api/appointments', { token: PATIENT, body: bookBody() })).status, 404);
  });

  it('bác sĩ nghỉ ngày đó → 400', async () => {
    useDb(bookRoutes({ doctor: [{ ...DOCTOR, work_days: 'T2' }] }));
    const res = await srv.call('POST', '/api/appointments', { token: PATIENT, body: bookBody({ appointment_date: '2099-06-14' }) }); // CN
    assert.equal(res.status, 400);
    assert.match(res.body.message, /không làm việc/);
  });

  for (const time of ['07:30', '10:00', '09:45', '08:15']) {
    it(`giờ ${time} ngoài ca / lệch khung → 400 "ngoài giờ làm việc"`, async () => {
      useDb(bookRoutes());
      const res = await srv.call('POST', '/api/appointments', { token: PATIENT, body: bookBody({ start_time: time }) });
      assert.equal(res.status, 400);
      assert.match(res.body.message, /ngoài giờ làm việc/);
    });
  }

  it('khung cuối cùng của ca (09:30) vẫn đặt được — biên trên', async () => {
    useDb(bookRoutes());
    assert.equal((await srv.call('POST', '/api/appointments', { token: PATIENT, body: bookBody({ start_time: '09:30' }) })).status, 201);
  });

  it('khung đã có người đặt → 409', async () => {
    useDb(bookRoutes({ booked: [{ start_time: '08:30:00' }] }));
    assert.equal((await srv.call('POST', '/api/appointments', { token: PATIENT, body: bookBody() })).status, 409);
  });

  it('khung đã qua giờ → 409', async () => {
    useDb(bookRoutes());
    const res = await srv.call('POST', '/api/appointments', { token: PATIENT, body: bookBody({ appointment_date: '2000-01-03' }) });
    assert.equal(res.status, 409);
  });

  it('thành công → 201, INSERT đúng thứ tự cột & trạng thái ban đầu "Chờ xác nhận"', async () => {
    const calls = useDb(bookRoutes());
    const res = await srv.call('POST', '/api/appointments', { token: PATIENT, body: bookBody({ reason: '  Đau đầu  ' }) });
    assert.equal(res.status, 201);
    assert.equal(res.body.id, 99);
    // [patient_id, doctor_id, date, time, reason, fee, method, paymentStatus, status]
    assert.deepEqual(insertOf(calls).params, [3, 7, FUTURE, '08:30', 'Đau đầu', '300000.00', 'Thanh toán tại cơ sở', 'Chưa thanh toán', S.PENDING]);
  });

  it('patient_id lấy từ token, bỏ qua patient_id/status/fee do client gửi lên', async () => {
    const calls = useDb(bookRoutes());
    await srv.call('POST', '/api/appointments', { token: PATIENT, body: bookBody({ patient_id: 4, status: S.CONFIRMED, fee: 1 }) });
    const p = insertOf(calls).params;
    assert.equal(p[0], 3);
    assert.equal(p[5], '300000.00');
    assert.equal(p[8], S.PENDING);
  });

  it('thanh toán mô phỏng → "Đã thanh toán"; tại cơ sở → "Chưa thanh toán"', async () => {
    const calls = useDb(bookRoutes());
    await srv.call('POST', '/api/appointments', { token: PATIENT, body: bookBody({ payment_method: 'Thanh toán mô phỏng' }) });
    assert.equal(insertOf(calls).params[7], 'Đã thanh toán');
    await srv.call('POST', '/api/appointments', { token: PATIENT, body: bookBody({ payment_method: 'Thanh toán tại cơ sở' }) });
    assert.equal(calls.filter((c) => c.sql.startsWith('INSERT')).at(-1).params[7], 'Chưa thanh toán');
  });

  it('đua đặt lịch: INSERT dính ER_DUP_ENTRY (UNIQUE) → 409 thông báo "vừa có người đặt"', async () => {
    useDb(bookRoutes({ insert: () => { throw dbError('ER_DUP_ENTRY'); } }));
    const res = await srv.call('POST', '/api/appointments', { token: PATIENT, body: bookBody() });
    assert.equal(res.status, 409);
    assert.match(res.body.message, /vừa có người đặt/);
  });

  it('lỗi DB khác khi INSERT → 500 (ném lại, không nuốt lỗi)', async () => {
    mock.method(console, 'error', () => {});
    useDb(bookRoutes({ insert: () => { throw dbError('ER_LOCK_DEADLOCK'); } }));
    assert.equal((await srv.call('POST', '/api/appointments', { token: PATIENT, body: bookBody() })).status, 500);
  });

  // PHÁT HIỆN: TIME_PATTERN cho phép "HH:MM:SS" nhưng so khớp khung dùng === với "HH:MM".
  it('giờ dạng HH:MM:SS hợp lệ theo validator nên được chấp nhận như HH:MM'/*, { todo: 'Hiện bị 400 "ngoài giờ làm việc"' }*/, async () => {
    useDb(bookRoutes());
    const res = await srv.call('POST', '/api/appointments', { token: PATIENT, body: bookBody({ start_time: '08:30:00' }) });
    assert.equal(res.status, 201);
  });
});

describe('GET /api/appointments — phạm vi theo vai trò', () => {
  const routes = [[/FROM appointments a JOIN users p/, [{ id: 1 }]]];
  const listSql = (calls) => calls.find((c) => c.sql.includes('FROM appointments a'));

  it('không token → 401', async () => {
    useDb(routes);
    assert.equal((await srv.call('GET', '/api/appointments')).status, 401);
  });
  it('bệnh nhân: lọc theo a.patient_id = id của mình', async () => {
    const calls = useDb(routes);
    await srv.call('GET', '/api/appointments', { token: PATIENT });
    assert.match(listSql(calls).sql, /WHERE a\.patient_id = \?/);
    assert.deepEqual(listSql(calls).params, [3]);
  });
  it('bác sĩ: lọc theo d.user_id', async () => {
    const calls = useDb(routes);
    await srv.call('GET', '/api/appointments', { token: DOCTOR_USER });
    assert.match(listSql(calls).sql, /WHERE d\.user_id = \?/);
    assert.deepEqual(listSql(calls).params, [2]);
  });
  it('admin: không có WHERE, params rỗng', async () => {
    const calls = useDb(routes);
    await srv.call('GET', '/api/appointments', { token: ADMIN });
    assert.doesNotMatch(listSql(calls).sql, /WHERE/);
    assert.deepEqual(listSql(calls).params, []);
  });
  it('sắp xếp mới nhất trước', async () => {
    const calls = useDb(routes);
    await srv.call('GET', '/api/appointments', { token: ADMIN });
    assert.match(listSql(calls).sql, /ORDER BY a\.appointment_date DESC, a\.start_time DESC$/);
  });
});

describe('PATCH /api/appointments/:id/status', () => {
  const row = (status, extra = {}) => ({ id: 10, patient_id: 3, status, doctor_user_id: 2, ...extra });
  const routes = (rows, update = { affectedRows: 1 }) => [
    [/FROM appointments a JOIN doctors d ON d\.id = a\.doctor_id WHERE a\.id = \?/, rows],
    [/^UPDATE appointments SET status = \? WHERE id = \? AND status = \?/, update],
  ];
  const patch = (token, status, id = 10) => srv.call('PATCH', `/api/appointments/${id}/status`, { token, body: { status } });

  it('không token → 401', async () => {
    useDb(routes([row(S.PENDING)]));
    assert.equal((await patch(undefined, S.CANCELLED)).status, 401);
  });

  it('id sai (abc, 0) → 400; trạng thái không thuộc enum → 400', async () => {
    useDb(routes([row(S.PENDING)]));
    assert.equal((await patch(PATIENT, S.CANCELLED, 'abc')).status, 400);
    assert.equal((await patch(PATIENT, S.CANCELLED, 0)).status, 400);
    assert.equal((await patch(PATIENT, 'Bay màu')).status, 400);
    assert.equal((await srv.call('PATCH', '/api/appointments/10/status', { token: PATIENT, body: {} })).status, 400);
  });

  it('lịch không tồn tại → 404', async () => {
    useDb(routes([]));
    assert.equal((await patch(PATIENT, S.CANCELLED)).status, 404);
  });

  describe('quyền sở hữu (isAppointmentParticipant)', () => {
    it('bệnh nhân KHÁC → 403 dù thao tác hợp lệ', async () => {
      useDb(routes([row(S.PENDING)]));
      assert.equal((await patch(OTHER_PATIENT, S.CANCELLED)).status, 403);
    });
    it('bác sĩ KHÁC → 403', async () => {
      useDb(routes([row(S.PENDING)]));
      assert.equal((await patch(OTHER_DOCTOR, S.CONFIRMED)).status, 403);
    });
    it('admin luôn là người tham gia', async () => {
      useDb(routes([row(S.PENDING)]));
      assert.equal((await patch(ADMIN, S.CONFIRMED)).status, 200);
    });
  });

  describe('quyền đặt trạng thái theo vai trò (canRoleSetStatus)', () => {
    it('bệnh nhân không được tự xác nhận → 403', async () => {
      useDb(routes([row(S.PENDING)]));
      assert.equal((await patch(PATIENT, S.CONFIRMED)).status, 403);
    });
    it('bác sĩ không được hủy thay bệnh nhân → 403', async () => {
      useDb(routes([row(S.PENDING)]));
      assert.equal((await patch(DOCTOR_USER, S.CANCELLED)).status, 403);
    });
    it('không ai đưa lịch về "Chờ xác nhận" (cả admin) → 403', async () => {
      useDb(routes([row(S.CONFIRMED)]));
      assert.equal((await patch(ADMIN, S.PENDING)).status, 403);
    });
  });

  describe('quy tắc chuyển trạng thái (canTransition) → 409', () => {
    it('bác sĩ hoàn thành lịch còn "Chờ xác nhận"', async () => {
      useDb(routes([row(S.PENDING)]));
      assert.equal((await patch(DOCTOR_USER, S.COMPLETED)).status, 409);
    });
    for (const finalStatus of [S.COMPLETED, S.CANCELLED, S.REJECTED]) {
      it(`lịch "${finalStatus}" không thể đổi nữa (admin cũng vậy)`, async () => {
        useDb(routes([row(finalStatus)]));
        const res = await patch(ADMIN, S.CONFIRMED);
        assert.equal(res.status, 409);
        assert.ok(res.body.message.includes(finalStatus));
      });
    }
  });

  describe('luồng thành công', () => {
    const ok = [
      ['bệnh nhân hủy lịch chờ', PATIENT, S.PENDING, S.CANCELLED],
      ['bệnh nhân hủy lịch đã xác nhận', PATIENT, S.CONFIRMED, S.CANCELLED],
      ['bác sĩ xác nhận', DOCTOR_USER, S.PENDING, S.CONFIRMED],
      ['bác sĩ từ chối', DOCTOR_USER, S.PENDING, S.REJECTED],
      ['bác sĩ hoàn thành', DOCTOR_USER, S.CONFIRMED, S.COMPLETED],
      ['admin hủy lịch chờ', ADMIN, S.PENDING, S.CANCELLED],
      ['admin hoàn thành', ADMIN, S.CONFIRMED, S.COMPLETED],
    ];
    for (const [name, token, from, to] of ok) {
      it(`${name} (${from} → ${to}) → 200, UPDATE kèm điều kiện status cũ`, async () => {
        const calls = useDb(routes([row(from)]));
        const res = await patch(token, to);
        assert.equal(res.status, 200);
        const update = calls.find((c) => c.sql.startsWith('UPDATE appointments'));
        assert.deepEqual(update.params, [to, 10, from]);
      });
    }
  });

  it('tranh chấp đồng thời: UPDATE không ảnh hưởng dòng nào (affectedRows=0) → 409 "vừa được cập nhật"', async () => {
    useDb(routes([row(S.PENDING)], { affectedRows: 0 }));
    const res = await patch(PATIENT, S.CANCELLED);
    assert.equal(res.status, 409);
    assert.match(res.body.message, /vừa được cập nhật/);
  });
});
