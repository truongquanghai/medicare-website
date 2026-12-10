// Kiểm thử hộp trắng: shared/utils/format.js, text.js, errors.js
import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import { formatCurrency, formatDate, formatMonth, formatTime, formatWorkDays, todayIso } from '../src/shared/utils/format.js';
import { normalizeText } from '../src/shared/utils/text.js';
import { getErrorMessage } from '../src/shared/utils/errors.js';

afterEach(() => mock.timers.reset());
const flat = (s) => s.replace(/\s/g, ' '); // Intl dùng khoảng trắng không ngắt (U+00A0)

describe('formatCurrency', () => {
  it('định dạng VND, không có phần lẻ', () => {
    assert.equal(flat(formatCurrency(300000)), '300.000 ₫');
    assert.equal(flat(formatCurrency('300000.00')), '300.000 ₫');
    assert.equal(flat(formatCurrency(1500000.6)), '1.500.001 ₫');
  });
  it('giá trị không phải số / null / undefined / rỗng (nhánh `|| 0`) → 0 ₫', () => {
    for (const v of ['abc', null, undefined, '', NaN]) assert.equal(flat(formatCurrency(v)), '0 ₫');
  });
  it('số âm', () => assert.match(flat(formatCurrency(-5000)), /^-5\.000 ₫$/));
});

describe('formatDate / formatTime / formatMonth', () => {
  it('formatDate: ISO → dd/mm/yyyy', () => assert.equal(formatDate('2026-11-09'), '09/11/2026'));
  it('formatDate: ngày đầu/cuối năm không bị lệch múi giờ', () => {
    assert.equal(formatDate('2026-01-01'), '01/01/2026');
    assert.equal(formatDate('2026-12-31'), '31/12/2026');
  });
  it('formatDate: rỗng/null/undefined → chuỗi rỗng', () => {
    for (const v of ['', null, undefined]) assert.equal(formatDate(v), '');
  });
  it('formatTime', () => {
    assert.equal(formatTime('09:30:00'), '09:30');
    assert.equal(formatTime('09:30'), '09:30');
    assert.equal(formatTime(''), '');
    assert.equal(formatTime(null), '');
  });
  it('formatMonth đảo YYYY-MM → MM/YYYY', () => assert.equal(formatMonth('2026-11'), '11/2026'));
});

describe('formatWorkDays — gom nhóm ngày liên tiếp', () => {
  const cases = [
    ['T2,T3,T4,T5,T6', 'Thứ 2 - Thứ 6', '≥3 ngày liên tiếp dùng gạch nối'],
    ['T2,T3,T4,T5,T6,T7,CN', 'Thứ 2 - Chủ nhật', 'cả tuần'],
    ['T2,T3', 'Thứ 2, Thứ 3', 'đúng 2 ngày liên tiếp dùng dấu phẩy'],
    ['T7,CN', 'Thứ 7, Chủ nhật', '2 ngày cuối tuần'],
    ['CN', 'Chủ nhật', '1 ngày'],
    ['T4', 'Thứ 4', '1 ngày'],
    ['T2,T4,T6', 'Thứ 2, Thứ 4, Thứ 6', 'các ngày rời nhau'],
    ['T2,T3,T5', 'Thứ 2, Thứ 3, Thứ 5', 'nhóm 2 + ngày lẻ'],
    ['T2,T3,T4,T6,T7', 'Thứ 2 - Thứ 4, Thứ 6, Thứ 7', 'hai nhóm'],
    ['T6,T2,T4', 'Thứ 2, Thứ 4, Thứ 6', 'không phụ thuộc thứ tự đầu vào'],
    ['T2,T2,T3', 'Thứ 2, Thứ 3', 'trùng lặp'],
    ['', 'Liên hệ', 'rỗng'],
    [null, 'Liên hệ', 'null'],
    [undefined, 'Liên hệ', 'undefined'],
    ['XX,YY', 'Liên hệ', 'mã không hợp lệ'],
  ];
  for (const [input, expected, note] of cases) {
    it(`${JSON.stringify(input)} → "${expected}" (${note})`, () => assert.equal(formatWorkDays(input), expected));
  }
});

describe('todayIso — theo giờ máy người dùng', () => {
  it('đệm số 0 cho tháng/ngày một chữ số', () => {
    mock.timers.enable({ apis: ['Date'], now: new Date(2026, 0, 5, 23, 30) });
    assert.equal(todayIso(), '2026-01-05');
  });
  it('tháng/ngày hai chữ số', () => {
    mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 31, 0, 5) });
    assert.equal(todayIso(), '2026-12-31');
  });
});

describe('normalizeText — so khớp không dấu, không phân biệt hoa thường', () => {
  const cases = [['Bảo', 'bao'], ['NGUYỄN Văn Đặng', 'nguyen van dang'], ['đ', 'd'], ['Đ', 'd'], ['abc 123', 'abc 123'], ['', ''], [null, ''], [undefined, ''], [123, '123']];
  for (const [input, expected] of cases) it(`${JSON.stringify(input)} → "${expected}"`, () => assert.equal(normalizeText(input), expected));
  it('dạng NFC và NFD của cùng một chữ cho kết quả như nhau', () => {
    assert.equal(normalizeText('Việt'), normalizeText('Việt'.normalize('NFD')));
  });
});

describe('getErrorMessage — thứ tự ưu tiên các nhánh', () => {
  it('ưu tiên thông báo từ API', () => {
    assert.equal(getErrorMessage({ response: { data: { message: 'Email đã được sử dụng.' } }, code: 'ERR_NETWORK' }, 'mặc định'), 'Email đã được sử dụng.');
  });
  it('ERR_NETWORK và ECONNABORTED → thông báo mất kết nối', () => {
    for (const code of ['ERR_NETWORK', 'ECONNABORTED']) assert.match(getErrorMessage({ code }, 'x'), /Không kết nối được/);
  });
  it('lỗi khác → fallback', () => assert.equal(getErrorMessage({ code: 'OTHER' }, 'mặc định'), 'mặc định'));
  it('API trả message rỗng → rơi xuống nhánh tiếp theo', () => {
    assert.equal(getErrorMessage({ response: { data: { message: '' } } }, 'mặc định'), 'mặc định');
  });
  it('error null/undefined (optional chaining) không ném lỗi', () => {
    assert.equal(getErrorMessage(null, 'f'), 'f');
    assert.equal(getErrorMessage(undefined, 'f'), 'f');
  });
});
