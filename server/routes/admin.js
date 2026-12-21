// Web-only admin panel API. A separate admin account (not one of the family users) signs in here.
// The phone app has no admin functions at all.
import express from 'express';
import { adminFromReq, startSession, endSession, checkPassword, hashPassword, tooManyTries, noteFail } from '../auth.js';
import { fail, getSettings, setSettings, DEFAULT_SETTINGS, balance, addLedger } from '../rules/core.js';
import { wrap } from './api.js';

const bool = (v) => (v ? 1 : 0);

export function adminRouter(ctx) {
  const { db } = ctx;
  const r = express.Router();

  r.post('/login', wrap((req, res) => {
    const { username = '', password = '' } = req.body || {};
    const key = `admin|${req.ip}|${username}`;
    if (tooManyTries(key)) fail('יותר מדי ניסיונות. נסו שוב בעוד רבע שעה', 429);
    const a = db.prepare('SELECT * FROM admins WHERE username=?').get(String(username).trim());
    if (!a || !checkPassword(String(password), a.password_hash)) { noteFail(key); fail('פרטי מנהל לא נכונים', 401); }
    startSession(db, res, { adminId: a.id });
  }));
  r.post('/logout', wrap((req, res) => endSession(db, req, res, 'aid')));

  r.use((req, res, next) => {
    req.admin = adminFromReq(db, req);
    if (!req.admin) return res.status(401).json({ error: 'צריך להתחבר כמנהל' });
    next();
  });
  const id = (req) => Number(req.params.id);

  r.get('/me', wrap((req) => req.admin));
  r.post('/password', wrap((req) => {
    const pw = String(req.body?.password || '');
    if (pw.length < 8) fail('סיסמה של לפחות 8 תווים');
    db.prepare('UPDATE admins SET password_hash=? WHERE id=?').run(hashPassword(pw), req.admin.id);
  }));

  // ---- users ----
  r.get('/users', wrap(() => db.prepare('SELECT id, username, display_name, role, avatar, can_baby_duty, is_active, password_hash IS NOT NULL AS has_password FROM users ORDER BY id').all()
    .map((u) => ({ ...u, avatar: JSON.parse(u.avatar), balance: balance(db, u.id) }))));
  const userFields = (b) => {
    if (!/^[a-z0-9._-]{2,32}$/.test(String(b.username || ''))) fail('שם משתמש: אותיות קטנות באנגלית, ספרות . _ - בלבד');
    if (!String(b.display_name || '').trim()) fail('חסר שם תצוגה');
    if (!['parent', 'member'].includes(b.role)) fail('תפקיד לא מוכר');
    return [String(b.username).toLowerCase(), b.display_name.trim(), b.role, JSON.stringify(b.avatar || {}), bool(b.can_baby_duty), b.is_active === false ? 0 : 1];
  };
  r.post('/users', wrap((req) => {
    const f = userFields(req.body || {});
    const uid = db.prepare('INSERT INTO users (username, display_name, role, avatar, can_baby_duty, is_active) VALUES (?,?,?,?,?,?)').run(...f).lastInsertRowid;
    if (req.body.password) db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(String(req.body.password)), uid);
    return { id: uid };
  }));
  r.put('/users/:id', wrap((req) => {
    const f = userFields(req.body || {});
    db.prepare('UPDATE users SET username=?, display_name=?, role=?, avatar=?, can_baby_duty=?, is_active=? WHERE id=?').run(...f, id(req));
    if (!f[5]) db.prepare('DELETE FROM sessions WHERE user_id=?').run(id(req));
  }));
  r.post('/users/:id/password', wrap((req) => {
    const pw = String(req.body?.password || '');
    if (pw.length < 4) fail('סיסמה של לפחות 4 תווים');
    db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(pw), id(req));
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(id(req)); // sign out everywhere
  }));
  r.post('/users/:id/adjust', wrap((req) => {
    const amount = Math.trunc(Number(req.body?.amount));
    const note = String(req.body?.note || '').trim();
    if (!amount || !note) fail('צריך סכום וסיבה');
    const bal = balance(db, id(req));
    addLedger(ctx, { userId: id(req), amount: Math.max(amount, -bal), kind: 'admin_adjust', note });
  }));

  // ---- settings ----
  r.get('/settings', wrap(() => ({ values: getSettings(db), defaults: DEFAULT_SETTINGS })));
  r.put('/settings', wrap((req) => setSettings(db, req.body || {})));

  // ---- generic CRUD for the editable lists ----
  const crud = (path, table, cols, coerce = (b) => b) => {
    r.get(`/${path}`, wrap(() => db.prepare(`SELECT * FROM ${table} ORDER BY id`).all()));
    r.post(`/${path}`, wrap((req) => {
      const b = coerce(req.body || {});
      return { id: db.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => b[c])).lastInsertRowid };
    }));
    r.put(`/${path}/:id`, wrap((req) => {
      const b = coerce(req.body || {});
      db.prepare(`UPDATE ${table} SET ${cols.map((c) => `${c}=?`).join(',')} WHERE id=?`).run(...cols.map((c) => b[c]), id(req));
    }));
    r.delete(`/${path}/:id`, wrap((req) => db.prepare(`UPDATE ${table} SET active=0 WHERE id=?`).run(id(req))));
  };
  const need = (b, k) => (String(b[k] ?? '').trim() ? b[k] : fail(`חסר: ${k}`));
  crud('templates', 'chore_templates', ['title', 'icon', 'points', 'recurrence', 'rec_days', 'rec_monthday', 'due_time', 'assignee_id', 'photo_required', 'mystery_eligible', 'active'], (b) => ({
    title: need(b, 'title'), icon: b.icon || 'broom', points: Math.max(0, Number(b.points) || 0),
    recurrence: ['daily', 'weekly', 'monthly'].includes(b.recurrence) ? b.recurrence : null,
    rec_days: JSON.stringify(Array.isArray(b.rec_days) ? b.rec_days.map(Number) : JSON.parse(b.rec_days || '[]')),
    rec_monthday: b.rec_monthday ? Number(b.rec_monthday) : null, due_time: /^\d\d:\d\d$/.test(b.due_time) ? b.due_time : '20:00',
    assignee_id: b.assignee_id ? Number(b.assignee_id) : null, photo_required: bool(b.photo_required), mystery_eligible: bool(b.mystery_eligible),
    active: b.active === false || b.active === 0 ? 0 : 1,
  }));
  crud('roles', 'roles', ['name', 'icon', 'user_id', 'points_per_day', 'due_time', 'photo_required', 'active'], (b) => ({
    name: need(b, 'name'), icon: b.icon || 'star', user_id: b.user_id ? Number(b.user_id) : null, points_per_day: Math.max(0, Number(b.points_per_day) || 0),
    due_time: /^\d\d:\d\d$/.test(b.due_time) ? b.due_time : '21:00', photo_required: bool(b.photo_required), active: b.active === false || b.active === 0 ? 0 : 1,
  }));
  crud('store', 'store_items', ['name', 'icon', 'price', 'kind', 'needs_approval', 'active'], (b) => ({
    name: need(b, 'name'), icon: b.icon || 'gift', price: Math.max(0, Number(b.price) || 0),
    kind: ['reward', 'swap', 'request_pass', 'streak_freeze'].includes(b.kind) ? b.kind : 'reward', needs_approval: bool(b.needs_approval),
    active: b.active === false || b.active === 0 ? 0 : 1,
  }));
  crud('quests', 'quest_pool', ['text', 'icon', 'needs_proof', 'active'], (b) => ({
    text: need(b, 'text'), icon: b.icon || 'map-trifold', needs_proof: bool(b.needs_proof), active: b.active === false || b.active === 0 ? 0 : 1,
  }));

  r.get('/overview', wrap(() => ({
    users: db.prepare('SELECT COUNT(*) AS n FROM users WHERE is_active=1').get().n,
    no_password: db.prepare('SELECT display_name FROM users WHERE is_active=1 AND password_hash IS NULL').all().map((x) => x.display_name),
    open_chores: db.prepare("SELECT COUNT(*) AS n FROM chores WHERE status='open'").get().n,
    waiting_approval: db.prepare("SELECT COUNT(*) AS n FROM chores WHERE status='submitted'").get().n,
    ledger: db.prepare("SELECT l.*, u.display_name FROM ledger l JOIN users u ON u.id=l.user_id WHERE l.status<>'void' ORDER BY l.id DESC LIMIT 60").all(),
  })));
  return r;
}
