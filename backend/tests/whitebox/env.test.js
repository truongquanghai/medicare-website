// Kiểm thử hộp trắng: config/env.js — mỗi cấu hình môi trường chạy trong một tiến trình con riêng,
// vì module chạy (và có thể ném lỗi) ngay khi được import.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const ENV_MODULE = new URL('../../src/config/env.js', import.meta.url).href;
const CWD = fileURLToPath(new URL('../..', import.meta.url));
const GOOD_SECRET = 'a'.repeat(48);
const CONFIG_KEYS = ['JWT_SECRET', 'NODE_ENV', 'PORT', 'CLIENT_URL', 'DB_HOST', 'DB_PORT', 'DB_USER', 'DB_PASSWORD', 'DB_NAME'];

const loadEnv = (vars) => {
  const base = { ...process.env };
  for (const key of CONFIG_KEYS) delete base[key];

  const result = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', `import { env } from ${JSON.stringify(ENV_MODULE)}; console.log(JSON.stringify(env));`],
    // DOTENV_CONFIG_PATH trỏ tới file không tồn tại để file .env thật của dự án không chen vào kết quả.
    { cwd: CWD, env: { ...base, DOTENV_CONFIG_PATH: '/khong/ton/tai/.env', ...vars }, encoding: 'utf8' },
  );
  return { ok: result.status === 0, env: result.status === 0 ? JSON.parse(result.stdout) : null, stderr: result.stderr };
};

describe('config/env.js', () => {
  it('thiếu JWT_SECRET → ném lỗi khi khởi động', () => {
    const r = loadEnv({});
    assert.equal(r.ok, false);
    assert.match(r.stderr, /Thiếu biến môi trường JWT_SECRET/);
  });

  it('JWT_SECRET rỗng cũng bị coi là thiếu', () => {
    const r = loadEnv({ JWT_SECRET: '' });
    assert.equal(r.ok, false);
    assert.match(r.stderr, /Thiếu biến môi trường JWT_SECRET/);
  });

  it('production + secret mẫu → từ chối', () => {
    const r = loadEnv({ NODE_ENV: 'production', JWT_SECRET: 'replace_this_with_a_long_random_secret' });
    assert.equal(r.ok, false);
    assert.match(r.stderr, /tối thiểu 32 ký tự/);
  });

  it('production + secret 31 ký tự (biên) → từ chối', () => {
    const r = loadEnv({ NODE_ENV: 'production', JWT_SECRET: 'a'.repeat(31) });
    assert.equal(r.ok, false);
    assert.match(r.stderr, /tối thiểu 32 ký tự/);
  });

  it('production + secret đúng 32 ký tự (biên) → chấp nhận, isProduction = true', () => {
    const r = loadEnv({ NODE_ENV: 'production', JWT_SECRET: 'a'.repeat(32) });
    assert.equal(r.ok, true);
    assert.equal(r.env.isProduction, true);
  });

  it('môi trường dev: secret ngắn / secret mẫu vẫn được phép', () => {
    for (const secret of ['abc', 'replace_this_with_a_long_random_secret']) {
      const r = loadEnv({ JWT_SECRET: secret });
      assert.equal(r.ok, true);
      assert.equal(r.env.isProduction, false);
    }
  });

  it('giá trị mặc định khi không cấu hình', () => {
    const { env } = loadEnv({ JWT_SECRET: GOOD_SECRET });
    assert.equal(env.port, 4000);
    assert.equal(env.clientUrl, 'http://localhost:5173');
    assert.deepEqual(env.db, { host: 'localhost', port: 3306, user: 'root', password: '', database: 'medicare' });
  });

  it('đọc cấu hình từ biến môi trường; PORT/DB_PORT được ép sang số', () => {
    const { env } = loadEnv({
      JWT_SECRET: GOOD_SECRET, PORT: '5050', CLIENT_URL: 'https://app.example',
      DB_HOST: 'db', DB_PORT: '3307', DB_USER: 'u', DB_PASSWORD: 'p', DB_NAME: 'n',
    });
    assert.equal(env.port, 5050);
    assert.equal(env.clientUrl, 'https://app.example');
    assert.deepEqual(env.db, { host: 'db', port: 3307, user: 'u', password: 'p', database: 'n' });
  });

  it('PORT không phải số → quay về 4000 (Number("abc") = NaN là falsy)', () => {
    assert.equal(loadEnv({ JWT_SECRET: GOOD_SECRET, PORT: 'abc' }).env.port, 4000);
  });
});