import { HttpError, str, randomCode } from './util.js';
import { renderTemplate, sendMail } from './mail.js';

const DEFAULTS = { days: [1, 2, 3, 4, 5], daysAhead: 21, minLeadDays: 1, slots: ['09:00', '10:30', '13:00', '14:30'], meetingLink: '' };

export async function getConfig(env) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key='interview_config'").first();
  let cfg = {};
  try { cfg = row ? JSON.parse(row.value) : {}; } catch { cfg = {}; }
  return { ...DEFAULTS, ...cfg };
}

export async function saveConfig(env, input) {
  const cfg = {
    days: [...new Set((input.days || []).map(Number).filter((d) => d >= 0 && d <= 6))],
    daysAhead: Math.min(Math.max(parseInt(input.daysAhead, 10) || DEFAULTS.daysAhead, 1), 90),
    minLeadDays: Math.min(Math.max(parseInt(input.minLeadDays, 10) || 0, 0), 30),
    slots: (input.slots || []).map((s) => String(s).trim()).filter((s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s)).slice(0, 24),
    meetingLink: /^https:\/\//i.test(input.meetingLink || '') ? String(input.meetingLink).slice(0, 500) : '',
  };
  if (!cfg.slots.length || !cfg.days.length) throw new HttpError(400, 'At least one weekday and one time slot are required');
  await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('interview_config', ?1) ON CONFLICT(key) DO UPDATE SET value = ?1")
    .bind(JSON.stringify(cfg)).run();
  return cfg;
}

// Dates are handled in Thailand time (UTC+7).
const bangkokToday = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const weekday = (iso) => new Date(iso + 'T00:00:00Z').getUTCDay();

function candidateDates(cfg) {
  const today = bangkokToday(); const out = [];
  for (let n = cfg.minLeadDays; n <= cfg.daysAhead; n++) { const d = addDays(today, n); if (cfg.days.includes(weekday(d))) out.push(d); }
  return out;
}

async function takenMap(env, dates) {
  if (!dates.length) return {};
  const ph = dates.map(() => '?').join(',');
  const { results } = await env.DB.prepare(`SELECT booked_date d, booked_time t FROM interview_invites WHERE booked_date IN (${ph})`).bind(...dates).all();
  const m = {}; for (const r of results) (m[r.d] ||= new Set()).add(r.t); return m;
}

export async function lookupCode(env, code) {
  code = str(code, 40).toUpperCase();
  if (!code) return { valid: false, message: 'Your link is incorrect. Please contact our HR team.' };
  const inv = await env.DB.prepare('SELECT * FROM interview_invites WHERE code = ?').bind(code).first();
  if (!inv) return { valid: false, message: 'This booking code is not valid. Please contact our HR team.' };
  if (inv.booked_date) return { valid: false, message: `You have already booked an interview on ${inv.booked_date} at ${inv.booked_time}. Please contact our HR team to reschedule.` };
  const cfg = await getConfig(env);
  const dates = candidateDates(cfg); const taken = await takenMap(env, dates);
  const availableDates = dates.filter((d) => cfg.slots.some((s) => !taken[d]?.has(s)));
  return { valid: true, name: inv.name, availableDates };
}

export async function getSlots(env, date) {
  const cfg = await getConfig(env);
  if (!candidateDates(cfg).includes(date)) return { success: true, slots: [] };
  const taken = await takenMap(env, [date]);
  return { success: true, slots: cfg.slots.filter((s) => !taken[date]?.has(s)) };
}

export async function book(env, body) {
  const code = str(body.code, 40).toUpperCase(); const date = str(body.date, 10); const time = str(body.time, 5);
  const inv = await env.DB.prepare('SELECT * FROM interview_invites WHERE code = ?').bind(code).first();
  if (!inv) return { success: false, message: 'This booking code is not valid.' };
  if (inv.booked_date) return { success: false, message: 'This code has already been used to book an interview.' };
  const cfg = await getConfig(env);
  if (!candidateDates(cfg).includes(date) || !cfg.slots.includes(time)) return { success: false, message: 'That date or time is not available.' };
  try {
    const r = await env.DB.prepare(
      "UPDATE interview_invites SET booked_date=?, booked_time=?, booked_at=datetime('now') WHERE code=? AND booked_date IS NULL"
    ).bind(date, time, code).run();
    if (!r.meta.changes) return { success: false, message: 'This code has already been used to book an interview.' };
  } catch (e) {
    if (/UNIQUE/i.test(String(e.message))) return { success: false, message: 'Sorry, that time slot was just taken. Please choose another.' };
    throw e;
  }
  // Confirmation email is best-effort: the booking stands even if delivery fails.
  if (inv.email && env.RESEND_API_KEY) {
    try {
      const html = await renderTemplate(env, `${env.TEMPLATE_ORIGIN}/email/interview.html`, {
        name: inv.name, interviewDate: `${date} ${time} (GMT+7)`, interviewLink: cfg.meetingLink || '',
      });
      await sendMail(env, { from: 'STNET Radio HR <hr@stnetradio.com>', to: inv.email, subject: 'Your interview is confirmed - STNET Radio', html });
    } catch (e) { console.error('interview confirmation failed', e.message); }
  }
  return { success: true, message: `Your interview is confirmed for ${date} at ${time} (GMT+7). The session takes 1.5 hours.` };
}

export async function createInvite(env, user, body) {
  const name = str(body.name, 120); const email = str(body.email, 200).toLowerCase();
  if (!name) throw new HttpError(400, 'Candidate name is required');
  const code = randomCode(10);
  await env.DB.prepare('INSERT INTO interview_invites (code, name, email, created_by) VALUES (?,?,?,?)').bind(code, name, email, user.email).run();
  return { code, link: `${env.PUBLIC_BASE_URL}/interview/?code=${code}` };
}
