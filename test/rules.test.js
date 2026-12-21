process.env.TZ = 'Asia/Jerusalem';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { seed } from '../server/seed.js';
import { balance, addLedger, activeBan, setSettings } from '../server/rules/core.js';
import * as chores from '../server/rules/chores.js';
import * as store from '../server/rules/store.js';
import * as baby from '../server/rules/babyduty.js';
import * as bounties from '../server/rules/bounties.js';
import * as social from '../server/rules/social.js';
import { weekStart } from '../server/time.js';

function setup(start = '2026-12-20T08:00:00+02:00') {
  const db = openDb(':memory:');
  seed(db);
  let now = new Date(start);
  const sent = [];
  const ctx = { db, now: () => now, random: () => 0.1, notify: (ids, m) => sent.push({ ids, ...m }) };
  const u = Object.fromEntries(db.prepare('SELECT * FROM users').all().map((x) => [x.username, x]));
  return { db, ctx, u, sent, setNow: (iso) => { now = new Date(iso); }, advance: (min) => { now = new Date(now.getTime() + min * 60000); } };
}

test('week starts on Saturday', () => {
  assert.equal(weekStart('2026-12-20', 6), '2026-12-19'); // Sunday -> previous Saturday
  assert.equal(weekStart('2026-12-19', 6), '2026-12-19');
  assert.equal(weekStart('2026-12-25', 6), '2026-12-19'); // Friday
});

test('chore: submit -> pending, approve -> balance + leaderboard', () => {
  const { ctx, u, db } = setup();
  chores.generateDay(ctx);
  assert.equal(chores.generateDay(ctx), false, 'idempotent');
  const c = db.prepare("SELECT * FROM chores WHERE assignee_id=? AND kind='recurring' LIMIT 1").get(u.gefen.id);
  chores.submitChore(ctx, u.gefen, c.id);
  assert.equal(balance(db, u.gefen.id), 0);
  chores.approveChore(ctx, u.orly, c.id);
  assert.equal(balance(db, u.gefen.id), c.points);
  const lb = social.leaderboard(ctx, 'week');
  assert.equal(lb.rows.find((r) => r.id === u.gefen.id).earned, c.points);
  assert.throws(() => chores.approveChore(ctx, u.gefen, c.id), /רק הורים/);
});

test('photo proof is enforced per chore', () => {
  const { ctx, u, db } = setup();
  const id = chores.assignChore(ctx, u.arik, { title: 'test', points: 5, assignee_id: u.ariel.id, photo_required: true });
  assert.throws(() => chores.submitChore(ctx, u.ariel, id), /תמונה/);
  chores.submitChore(ctx, u.ariel, id, { photoPath: 'abc.jpg' });
  assert.equal(db.prepare('SELECT status FROM chores WHERE id=?').get(id).status, 'submitted');
});

test('overdue: reminder, then grabbable, grabber earns, owner forfeits, no deduction', () => {
  const { ctx, u, db, advance } = setup('2026-12-20T10:00:00+02:00');
  addLedger(ctx, { userId: u.gefen.id, amount: 50, kind: 'test' });
  const id = chores.assignChore(ctx, u.orly, { title: 'dishes', points: 10, assignee_id: u.gefen.id, due_at: '2026-12-20T11:00:00+02:00' });
  advance(61); chores.escalateOverdue(ctx);
  assert.equal(db.prepare('SELECT overdue_stage FROM chores WHERE id=?').get(id).overdue_stage, 1);
  advance(60); chores.escalateOverdue(ctx);
  assert.equal(db.prepare('SELECT grabbable FROM chores WHERE id=?').get(id).grabbable, 1);
  assert.throws(() => chores.grabChore(ctx, u.gefen, id), /שלך/);
  chores.grabChore(ctx, u.ariel, id);
  assert.throws(() => chores.grabChore(ctx, u.lia, id), /כבר תפס/);
  advance(24 * 60); chores.escalateOverdue(ctx);
  assert.equal(balance(db, u.gefen.id), 50, 'no deduction when someone grabbed');
  chores.submitChore(ctx, u.ariel, id);
  chores.approveChore(ctx, u.orly, id);
  assert.equal(balance(db, u.ariel.id), 10);
});

