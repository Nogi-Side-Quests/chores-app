// Chores: daily generation, assigning, doing, approving, overdue escalation, streaks, mood.
import { dayKey, atLocal, addDays, weekdayOf, weekStart } from '../time.js';
import {
  fail, getSettings, addLedger, approveLedger, voidLedger, feed, nameOf, parentIds, memberIds,
  requireParent, deduct, nowIso, job, getUser,
} from './core.js';

const getChore = (db, id) => db.prepare('SELECT * FROM chores WHERE id=?').get(id) || fail('המטלה לא נמצאה', 404);
const value = (c) => Math.round(c.points * c.multiplier);

function insertChore(ctx, c) {
  const r = ctx.db.prepare(`INSERT INTO chores (template_id, role_id, title, icon, points, multiplier, kind, assignee_id,
      original_assignee_id, created_by, day, due_at, status, grabbable, photo_required, note, created_at)
    VALUES (@template_id, @role_id, @title, @icon, @points, @multiplier, @kind, @assignee_id, @assignee_id,
      @created_by, @day, @due_at, 'open', @grabbable, @photo_required, @note, @created_at)`).run({
    template_id: null, role_id: null, icon: 'broom', multiplier: 1, assignee_id: null, created_by: null,
    due_at: null, grabbable: 0, photo_required: 0, note: null, ...c, created_at: nowIso(ctx),
  });
  return r.lastInsertRowid;
}

function templateRunsOn(t, day) {
  if (t.recurrence === 'daily') return true;
  if (t.recurrence === 'weekly') return JSON.parse(t.rec_days || '[]').includes(weekdayOf(day));
  if (t.recurrence === 'monthly') return Number(day.slice(8)) === t.rec_monthday;
  return false;
}

// Runs once per day (idempotent through job_runs): recurring chores, role chores, the mystery chore.
export function generateDay(ctx, day = dayKey(ctx.now())) {
  return job(ctx, `day:${day}`, () => {
    const { db } = ctx;
    const s = getSettings(db);
    const templates = db.prepare('SELECT * FROM chore_templates WHERE active=1').all();
    for (const t of templates) {
      if (!t.recurrence || !templateRunsOn(t, day)) continue;
      insertChore(ctx, {
        template_id: t.id, title: t.title, icon: t.icon, points: t.points, kind: 'recurring',
        assignee_id: t.assignee_id, day, due_at: atLocal(day, t.due_time).toISOString(),
        grabbable: t.assignee_id ? 0 : 1, photo_required: t.photo_required,
      });
    }
    for (const r of db.prepare('SELECT * FROM roles WHERE active=1 AND user_id IS NOT NULL').all()) {
      insertChore(ctx, {
        role_id: r.id, title: r.name, icon: r.icon, points: r.points_per_day, kind: 'role',
        assignee_id: r.user_id, day, due_at: atLocal(day, r.due_time).toISOString(), photo_required: r.photo_required,
      });
    }
    // Mystery pool: eligible chores that are NOT already on today's list, so it's never a duplicate.
    const today = new Set(templates.filter((t) => t.recurrence && templateRunsOn(t, day)).map((t) => t.title));
    const eligible = templates.filter((t) => t.mystery_eligible);
    const fresh = eligible.filter((t) => !today.has(t.title));
    const pool = fresh.length ? fresh : eligible;
    if (s.mystery_enabled && pool.length) {
      const t = pool[Math.floor(ctx.random() * pool.length)];
      const id = insertChore(ctx, {
        template_id: t.id, title: t.title, icon: 'question', points: t.points, multiplier: s.mystery_multiplier,
        kind: 'mystery', day, due_at: atLocal(day, '23:59').toISOString(), grabbable: 1, photo_required: t.photo_required,
      });
      feed(ctx, { text: `מטלת המסתורין של היום: ${t.title} — פי ${s.mystery_multiplier} נקודות למי שתופס ראשון!`, icon: 'question', refType: 'chore', refId: id });
      ctx.notify(memberIds(db), { title: 'מטלת מסתורין', body: `${t.title} · פי ${s.mystery_multiplier} נקודות`, url: '/app/#chores' });
    }
  });
}

