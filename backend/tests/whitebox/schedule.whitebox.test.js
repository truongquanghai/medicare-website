// Kiểm thử hộp trắng: utils/schedule.js — phủ từng nhánh/điều kiện, giá trị biên.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  TIME_PATTERN,
  WORK_DAYS_PATTERN,
  buildSlots,
  getClinicNow,
  isSlotInPast,
  isValidDate,
  isWorkingDay,
  toMinutes,
  toTimeString,
  trimSeconds,
} from '../../src/utils/schedule.js';

describe('isValidDate — nhánh & điều kiện', () => {
  const cases = [
    ['2026-11-09', true, 'hợp lệ'],
    ['2028-02-29', true, 'năm nhuận'],
    ['2026-02-29', false, 'không nhuận → bị cuốn sang 03-01'],
    ['2026-02-30', false, 'ngày không tồn tại'],
    ['2026-04-31', false, 'tháng 30 ngày'],
    ['2026-13-01', false, 'tháng 13 → Invalid Date (nhánh NaN)'],
    ['2026-00-10', false, 'tháng 0'],
    ['2026-01-00', false, 'ngày 0'],
    ['2026-1-9', false, 'sai định dạng (thiếu số 0)'],
    ['09/11/2026', false, 'sai định dạng dd/mm/yyyy'],
    ['2026-11-09T00:00:00Z', false, 'có phần giờ'],
    [' 2026-11-09', false, 'có khoảng trắng đầu'],
    ['', false, 'chuỗi rỗng'],
    [undefined, false, 'không phải chuỗi'],
    [null, false, 'null'],
    [20261109, false, 'số'],
    [['2026-11-09'], false, 'mảng'],
  ];
  for (const [value, expected, note] of cases) {
    it(`${JSON.stringify(value)} → ${expected} (${note})`, () => assert.equal(isValidDate(value), expected));
  }
});

describe('isWorkingDay — đủ 7 ngày trong tuần', () => {
  // 2026-11-08 là Chủ nhật … 2026-11-14 là Thứ bảy.
  const week = [
    ['2026-11-08', 'CN'],
    ['2026-11-09', 'T2'],
    ['2026-11-10', 'T3'],
    ['2026-11-11', 'T4'],
    ['2026-11-12', 'T5'],
    ['2026-11-13', 'T6'],
    ['2026-11-14', 'T7'],
  ];
  for (const [date, code] of week) {
    it(`${date} là ${code}`, () => {
      assert.equal(isWorkingDay(code, date), true);
      const others = week.map(([, c]) => c).filter((c) => c !== code).join(',');
      assert.equal(isWorkingDay(others, date), false);
    });
  }

  it('work_days null/undefined/rỗng → không ngày nào làm việc', () => {
    for (const value of [null, undefined, '']) assert.equal(isWorkingDay(value, '2026-11-09'), false);
  });

  it('không nhầm lẫn khớp một phần (T2 ≠ T20)', () => {
    assert.equal(isWorkingDay('T20', '2026-11-09'), false);
  });
});

describe('buildSlots — biên vòng lặp', () => {
  it('start == end → không có khung', () => assert.deepEqual(buildSlots('08:00', '08:00'), []));
  it('start > end → không có khung', () => assert.deepEqual(buildSlots('10:00', '08:00'), []));
  it('chênh đúng 30 phút → 1 khung', () => assert.deepEqual(buildSlots('08:00', '08:30'), ['08:00']));
  it('chênh 29 phút → 0 khung', () => assert.deepEqual(buildSlots('08:00', '08:29'), []));
  it('chênh 59 phút → 1 khung', () => assert.deepEqual(buildSlots('08:00', '08:59'), ['08:00']));
  it('bắt đầu lệch 15 phút', () => assert.deepEqual(buildSlots('08:15', '09:45'), ['08:15', '08:45', '09:15']));
  it('ca cả ngày 00:00–24:00 không hợp lệ nhưng 00:00–23:59 cho 47 khung', () => {
    assert.equal(buildSlots('00:00', '23:59').length, 47);
  });
  it('mặc định schema 08:00–17:00 → 18 khung, khung cuối 16:30', () => {
    const slots = buildSlots('08:00', '17:00');
    assert.equal(slots.length, 18);
    assert.equal(slots.at(-1), '16:30');
  });
});