test('overdue nobody grabbed: deduction, floor at zero, ban when empty', () => {
  const { ctx, u, db, advance } = setup('2026-12-20T10:00:00+02:00');
  addLedger(ctx, { userId: u.ariel.id, amount: 4, kind: 'test' });
  chores.assignChore(ctx, u.orly, { title: 'trash', points: 10, assignee_id: u.ariel.id, due_at: '2026-12-20T11:00:00+02:00' });
  advance(60 + 721); chores.escalateOverdue(ctx);
  assert.equal(balance(db, u.ariel.id), 0);
  assert.ok(activeBan(db, u.ariel.id, ctx.now()), 'banned when empty');
  assert.throws(() => store.buy(ctx, u.ariel, 1), /חסום/);
});

test('store: buying is instant, USING a privilege needs a parent', () => {
  const { ctx, u, db } = setup();
  addLedger(ctx, { userId: u.lia.id, amount: 200, kind: 'test' });
  const movie = db.prepare("SELECT * FROM store_items WHERE price=100").get();
  const inv = store.buy(ctx, u.lia, movie.id);
  assert.equal(balance(db, u.lia.id), 100, 'points leave at purchase');
  assert.equal(db.prepare('SELECT status FROM inventory WHERE id=?').get(inv).status, 'owned', 'no parent needed to buy');
  assert.equal(store.useItem(ctx, u.lia, inv, 'Saturday night'), 'pending');
  assert.throws(() => store.useItem(ctx, u.lia, inv), /מחכה/);
  assert.throws(() => store.decideUse(ctx, u.gefen, inv, true), /רק הורים/);
  store.decideUse(ctx, u.orly, inv, false);
  assert.equal(db.prepare('SELECT status FROM inventory WHERE id=?').get(inv).status, 'owned', 'a no returns the privilege');
  assert.equal(balance(db, u.lia.id), 100, 'a no costs nothing extra');
  store.useItem(ctx, u.lia, inv);
  store.decideUse(ctx, u.arik, inv, true);
  assert.equal(db.prepare('SELECT status FROM inventory WHERE id=?').get(inv).status, 'used');
  assert.throws(() => store.useItem(ctx, u.lia, inv), /כבר מימשת/);
  // request pass: bought instantly, used by sending a request; a declined request returns the pass
  const pass = db.prepare("SELECT * FROM store_items WHERE kind='request_pass'").get();
  store.buy(ctx, u.lia, pass.id);
  const rid = store.createRequest(ctx, u.lia, { text: 'going out', pay: 'pass' });
  assert.equal(balance(db, u.lia.id), 40);
  store.decideRequest(ctx, u.arik, rid, false);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM inventory WHERE user_id=? AND kind='request_pass' AND status='owned'").get(u.lia.id).n, 1, 'pass returned');
  store.setGoal(ctx, u.lia, movie.id);
  assert.equal(store.goalOf(ctx, u.lia.id).pct, 40);
});

test('chore swap: uses a bought swap privilege, target accepts, parent approves, chores exchange', () => {
  const { ctx, u, db } = setup();
  addLedger(ctx, { userId: u.gefen.id, amount: 100, kind: 'test' });
  const a = chores.assignChore(ctx, u.orly, { title: 'A', points: 5, assignee_id: u.gefen.id });
  const b = chores.assignChore(ctx, u.orly, { title: 'B', points: 5, assignee_id: u.ariel.id });
  assert.throws(() => store.proposeSwap(ctx, u.gefen, { kind: 'chore', from_ref: a, to_user: u.ariel.id, to_ref: b }), /לקנות/);
  store.buy(ctx, u.gefen, db.prepare("SELECT id FROM store_items WHERE kind='swap'").get().id);
  assert.equal(balance(db, u.gefen.id), 60);
  const sid = store.proposeSwap(ctx, u.gefen, { kind: 'chore', from_ref: a, to_user: u.ariel.id, to_ref: b });
  store.answerSwap(ctx, u.ariel, sid, true);
  store.answerSwap(ctx, u.arik, sid, true);
  assert.equal(db.prepare('SELECT assignee_id FROM chores WHERE id=?').get(a).assignee_id, u.ariel.id);
  assert.equal(db.prepare('SELECT assignee_id FROM chores WHERE id=?').get(b).assignee_id, u.gefen.id);
  assert.equal(db.prepare("SELECT status FROM inventory WHERE kind='swap' AND user_id=?").get(u.gefen.id).status, 'used');
});