export function assignChore(ctx, parent, b) {
  requireParent(parent);
  if (!b.title?.trim()) fail('חסרה כותרת');
  const assignee = b.assignee_id ? getUser(ctx.db, b.assignee_id) : null;
  if (b.assignee_id && !assignee) fail('המשתמש לא נמצא');
  const s = getSettings(ctx.db);
  const points = Number(b.points ?? s.chore_points.small);
  const due = b.due_at ? new Date(b.due_at) : null;
  const id = insertChore(ctx, {
    title: b.title.trim(), icon: b.icon || 'push-pin', points, kind: 'assigned', assignee_id: assignee?.id ?? null,
    created_by: parent.id, day: dayKey(due ?? ctx.now()), due_at: due?.toISOString() ?? null,
    grabbable: assignee ? 0 : 1, photo_required: b.photo_required ? 1 : 0, note: b.note || null,
  });
  if (assignee) ctx.notify([assignee.id], { title: 'מטלה חדשה', body: `${b.title} · ${points} נק׳`, url: '/app/#chores' });
  else ctx.notify(memberIds(ctx.db), { title: 'מטלה פתוחה לכולם', body: b.title, url: '/app/#chores' });
  return id;
}

export function cancelChore(ctx, parent, id) {
  requireParent(parent);
  const c = getChore(ctx.db, id);
  if (c.status === 'approved') fail('אי אפשר למחוק מטלה שכבר אושרה');
  if (c.ledger_id) voidLedger(ctx, c.ledger_id);
  ctx.db.prepare("UPDATE chores SET status='cancelled' WHERE id=?").run(id);
}

export function grabChore(ctx, user, id) {
  if (user.role !== 'member') fail('רק בני הבית יכולים לתפוס מטלות', 403);
  const c = getChore(ctx.db, id);
  if (c.original_assignee_id === user.id && c.kind !== 'mystery') fail('זו המטלה שלך — פשוט תעשה אותה');
  const r = ctx.db.prepare("UPDATE chores SET assignee_id=?, grabbed_by=?, grabbable=0 WHERE id=? AND grabbable=1 AND status='open'")
    .run(user.id, user.id, id);
  if (!r.changes) fail('מישהו כבר תפס את זה');
  const owner = c.original_assignee_id && c.original_assignee_id !== user.id ? c.original_assignee_id : null;
  feed(ctx, { userId: user.id, text: `${user.display_name} תפס/ה את "${c.title}"${owner ? ` של ${nameOf(ctx.db, owner)}` : ''}`, icon: 'person-simple-run', refType: 'chore', refId: id });
  if (owner) ctx.notify([owner], { title: 'המטלה שלך נתפסה', body: `${user.display_name} לקח/ה את "${c.title}" והנקודות שלו/ה`, url: '/app/#chores' });
}

export function submitChore(ctx, user, id, { note = null, photoPath = null } = {}) {
  const c = getChore(ctx.db, id);
  if (c.assignee_id !== user.id) fail('זו לא המטלה שלך', 403);
  if (c.status !== 'open') fail('המטלה כבר נשלחה או נסגרה');
  if (c.photo_required && !photoPath) fail('המטלה הזו צריכה תמונה כהוכחה');
  const today = dayKey(ctx.now());
  const ledgerId = addLedger(ctx, {
    userId: user.id, amount: value(c), kind: 'chore', refType: 'chore', refId: id, status: 'pending',
    countsEarned: true, earnedDay: today,
  });
  ctx.db.prepare("UPDATE chores SET status='submitted', submitted_at=?, done_day=?, note=COALESCE(?, note), photo_path=COALESCE(?, photo_path), ledger_id=? WHERE id=?")
    .run(nowIso(ctx), today, note, photoPath, ledgerId, id);
  ctx.notify(parentIds(ctx.db), { title: 'מחכה לאישור', body: `${user.display_name}: ${c.title}`, url: '/app/#approve' });
}

// "By the way" bonus: homework done, praise at school. Logged by the kid, priced by the parent.
export function logBonus(ctx, user, { title, points, note, photoPath }) {
  if (!title?.trim()) fail('מה עשית?');
  const s = getSettings(ctx.db);
  const today = dayKey(ctx.now());
  const id = insertChore(ctx, {
    title: title.trim(), icon: 'star', points: Number(points) || s.chore_points.small, kind: 'bonus',
    assignee_id: user.id, created_by: user.id, day: today, note,
  });
  submitChore(ctx, user, id, { note, photoPath });
  return id;
}

// A day "counts" when the person finished at least one house chore and missed none.
function dayCounts(db, userId, d) {
  const did = db.prepare("SELECT 1 FROM chores WHERE assignee_id=? AND done_day=? AND status IN ('submitted','approved') AND kind <> 'personal' LIMIT 1").get(userId, d);
  // Personal to-dos don't count (they'd make the streak free to farm).
  const missed = db.prepare(`SELECT 1 FROM chores WHERE day=? AND kind NOT IN ('mystery','personal') AND (
      (status='expired' AND original_assignee_id=?) OR (grabbed_by IS NOT NULL AND original_assignee_id=? AND assignee_id<>?)) LIMIT 1`).get(d, userId, userId, userId);
  return !!did && !missed;
}

