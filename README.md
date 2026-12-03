# Workat — STNET ID Staff Portal

Staff portal, dashboard and API for `workat.stnetradio.com`, running on **Cloudflare Workers** (this replaces the former Google Apps Script back-ends).

```text
workat/
├── index.html            # "Under maintenance" placeholder (repo root only; not deployed)
├── wrangler.jsonc        # Worker + static assets (./public) + D1 binding
├── src/                  # Cloudflare Worker (API)
│   ├── index.js          #   router, CORS
│   ├── auth.js           #   Auth0 ID-token (RS256) verification + roles
│   ├── mail.js           #   email dispatch (replaces Apps Script MailApp)
│   ├── interview.js      #   interview booking (replaces Apps Script + Sheet)
│   ├── content.js        #   blog + site/support notices
│   ├── profile.js        #   profile / passkeys via Auth0 Management API
│   └── markdown.js       #   safe Markdown → HTML for blog posts
├── migrations/           # D1 schema
├── test/                 # node --test
└── public/               # everything the browser loads
    ├── index.html  profile.html  english-test.html  logout.html …
    ├── dashboard/        # NEW — control panel (website, support, blog, interviews, roles)
    ├── email/            # Dispatch (send templated email)
    └── interview/        # Candidate interview booking page
```

## Roles

Only **admin@stnetradio.com** (`SUPER_ADMIN_EMAIL`) can assign roles, from *Dashboard → Roles*. That account implicitly holds every role.

| Role | Grants |
| --- | --- |
| `web` | Dashboard → Main website (banners & notices on stnetradio.com), podcaster applications |
| `support` | Dashboard → Support (notices on the Help Center) |
| `blog` | Dashboard → Blog (write / publish posts) |
| `hr` | Email dispatch, interview invites & availability, podcaster applications |

Every API call carries the caller's Auth0 ID token; the Worker verifies the signature, issuer, audience and expiry, then looks up roles in D1. The UI hiding tabs is a convenience only.

## API (all under `/api`)

Served on both `workat.stnetradio.com` (used by the portal pages) and `api.stnetradio.com` (used by the public website, API only — non-`/api` paths return 404 there).

Public (CORS-enabled for stnetradio.com): `GET public/site-config`, `GET public/blog?lang=`, `GET public/blog/:slug?lang=`, `POST public/podcaster/submit`.
Candidate: `GET|POST /api/interview` (invite-code protected).
Signed-in: `GET me`, `POST profile`, `POST profile/passkeys/clear`, `POST email/send` (hr), `admin/*` (by role).

## Blog

Posts are written in Markdown in the dashboard, one post per language (`en`, `th`) sharing a slug. The main website serves them at clean permalinks — `/blog/<slug>` and `/th/blog/<slug>` — never `?id=` or `.html`. HTML is escaped server-side; only `https:`/`mailto:` links and `https:` images are allowed.

## Setup

```bash
npm install
npx wrangler d1 create workat            # put the database_id into wrangler.jsonc
npm run db:migrate                       # apply migrations/ to the remote database
npx wrangler secret put AUTH0_MGMT_CLIENT_ID
npx wrangler secret put AUTH0_MGMT_CLIENT_SECRET
npx wrangler secret put RESEND_API_KEY   # or swap src/mail.js for your provider
npm run deploy
```

Auth0 → Applications → (STNET ID) → **Allowed Callback URLs / Logout URLs / Web Origins**: add `https://workat.stnetradio.com/dashboard/` (the other pages already use the site root or their own URL).
The Management API app needs `read:users`, `update:users`, `read:authentication_methods`, `delete:authentication_methods`.

Local dev: `npm run db:migrate:local && npm run dev`. Tests: `npm test`.
