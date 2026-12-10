// Kiểm thử hộp trắng: shared/constants/* và đối chiếu quy tắc với backend (frontend "phản chiếu" backend).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getStatusActions, ROLES, STATUS, STATUS_TONE, ROLE_LABELS, PAYMENT_METHODS } from '../src/shared/constants/appointment.js';
import { ROUTES, bookingPath, doctorPath, getHomePathForRole, sectionPath } from '../src/shared/constants/routes.js';
import * as backend from '../../backend/src/constants/appointment.js';

describe('getStatusActions', () => {
  it('bệnh nhân chỉ thấy "Hủy lịch" ở trạng thái chờ/đã xác nhận', () => {
    assert.deepEqual(getStatusActions(ROLES.PATIENT, STATUS.PENDING).map((a) => a.status), [STATUS.CANCELLED]);
    assert.deepEqual(getStatusActions(ROLES.PATIENT, STATUS.CONFIRMED).map((a) => a.status), [STATUS.CANCELLED]);
  });
  it('trạng thái kết thúc → không có hành động nào, với mọi vai trò', () => {
    for (const role of Object.values(ROLES)) {
      for (const status of [STATUS.COMPLETED, STATUS.CANCELLED, STATUS.REJECTED]) assert.deepEqual(getStatusActions(role, status), []);
    }
  });
  it('vai trò hoặc trạng thái lạ → mảng rỗng (nhánh `?.` và `?? []`)', () => {
    assert.deepEqual(getStatusActions('hacker', STATUS.PENDING), []);
    assert.deepEqual(getStatusActions(undefined, STATUS.PENDING), []);
    assert.deepEqual(getStatusActions(ROLES.ADMIN, 'Bay màu'), []);
  });
  it('hành động nguy hiểm (từ chối, hủy) có yêu cầu xác nhận; hành động tích cực thì không', () => {
    const byStatus = (role, st) => Object.fromEntries(getStatusActions(role, st).map((a) => [a.status, a]));
    const pending = byStatus(ROLES.ADMIN, STATUS.PENDING);
    assert.ok(pending[STATUS.REJECTED].confirmMessage);
    assert.ok(pending[STATUS.CANCELLED].confirmMessage);
    assert.equal(pending[STATUS.CONFIRMED].confirmMessage, undefined);
  });
});

describe('đồng bộ frontend ↔ backend', () => {
  it('hằng số trạng thái, vai trò, phương thức thanh toán khớp nhau', () => {
    assert.deepEqual(STATUS, { ...backend.APPOINTMENT_STATUS });
    assert.deepEqual(ROLES, { ...backend.ROLES });
    assert.deepEqual(PAYMENT_METHODS, { ...backend.PAYMENT_METHODS });
  });

  it('mọi nút hành động frontend hiển thị đều được backend chấp nhận (không có nút "chết" trả 403/409)', () => {
    for (const role of Object.values(ROLES)) {
      for (const from of Object.values(STATUS)) {
        for (const action of getStatusActions(role, from)) {
          assert.equal(backend.canRoleSetStatus(role, action.status), true, `${role} đặt "${action.status}"`);
          assert.equal(backend.canTransition(from, action.status), true, `${from} → ${action.status}`);
        }
      }
    }
  });

  it('ngược lại: mọi thao tác backend cho phép đều có nút trên giao diện (không thiếu chức năng)', () => {
    for (const role of Object.values(ROLES)) {
      for (const from of Object.values(STATUS)) {
        const shown = new Set(getStatusActions(role, from).map((a) => a.status));
        for (const to of Object.values(STATUS)) {
          if (backend.canRoleSetStatus(role, to) && backend.canTransition(from, to)) {
            assert.ok(shown.has(to), `${role}: thiếu nút ${from} → ${to}`);
          }
        }
      }
    }
  });

  it('mọi trạng thái đều có màu huy hiệu; mọi vai trò đều có nhãn', () => {
    for (const status of Object.values(STATUS)) assert.ok(STATUS_TONE[status], status);
    for (const role of Object.values(ROLES)) assert.ok(ROLE_LABELS[role], role);
  });
});

describe('routes', () => {
  it('trang mặc định theo vai trò; vai trò lạ → trang chủ', () => {
    assert.equal(getHomePathForRole(ROLES.ADMIN), ROUTES.admin);
    assert.equal(getHomePathForRole(ROLES.DOCTOR), ROUTES.doctorDashboard);
    assert.equal(getHomePathForRole(ROLES.PATIENT), ROUTES.account);
    assert.equal(getHomePathForRole('khach'), ROUTES.home);
    assert.equal(getHomePathForRole(undefined), ROUTES.home);
  });
  it('hàm dựng đường dẫn khớp mẫu route', () => {
    assert.equal(doctorPath(7), ROUTES.doctorDetail.replace(':id', 7));
    assert.equal(bookingPath(7), ROUTES.booking.replace(':id', 7));
    assert.equal(sectionPath('co-so'), '/#co-so');
  });
});
