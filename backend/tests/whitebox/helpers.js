// Tiện ích dùng chung cho bộ kiểm thử hộp trắng: giả lập MySQL pool và khởi động app Express trên cổng ngẫu nhiên.
import { mock } from 'node:test';
import { once } from 'node:events';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'whitebox_test_secret_0123456789abcdef0123456789';

const { app } = await import('../../src/app.js');
const { pool } = await import('../../src/config/db.js');
const { signToken } = await import('../../src/middleware/auth.js');

export { app, pool, signToken };

/** Người dùng giả lập mà middleware authenticate sẽ "tìm thấy" trong DB. */
export const USERS = Object.freeze({
  1: { id: 1, role: 'admin' },
  2: { id: 2, role: 'doctor' },
  3: { id: 3, role: 'patient' },
  4: { id: 4, role: 'patient' },
  5: { id: 5, role: 'doctor' },
});

export const tokenOf = (id) => signToken({ id });

/** Route SQL cho authenticate: tra vai trò theo id trong USERS. */
export const authRoute = [/^SELECT id, role FROM users WHERE id = \?$/, ([id]) => (USERS[id] ? [USERS[id]] : [])];

/**
 * Thay pool.query bằng bản giả. `routes` là mảng [regex, kết quả | hàm(params, sql)].
 * Trả về mảng `calls` ghi lại mọi truy vấn (sql đã gộp khoảng trắng + params).
 */
export function useDb(routes = []) {
  const calls = [];
  mock.method(pool, 'query', async (sql, params = []) => {
    const text = sql.replace(/\s+/g, ' ').trim();
    calls.push({ sql: text, params });
    for (const [pattern, handler] of [authRoute, ...routes]) {
      if (pattern.test(text)) {
        const out = typeof handler === 'function' ? await handler(params, text) : handler;
        return [out, []];
      }
    }
    throw new Error(`Chưa giả lập truy vấn: ${text}`);
  });
  return calls;
}

export const dbError = (code) => Object.assign(new Error(code), { code });

export async function startServer() {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;

  const call = async (method, path, { token, body, headers } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(body !== undefined && { 'content-type': 'application/json' }),
        ...(token && { authorization: `Bearer ${token}` }),
        ...headers,
      },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    let json = null;
    try {
      json = await res.json();
    } catch {
      /* phản hồi không phải JSON */
    }
    return { status: res.status, body: json, headers: res.headers };
  };

  const close = () =>
    new Promise((resolve) => {
      server.closeAllConnections?.();
      server.close(resolve);
    });

  return { base, call, close };
}
