import { HttpError, str, isHttps } from './util.js';
import { renderMarkdown } from './markdown.js';

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RESERVED = new Set(['index', 'post', 'index-html', 'post-html', 'new', 'feed']);
const LANGS = ['en', 'th'];
const nowIso = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

// ---------- Public ----------
export async function publicSiteConfig(env) {
  const { results } = await env.DB.prepare(
    'SELECT id, scope, level, pinned, title_en, title_th, body_en, body_th FROM notices WHERE active = 1 ORDER BY pinned DESC, id DESC LIMIT 50'
  ).all();
  return { notices: results.map((n) => ({ ...n, pinned: !!n.pinned })) };
}

export async function publicBlogList(env, lang) {
  if (!LANGS.includes(lang)) lang = 'en';
  const { results } = await env.DB.prepare(
    `SELECT slug, title, excerpt, cover_url, published_at FROM blog_posts
     WHERE lang = ? AND status = 'published' AND published_at <= ? ORDER BY published_at DESC LIMIT 100`
  ).bind(lang, nowIso()).all();
  return { posts: results };
}

export async function publicBlogPost(env, slug, lang) {
  if (!LANGS.includes(lang)) lang = 'en';
  const p = await env.DB.prepare(
    `SELECT slug, title, excerpt, cover_url, body_md, author, published_at FROM blog_posts
     WHERE slug = ? AND lang = ? AND status = 'published' AND published_at <= ?`
  ).bind(slug, lang, nowIso()).first();
  if (!p) throw new HttpError(404, 'Not found');
  const { body_md, ...rest } = p;
  return { ...rest, html: renderMarkdown(body_md) };
}

// ---------- Admin: blog ----------
function cleanPost(b) {
  const slug = str(b.slug, 80).toLowerCase(); const lang = str(b.lang, 2);
  if (!SLUG.test(slug) || RESERVED.has(slug)) throw new HttpError(400, 'Slug must be lowercase letters, numbers and hyphens (e.g. my-first-post)');
  if (!LANGS.includes(lang)) throw new HttpError(400, 'Language must be en or th');
  const title = str(b.title, 200); if (!title) throw new HttpError(400, 'Title is required');
  const cover = str(b.cover_url, 500); if (cover && !isHttps(cover)) throw new HttpError(400, 'Cover image must be an https:// URL');
  const status = b.status === 'published' ? 'published' : 'draft';
  return { slug, lang, title, excerpt: str(b.excerpt, 400), cover_url: cover, body_md: String(b.body_md ?? '').slice(0, 100_000), status };
}

export const adminBlogList = async (env) =>
  ({ posts: (await env.DB.prepare('SELECT id, slug, lang, title, status, author, published_at, updated_at FROM blog_posts ORDER BY updated_at DESC LIMIT 300').all()).results });

export async function adminBlogGet(env, id) {
  const p = await env.DB.prepare('SELECT * FROM blog_posts WHERE id = ?').bind(id).first();
  if (!p) throw new HttpError(404, 'Not found'); return p;
}

export async function adminBlogSave(env, user, body, id) {
  const p = cleanPost(body);
  let publishedAt = null;
  if (p.status === 'published') {
    // an explicit publish time (UTC "YYYY-MM-DD HH:MM") lets editors schedule posts
    const given = str(body.published_at, 19);
    publishedAt = /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d(:\d\d)?$/.test(given) ? given.replace('T', ' ').padEnd(19, ':00').slice(0, 19) : null;
  }
  try {
    if (id) {
      const cur = await adminBlogGet(env, id);
      const pub = p.status === 'published' ? publishedAt || cur.published_at || nowIso() : null;
      await env.DB.prepare(
        `UPDATE blog_posts SET slug=?, lang=?, title=?, excerpt=?, cover_url=?, body_md=?, status=?, published_at=?, updated_at=? WHERE id=?`
      ).bind(p.slug, p.lang, p.title, p.excerpt, p.cover_url, p.body_md, p.status, pub, nowIso(), id).run();
      return { id: Number(id) };
    }
    const r = await env.DB.prepare(
      `INSERT INTO blog_posts (slug, lang, title, excerpt, cover_url, body_md, status, author, author_email, published_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    ).bind(p.slug, p.lang, p.title, p.excerpt, p.cover_url, p.body_md, p.status, user.name, user.email,
      p.status === 'published' ? publishedAt || nowIso() : null).run();
    return { id: r.meta.last_row_id };
  } catch (e) {
    if (/UNIQUE/i.test(String(e.message))) throw new HttpError(409, 'A post with this slug already exists in that language');
    throw e;
  }
}

export const adminBlogDelete = (env, id) => env.DB.prepare('DELETE FROM blog_posts WHERE id = ?').bind(id).run();

// ---------- Admin: notices ----------
export const NOTICE_SCOPE_ROLES = { site: ['web'], support: ['support'], all: ['web', 'support'] };

export function cleanNotice(b) {
  const scope = str(b.scope, 10); if (!NOTICE_SCOPE_ROLES[scope]) throw new HttpError(400, 'Invalid scope');
  const level = ['info', 'warning', 'critical'].includes(b.level) ? b.level : 'info';
  const n = {
    scope, level, pinned: b.pinned ? 1 : 0, active: b.active === false ? 0 : 1,
    title_en: str(b.title_en, 150), title_th: str(b.title_th, 150), body_en: str(b.body_en, 1000), body_th: str(b.body_th, 1000),
  };
  if (!(n.title_en || n.title_th)) throw new HttpError(400, 'A title in at least one language is required');
  return n;
}

export const adminNoticeList = async (env) =>
  ({ notices: (await env.DB.prepare('SELECT * FROM notices ORDER BY id DESC LIMIT 200').all()).results });

export async function adminNoticeSave(env, user, body, id) {
  const n = cleanNotice(body);
  const cols = [n.scope, n.level, n.pinned, n.active, n.title_en, n.title_th, n.body_en, n.body_th, user.email];
  if (id) {
    await env.DB.prepare(`UPDATE notices SET scope=?, level=?, pinned=?, active=?, title_en=?, title_th=?, body_en=?, body_th=?, updated_by=?, updated_at=datetime('now') WHERE id=?`).bind(...cols, id).run();
    return { id: Number(id) };
  }
  const r = await env.DB.prepare(`INSERT INTO notices (scope, level, pinned, active, title_en, title_th, body_en, body_th, updated_by) VALUES (?,?,?,?,?,?,?,?,?)`).bind(...cols).run();
  return { id: r.meta.last_row_id };
}

export const adminNoticeDelete = (env, id) => env.DB.prepare('DELETE FROM notices WHERE id = ?').bind(id).run();
