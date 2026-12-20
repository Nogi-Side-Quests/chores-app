// Shared building blocks: settings, the points ledger, feed posts, bans and deductions.
import { dayKey } from '../time.js';

export class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export const fail = (msg, status = 400) => { throw new AppError(status, msg); };

// Every value here can be changed in the web admin panel (Settings tab).
export const DEFAULT_SETTINGS = {
  household_name: 'הבית המשובש',
  baby_name: 'עלמה',
  week_reset_day: 6,              // 6 = Saturday, week resets at 00:00
  balances_public: false,         // false = everyone sees only their own balance
  chore_points: { small: 5, medium: 10, big: 20 },
  dog_care_points: 5,
  baby_shift_points: 25,
  baby_max_days_per_parent: 2,    // per parent, per caretaker, per week
  streak_days: 7,
  streak_bonus_pct: 50,
  mystery_multiplier: 2,
  mystery_enabled: true,
  overdue_grab_after_min: 60,     // reminder at due time, up for grabs this long after
  overdue_deduct_after_min: 720,  // deduction this long after due, only if nobody grabbed
  overdue_deduct_pct: 100,        // % of the chore's points that get deducted
  empty_ban_days: 3,              // ban length when a deduction empties the balance
  bounty_window_min: 30,
  request_cost: 60,               // points price of a request without a pass
  personal_badge_days: 6,         // perfect days (every daily personal item checked) in a week for the honorable-mention badge
  side_quest_points: 0,           // points per finished side quest (badge always given)
  side_quest_monthly_boost: 100,
  side_quests_for_parents: false,
  dinner_reward: true,
};

export function getSettings(db) {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const s = { ...DEFAULT_SETTINGS };
  for (const r of rows) s[r.key] = JSON.parse(r.value);
  return s;
}

export function setSettings(db, patch) {
  const up = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in DEFAULT_SETTINGS)) fail(`הגדרה לא מוכרת: ${k}`);
    up.run(k, JSON.stringify(v));
  }
}

export const nowIso = (ctx) => ctx.now().toISOString();

// ---------- ledger ----------
export function balance(db, userId) {
  return db.prepare("SELECT COALESCE(SUM(amount),0) AS b FROM ledger WHERE user_id=? AND status='approved'").get(userId).b;
}
export function pendingPoints(db, userId) {
  return db.prepare("SELECT COALESCE(SUM(amount),0) AS b FROM ledger WHERE user_id=? AND status='pending'").get(userId).b;
}

export function addLedger(ctx, { userId, amount, kind, refType = null, refId = null, status = 'approved', countsEarned = false, earnedDay = null, note = null }) {
  const at = status === 'approved' ? nowIso(ctx) : null;
  const r = ctx.db.prepare(`INSERT INTO ledger (user_id, amount, kind, ref_type, ref_id, status, counts_earned, earned_day, note, created_at, approved_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(userId, amount, kind, refType, refId, status, countsEarned ? 1 : 0,
    earnedDay ?? dayKey(ctx.now()), note, nowIso(ctx), at);
  return r.lastInsertRowid;
}

export function approveLedger(ctx, id) {
  ctx.db.prepare("UPDATE ledger SET status='approved', approved_at=? WHERE id=? AND status='pending'").run(nowIso(ctx), id);
}
export function voidLedger(ctx, id) {
  ctx.db.prepare("UPDATE ledger SET status='void' WHERE id=?").run(id);
}

// Take points out and hold them (store purchase, request, bounty, swap). Refund on decline.
export function hold(ctx, userId, amount, kind, refType, refId, note) {
  assertNotBanned(ctx, userId);
  if (amount > 0 && balance(ctx.db, userId) < amount) fail('אין מספיק נקודות');
  return addLedger(ctx, { userId, amount: -amount, kind, refType, refId, note });
}
export function refund(ctx, userId, amount, kind, refType, refId, note) {
  if (amount <= 0) return null;
  return addLedger(ctx, { userId, amount, kind, refType, refId, note });
}

// ---------- penalties ----------
export function activeBan(db, userId, now) {
  return db.prepare("SELECT * FROM penalties WHERE user_id=? AND kind='ban' AND lifted=0 AND until > ? ORDER BY until DESC LIMIT 1")
    .get(userId, now.toISOString());
}
export function assertNotBanned(ctx, userId) {
  const ban = activeBan(ctx.db, userId, ctx.now());
  if (ban) fail(`חסום עד ${new Date(ban.until).toLocaleDateString('he-IL')}: ${ban.reason}`, 403);
}

export function ban(ctx, userId, days, reason, byUserId = null) {
  const until = new Date(ctx.now().getTime() + days * 86400000).toISOString();
  ctx.db.prepare("INSERT INTO penalties (user_id, kind, until, reason, created_by, created_at) VALUES (?, 'ban', ?, ?, ?, ?)")
    .run(userId, until, reason, byUserId, nowIso(ctx));
  ctx.notify([userId], { title: 'חסימה', body: reason });
  return until;
}

// Balance never goes below zero. If a deduction empties it, an automatic ban starts.
export function deduct(ctx, userId, amount, reason, byUserId = null, kind = 'deduction') {
  const bal = balance(ctx.db, userId);
  const actual = Math.max(0, Math.min(amount, bal));
  if (actual > 0) addLedger(ctx, { userId, amount: -actual, kind, note: reason });
  ctx.db.prepare("INSERT INTO penalties (user_id, kind, amount, reason, created_by, created_at) VALUES (?, 'deduction', ?, ?, ?, ?)")
    .run(userId, actual, reason, byUserId, nowIso(ctx));
  ctx.notify([userId], { title: `ירדו ${actual} נקודות`, body: reason });
  let banned = null;
  if (amount >= bal) {
    const s = getSettings(ctx.db);
    banned = ban(ctx, userId, s.empty_ban_days, `הנקודות נגמרו (${reason})`, byUserId);
  }
  return { deducted: actual, banned };
}

// ---------- feed ----------
export function feed(ctx, { userId = null, text, icon = null, refType = null, refId = null, kind = 'auto', dndUntil = null }) {
  return ctx.db.prepare('INSERT INTO posts (user_id, kind, text, icon, dnd_until, ref_type, ref_id, created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(userId, kind, text, icon, dndUntil, refType, refId, nowIso(ctx)).lastInsertRowid;
}

// ---------- users ----------
export const getUser = (db, id) => db.prepare('SELECT * FROM users WHERE id=?').get(id);
export const nameOf = (db, id) => getUser(db, id)?.display_name ?? '?';
export const parentIds = (db) => db.prepare("SELECT id FROM users WHERE role='parent' AND is_active=1").all().map((r) => r.id);
export const memberIds = (db) => db.prepare("SELECT id FROM users WHERE role='member' AND is_active=1").all().map((r) => r.id);
export const allUserIds = (db) => db.prepare('SELECT id FROM users WHERE is_active=1').all().map((r) => r.id);

export function requireParent(user) {
  if (user.role !== 'parent') fail('רק הורים יכולים לעשות את זה', 403);
}

export function job(ctx, key, fn) {
  const done = ctx.db.prepare('SELECT 1 FROM job_runs WHERE key=?').get(key);
  if (done) return false;
  ctx.db.transaction(() => {
    fn();
    ctx.db.prepare('INSERT INTO job_runs (key, ran_at) VALUES (?, ?)').run(key, nowIso(ctx));
  })();
  return true;
}
