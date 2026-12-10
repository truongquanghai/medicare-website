// Kiểm thử hộp trắng: routes/catalog.routes.js + controllers/catalog|doctor.controller.js
import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it, mock } from 'node:test';
import { startServer, useDb } from './helpers.js';

let srv;
before(async () => { srv = await startServer(); });
after(() => srv.close());
afterEach(() => mock.restoreAll());

const DOCTOR = { id: 7, user_id: 2, full_name: 'BS A', fee: '300000.00', work_days: 'T2,T3,T4,T5,T6,T7,CN', start_time: '08:00:00', end_time: '09:30:00' };
const doctorRoutes = (rows) => [[/FROM doctors d JOIN users u .* WHERE d\.id = \?/, rows]];
const listCall = (calls) => calls.find((c) => c.sql.includes('ORDER BY u.full_name'));

describe('GET /api/specialties, /api/facilities', () => {
  it('trả danh sách từ DB (công khai, không cần token)', async () => {
    useDb([[/FROM specialties s/, [{ id: 1, name: 'Tim mạch', doctor_count: 2 }]], [/FROM facilities/, [{ id: 1, name: 'CS1' }]]]);
    assert.equal((await srv.call('GET', '/api/specialties')).body[0].doctor_count, 2);
    assert.equal((await srv.call('GET', '/api/facilities')).body[0].name, 'CS1');
  });
});

describe('GET /api/doctors — nhánh lọc q / specialty', () => {
  const routes = [[/ORDER BY u\.full_name/, []]];

  it('không lọc → không có mệnh đề WHERE, params rỗng', async () => {
    const calls = useDb(routes);
    assert.equal((await srv.call('GET', '/api/doctors')).status, 200);
    const c = listCall(calls);
    assert.doesNotMatch(c.sql, /WHERE/);
    assert.deepEqual(c.params, []);
  });

  it('chỉ q → LIKE %q%, được trim', async () => {
    const calls = useDb(routes);
    await srv.call('GET', '/api/doctors?q=%20an%20');
    const c = listCall(calls);
    assert.match(c.sql, /WHERE u\.full_name LIKE \?/);
    assert.deepEqual(c.params, ['%an%']);
  });

  it('q rỗng (falsy) → bỏ điều kiện', async () => {
    const calls = useDb(routes);
    await srv.call('GET', '/api/doctors?q=');
    assert.doesNotMatch(listCall(calls).sql, /WHERE/);
  });

  it('ký tự đại diện LIKE (% _ \\) trong q được escape', async () => {
    const calls = useDb(routes);
    await srv.call('GET', `/api/doctors?q=${encodeURIComponent('50%_a\\')}`);
    assert.deepEqual(listCall(calls).params, ['%50\\%\\_a\\\\%']);
  });

  it('chỉ specialty → ép sang số nguyên', async () => {
    const calls = useDb(routes);
    await srv.call('GET', '/api/doctors?specialty=3');
    const c = listCall(calls);
    assert.match(c.sql, /WHERE s\.id = \?/);
    assert.deepEqual(c.params, [3]);
  });

  it('cả hai → nối bằng AND, đúng thứ tự tham số', async () => {
    const calls = useDb(routes);
    await srv.call('GET', '/api/doctors?q=an&specialty=3');
    const c = listCall(calls);
    assert.match(c.sql, /WHERE u\.full_name LIKE \? AND s\.id = \?/);
    assert.deepEqual(c.params, ['%an%', 3]);
  });

  for (const [qs, note] of [['specialty=abc', 'không phải số'], ['specialty=0', 'dưới biên 1'], ['specialty=-1', 'âm'], ['specialty=1.5', 'số thực'], [`q=${'a'.repeat(121)}`, 'q > 120 ký tự'], ['q=a&q=b', 'q là mảng']]) {
    it(`tham số sai (${note}) → 400, không chạm DB`, async () => {
      const calls = useDb(routes);
      assert.equal((await srv.call('GET', `/api/doctors?${qs}`)).status, 400);
      assert.equal(calls.length, 0);
    });
  }

  it('q đúng 120 ký tự (biên) vẫn hợp lệ', async () => {
    useDb(routes);
    assert.equal((await srv.call('GET', `/api/doctors?q=${'a'.repeat(120)}`)).status, 200);
  });
});

describe('GET /api/doctors/:id', () => {
  it('tồn tại → 200', async () => {
    useDb(doctorRoutes([DOCTOR]));
    assert.equal((await srv.call('GET', '/api/doctors/7')).body.id, 7);
  });
  it('không tồn tại → 404', async () => {
    useDb(doctorRoutes([]));
    assert.equal((await srv.call('GET', '/api/doctors/999')).status, 404);
  });
  for (const id of ['abc', '0', '-5', '1.2', '1e3']) {
    it(`id "${id}" → 400`, async () => {
      useDb(doctorRoutes([DOCTOR]));
      assert.equal((await srv.call('GET', `/api/doctors/${id}`)).status, 400);
    });
  }
});

describe('GET /api/doctors/:id/slots', () => {
  const slotRoutes = (booked = []) => [...doctorRoutes([DOCTOR]), [/FROM appointments/, booked]];

  it('thiếu date / sai định dạng / ngày không tồn tại → 400', async () => {
    useDb(slotRoutes());
    for (const qs of ['', '?date=', '?date=2099-02-30', '?date=15/06/2099', '?date=2099-6-5']) {
      assert.equal((await srv.call('GET', `/api/doctors/7/slots${qs}`)).status, 400, qs);
    }
  });

  it('bác sĩ không tồn tại → 404 (sau khi validate date)', async () => {
    useDb(doctorRoutes([]));
    assert.equal((await srv.call('GET', '/api/doctors/999/slots?date=2099-06-15')).status, 404);
  });

  it('ngày nghỉ → is_working_day=false, slots rỗng', async () => {
    useDb([...doctorRoutes([{ ...DOCTOR, work_days: 'T2' }]), [/FROM appointments/, []]]);
    const res = await srv.call('GET', '/api/doctors/7/slots?date=2099-06-14'); // Chủ nhật
    assert.deepEqual(res.body, { date: '2099-06-14', is_working_day: false, slots: [] });
  });

  it('ngày làm việc → danh sách khung kèm trạng thái, khung đã đặt không trống', async () => {
    useDb(slotRoutes([{ start_time: '08:30:00' }]));
    const res = await srv.call('GET', '/api/doctors/7/slots?date=2099-06-15');
    assert.equal(res.body.is_working_day, true);
    assert.deepEqual(res.body.slots, [
      { time: '08:00', available: true },
      { time: '08:30', available: false },
      { time: '09:00', available: true },
    ]);
  });
});
