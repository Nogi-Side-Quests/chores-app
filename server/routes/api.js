// JSON API for the phone app (members and parents). The admin panel has its own router.
import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { DATA_DIR } from '../db.js';
import { userFromReq, adminFromReq, startSession, endSession, checkPassword, tooManyTries, noteFail } from '../auth.js';
import { publicKey } from '../push.js';
import { dayKey, addDays, weekStart } from '../time.js';
import { AppError, fail, getSettings, balance, pendingPoints, activeBan, requireParent } from '../rules/core.js';
import * as chores from '../rules/chores.js';
import * as store from '../rules/store.js';
import * as baby from '../rules/babyduty.js';
import * as bounties from '../rules/bounties.js';
import * as social from '../rules/social.js';
import * as personal from '../rules/personal.js';

export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');

export function wrap(fn) {
  return (req, res) => {
    try {
      const out = fn(req, res);
      if (!res.headersSent) res.json(out ?? { ok: true });
    } catch (e) {
      if (e instanceof AppError) return res.status(e.status).json({ error: e.message });
      console.error(e);
      res.status(500).json({ error: 'משהו השתבש בשרת' });
    }
  };
}

const PUBLIC_USER = 'id, display_name, role, avatar, can_baby_duty';

export function apiRouter(ctx) {
  const { db } = ctx;
  const r = express.Router();
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const upload = multer({
    storage: multer.diskStorage({
      destination: UPLOAD_DIR,
      filename: (_req, file, cb) => cb(null, `${crypto.randomBytes(12).toString('hex')}.${{ 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }[file.mimetype] || 'jpg'}`),
    }),
    limits: { fileSize: 8 * 1024 * 1024, files: 1 },
    fileFilter: (_req, file, cb) => cb(null, /^image\/(jpeg|png|webp|gif)$/.test(file.mimetype)),
  });
  const photo = (req) => (req.file ? req.file.filename : null);

  // ---- auth ----
  r.post('/login', wrap((req, res) => {
    const { username = '', password = '' } = req.body || {};
    const key = `${req.ip}|${username.toLowerCase()}`;
    if (tooManyTries(key)) fail('יותר מדי ניסיונות. נסו שוב בעוד רבע שעה', 429);
    const u = db.prepare('SELECT * FROM users WHERE username=? AND is_active=1').get(String(username).trim().toLowerCase());
    if (!u || !checkPassword(String(password), u.password_hash)) { noteFail(key); fail('שם משתמש או סיסמה לא נכונים', 401); }
    startSession(db, res, { userId: u.id });
    return { ok: true };
  }));
  r.post('/logout', wrap((req, res) => { endSession(db, req, res, 'sid'); }));

  // Everything below needs a signed-in family member.
  r.use((req, res, next) => {
    req.user = userFromReq(db, req);
    if (!req.user) return res.status(401).json({ error: 'צריך להתחבר' });
    next();
  });
  const me = (req) => req.user;
  const parent = (req) => { requireParent(req.user); return req.user; };
  const id = (req) => Number(req.params.id);

  r.get('/bootstrap', wrap((req) => {
    const u = me(req);
    const s = getSettings(db);
    const seeAll = u.role === 'parent' || s.balances_public;
    const users = db.prepare(`SELECT ${PUBLIC_USER} FROM users WHERE is_active=1 ORDER BY role DESC, id`).all().map((x) => ({
      ...x, avatar: JSON.parse(x.avatar), level: x.role === 'member' ? social.levelInfo(social.lifetimeXp(db, x.id)).level : null, balance: seeAll || x.id === u.id ? balance(db, x.id) : null,
    }));
    const today = dayKey(ctx.now());
    return {
      me: {
        id: u.id, display_name: u.display_name, role: u.role, avatar: JSON.parse(u.avatar), can_baby_duty: !!u.can_baby_duty,
        balance: balance(db, u.id), pending: pendingPoints(db, u.id), ban: activeBan(db, u.id, ctx.now()) || null,
        goal: store.goalOf(ctx, u.id), streak: chores.streakFor(db, u.id, today) || chores.streakFor(db, u.id, addDays(today, -1)),
        passes: db.prepare("SELECT COUNT(*) AS n FROM inventory WHERE user_id=? AND kind='request_pass' AND status='owned'").get(u.id).n,
        badges: db.prepare('SELECT * FROM badges WHERE user_id=? ORDER BY id DESC').all(u.id),
        level: social.levelInfo(social.lifetimeXp(db, u.id)),
        week: chores.weekStrip(ctx, u.id),
        freezes: db.prepare("SELECT COUNT(*) AS n FROM inventory WHERE user_id=? AND kind='streak_freeze' AND status='owned'").get(u.id).n,
      },
      users,
      dnd: social.dndMap(ctx),
      mood: chores.houseMood(ctx),
      winners: db.prepare('SELECT * FROM weekly_winners WHERE made=0 ORDER BY week_start DESC').all(),
      settings: {
        household_name: s.household_name, baby_name: s.baby_name, chore_points: s.chore_points, balances_public: s.balances_public,
        bounty_window_min: s.bounty_window_min, request_cost: s.request_cost, week_reset_day: s.week_reset_day,
        streak_days: s.streak_days, streak_bonus_pct: s.streak_bonus_pct,
      },
      vapid: publicKey(),
      today,
    };
  }));

  // ---- chores ----
  r.get('/chores', wrap((req) => {
    const today = dayKey(ctx.now());
    return db.prepare(`SELECT * FROM chores WHERE (status IN ('open','submitted') OR (day >= ? AND status <> 'cancelled'))
        AND (kind <> 'personal' OR assignee_id = ?)
        ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'submitted' THEN 1 ELSE 2 END, due_at IS NULL, due_at, id DESC LIMIT 400`).all(addDays(today, -1), me(req).id);
  }));
  r.post('/chores', wrap((req) => ({ id: chores.assignChore(ctx, parent(req), req.body) })));
  r.delete('/chores/:id', wrap((req) => chores.cancelChore(ctx, parent(req), id(req))));
  r.post('/chores/:id/grab', wrap((req) => chores.grabChore(ctx, me(req), id(req))));
  r.post('/chores/:id/submit', upload.single('photo'), wrap((req) => chores.submitChore(ctx, me(req), id(req), { note: req.body?.note || null, photoPath: photo(req) })));
  r.post('/chores/:id/approve', wrap((req) => chores.approveChore(ctx, parent(req), id(req), { points: req.body?.points ?? null })));
  r.post('/chores/:id/reject', wrap((req) => chores.rejectChore(ctx, parent(req), id(req), req.body?.note)));
  r.post('/bonus', upload.single('photo'), wrap((req) => ({ id: chores.logBonus(ctx, me(req), { ...req.body, photoPath: photo(req) }) })));
  r.get('/mood', wrap(() => chores.houseMood(ctx)));

  // ---- personal to-dos (private to their owner) ----
  r.get('/personal', wrap((req) => personal.listPersonal(ctx, me(req))));
  r.post('/personal', wrap((req) => ({ id: personal.addPersonal(ctx, me(req), req.body || {}) })));
  r.post('/personal/:id/check', wrap((req) => personal.checkPersonal(ctx, me(req), id(req), req.body?.done !== false)));
  r.delete('/personal/:id', wrap((req) => personal.removePersonal(ctx, me(req), id(req))));

  // ---- approvals inbox ----
  r.get('/approvals', wrap((req) => {
    const u = me(req);
    const swapsForMe = db.prepare("SELECT * FROM swaps WHERE status='pending_target' AND to_user=?").all(u.id);
    if (u.role !== 'parent') return { swaps_for_me: swapsForMe };
    return {
      swaps_for_me: swapsForMe,
      chores: db.prepare("SELECT * FROM chores WHERE status='submitted' ORDER BY submitted_at").all(),
      uses: db.prepare("SELECT * FROM inventory WHERE status='pending' AND kind='reward' ORDER BY requested_at").all(),
      swaps: db.prepare("SELECT * FROM swaps WHERE status='pending_parent' ORDER BY id").all(),
      requests: db.prepare("SELECT * FROM requests WHERE status='pending' ORDER BY id").all(),
      quests: db.prepare("SELECT * FROM quest_assignments WHERE status='submitted' ORDER BY id").all(),
      suggestions: db.prepare("SELECT * FROM suggestions WHERE status='pending' ORDER BY id").all(),
      complaints: db.prepare('SELECT * FROM complaints ORDER BY is_read, id DESC LIMIT 50').all(),
      penalties: db.prepare("SELECT * FROM penalties WHERE kind='ban' AND lifted=0 AND until > ? ORDER BY until").all(ctx.now().toISOString()),
    };
  }));

  // ---- points ----
  r.get('/leaderboard', wrap((req) => social.leaderboard(ctx, req.query.period || 'week')));
  r.get('/ledger', wrap((req) => {
    const target = req.query.user ? Number(req.query.user) : me(req).id;
    if (target !== me(req).id && me(req).role !== 'parent' && !getSettings(db).balances_public) fail('היתרות פרטיות', 403);
    return db.prepare("SELECT * FROM ledger WHERE user_id=? AND status <> 'void' ORDER BY id DESC LIMIT 100").all(target);
  }));
  r.post('/penalties', wrap((req) => social.penalize(ctx, parent(req), req.body || {})));
  r.post('/penalties/:id/lift', wrap((req) => social.liftBan(ctx, parent(req), id(req))));

  // ---- store, goals, swaps, requests ----
  r.get('/store', wrap((req) => ({
    items: db.prepare('SELECT * FROM store_items WHERE active=1 ORDER BY price').all(),
    purchases: db.prepare('SELECT * FROM purchases WHERE user_id=? ORDER BY id DESC LIMIT 30').all(me(req).id),
    inventory: db.prepare("SELECT * FROM inventory WHERE user_id=? AND (status <> 'used' OR decided_at > ?) ORDER BY status DESC, id DESC").all(me(req).id, new Date(ctx.now().getTime() - 14 * 86400000).toISOString()),
    requests: db.prepare('SELECT * FROM requests WHERE user_id=? ORDER BY id DESC LIMIT 30').all(me(req).id),
    swaps: db.prepare('SELECT * FROM swaps WHERE from_user=? OR to_user=? ORDER BY id DESC LIMIT 30').all(me(req).id, me(req).id),
  })));
  r.post('/store/:id/buy', wrap((req) => ({ id: store.buy(ctx, me(req), id(req)) })));
  r.post('/inventory/:id/use', wrap((req) => ({ status: store.useItem(ctx, me(req), id(req), req.body?.note || null) })));
  r.post('/inventory/:id/:verdict(approve|decline)', wrap((req) => store.decideUse(ctx, parent(req), id(req), req.params.verdict === 'approve')));
  r.post('/goal', wrap((req) => store.setGoal(ctx, me(req), req.body?.item_id ? Number(req.body.item_id) : null)));
  r.post('/swaps', wrap((req) => ({ id: store.proposeSwap(ctx, me(req), req.body || {}) })));
  r.post('/swaps/:id/:verdict(accept|decline)', wrap((req) => store.answerSwap(ctx, me(req), id(req), req.params.verdict === 'accept')));
  r.post('/requests', wrap((req) => ({ id: store.createRequest(ctx, me(req), req.body || {}) })));
  r.post('/requests/:id/:verdict(approve|decline)', wrap((req) => store.decideRequest(ctx, parent(req), id(req), req.params.verdict === 'approve', req.body?.answer || null)));

  // ---- feed, bounties ----
  r.get('/feed', wrap((req) => {
    const before = Number(req.query.before) || 1e15;
    const posts = db.prepare('SELECT * FROM posts WHERE id < ? ORDER BY id DESC LIMIT 40').all(before);
    const reacts = db.prepare('SELECT * FROM reactions WHERE post_id=?');
    const bounty = db.prepare('SELECT * FROM bounties WHERE id=?');
    const bids = db.prepare('SELECT * FROM bids WHERE bounty_id=? ORDER BY amount, created_at');
    return posts.map((p) => ({
      ...p,
      reactions: reacts.all(p.id),
      bounty: p.ref_type === 'bounty' ? { ...bounty.get(p.ref_id), bids: bids.all(p.ref_id) } : null,
    }));
  }));
  r.post('/feed', wrap((req) => ({ id: social.post(ctx, me(req), req.body || {}) })));
  r.post('/feed/:id/react', wrap((req) => {
    const emoji = ['clap', 'lol', 'heart', 'fire'].includes(req.body?.emoji) ? req.body.emoji : '';
    if (!emoji) db.prepare('DELETE FROM reactions WHERE post_id=? AND user_id=?').run(id(req), me(req).id);
    else db.prepare('INSERT INTO reactions (post_id, user_id, emoji) VALUES (?,?,?) ON CONFLICT(post_id, user_id) DO UPDATE SET emoji=excluded.emoji').run(id(req), me(req).id, emoji);
  }));
  r.delete('/feed/:id', wrap((req) => {
    const p = db.prepare('SELECT * FROM posts WHERE id=?').get(id(req)) || fail('לא נמצא', 404);
    if (p.user_id !== me(req).id && me(req).role !== 'parent') fail('אפשר למחוק רק פוסט שלך', 403);
    if (p.kind === 'auto') fail('אי אפשר למחוק עדכון אוטומטי');
    db.prepare('DELETE FROM posts WHERE id=?').run(p.id);
  }));
  r.post('/bounties', wrap((req) => ({ id: bounties.postBounty(ctx, me(req), req.body || {}) })));
  r.post('/bounties/:id/bid', wrap((req) => bounties.bid(ctx, me(req), id(req), req.body?.amount)));
  r.post('/bounties/:id/pick', wrap((req) => bounties.pickBid(ctx, me(req), id(req), Number(req.body?.bid_id))));
  r.post('/bounties/:id/complete', wrap((req) => bounties.completeBounty(ctx, me(req), id(req))));
  r.post('/bounties/:id/cancel', wrap((req) => bounties.cancelBounty(ctx, me(req), id(req))));

  // ---- calendar & schedules ----
  r.get('/calendar', wrap((req) => {
    const s = getSettings(db);
    const from = req.query.from || weekStart(ctx.now(), s.week_reset_day);
    const to = req.query.to || addDays(from, 13);
    const fromIso = new Date(`${from}T00:00:00`).toISOString();
    const toIso = new Date(`${addDays(to, 1)}T00:00:00`).toISOString();
    return {
      from, to,
      events: db.prepare('SELECT * FROM events WHERE start_at < ? AND COALESCE(end_at, start_at) >= ? ORDER BY start_at').all(toIso, fromIso),
      shifts: db.prepare("SELECT * FROM shifts WHERE status <> 'cancelled' AND day BETWEEN ? AND ? ORDER BY start_at").all(from, to),
      chores: db.prepare("SELECT id, title, icon, assignee_id, day, due_at, status, kind FROM chores WHERE day BETWEEN ? AND ? AND status <> 'cancelled' AND kind <> 'personal'").all(from, to),
      schedules: db.prepare('SELECT * FROM schedules ORDER BY user_id, weekday, start_time').all(),
    };
  }));
  r.post('/events', wrap((req) => {
    const b = req.body || {};
    if (!b.title?.trim() || !b.start_at) fail('צריך שם ותאריך');
    const ev = db.prepare('INSERT INTO events (title, start_at, end_at, all_day, member_ids, created_by) VALUES (?,?,?,?,?,?)')
      .run(b.title.trim(), new Date(b.start_at).toISOString(), b.end_at ? new Date(b.end_at).toISOString() : null, b.all_day ? 1 : 0,
        JSON.stringify(b.member_ids || []), me(req).id).lastInsertRowid;
    ctx.db.prepare("INSERT INTO posts (user_id, kind, text, icon, ref_type, ref_id, created_at) VALUES (?, 'auto', ?, 'calendar-blank', 'event', ?, ?)")
      .run(me(req).id, `${me(req).display_name} הוסיף/ה ליומן: ${b.title.trim()} (${new Date(b.start_at).toLocaleDateString('he-IL')})`, ev, ctx.now().toISOString());
    return { id: ev };
  }));
  r.delete('/events/:id', wrap((req) => {
    const ev = db.prepare('SELECT * FROM events WHERE id=?').get(id(req)) || fail('לא נמצא', 404);
    if (ev.created_by !== me(req).id && me(req).role !== 'parent') fail('רק מי שיצר/ה או הורה', 403);
    db.prepare('DELETE FROM events WHERE id=?').run(ev.id);
  }));
  // Default: each person edits their own weekly schedule; parents can edit anyone's.
  r.put('/schedules/:userId', wrap((req) => {
    const target = Number(req.params.userId);
    if (target !== me(req).id) parent(req);
    const blocks = Array.isArray(req.body?.blocks) ? req.body.blocks : fail('חסרות שעות');
    db.transaction(() => {
      db.prepare('DELETE FROM schedules WHERE user_id=?').run(target);
      const ins = db.prepare('INSERT INTO schedules (user_id, weekday, start_time, end_time, kind, label) VALUES (?,?,?,?,?,?)');
      for (const b of blocks) {
        if (!(b.weekday >= 0 && b.weekday <= 6) || !/^\d\d:\d\d$/.test(b.start_time) || !/^\d\d:\d\d$/.test(b.end_time) || b.start_time >= b.end_time) fail('שעה לא תקינה');
        ins.run(target, b.weekday, b.start_time, b.end_time, ['work', 'school', 'other'].includes(b.kind) ? b.kind : 'other', b.label || null);
      }
    })();
  }));

  // ---- baby duty ----
  r.get('/shifts', wrap(() => ({
    shifts: db.prepare("SELECT * FROM shifts WHERE status <> 'cancelled' AND end_at >= ? ORDER BY start_at LIMIT 100").all(new Date(ctx.now().getTime() - 2 * 86400000).toISOString()),
    usage: baby.usage(ctx),
    caretakers: baby.caretakers(db).map((c) => c.id),
  })));
  r.post('/shifts', wrap((req) => ({ id: baby.createShift(ctx, parent(req), req.body || {}) })));
  r.post('/shifts/:id/claim', wrap((req) => baby.claimShift(ctx, me(req), id(req))));
  r.post('/shifts/:id/complete', wrap((req) => baby.completeShift(ctx, parent(req), id(req))));
  r.post('/shifts/:id/cancel', wrap((req) => baby.cancelShift(ctx, parent(req), id(req))));
  r.post('/shifts/check', wrap((req) => {
    const b = req.body || {};
    const start = new Date(b.start_at); const end = new Date(b.end_at);
    return Object.fromEntries(baby.caretakers(db).map((c) => [c.id, baby.whyCannotTake(ctx, { parentId: me(req).id, caretakerId: c.id, start, end })]));
  }));

  // ---- side quests, dinner ----
  r.get('/quests', wrap((req) => {
    const s = getSettings(db);
    const ws = weekStart(ctx.now(), s.week_reset_day);
    return {
      mine: db.prepare('SELECT * FROM quest_assignments WHERE user_id=? AND week_start=?').get(me(req).id, ws) || null,
      week: db.prepare("SELECT user_id, status FROM quest_assignments WHERE week_start=?").all(ws), // others see status, never the quest itself
      badges: db.prepare('SELECT user_id, COUNT(*) AS n FROM badges GROUP BY user_id').all(),
    };
  }));
  r.post('/quests/:id/submit', upload.single('photo'), wrap((req) => social.submitQuest(ctx, me(req), id(req), { proof_text: req.body?.proof_text || null, photoPath: photo(req) })));
  r.post('/quests/:id/:verdict(approve|reject)', wrap((req) => social.decideQuest(ctx, parent(req), id(req), req.params.verdict === 'approve')));
  r.post('/dinner/:week/choice', wrap((req) => social.chooseDinner(ctx, me(req), req.params.week, String(req.body?.choice || '').slice(0, 200))));
  r.post('/dinner/:week/:userId/made', wrap((req) => social.dinnerMade(ctx, parent(req), req.params.week, Number(req.params.userId))));

  // ---- boxes ----
  r.post('/suggestions', wrap((req) => social.suggest(ctx, me(req), req.body || {})));
  r.post('/suggestions/:id/:verdict(approve|decline)', wrap((req) => social.decideSuggestion(ctx, parent(req), id(req), req.params.verdict === 'approve')));
  // The complaint route reads the session only to stop strangers posting. It never stores or logs who.
  r.post('/complaints', wrap((req) => social.complain(ctx, req.body?.text)));
  r.post('/complaints/:id/read', wrap((req) => { parent(req); db.prepare('UPDATE complaints SET is_read=1 WHERE id=?').run(id(req)); }));

  // ---- push ----
  r.post('/push/subscribe', wrap((req) => {
    const s = req.body || {};
    if (!s.endpoint || !s.keys) fail('מנוי לא תקין');
    db.prepare('INSERT INTO push_subs (endpoint, user_id, keys) VALUES (?,?,?) ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id, keys=excluded.keys')
      .run(s.endpoint, me(req).id, JSON.stringify(s.keys));
  }));
  return r;
}

// Photos are private: any signed-in family member (or the admin) can see them, nobody else.
export function uploadsHandler(db) {
  return (req, res) => {
    if (!userFromReq(db, req) && !adminFromReq(db, req)) return res.status(401).end();
    const name = req.params.name;
    if (!/^[a-f0-9]{24}\.(jpg|png|webp|gif)$/.test(name)) return res.status(404).end();
    res.sendFile(path.join(UPLOAD_DIR, name), { headers: { 'Cache-Control': 'private, max-age=86400' } }, (err) => err && !res.headersSent && res.status(404).end());
  };
}
