// Baby duty: parents (Orly/Arik) need someone to watch the baby when they work or go out.
// Rules: only caretakers (can_baby_duty) take shifts; each parent may use each caretaker at most
// N days per week (default 2); never during the caretaker's own work/school hours;
// open shifts go to whoever claims first, and that claim uses one of their days with that parent.
import { dayKey, weekStart, addDays, weekdayOf, hhmm } from '../time.js';
import { fail, getSettings, getUser, requireParent, addLedger, feed, nameOf, nowIso } from './core.js';

const getShift = (db, id) => db.prepare('SELECT * FROM shifts WHERE id=?').get(id) || fail('המשמרת לא נמצאה', 404);
export const caretakers = (db) => db.prepare('SELECT * FROM users WHERE can_baby_duty=1 AND is_active=1').all();

function overlapsSchedule(db, userId, start, end) {
  // Check each local day the shift touches against that weekday's schedule blocks.
  for (let day = dayKey(start); day <= dayKey(end); day = addDays(day, 1)) {
    const blocks = db.prepare('SELECT * FROM schedules WHERE user_id=? AND weekday=?').all(userId, weekdayOf(day));
    const from = day === dayKey(start) ? hhmm(start) : '00:00';
    const to = day === dayKey(end) ? hhmm(end) : '23:59';
    for (const b of blocks) if (b.start_time < to && from < b.end_time) return b;
  }
  return null;
}

// Returns null when allowed, or a Hebrew reason when not.
export function whyCannotTake(ctx, { parentId, caretakerId, start, end, ignoreShiftId = null }) {
  const { db } = ctx;
  const s = getSettings(db);
  const u = getUser(db, caretakerId);
  if (!u?.can_baby_duty) return `${u?.display_name ?? 'המשתמש'} לא בתורנות ${s.baby_name}`;
  const day = dayKey(start);
  const ws = weekStart(day, s.week_reset_day);
  const days = db.prepare(`SELECT DISTINCT day FROM shifts WHERE created_by=? AND assignee_id=? AND status IN ('assigned','done')
      AND day BETWEEN ? AND ? AND id <> ?`).all(parentId, caretakerId, ws, addDays(ws, 6), ignoreShiftId ?? -1).map((r) => r.day);
  if (!days.includes(day) && days.length >= s.baby_max_days_per_parent)
    return `${u.display_name} כבר נתן/ה ל${nameOf(db, parentId)} ${s.baby_max_days_per_parent} ימים השבוע`;
  const block = overlapsSchedule(db, caretakerId, start, end);
  if (block) return `${u.display_name} ב${block.kind === 'work' ? 'עבודה' : block.kind === 'school' ? 'בית ספר' : 'עיסוק אחר'} בשעות האלה (${block.start_time}–${block.end_time})`;
  const clash = db.prepare(`SELECT 1 FROM shifts WHERE assignee_id=? AND status='assigned' AND start_at < ? AND end_at > ? AND id <> ?`)
    .get(caretakerId, end.toISOString(), start.toISOString(), ignoreShiftId ?? -1);
  if (clash) return `${u.display_name} כבר במשמרת אחרת בזמן הזה`;
  return null;
}