// Consecutive counting days ending at endDay. A day covered by a streak freeze is skipped
// over: it doesn't add to the streak, but it doesn't break it either.
export function streakFor(db, userId, endDay, maxDays = 120) {
  let streak = 0;
  let d = endDay;
  const frozen = db.prepare('SELECT 1 FROM streak_freezes WHERE user_id=? AND day=?');
  for (let i = 0; i < maxDays; i++) {
    if (dayCounts(db, userId, d)) streak++;
    else if (!frozen.get(userId, d)) break;
    d = addDays(d, -1);
  }
  return streak;
}

// Each morning: anyone who missed yesterday, had a streak going, and owns a streak freeze
// uses one automatically, so the streak survives.
export function applyStreakFreezes(ctx) {
  const yesterday = addDays(dayKey(ctx.now()), -1);
  return job(ctx, `freeze:${yesterday}`, () => {
    const { db } = ctx;
    for (const uid of memberIds(db)) {
      if (dayCounts(db, uid, yesterday)) continue;
      if (db.prepare('SELECT 1 FROM streak_freezes WHERE user_id=? AND day=?').get(uid, yesterday)) continue;
      if (streakFor(db, uid, addDays(yesterday, -1)) === 0) continue;
      const inv = db.prepare("SELECT * FROM inventory WHERE user_id=? AND kind='streak_freeze' AND status='owned' ORDER BY id LIMIT 1").get(uid);
      if (!inv) continue;
      db.prepare("UPDATE inventory SET status='used', use_note=?, requested_at=?, decided_at=? WHERE id=?").run(yesterday, nowIso(ctx), nowIso(ctx), inv.id);
      db.prepare('INSERT INTO streak_freezes (user_id, day, inventory_id) VALUES (?,?,?)').run(uid, yesterday, inv.id);
      ctx.notify([uid], { title: 'הקפאת הרצף נוצלה', body: 'פספסת אתמול, והרצף שלך נשמר', url: '/app/#home' });
    }
  });
}

// The current week (from the reset day), one entry per day: did this person "count" that day?
export function weekStrip(ctx, userId) {
  const s = getSettings(ctx.db);
  const today = dayKey(ctx.now());
  const start = weekStart(today, s.week_reset_day);
  const frozen = ctx.db.prepare('SELECT 1 FROM streak_freezes WHERE user_id=? AND day=?');
  return Array.from({ length: 7 }, (_, i) => {
    const d = addDays(start, i);
    return { day: d, today: d === today, future: d > today, done: d <= today && dayCounts(ctx.db, userId, d), frozen: !!frozen.get(userId, d) };
  });
}

export function approveChore(ctx, parent, id, { points = null } = {}) {
  requireParent(parent);
  const c = getChore(ctx.db, id);
  if (c.status !== 'submitted') fail('אין מה לאשר כאן');
  const tx = ctx.db.transaction(() => {
    if (points != null && c.kind === 'bonus') {
      ctx.db.prepare('UPDATE chores SET points=? WHERE id=?').run(Number(points), id);
      ctx.db.prepare('UPDATE ledger SET amount=? WHERE id=?').run(Number(points), c.ledger_id);
    }
    approveLedger(ctx, c.ledger_id);
    ctx.db.prepare("UPDATE chores SET status='approved', approved_by=?, approved_at=? WHERE id=?").run(parent.id, nowIso(ctx), id);
    const s = getSettings(ctx.db);
    const streak = streakFor(ctx.db, c.assignee_id, c.done_day);
    const earned = points != null && c.kind === 'bonus' ? Number(points) : value(c);
    let bonus = 0;
    if (streak >= s.streak_days) {
      bonus = Math.round((earned * s.streak_bonus_pct) / 100);
      if (bonus > 0) addLedger(ctx, { userId: c.assignee_id, amount: bonus, kind: 'streak', refType: 'chore', refId: id, countsEarned: true, earnedDay: c.done_day, note: `רצף ${streak} ימים` });
    }
    const who = nameOf(ctx.db, c.assignee_id);
    if (c.kind !== 'personal') feed(ctx, { userId: c.assignee_id, text: `${who} סיים/ה "${c.title}" +${earned}${bonus ? ` (+${bonus} בונוס רצף ${streak} ימים)` : ''}`, icon: c.icon, refType: 'chore', refId: id });
    ctx.notify([c.assignee_id], { title: `אושר! +${earned + bonus}`, body: c.title, url: '/app/#home' });
  });
  tx();
}

