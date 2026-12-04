import { HttpError, json, readJson, corsHeaders, geoCountry, str, isEmail } from './util.js';
import { getUser, requireRole, requireSuper, ROLES, ROLE_LABELS } from './auth.js';
import { handleSend } from './mail.js';
import * as iv from './interview.js';
import * as content from './content.js';
import { updateProfile, clearPasskeys } from './profile.js';

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const cors = corsHeaders(req, env);
    try {
      if (req.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' } });
      }
      // api.stnetradio.com serves the API only; the staff portal pages live on workat.stnetradio.com.
      if (env.API_HOST && url.hostname === env.API_HOST && !url.pathname.startsWith('/api/')) {
        return json({ status: 'error', message: 'Not found' }, 404);
      }
      if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
      const res = await route(req, env, url);
      // CORS only for the public, unauthenticated endpoints the main website needs.
      if (url.pathname.startsWith('/api/public/')) for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
      return res;
    } catch (e) {
      if (e instanceof HttpError) return json({ status: 'error', success: false, valid: false, message: e.message }, e.status, url.pathname.startsWith('/api/public/') ? cors : {});
      console.error('unhandled', e);
      return json({ status: 'error', success: false, message: 'Something went wrong' }, 500);
    }
  },
};

const idOf = (v) => { const n = parseInt(v, 10); if (!Number.isInteger(n) || n < 1) throw new HttpError(400, 'Invalid id'); return n; };

