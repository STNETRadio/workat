import { HttpError } from './util.js';

// Roles the super admin can hand out.
export const ROLES = ['web', 'support', 'blog', 'hr'];
export const ROLE_LABELS = {
  web: 'Main website control',
  support: 'Support (Help Center) control',
  blog: 'Blog editor',
  hr: 'HR: email dispatch & interviews',
};

let jwksCache = { at: 0, keys: null };

async function getJwks(env) {
  if (jwksCache.keys && Date.now() - jwksCache.at < 3600_000) return jwksCache.keys;
  const res = await fetch(`https://${env.AUTH0_DOMAIN}/.well-known/jwks.json`);
  if (!res.ok) throw new HttpError(502, 'Unable to reach identity provider');
  jwksCache = { at: Date.now(), keys: (await res.json()).keys };
  return jwksCache.keys;
}

const b64urlToBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), (c) => c.charCodeAt(0));
const b64urlJson = (s) => JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));

/** Verify an Auth0 ID token (RS256). Returns its claims. */
export async function verifyIdToken(token, env) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new HttpError(401, 'Invalid token');
  let header, claims;
  try { header = b64urlJson(parts[0]); claims = b64urlJson(parts[1]); } catch { throw new HttpError(401, 'Invalid token'); }
  if (header.alg !== 'RS256') throw new HttpError(401, 'Invalid token');

  let keys = await getJwks(env);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) { jwksCache = { at: 0, keys: null }; keys = await getJwks(env); jwk = keys.find((k) => k.kid === header.kid); }
  if (!jwk) throw new HttpError(401, 'Invalid token');

  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!ok) throw new HttpError(401, 'Invalid token');

  const now = Math.floor(Date.now() / 1000);
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== `https://${env.AUTH0_DOMAIN}/` || !aud.includes(env.AUTH0_CLIENT_ID)) throw new HttpError(401, 'Invalid token');
  if (!claims.exp || claims.exp < now - 30) throw new HttpError(401, 'Session expired');
  return claims;
}

/** Resolve the caller: { email, name, sub, roles[], isSuper }. */
export async function getUser(req, env) {
  const m = /^Bearer (.+)$/.exec(req.headers.get('Authorization') || '');
  if (!m) throw new HttpError(401, 'Sign in required');
  const claims = await verifyIdToken(m[1], env);
  const email = String(claims.email || '').toLowerCase();
  if (!email || claims.email_verified === false) throw new HttpError(403, 'A verified email is required');

  const isSuper = email === String(env.SUPER_ADMIN_EMAIL || 'admin@stnetradio.com').toLowerCase();
  let roles = [];
  if (isSuper) roles = [...ROLES];
  else {
    const row = await env.DB.prepare('SELECT roles FROM roles WHERE email = ?').bind(email).first();
    if (row) { try { roles = JSON.parse(row.roles).filter((r) => ROLES.includes(r)); } catch { roles = []; } }
  }
  return { email, name: claims.name || email, sub: claims.sub, roles, isSuper };
}

export function requireRole(user, ...needed) {
  if (user.isSuper) return;
  if (!needed.some((r) => user.roles.includes(r))) throw new HttpError(403, 'You do not have permission to do this');
}

export function requireSuper(user) {
  if (!user.isSuper) throw new HttpError(403, 'Only the administrator can manage roles');
}
