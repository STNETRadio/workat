-- Role assignments. Only SUPER_ADMIN_EMAIL (admin@stnetradio.com) may change this table.
CREATE TABLE IF NOT EXISTS roles (
  email      TEXT PRIMARY KEY,
  roles      TEXT NOT NULL DEFAULT '[]',   -- JSON array: web | support | blog | hr
  updated_by TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Notices shown on the main website and/or the Support site.
CREATE TABLE IF NOT EXISTS notices (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  scope      TEXT NOT NULL CHECK (scope IN ('site','support','all')),
  level      TEXT NOT NULL DEFAULT 'info' CHECK (level IN ('info','warning','critical')),
  pinned     INTEGER NOT NULL DEFAULT 0,   -- 1 = banner on top of pages
  active     INTEGER NOT NULL DEFAULT 1,
  title_en   TEXT NOT NULL DEFAULT '',
  title_th   TEXT NOT NULL DEFAULT '',
  body_en    TEXT NOT NULL DEFAULT '',
  body_th    TEXT NOT NULL DEFAULT '',
  updated_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS blog_posts (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  slug         TEXT NOT NULL,
  lang         TEXT NOT NULL CHECK (lang IN ('en','th')),
  title        TEXT NOT NULL,
  excerpt      TEXT NOT NULL DEFAULT '',
  cover_url    TEXT NOT NULL DEFAULT '',
  body_md      TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  author       TEXT NOT NULL DEFAULT '',
  author_email TEXT NOT NULL DEFAULT '',
  published_at TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (slug, lang)
);
CREATE INDEX IF NOT EXISTS idx_blog_public ON blog_posts (lang, status, published_at DESC);

-- Interview booking (replaces the Apps Script + Google Sheet).
CREATE TABLE IF NOT EXISTS interview_invites (
  code        TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  email       TEXT NOT NULL DEFAULT '',
  created_by  TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  booked_date TEXT,
  booked_time TEXT,
  booked_at   TEXT
);
-- A slot can only be booked once.
CREATE UNIQUE INDEX IF NOT EXISTS uq_interview_slot ON interview_invites (booked_date, booked_time)
  WHERE booked_date IS NOT NULL;

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Podcaster applications from stnetradio.com/podcaster/form (replaces the Apps Script).
CREATE TABLE IF NOT EXISTS podcaster_submissions (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL DEFAULT '',
  email      TEXT NOT NULL DEFAULT '',
  data       TEXT NOT NULL,                -- JSON of all submitted fields
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
