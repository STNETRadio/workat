import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createSign } from 'node:crypto';
import worker from '../src/index.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

function token(claims, { alg = 'RS256', kid = 'k1', key = privateKey } = {}) {
  const head = b64({ alg, kid, typ: 'JWT' });
  const body = b64({ iss: 'https://auth.test/', aud: 'client123', exp: Math.floor(Date.now() / 1000) + 600, email_verified: true, ...claims });
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(key).toString('base64url');
  return `${head}.${body}.${sig}`;
}

const roleRows = { 'editor@stnetradio.com': ['blog'] };
const env = {
  API_HOST: 'api.test',
  AUTH0_DOMAIN: 'auth.test', AUTH0_CLIENT_ID: 'client123', SUPER_ADMIN_EMAIL: 'admin@stnetradio.com', ALLOWED_ORIGINS: 'https://stnetradio.com',
  DB: { prepare(sql) {
    const mk = (a) => ({
      first: async () => (/FROM roles/.test(sql) && roleRows[a[0]] ? { roles: JSON.stringify(roleRows[a[0]]) } : null),
      all: async () => ({ results: [] }), run: async () => ({ meta: { changes: 1, last_row_id: 1 } }),
    });
    return { ...mk([]), bind: (...a) => mk(a) };
  } },
};
globalThis.fetch = async (u) => {
  if (String(u).endsWith('/.well-known/jwks.json')) return new Response(JSON.stringify({ keys: [jwk] }));
  throw new Error('unexpected fetch ' + u);
};
const call = (path, tok, init = {}) => worker.fetch(new Request('https://workat.test' + path, { ...init, headers: { ...(tok ? { Authorization: 'Bearer ' + tok } : {}), ...(init.headers || {}) } }), env);

test('rejects missing / forged / wrong-audience / expired tokens', async () => {
  assert.equal((await call('/api/me')).status, 401);
  const { privateKey: other } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  assert.equal((await call('/api/me', token({ email: 'admin@stnetradio.com' }, { key: other }))).status, 401);
  assert.equal((await call('/api/me', token({ email: 'admin@stnetradio.com', aud: 'other' }))).status, 401);
  assert.equal((await call('/api/me', token({ email: 'admin@stnetradio.com', exp: 1 }))).status, 401);
  assert.equal((await call('/api/me', token({ email: 'admin@stnetradio.com' }, { alg: 'none' }))).status, 401);
});

test('admin@stnetradio.com has every role and can manage roles', async () => {
  const t = token({ email: 'Admin@STNETRadio.com', name: 'Admin' });
  const me = await (await call('/api/me', t)).json();
  assert.deepEqual(me.roles.sort(), ['blog', 'hr', 'support', 'web']);
  assert.equal(me.isSuper, true);
  assert.equal((await call('/api/admin/roles', t)).status, 200);
});

test('other staff cannot manage roles and are limited to their own roles', async () => {
  const t = token({ email: 'editor@stnetradio.com' });
  assert.equal((await call('/api/admin/roles', t)).status, 403);
  assert.equal((await call('/api/admin/roles', t, { method: 'PUT', body: JSON.stringify({ email: 'editor@stnetradio.com', roles: ['hr'] }) })).status, 403);
  assert.equal((await call('/api/admin/blog', t)).status, 200);          // has blog
  assert.equal((await call('/api/admin/notices', t)).status, 403);       // no web/support
  assert.equal((await call('/api/admin/interviews', t)).status, 403);    // no hr
  assert.equal((await call('/api/email/send', t, { method: 'POST', body: '{}' })).status, 403);
});

test('a signed-in user without any role gets nothing', async () => {
  const t = token({ email: 'nobody@stnetradio.com' });
  assert.deepEqual((await (await call('/api/me', t)).json()).roles, []);
  assert.equal((await call('/api/admin/blog', t)).status, 403);
});

test('unverified email is refused', async () => {
  assert.equal((await call('/api/me', token({ email: 'admin@stnetradio.com', email_verified: false }))).status, 403);
});

test('api host serves the API only, never the portal pages', async () => {
  const r = await worker.fetch(new Request('https://api.test/dashboard/'), { ...env, ASSETS: { fetch: async () => new Response('page') } });
  assert.equal(r.status, 404);
});
