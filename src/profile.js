import { HttpError, isHttps, str } from './util.js';

async function mgmtToken(env) {
  if (!env.AUTH0_MGMT_CLIENT_ID || !env.AUTH0_MGMT_CLIENT_SECRET) throw new HttpError(503, 'Profile management is not configured');
  const res = await fetch(`https://${env.AUTH0_DOMAIN}/oauth/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'client_credentials', client_id: env.AUTH0_MGMT_CLIENT_ID, client_secret: env.AUTH0_MGMT_CLIENT_SECRET,
      audience: `https://${env.AUTH0_DOMAIN}/api/v2/`,
    }),
  });
  if (!res.ok) throw new HttpError(502, 'Could not authorise with the identity provider');
  return (await res.json()).access_token;
}

const mgmt = (env, token, path, init = {}) =>
  fetch(`https://${env.AUTH0_DOMAIN}/api/v2${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) } });

// Callers can only ever modify their own account (user.sub comes from the verified token).
export async function updateProfile(env, user, body) {
  const name = str(body.name, 100); const picture = str(body.pictureUrl, 500);
  if (!name) throw new HttpError(400, 'Display name is required');
  if (picture && !isHttps(picture)) throw new HttpError(400, 'Picture URL must start with https://');
  const patch = { name }; if (picture) patch.picture = picture;
  const token = await mgmtToken(env);
  const res = await mgmt(env, token, `/users/${encodeURIComponent(user.sub)}`, { method: 'PATCH', body: JSON.stringify(patch) });
  if (!res.ok) throw new HttpError(502, 'Profile could not be updated');
  return { status: 'success' };
}

export async function clearPasskeys(env, user) {
  const token = await mgmtToken(env);
  const base = `/users/${encodeURIComponent(user.sub)}/authentication-methods`;
  const list = await mgmt(env, token, base);
  if (!list.ok) throw new HttpError(502, 'Could not read passkeys');
  const data = await list.json();
  const methods = Array.isArray(data) ? data : data.authenticators || data.methods || [];
  const passkeys = methods.filter((m) => m.type === 'passkey');
  let deleted = 0;
  for (const m of passkeys) {
    const r = await mgmt(env, token, `${base}/${encodeURIComponent(m.id)}`, { method: 'DELETE' });
    if (r.ok) deleted++;
  }
  return {
    status: 'success', deletedCount: deleted,
    message: deleted ? `${deleted} passkey(s) removed.` : 'This account has no saved passkeys.',
  };
}
