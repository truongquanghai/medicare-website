// Kiểm thử hộp trắng: constants/appointment.js — phủ toàn bộ ma trận chuyển trạng thái và quyền theo vai trò.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  APPOINTMENT_STATUS as S,
  INACTIVE_STATUSES,
  ROLES,
  canRoleSetStatus,
  canTransition,
} from '../../src/constants/appointment.js';

const ALL = Object.values(S);

describe('canTransition — ma trận 5×5', () => {
  const allowed = {
    [S.PENDING]: [S.CONFIRMED, S.REJECTED, S.CANCELLED],
    [S.CONFIRMED]: [S.COMPLETED, S.CANCELLED],
    [S.COMPLETED]: [],
    [S.CANCELLED]: [],
    [S.REJECTED]: [],
  };

  for (const from of ALL) {
    for (const to of ALL) {
      const expected = allowed[from].includes(to);
      it(`${from} → ${to} = ${expected}`, () => assert.equal(canTransition(from, to), expected));
    }
  }

  it('trạng thái nguồn không tồn tại (nhánh `?? []`) → false', () => {
    assert.equal(canTransition('Không tồn tại', S.CONFIRMED), false);
    assert.equal(canTransition(undefined, S.CONFIRMED), false);
  });
});

describe('canRoleSetStatus — ma trận 3×5', () => {
  const allowed = {
    [ROLES.PATIENT]: [S.CANCELLED],
    [ROLES.DOCTOR]: [S.CONFIRMED, S.REJECTED, S.COMPLETED],
    [ROLES.ADMIN]: [S.CONFIRMED, S.COMPLETED, S.CANCELLED, S.REJECTED],
  };

  for (const role of Object.values(ROLES)) {
    for (const status of ALL) {
      const expected = allowed[role].includes(status);
      it(`${role} đặt "${status}" = ${expected}`, () => assert.equal(canRoleSetStatus(role, status), expected));
    }
  }

  it('vai trò lạ (nhánh `?? []`) không được đặt trạng thái nào', () => {
    for (const status of ALL) assert.equal(canRoleSetStatus('hacker', status), false);
    assert.equal(canRoleSetStatus(undefined, S.CANCELLED), false);
  });
});

describe('INACTIVE_STATUSES', () => {
  it('chỉ gồm Đã hủy và Bị từ chối (khớp cột sinh active_slot trong schema.sql)', () => {
    assert.deepEqual([...INACTIVE_STATUSES].sort(), [S.CANCELLED, S.REJECTED].sort());
  });

  it('các hằng số bị đóng băng, không sửa được', () => {
    assert.throws(() => {
      'use strict';
      S.PENDING = 'x';
    }, TypeError);
  });
});