export function rejectChore(ctx, parent, id, note) {
  requireParent(parent);
  const c = getChore(ctx.db, id);
  if (c.status !== 'submitted') fail('אין מה לדחות כאן');
  voidLedger(ctx, c.ledger_id);
  if (c.kind === 'bonus' || c.kind === 'personal') {
    ctx.db.prepare("UPDATE chores SET status='cancelled', parent_note=? WHERE id=?").run(note || null, id);
  } else {
    ctx.db.prepare("UPDATE chores SET status='open', ledger_id=NULL, done_day=NULL, submitted_at=NULL, parent_note=? WHERE id=?").run(note || null, id);
  }
  ctx.notify([c.assignee_id], { title: 'צריך לתקן משהו', body: `${c.title}${note ? `: ${note}` : ''}`, url: '/app/#chores' });
}

// Overdue ladder: 1) reminder at due time, 2) up for grabs, 3) deduction only if nobody grabbed it.
export function escalateOverdue(ctx) {
  const { db } = ctx;
  const s = getSettings(db);
  const now = ctx.now();
  const rows = db.prepare("SELECT * FROM chores WHERE status='open' AND due_at IS NOT NULL AND due_at <= ? AND kind NOT IN ('bonus','personal')").all(now.toISOString());
  for (const c of rows) {
    const late = (now - new Date(c.due_at)) / 60000;
    // Mystery chores just vanish at midnight; nobody owned them.
    if (c.kind === 'mystery') { db.prepare("UPDATE chores SET status='expired' WHERE id=?").run(c.id); continue; }
    // Open-to-anyone chore that nobody took: expires quietly.
    if (!c.assignee_id) {
      if (late >= s.overdue_deduct_after_min) db.prepare("UPDATE chores SET status='expired' WHERE id=?").run(c.id);
      continue;
    }
    if (c.overdue_stage < 1) {
      db.prepare('UPDATE chores SET overdue_stage=1 WHERE id=?').run(c.id);
      ctx.notify([c.assignee_id], { title: 'תזכורת', body: `"${c.title}" היה אמור להיגמר כבר`, url: '/app/#chores' });
    }
    // A chore someone already grabbed belongs to the grabber now: no further steps.
    if (c.grabbed_by || !c.original_assignee_id) continue;
    if (c.overdue_stage < 2 && late >= s.overdue_grab_after_min) {
      db.prepare('UPDATE chores SET overdue_stage=2, grabbable=1 WHERE id=?').run(c.id);
      feed(ctx, { text: `"${c.title}" של ${nameOf(db, c.assignee_id)} פתוח לתפיסה! מי שעושה — מקבל/ת את הנקודות`, icon: 'target', refType: 'chore', refId: c.id });
      ctx.notify(memberIds(db).filter((u) => u !== c.assignee_id), { title: 'מטלה פתוחה לתפיסה', body: `${c.title} · ${value(c)} נק׳`, url: '/app/#chores' });
    }
    if (c.overdue_stage < 3 && !c.grabbed_by && late >= s.overdue_deduct_after_min) {
      db.transaction(() => {
        db.prepare("UPDATE chores SET overdue_stage=3, status='expired', grabbable=0 WHERE id=?").run(c.id);
        const amount = Math.round((value(c) * s.overdue_deduct_pct) / 100);
        deduct(ctx, c.original_assignee_id, amount, `"${c.title}" לא בוצע ואף אחד לא תפס`);
      })();
    }
  }
}

// House mood 0-100 for today. Only chores that are already due (or already done) count,
// so the house isn't "messy" at 8 AM just because the evening dishes aren't done yet.
export function houseMood(ctx) {
  const today = dayKey(ctx.now());
  const now = ctx.now().toISOString();
  const rows = ctx.db.prepare("SELECT status, due_at FROM chores WHERE day=? AND kind NOT IN ('bonus','personal','mystery') AND status <> 'cancelled'").all(today);
  const total = rows.length;
  const approved = rows.filter((r) => r.status === 'approved').length;
  const submitted = rows.filter((r) => r.status === 'submitted').length;
  const overdue = rows.filter((r) => (r.status === 'open' && r.due_at && r.due_at < now) || r.status === 'expired').length;
  const due = rows.filter((r) => r.status !== 'open' || (r.due_at && r.due_at < now)).length;
  const score = due === 0 ? 70
    : Math.max(0, Math.min(100, Math.round(30 + (70 * (approved + 0.6 * submitted)) / due - 10 * overdue)));
  const levels = [
    [85, 'הבית זורח', 'house-line'], [65, 'הבית מחייך', 'smiley'], [45, 'הבית קצת עקום', 'smiley-meh'],
    [25, 'הבית מתנדנד', 'smiley-nervous'], [0, 'הבית מתפרק!', 'smiley-melting'],
  ];
  const [, label, face] = levels.find(([min]) => score >= min);
  return { score, label, face, total, approved, submitted, overdue };
}