test('baby duty: 2 days per parent per caretaker, work hours block, open shift claim', () => {
  const { ctx, u, db } = setup('2026-12-20T08:00:00+02:00'); // Sunday
  const mk = (day, who = u.nogi.id, p = u.orly) => baby.createShift(ctx, p, { start_at: `${day}T18:00:00+02:00`, end_at: `${day}T21:00:00+02:00`, reason: 'outing', assignee_id: who });
  mk('2026-12-20'); mk('2026-12-21');
  assert.throws(() => mk('2026-12-22'), /2 ימים/);
  mk('2026-12-22', u.nogi.id, u.arik); // other parent has their own 2 days
  // Lia works Wednesdays 17-22
  db.prepare("INSERT INTO schedules (user_id, weekday, start_time, end_time, kind) VALUES (?, 3, '17:00', '22:00', 'work')").run(u.lia.id);
  assert.throws(() => mk('2026-12-23', u.lia.id), /עבודה/);
  // Open shift on Wednesday: Nogi is used up with Orly, Lia works -> nobody can take it
  assert.throws(() => baby.createShift(ctx, u.orly, { start_at: '2026-12-23T18:00:00+02:00', end_at: '2026-12-23T20:00:00+02:00' }), /אף אחד/);
  const open = baby.createShift(ctx, u.orly, { start_at: '2026-12-24T09:00:00+02:00', end_at: '2026-12-24T12:00:00+02:00' });
  assert.throws(() => baby.claimShift(ctx, u.nogi, open), /2 ימים/);
  baby.claimShift(ctx, u.lia, open);
  baby.completeShift(ctx, u.orly, open);
  assert.equal(balance(db, u.lia.id), 25);
});

test('bounty: hold max, lowest bid wins at close, winner paid, difference refunded', () => {
  const { ctx, u, db, advance } = setup();
  addLedger(ctx, { userId: u.gefen.id, amount: 50, kind: 'test' });
  const id = bounties.postBounty(ctx, u.gefen, { text: 'bring water', max_points: 20 });
  assert.equal(balance(db, u.gefen.id), 30);
  bounties.bid(ctx, u.ariel, id, 12);
  bounties.bid(ctx, u.lia, id, 8);
  assert.throws(() => bounties.bid(ctx, u.lia, id, 25), /בין 1/);
  advance(31); bounties.closeBounties(ctx);
  const b = db.prepare('SELECT * FROM bounties WHERE id=?').get(id);
  assert.equal(b.status, 'awarded');
  assert.equal(balance(db, u.gefen.id), 42);
  bounties.completeBounty(ctx, u.gefen, id);
  assert.equal(balance(db, u.lia.id), 8);
});

test('streak bonus after 7 days', () => {
  const { ctx, u, db, setNow } = setup();
  for (let d = 14; d <= 20; d++) {
    setNow(`2026-12-${d}T12:00:00+02:00`);
    const id = chores.assignChore(ctx, u.orly, { title: `d${d}`, points: 10, assignee_id: u.gefen.id });
    chores.submitChore(ctx, u.gefen, id);
    chores.approveChore(ctx, u.orly, id);
  }
  assert.equal(balance(db, u.gefen.id), 70 + 5); // day 7 earns +50%
});

