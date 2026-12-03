import { HttpError, escHtml, isEmail } from './util.js';

const TEMPLATE_PATH = /^\/email\/[a-z0-9-]+\.html$/;

export async function sendMail(env, { from, to, subject, html }) {
  if (!env.RESEND_API_KEY) throw new HttpError(503, 'Email delivery is not configured');
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: [to], subject, html }),
  });
  if (!res.ok) { console.error('mail provider error', res.status, await res.text()); throw new HttpError(502, 'Email provider rejected the message'); }
}

/** Fetch an approved HTML template from the public website and fill ${placeholders}. */
export async function renderTemplate(env, templateUrl, vars) {
  let u;
  try { u = new URL(templateUrl); } catch { throw new HttpError(400, 'Invalid template'); }
  if (u.origin !== env.TEMPLATE_ORIGIN || !TEMPLATE_PATH.test(u.pathname)) throw new HttpError(400, 'Template not allowed');
  const res = await fetch(u.toString(), { cf: { cacheTtl: 300 } });
  if (!res.ok) throw new HttpError(502, 'Template could not be loaded');
  const html = await res.text();
  return html.replace(/\$\{(\w+)\}/g, (_, k) => {
    const v = vars[k];
    if (v == null) return '';
    return k.endsWith('Link') ? escHtml(v) : escHtml(v).replace(/\n/g, '<br>');
  });
}

/** POST /api/email/send  (role: hr) */
export async function handleSend(body, env, user) {
  const to = String(body.email || '').trim();
  const fromEmail = String(body.fromEmail || 'hr@stnetradio.com').trim().toLowerCase();
  const fromName = String(body.fromName || 'STNET Radio HR').replace(/[<>"\r\n]/g, '').slice(0, 80);
  if (!isEmail(to)) throw new HttpError(400, 'A valid recipient email is required');
  if (!fromEmail.endsWith('@stnetradio.com') || !isEmail(fromEmail)) throw new HttpError(400, 'Sender must be an @stnetradio.com address');
  const subject = String(body.emailSubject || '').replace(/[\r\n]/g, ' ').slice(0, 200);
  if (!subject) throw new HttpError(400, 'Subject is required');

  const link = body.actionLink ? String(body.actionLink) : '';
  if (link && !/^https:\/\//i.test(link)) throw new HttpError(400, 'Action link must start with https://');

  const t = (k) => String(body[k] ?? '').slice(0, 4000);
  const vars = {
    name: t('applicantName'), subjectLine: subject,
    bookingLink: link, interviewLink: link, staffPortalLink: link,
    Department: t('department_en'), departmentThai: t('department_th'), nameThai: t('senderName_th'),
    paragraphOne: t('p1_en'), highlightText: t('hl_en'), paragraphTwo: t('p2_en'),
    thaiParagraphOne: t('p1_th'), thaiHighlightText: t('hl_th'), thaiParagraphTwo: t('p2_th'),
    interviewDate: t('interviewDate'), submissionId: t('submissionId'),
  };
  const html = await renderTemplate(env, String(body.templateUrl || ''), vars);
  await sendMail(env, { from: `${fromName} <${fromEmail}>`, to, subject, html });
  console.log('email sent', JSON.stringify({ by: user.email, template: body.templateUrl }));
  return { status: 'success' };
}
