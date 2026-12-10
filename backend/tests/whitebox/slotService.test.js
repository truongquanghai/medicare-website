// Kiểm thử hộp trắng: services/slotService.js — getDoctorSlots
import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import { useDb } from './helpers.js';
import { INACTIVE_STATUSES } from '../../src/constants/appointment.js';
import { getDoctorSlots } from '../../src/services/slotService.js';

afterEach(() => mock.restoreAll());

const EVERY_DAY = 'T2,T3,T4,T5,T6,T7,CN';
const doctor = (extra = {}) => ({ id: 7, work_days: EVERY_DAY, start_time: '08:00:00', end_time: '10:00:00', ...extra });
const FUTURE = '2099-06-15';
const PAST = '2000-01-01';

describe('getDoctorSlots', () => {
  it('ngày nghỉ → trả sớm, KHÔNG truy vấn DB', async () => {
    const calls = useDb();
    // 2099-06-14 là Chủ nhật
    const out = await getDoctorSlots(doctor({ work_days: 'T2,T3,T4,T5,T6' }), '2099-06-14');
    assert.deepEqual(out, { isWorkingDay: false, slots: [] });
    assert.equal(calls.length, 0);
  });

  it('ngày làm việc, chưa ai đặt → mọi khung đều trống', async () => {
    useDb([[/FROM appointments/, []]]);
    const out = await getDoctorSlots(doctor(), FUTURE);
    assert.equal(out.isWorkingDay, true);
    assert.deepEqual(out.slots.map((s) => s.time), ['08:00', '08:30', '09:00', '09:30']);
    assert.ok(out.slots.every((s) => s.available));
  });

  it('truy vấn đúng tham số: doctor.id, ngày, danh sách trạng thái đã giải phóng', async () => {
    const calls = useDb([[/FROM appointments/, []]]);
    await getDoctorSlots(doctor({ id: 42 }), FUTURE);
    assert.equal(calls[0].params[0], 42);
    assert.equal(calls[0].params[1], FUTURE);
    assert.deepEqual(calls[0].params[2], [...INACTIVE_STATUSES]);
    assert.match(calls[0].sql, /status NOT IN \(\?\)/);
  });

  it('khung đã đặt (giờ dạng HH:MM:SS từ MySQL) bị đánh dấu không trống', async () => {
    useDb([[/FROM appointments/, [{ start_time: '08:30:00' }, { start_time: '09:30:00' }]]]);
    const { slots } = await getDoctorSlots(doctor(), FUTURE);
    assert.deepEqual(slots.map((s) => s.available), [true, false, true, false]);
  });

  it('ngày trong quá khứ → mọi khung không trống dù chưa ai đặt', async () => {
    useDb([[/FROM appointments/, []]]);
    const { slots } = await getDoctorSlots(doctor(), PAST);
    assert.ok(slots.length > 0);
    assert.ok(slots.every((s) => !s.available));
  });

  it('hôm nay: khung trước giờ hiện tại hết trống, khung sau còn trống', async () => {
    useDb([[/FROM appointments/, []]]);
    // 2099-06-15 04:00 UTC = 11:00 giờ VN → ca 08:00–10:00 đã qua hết; dùng ca 08:00–13:00 để có cả hai phía.
    mock.timers.enable({ apis: ['Date'], now: new Date('2099-06-15T04:15:00Z') });
    const { slots } = await getDoctorSlots(doctor({ end_time: '13:00:00' }), '2099-06-15');
    mock.timers.reset();
    const by = Object.fromEntries(slots.map((s) => [s.time, s.available]));
    assert.equal(by['10:30'], false);
    assert.equal(by['11:00'], false); // đúng giờ hiện tại (biên) → đã qua
    assert.equal(by['11:30'], true);
    assert.equal(by['12:30'], true);
  });

  it('ca làm việc rỗng (start >= end) → isWorkingDay true nhưng không có khung', async () => {
    useDb([[/FROM appointments/, []]]);
    const out = await getDoctorSlots(doctor({ start_time: '10:00:00', end_time: '10:00:00' }), FUTURE);
    assert.deepEqual(out, { isWorkingDay: true, slots: [] });
  });
});