test('side quests: one per member, badge, monthly boost', () => {
  const { ctx, u, db, setNow } = setup('2026-12-20T12:00:00+02:00');
  social.closeWeek(ctx);
  const rows = db.prepare('SELECT * FROM quest_assignments').all();
  assert.equal(rows.length, 4, 'members only by default');
  assert.equal(new Set(rows.map((r) => r.quest_id)).size, 4, 'different quest per person');
  const q = rows.find((r) => r.user_id === u.gefen.id);
  social.submitQuest(ctx, u.gefen, q.id, { proof_text: 'done' });
  social.decideQuest(ctx, u.orly, q.id, true);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM badges WHERE user_id=?').get(u.gefen.id).n, 1);
  setNow('2027-01-01T09:00:00+02:00');
  social.monthlyBoost(ctx);
  assert.equal(balance(db, u.gefen.id), 100);
});

test('weekly winner picks dinner', () => {
  const { ctx, u, db, setNow } = setup('2026-12-20T12:00:00+02:00');
  const id = chores.assignChore(ctx, u.orly, { title: 'x', points: 20, assignee_id: u.ariel.id });
  chores.submitChore(ctx, u.ariel, id);
  chores.approveChore(ctx, u.orly, id);
  setNow('2026-12-26T10:00:00+02:00'); // next Saturday
  social.closeWeek(ctx);
  const w = db.prepare('SELECT * FROM weekly_winners').all();
  assert.deepEqual(w.map((x) => x.user_id), [u.ariel.id]);
  social.chooseDinner(ctx, u.ariel, w[0].week_start, 'סושי');
  assert.throws(() => social.chooseDinner(ctx, u.gefen, w[0].week_start, 'פיצה'), /אין לך/);
});

test('complaints never store the sender', () => {
  const { ctx, db } = setup();
  social.complain(ctx, 'something');
  const cols = db.prepare('PRAGMA table_info(complaints)').all().map((c) => c.name);
  assert.deepEqual(cols, ['id', 'text', 'created_day', 'is_read']);
});

test('settings are editable', () => {
  const { ctx, db } = setup();
  setSettings(db, { baby_shift_points: 30 });
  assert.throws(() => setSettings(db, { nope: 1 }), /לא מוכרת/);
  assert.ok(ctx);
});

test('personal to-dos: private daily check-offs with history, no points, honorable-mention badge', async () => {
  const personal = await import('../server/rules/personal.js');
  const { ctx, u, db, setNow } = setup('2026-12-18T09:00:00+02:00');
  const dogs = personal.addPersonal(ctx, u.nogi, { title: 'feed the dogs', repeat: 'daily' });
  const once = personal.addPersonal(ctx, u.nogi, { title: 'text grandma', repeat: 'once' });
  personal.checkPersonal(ctx, u.nogi, dogs);
  setNow('2026-12-20T09:00:00+02:00');            // skipped the 19th
  personal.checkPersonal(ctx, u.nogi, dogs);
  personal.checkPersonal(ctx, u.nogi, once);
  assert.throws(() => personal.checkPersonal(ctx, u.gefen, dogs), /לא שלך/);
  const list = personal.listPersonal(ctx, u.nogi, 3);
  const d = list.items.find((i) => i.id === dogs);
  assert.deepEqual(d.history, [true, false, true]);
  assert.equal(list.items.find((i) => i.id === once).done_on, '2026-12-20');
  assert.throws(() => personal.checkPersonal(ctx, u.nogi, once), /כבר סומן/);
  personal.checkPersonal(ctx, u.nogi, dogs, false);  // un-check today
  assert.equal(personal.listPersonal(ctx, u.nogi).items.find((i) => i.id === dogs).done_today, false);
  assert.equal(balance(db, u.nogi.id), 0, 'never any points');
  assert.equal(chores.streakFor(db, u.nogi.id, '2026-12-20'), 0, 'personal items never count toward the chore streak');
  // Badge: a full week (Sat 26th .. Fri 1st) with every daily item checked -> honorable mention
  for (let i = 0; i < 7; i++) {
    setNow(new Date(Date.parse('2026-12-26T10:00:00+02:00') + i * 86400000).toISOString());
    personal.checkPersonal(ctx, u.nogi, dogs);
  }
  setNow('2027-01-02T10:00:00+02:00');
  personal.weeklyPersonalBadges(ctx);
  const badge = db.prepare("SELECT * FROM badges WHERE user_id=? AND ref_type='personal'").get(u.nogi.id);
  assert.equal(badge?.label, 'אחריות אישית');
  assert.equal(balance(db, u.nogi.id), 0, 'the badge gives no points');
  assert.equal(social.leaderboard(ctx, 'week').rows.find((r) => r.id === u.nogi.id).earned, 0);
});