export function createShift(ctx, parent, { start_at, end_at, reason = 'outing', assignee_id = null, note = null }) {
  requireParent(parent);
  const start = new Date(start_at);
  const end = new Date(end_at);
  if (!(start < end)) fail('שעת הסיום צריכה להיות אחרי ההתחלה');
  const s = getSettings(ctx.db);
  if (assignee_id) {
    const why = whyCannotTake(ctx, { parentId: parent.id, caretakerId: assignee_id, start, end });
    if (why) fail(why);
  } else {
    const anyone = caretakers(ctx.db).some((c) => !whyCannotTake(ctx, { parentId: parent.id, caretakerId: c.id, start, end }));
    if (!anyone) fail('אף אחד לא פנוי למשמרת הזו (נגמרו הימים או שכולם עסוקים)');
  }
  const id = ctx.db.prepare(`INSERT INTO shifts (day, start_at, end_at, reason, note, created_by, assignee_id, status, points, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(dayKey(start), start.toISOString(), end.toISOString(), reason, note, parent.id,
    assignee_id, assignee_id ? 'assigned' : 'open', s.baby_shift_points, nowIso(ctx)).lastInsertRowid;
  const when = `${start.toLocaleDateString('he-IL')} ${hhmm(start)}–${hhmm(end)}`;
  if (assignee_id) {
    ctx.notify([assignee_id], { title: `משמרת ${s.baby_name}`, body: `${parent.display_name} צריך/ה אותך ${when}`, url: '/app/#baby' });
  } else {
    feed(ctx, { userId: parent.id, text: `משמרת ${s.baby_name} פתוחה: ${when} · ${s.baby_shift_points} נק׳ — הראשון/ה שתופס/ת לוקח/ת`, icon: 'baby', refType: 'shift', refId: id });
    ctx.notify(caretakers(ctx.db).map((c) => c.id), { title: 'משמרת פתוחה', body: when, url: '/app/#baby' });
  }
  return id;
}

export function claimShift(ctx, user, id) {
  const sh = getShift(ctx.db, id);
  if (sh.status !== 'open') fail('מישהו כבר לקח את המשמרת');
  const why = whyCannotTake(ctx, { parentId: sh.created_by, caretakerId: user.id, start: new Date(sh.start_at), end: new Date(sh.end_at) });
  if (why) fail(why);
  const r = ctx.db.prepare("UPDATE shifts SET assignee_id=?, status='assigned' WHERE id=? AND status='open'").run(user.id, id);
  if (!r.changes) fail('מישהו כבר לקח את המשמרת');
  feed(ctx, { userId: user.id, text: `${user.display_name} לקח/ה את משמרת ${getSettings(ctx.db).baby_name}`, icon: 'baby', refType: 'shift', refId: id });
  ctx.notify([sh.created_by], { title: 'המשמרת נתפסה', body: `${user.display_name} לוקח/ת אותה`, url: '/app/#baby' });
}

export function completeShift(ctx, parent, id) {
  requireParent(parent);
  const sh = getShift(ctx.db, id);
  if (sh.status !== 'assigned') fail('אין משמרת פעילה לסגור');
  ctx.db.transaction(() => {
    const ledgerId = addLedger(ctx, { userId: sh.assignee_id, amount: sh.points, kind: 'baby_shift', refType: 'shift', refId: id, countsEarned: true, earnedDay: sh.day });
    ctx.db.prepare("UPDATE shifts SET status='done', ledger_id=? WHERE id=?").run(ledgerId, id);
    feed(ctx, { userId: sh.assignee_id, text: `${nameOf(ctx.db, sh.assignee_id)} סיים/ה משמרת ${getSettings(ctx.db).baby_name} +${sh.points}`, icon: 'baby', refType: 'shift', refId: id });
    ctx.notify([sh.assignee_id], { title: `+${sh.points} על המשמרת`, body: 'תודה!', url: '/app/#home' });
  })();
}

export function cancelShift(ctx, parent, id) {
  requireParent(parent);
  const sh = getShift(ctx.db, id);
  if (sh.status === 'done') fail('המשמרת כבר נסגרה');
  ctx.db.prepare("UPDATE shifts SET status='cancelled' WHERE id=?").run(id);
  if (sh.assignee_id) ctx.notify([sh.assignee_id], { title: 'המשמרת בוטלה', body: new Date(sh.start_at).toLocaleString('he-IL'), url: '/app/#baby' });
}

// Used days per (parent, caretaker) this week, for the Baby tab's counters.
export function usage(ctx) {
  const s = getSettings(ctx.db);
  const ws = weekStart(ctx.now(), s.week_reset_day);
  const rows = ctx.db.prepare(`SELECT created_by, assignee_id, COUNT(DISTINCT day) AS n FROM shifts
      WHERE status IN ('assigned','done') AND day BETWEEN ? AND ? AND assignee_id IS NOT NULL GROUP BY created_by, assignee_id`)
    .all(ws, addDays(ws, 6));
  return { week_start: ws, max: s.baby_max_days_per_parent, rows };
}