describe('toMinutes / toTimeString / trimSeconds', () => {
  it('toMinutes bỏ qua phần giây', () => assert.equal(toMinutes('08:30:45'), 510));
  it('toTimeString đệm số 0 và xử lý > 24h', () => {
    assert.equal(toTimeString(5), '00:05');
    assert.equal(toTimeString(1439), '23:59');
    assert.equal(toTimeString(1500), '25:00');
  });
  it('trimSeconds', () => {
    assert.equal(trimSeconds('08:00:00'), '08:00');
    assert.equal(trimSeconds('08:00'), '08:00');
  });
});

describe('isSlotInPast — các nhánh của biểu thức ||/&&', () => {
  const now = { date: '2026-11-09', minutes: 540 }; // 09:00
  it('ngày trước hôm nay → true', () => assert.equal(isSlotInPast('2026-11-08', '23:59', now), true));
  it('ngày sau hôm nay → false (dù giờ nhỏ hơn)', () => assert.equal(isSlotInPast('2026-11-10', '00:00', now), false));
  it('hôm nay, trước giờ hiện tại → true', () => assert.equal(isSlotInPast('2026-11-09', '08:30', now), true));
  it('hôm nay, đúng giờ hiện tại (biên <=) → true', () => assert.equal(isSlotInPast('2026-11-09', '09:00', now), true));
  it('hôm nay, sau giờ hiện tại 1 phút → false', () => assert.equal(isSlotInPast('2026-11-09', '09:01', now), false));
  it('khác năm: so sánh chuỗi ISO vẫn đúng', () => {
    assert.equal(isSlotInPast('2025-12-31', '23:59', now), true);
    assert.equal(isSlotInPast('2027-01-01', '00:00', now), false);
  });
});

describe('getClinicNow — múi giờ Asia/Ho_Chi_Minh (UTC+7)', () => {
  it('nửa đêm hiển thị 00 (hourCycle h23), không phải 24', () => {
    // 17:00 UTC = 00:00 VN ngày hôm sau
    assert.deepEqual(getClinicNow(new Date('2026-11-08T17:00:00Z')), { date: '2026-11-09', minutes: 0 });
  });
  it('23:59 giờ VN vẫn thuộc ngày cũ', () => {
    assert.deepEqual(getClinicNow(new Date('2026-11-08T16:59:00Z')), { date: '2026-11-08', minutes: 1439 });
  });
  it('qua ranh giới năm', () => {
    assert.deepEqual(getClinicNow(new Date('2026-12-31T18:30:00Z')), { date: '2027-01-01', minutes: 90 });
  });
  it('không truyền tham số → dùng giờ hiện tại, định dạng hợp lệ', () => {
    const { date, minutes } = getClinicNow();
    assert.equal(isValidDate(date), true);
    assert.ok(minutes >= 0 && minutes < 1440);
  });
});

describe('TIME_PATTERN / WORK_DAYS_PATTERN', () => {
  for (const [value, ok] of [
    ['00:00', true], ['23:59', true], ['08:30:15', true], ['24:00', false], ['23:60', false],
    ['8:30', false], ['08:30:60', false], ['08-30', false], ['', false],
  ]) {
    it(`TIME_PATTERN ${JSON.stringify(value)} → ${ok}`, () => assert.equal(TIME_PATTERN.test(value), ok));
  }
  for (const [value, ok] of [
    ['T2', true], ['CN', true], ['T2,T3,CN', true], ['T1', false], ['T8', false],
    ['T2,', false], [',T2', false], ['T2;T3', false], ['t2', false], ['', false], ['T2, T3', false],
  ]) {
    it(`WORK_DAYS_PATTERN ${JSON.stringify(value)} → ${ok}`, () => assert.equal(WORK_DAYS_PATTERN.test(value), ok));
  }
});
