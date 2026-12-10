// Kiểm thử hộp trắng: shared/auth/session.js — bao gồm trường hợp localStorage bị chặn.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { clearSession, getStoredUser, getToken, saveSession, saveUser } from '../src/shared/auth/session.js';

const memoryStorage = () => {
  const map = new Map();
  return { map, getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
};
const blockedStorage = () => {
  const boom = () => { throw new DOMException('Truy cập bị chặn', 'SecurityError'); };
  return { getItem: boom, setItem: boom, removeItem: boom };
};

let original;
beforeEach(() => { original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage'); });
afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'localStorage', original);
  else delete globalThis.localStorage;
});
const use = (storage) => Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });

const USER = { id: 3, full_name: 'BN', role: 'patient' };

describe('session (localStorage khả dụng)', () => {
  it('chưa đăng nhập → token null, user null', () => {
    use(memoryStorage());
    assert.equal(getToken(), null);
    assert.equal(getStoredUser(), null);
  });

  it('saveSession lưu token + user; đọc lại đúng', () => {
    const s = memoryStorage();
    use(s);
    saveSession({ token: 'abc', user: USER });
    assert.equal(getToken(), 'abc');
    assert.deepEqual(getStoredUser(), USER);
    assert.deepEqual([...s.map.keys()].sort(), ['medicare_token', 'medicare_user']);
  });

  it('có user nhưng không có token → coi như chưa đăng nhập', () => {
    use(memoryStorage());
    saveUser(USER);
    assert.equal(getStoredUser(), null);
  });

  it('JSON user bị hỏng → null, không ném lỗi', () => {
    const s = memoryStorage();
    use(s);
    s.map.set('medicare_token', 'abc');
    s.map.set('medicare_user', '{không-phải-json');
    assert.equal(getStoredUser(), null);
  });

  it('có token nhưng thiếu user → JSON.parse(null) = null', () => {
    const s = memoryStorage();
    use(s);
    s.map.set('medicare_token', 'abc');
    assert.equal(getStoredUser(), null);
  });

  it('saveUser cập nhật riêng user, giữ nguyên token', () => {
    use(memoryStorage());
    saveSession({ token: 'abc', user: USER });
    saveUser({ ...USER, full_name: 'Tên mới' });
    assert.equal(getToken(), 'abc');
    assert.equal(getStoredUser().full_name, 'Tên mới');
  });

  it('clearSession xóa cả token và user', () => {
    use(memoryStorage());
    saveSession({ token: 'abc', user: USER });
    clearSession();
    assert.equal(getToken(), null);
    assert.equal(getStoredUser(), null);
  });
});

describe('session (localStorage bị chặn: chế độ riêng tư / chính sách trình duyệt)', () => {
  it('đọc → null; ghi/xóa → im lặng, không ném lỗi', () => {
    use(blockedStorage());
    assert.equal(getToken(), null);
    assert.equal(getStoredUser(), null);
    assert.doesNotThrow(() => saveSession({ token: 'abc', user: USER }));
    assert.doesNotThrow(() => saveUser(USER));
    assert.doesNotThrow(() => clearSession());
  });
});