async function route(req, env, url) {
  const p = url.pathname.replace(/\/+$/, '');
  const m = req.method;
  let r;

  // ---------------- Public ----------------
  if (p === '/api/public/site-config' && m === 'GET') {
    return json(await content.publicSiteConfig(env), 200, { 'cache-control': 'public, max-age=60' });
  }
  // Visitor's country (server-side IP geolocation) so the website can suggest a language. Never cached.
  if (p === '/api/public/geo' && m === 'GET') {
    return json({ country: geoCountry(req) }, 200, { 'cache-control': 'private, no-store' });
  }
  if (p === '/api/public/blog' && m === 'GET') {
    return json(await content.publicBlogList(env, url.searchParams.get('lang')), 200, { 'cache-control': 'public, max-age=60' });
  }
  if ((r = /^\/api\/public\/blog\/([a-z0-9-]{1,80})$/.exec(p)) && m === 'GET') {
    return json(await content.publicBlogPost(env, r[1], url.searchParams.get('lang')), 200, { 'cache-control': 'public, max-age=60' });
  }
  if (p === '/api/public/podcaster/submit' && m === 'POST') return json(await podcasterSubmit(req, env));

  // Interview booking (candidate-facing, protected by an unguessable invite code)
  if (p === '/api/interview') {
    if (m === 'GET') {
      if (url.searchParams.get('action') === 'get_slots') return json(await iv.getSlots(env, str(url.searchParams.get('date'), 10)));
      return json(await iv.lookupCode(env, url.searchParams.get('code')));
    }
    if (m === 'POST') return json(await iv.book(env, await readJson(req)));
  }

  // ---------------- Authenticated ----------------
  if (!p.startsWith('/api/')) throw new HttpError(404, 'Not found');
  const user = await getUser(req, env);

  if (p === '/api/me' && m === 'GET') {
    return json({ email: user.email, name: user.name, roles: user.roles, isSuper: user.isSuper, roleLabels: ROLE_LABELS });
  }
  if (p === '/api/profile' && m === 'POST') return json(await updateProfile(env, user, await readJson(req)));
  if (p === '/api/profile/passkeys/clear' && m === 'POST') return json(await clearPasskeys(env, user));

  if (p === '/api/email/send' && m === 'POST') { requireRole(user, 'hr'); return json(await handleSend(await readJson(req), env, user)); }

  // ----- roles (administrator only) -----
  if (p === '/api/admin/roles') {
    requireSuper(user);
    if (m === 'GET') {
      const { results } = await env.DB.prepare('SELECT email, roles, updated_by, updated_at FROM roles ORDER BY email').all();
      return json({ available: ROLES, labels: ROLE_LABELS, superAdmin: env.SUPER_ADMIN_EMAIL, users: results.map((u) => ({ ...u, roles: JSON.parse(u.roles) })) });
    }
    if (m === 'PUT') {
      const b = await readJson(req); const email = str(b.email, 200).toLowerCase();
      if (!isEmail(email)) throw new HttpError(400, 'A valid email is required');
      if (email === String(env.SUPER_ADMIN_EMAIL).toLowerCase()) throw new HttpError(400, 'The administrator always has every role');
      const roles = [...new Set((Array.isArray(b.roles) ? b.roles : []).filter((x) => ROLES.includes(x)))];
      if (!roles.length) await env.DB.prepare('DELETE FROM roles WHERE email = ?').bind(email).run();
      else await env.DB.prepare(`INSERT INTO roles (email, roles, updated_by, updated_at) VALUES (?1, ?2, ?3, datetime('now'))
        ON CONFLICT(email) DO UPDATE SET roles = ?2, updated_by = ?3, updated_at = datetime('now')`).bind(email, JSON.stringify(roles), user.email).run();
      return json({ status: 'success' });
    }
  }

  // ----- notices (website + support control) -----
  if (p === '/api/admin/notices') {
    requireRole(user, 'web', 'support');
    if (m === 'GET') return json(await content.adminNoticeList(env));
    if (m === 'POST') {
      const b = await readJson(req); const n = content.cleanNotice(b);
      requireRole(user, ...content.NOTICE_SCOPE_ROLES[n.scope]);
      return json(await content.adminNoticeSave(env, user, b));
    }
  }
  if ((r = /^\/api\/admin\/notices\/(\d+)$/.exec(p))) {
    const id = idOf(r[1]);
    const cur = await env.DB.prepare('SELECT scope FROM notices WHERE id = ?').bind(id).first();
    if (!cur) throw new HttpError(404, 'Not found');
    requireRole(user, ...content.NOTICE_SCOPE_ROLES[cur.scope]);
    if (m === 'PUT') {
      const b = await readJson(req); requireRole(user, ...content.NOTICE_SCOPE_ROLES[content.cleanNotice(b).scope]);
      return json(await content.adminNoticeSave(env, user, b, id));
    }
    if (m === 'DELETE') { await content.adminNoticeDelete(env, id); return json({ status: 'success' }); }
  }

  // ----- blog -----
  if (p === '/api/admin/blog') {
    requireRole(user, 'blog');
    if (m === 'GET') return json(await content.adminBlogList(env));
    if (m === 'POST') return json(await content.adminBlogSave(env, user, await readJson(req, 400_000)));
  }
  if ((r = /^\/api\/admin\/blog\/(\d+)$/.exec(p))) {
    requireRole(user, 'blog'); const id = idOf(r[1]);
    if (m === 'GET') return json(await content.adminBlogGet(env, id));
    if (m === 'PUT') return json(await content.adminBlogSave(env, user, await readJson(req, 400_000), id));
    if (m === 'DELETE') { await content.adminBlogDelete(env, id); return json({ status: 'success' }); }
  }

  // ----- interviews (hr) -----
  if (p === '/api/admin/interviews') {
    requireRole(user, 'hr');
    if (m === 'GET') {
      const { results } = await env.DB.prepare('SELECT code, name, email, created_by, created_at, booked_date, booked_time FROM interview_invites ORDER BY created_at DESC LIMIT 300').all();
      return json({ invites: results, baseUrl: `${env.PUBLIC_BASE_URL}/interview/?code=`, config: await iv.getConfig(env) });
    }
    if (m === 'POST') return json(await iv.createInvite(env, user, await readJson(req)));
  }
  if (p === '/api/admin/interviews/config' && m === 'PUT') { requireRole(user, 'hr'); return json({ config: await iv.saveConfig(env, await readJson(req)) }); }
  if ((r = /^\/api\/admin\/interviews\/([A-Z0-9]{6,20})$/.exec(p)) && m === 'DELETE') {
    requireRole(user, 'hr'); await env.DB.prepare('DELETE FROM interview_invites WHERE code = ?').bind(r[1]).run(); return json({ status: 'success' });
  }

  // ----- podcaster applications (hr) -----
  if (p === '/api/admin/podcaster' && m === 'GET') {
    requireRole(user, 'hr', 'web');
    const { results } = await env.DB.prepare('SELECT id, name, email, data, created_at FROM podcaster_submissions ORDER BY created_at DESC LIMIT 200').all();
    return json({ submissions: results.map((s) => ({ ...s, data: JSON.parse(s.data) })) });
  }

  throw new HttpError(404, 'Not found');
}

async function podcasterSubmit(req, env) {
  const ct = req.headers.get('content-type') || '';
  if (!/multipart\/form-data|application\/x-www-form-urlencoded/.test(ct)) throw new HttpError(400, 'Unsupported form encoding');
  const form = await req.formData();
  const data = {}; let total = 0;
  for (const [k, v] of form.entries()) {
    if (typeof v !== 'string' || k.length > 40) continue;
    const val = v.slice(0, 3000); total += val.length; if (total > 30000) throw new HttpError(413, 'Submission too large');
    data[k] = val.trim();
  }
  if (!data.name || !isEmail(data.email || '')) return json({ status: 'error', message: 'Name and a valid email are required.' }, 400);
  const id = 'PC-' + crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  await env.DB.prepare('INSERT INTO podcaster_submissions (id, name, email, data) VALUES (?,?,?,?)').bind(id, data.name.slice(0, 120), data.email.slice(0, 200), JSON.stringify(data)).run();
  return { status: 'success', submissionId: id, url: '' };
}