test('levels: XP from earned points, spending never lowers a level', () => {
  assert.deepEqual(social.levelInfo(0), { xp: 0, level: 1, into: 0, need: 100, title: 'מתחיל/ה' });
  assert.equal(social.levelInfo(100).level, 2);
  assert.equal(social.levelInfo(249).level, 2);
  assert.equal(social.levelInfo(250).level, 3);
  const { ctx, u, db } = setup();
  const id = chores.assignChore(ctx, u.orly, { title: 'x', points: 20, assignee_id: u.gefen.id });
  chores.submitChore(ctx, u.gefen, id);
  chores.approveChore(ctx, u.orly, id);
  assert.equal(social.lifetimeXp(db, u.gefen.id), 20);
  addLedger(ctx, { userId: u.gefen.id, amount: 50, kind: 'admin_adjust' }); // not earned: no XP
  store.buy(ctx, u.gefen, db.prepare('SELECT id FROM store_items WHERE price=30').get().id);
  assert.equal(social.lifetimeXp(db, u.gefen.id), 20, 'spending and admin fixes never change XP');
});

test('streak freeze: bought in the store, used automatically on a missed day', () => {
  const { ctx, u, db, setNow } = setup();
  const doDay = (day) => {
    setNow(`${day}T12:00:00+02:00`);
    const id = chores.assignChore(ctx, u.orly, { title: day, points: 10, assignee_id: u.ariel.id });
    chores.submitChore(ctx, u.ariel, id);
    chores.approveChore(ctx, u.orly, id);
  };
  doDay('2026-12-14'); doDay('2026-12-15'); doDay('2026-12-16');
  addLedger(ctx, { userId: u.ariel.id, amount: 50, kind: 'admin_adjust' });
  const freeze = db.prepare("SELECT * FROM store_items WHERE kind='streak_freeze'").get();
  store.buy(ctx, u.ariel, freeze.id);
  assert.throws(() => store.useItem(ctx, u.ariel, db.prepare("SELECT id FROM inventory WHERE kind='streak_freeze'").get().id), /לבד/);
  // 17th missed; on the morning of the 18th the freeze covers it
  setNow('2026-12-18T07:00:00+02:00');
  chores.applyStreakFreezes(ctx);
  doDay('2026-12-18');
  assert.equal(chores.streakFor(db, u.ariel.id, '2026-12-18'), 4, 'streak survives the frozen day');
  assert.equal(db.prepare("SELECT status FROM inventory WHERE kind='streak_freeze'").get().status, 'used');
  // no freeze left: the next miss breaks it
  setNow('2026-12-20T07:00:00+02:00');
  chores.applyStreakFreezes(ctx);
  doDay('2026-12-20');
  assert.equal(chores.streakFor(db, u.ariel.id, '2026-12-20'), 1);
});

test('house mood: calm before anything is due, drops with overdue chores', () => {
  const { ctx, u, advance } = setup('2026-12-20T08:00:00+02:00');
  chores.assignChore(ctx, u.orly, { title: 'evening', points: 10, assignee_id: u.gefen.id, due_at: '2026-12-20T20:00:00+02:00' });
  assert.ok(chores.houseMood(ctx).score >= 60, 'nothing due yet: calm');
  advance(13 * 60);
  assert.ok(chores.houseMood(ctx).score < 45, 'past due and not done: Pirur gets angry');
});
