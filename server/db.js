// SQLite database: one file, no server process, easy to back up (copy data/chores.db).
// better-sqlite3 is synchronous, which keeps every points rule inside a real transaction.
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export const DATA_DIR = process.env.DATA_DIR || path.resolve('data');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('parent','member')),
  password_hash TEXT,
  avatar TEXT NOT NULL DEFAULT '{}',
  can_baby_duty INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  admin_id INTEGER REFERENCES admins(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

-- Every point movement is one row. Balance = sum of approved rows.
-- Leaderboard = sum of approved rows with counts_earned=1, bucketed by earned_day.
CREATE TABLE IF NOT EXISTS ledger (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL,
  kind TEXT NOT NULL,
  ref_type TEXT, ref_id INTEGER,
  status TEXT NOT NULL CHECK (status IN ('pending','approved','void')),
  counts_earned INTEGER NOT NULL DEFAULT 0,
  earned_day TEXT,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  approved_at TEXT
);
CREATE INDEX IF NOT EXISTS ledger_user ON ledger(user_id, status);

CREATE TABLE IF NOT EXISTS chore_templates (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'broom',
  points INTEGER NOT NULL,
  recurrence TEXT CHECK (recurrence IN ('daily','weekly','monthly')),
  rec_days TEXT NOT NULL DEFAULT '[]',
  rec_monthday INTEGER,
  due_time TEXT NOT NULL DEFAULT '20:00',
  assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  photo_required INTEGER NOT NULL DEFAULT 0,
  mystery_eligible INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS roles (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'star',
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  points_per_day INTEGER NOT NULL,
  due_time TEXT NOT NULL DEFAULT '21:00',
  photo_required INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS chores (
  id INTEGER PRIMARY KEY,
  template_id INTEGER REFERENCES chore_templates(id) ON DELETE SET NULL,
  role_id INTEGER REFERENCES roles(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'broom',
  points INTEGER NOT NULL,
  multiplier REAL NOT NULL DEFAULT 1,
  kind TEXT NOT NULL CHECK (kind IN ('assigned','recurring','bonus','role','mystery','personal')),
  assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  original_assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  day TEXT NOT NULL,
  due_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('open','submitted','approved','expired','cancelled')),
  grabbable INTEGER NOT NULL DEFAULT 0,
  grabbed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  overdue_stage INTEGER NOT NULL DEFAULT 0,
  photo_required INTEGER NOT NULL DEFAULT 0,
  photo_path TEXT,
  note TEXT,
  parent_note TEXT,
  submitted_at TEXT,
  done_day TEXT,
  ledger_id INTEGER,
  approved_by INTEGER,
  approved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS chores_day ON chores(day, status);

-- Personal to-dos: private tracking for one person ("did I feed the dogs today?").
-- repeat='daily' resets every day (one check row per day = the history); 'once' is a one-off.
CREATE TABLE IF NOT EXISTS personal_items (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'check-circle',
  repeat TEXT NOT NULL DEFAULT 'daily' CHECK (repeat IN ('daily','once')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS personal_checks (
  item_id INTEGER NOT NULL REFERENCES personal_items(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  done_at TEXT NOT NULL,
  PRIMARY KEY (item_id, day)
);

CREATE TABLE IF NOT EXISTS store_items (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'gift',
  price INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'reward' CHECK (kind IN ('reward','swap','request_pass','streak_freeze')),
  needs_approval INTEGER NOT NULL DEFAULT 1,  -- does USING it need a parent's OK (buying never does)
  active INTEGER NOT NULL DEFAULT 1
);
-- Purchase log (every purchase is instant; kept for history and the feed).
CREATE TABLE IF NOT EXISTS purchases (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id INTEGER REFERENCES store_items(id) ON DELETE SET NULL,
  item_name TEXT NOT NULL,
  price INTEGER NOT NULL,
  ledger_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- Owned privileges. Buying is instant (points leave right away, a row appears here).
-- USING one is what a parent approves: owned -> pending -> used (declined goes back to owned).
CREATE TABLE IF NOT EXISTS inventory (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id INTEGER REFERENCES store_items(id) ON DELETE SET NULL,
  item_name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'gift',
  kind TEXT NOT NULL CHECK (kind IN ('reward','swap','request_pass','streak_freeze')),
  needs_approval INTEGER NOT NULL DEFAULT 1,
  purchase_id INTEGER,
  status TEXT NOT NULL DEFAULT 'owned' CHECK (status IN ('owned','pending','used')),
  use_note TEXT,
  requested_at TEXT,
  decided_by INTEGER,
  decided_at TEXT
);
-- Days a bought "streak freeze" covered: a missed day that doesn't break the streak.
CREATE TABLE IF NOT EXISTS streak_freezes (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  inventory_id INTEGER,
  PRIMARY KEY (user_id, day)
);
CREATE TABLE IF NOT EXISTS goals (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES store_items(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS swaps (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('chore','shift')),
  from_user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  from_ref INTEGER NOT NULL,
  to_ref INTEGER,
  price INTEGER NOT NULL,
  inventory_id INTEGER,         -- the chore-swap privilege this swap uses
  status TEXT NOT NULL CHECK (status IN ('pending_target','pending_parent','approved','declined')),
  decided_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS requests (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  paid_with TEXT NOT NULL CHECK (paid_with IN ('points','pass')),
  cost INTEGER NOT NULL DEFAULT 0,
  inventory_id INTEGER,
  hold_ledger_id INTEGER,
  status TEXT NOT NULL CHECK (status IN ('pending','approved','declined')),
  answer TEXT,
  decided_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  start_at TEXT NOT NULL,
  end_at TEXT,
  all_day INTEGER NOT NULL DEFAULT 0,
  member_ids TEXT NOT NULL DEFAULT '[]',
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS schedules (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'work' CHECK (kind IN ('work','school','other')),
  label TEXT
);
CREATE TABLE IF NOT EXISTS shifts (
  id INTEGER PRIMARY KEY,
  day TEXT NOT NULL,
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('work','outing')),
  note TEXT,
  created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('assigned','open','done','cancelled')),
  points INTEGER NOT NULL,
  ledger_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS bounties (
  id INTEGER PRIMARY KEY,
  poster_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  max_points INTEGER NOT NULL,
  hold_ledger_id INTEGER,
  closes_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('bidding','awarded','done','cancelled','expired')),
  winner_bid_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS bids (
  id INTEGER PRIMARY KEY,
  bounty_id INTEGER NOT NULL REFERENCES bounties(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (bounty_id, user_id)
);

CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('post','status','auto')),
  text TEXT NOT NULL,
  icon TEXT,
  dnd_until TEXT,
  ref_type TEXT, ref_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS reactions (
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL,
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS quest_pool (
  id INTEGER PRIMARY KEY,
  text TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'map-trifold',
  needs_proof INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS quest_assignments (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  quest_id INTEGER REFERENCES quest_pool(id) ON DELETE SET NULL,
  quest_text TEXT NOT NULL,
  quest_icon TEXT NOT NULL,
  week_start TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open','submitted','approved')),
  proof_text TEXT,
  photo_path TEXT,
  approved_by INTEGER,
  approved_at TEXT,
  UNIQUE (user_id, week_start)
);
CREATE TABLE IF NOT EXISTS badges (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  icon TEXT NOT NULL,
  ref_type TEXT, ref_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS suggestions (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('chore','idea','reward')),
  text TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','approved','declined')),
  decided_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- Complaint box: deliberately NO user column, NO exact timestamp (day only),
-- and the route never logs who sent it. Nobody, admin included, can trace a sender.
CREATE TABLE IF NOT EXISTS complaints (
  id INTEGER PRIMARY KEY,
  text TEXT NOT NULL,
  created_day TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS penalties (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('deduction','ban')),
  amount INTEGER NOT NULL DEFAULT 0,
  until TEXT,
  reason TEXT NOT NULL,
  created_by INTEGER,
  lifted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS weekly_winners (
  week_start TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  earned INTEGER NOT NULL,
  dinner_choice TEXT,
  made INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (week_start, user_id)
);
CREATE TABLE IF NOT EXISTS push_subs (
  endpoint TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  keys TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS job_runs (key TEXT PRIMARY KEY, ran_at TEXT NOT NULL);
`;

export function openDb(file = path.join(DATA_DIR, 'chores.db')) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  return db;
}
