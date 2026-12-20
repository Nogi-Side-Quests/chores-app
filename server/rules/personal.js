// Personal to-dos: each person's own private checklist ("did I feed the dogs? text grandma?").
// Daily items reset every day and keep one check row per day as history; one-off items are done once.
// They never earn points and never touch the leaderboard. Keeping up with them earns an
// honorable-mention badge ("אחריות אישית") at the end of the week instead.
import { dayKey, addDays, weekStart } from '../time.js';
import { fail, getSettings, feed, nameOf, nowIso, job } from './core.js';

const getItem = (db, id) => db.prepare('SELECT * FROM personal_items WHERE id=?').get(id) || fail('לא נמצא', 404);

export function addPersonal(ctx, user, { title, icon = 'check-circle', repeat = 'daily' }) {
  if (!title?.trim()) fail('מה לעקוב אחרי?');
  return ctx.db.prepare('INSERT INTO personal_items (user_id, title, icon, repeat, created_at) VALUES (?,?,?,?,?)')
    .run(user.id, title.trim().slice(0, 120), /^[a-z0-9-]{1,40}$/.test(icon) ? icon : 'check-circle', repeat === 'once' ? 'once' : 'daily', nowIso(ctx)).lastInsertRowid;
}

export function removePersonal(ctx, user, id) {
  const it = getItem(ctx.db, id);
  if (it.user_id !== user.id) fail('זה לא שלך', 403);
  ctx.db.prepare('UPDATE personal_items SET active=0 WHERE id=?').run(id);
}

export function checkPersonal(ctx, user, id, done = true) {
  const it = getItem(ctx.db, id);
  if (it.user_id !== user.id) fail('זה לא שלך', 403);
  if (!it.active) fail('הפריט הוסר');
  const today = dayKey(ctx.now());
  if (done) {
    if (it.repeat === 'once' && ctx.db.prepare('SELECT 1 FROM personal_checks WHERE item_id=?').get(id)) fail('כבר סומן');
    ctx.db.prepare('INSERT OR IGNORE INTO personal_checks (item_id, day, done_at) VALUES (?,?,?)').run(id, today, nowIso(ctx));
  } else {
    ctx.db.prepare('DELETE FROM personal_checks WHERE item_id=? AND day=?').run(id, today);
  }
}

// A "perfect day": every daily item that existed that day was checked.
function perfectDays(db, userId, from, to) {
  const items = db.prepare("SELECT * FROM personal_items WHERE user_id=? AND active=1 AND repeat='daily'").all(userId);
  if (!items.length) return 0;
  const checked = db.prepare('SELECT 1 FROM personal_checks WHERE item_id=? AND day=?');
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const due = items.filter((it) => dayKey(new Date(it.created_at)) <= d);
    if (due.length && due.every((it) => checked.get(it.id, d))) n++;
  }
  return n;
}

// The person's list with today's state and the last `days` days of history (oldest first).
export function listPersonal(ctx, user, days = 14) {
  const s = getSettings(ctx.db);
  const today = dayKey(ctx.now());
  const from = addDays(today, -(days - 1));
  const items = ctx.db.prepare('SELECT * FROM personal_items WHERE user_id=? AND active=1 ORDER BY repeat, id').all(user.id);
  const checks = ctx.db.prepare('SELECT day FROM personal_checks WHERE item_id=? AND day >= ?');
  const ever = ctx.db.prepare('SELECT day FROM personal_checks WHERE item_id=? ORDER BY day LIMIT 1');
  const daysList = Array.from({ length: days }, (_, i) => addDays(from, i));
  const ws = weekStart(today, s.week_reset_day);
  return {
    today, days: daysList,
    week: { perfect_days: perfectDays(ctx.db, user.id, ws, today), target: s.personal_badge_days },
    badges: ctx.db.prepare("SELECT COUNT(*) AS n FROM badges WHERE user_id=? AND ref_type='personal'").get(user.id).n,
    items: items.map((it) => {
      const done = new Set(checks.all(it.id, from).map((c) => c.day));
      const createdDay = dayKey(new Date(it.created_at));
      let streak = 0;
      if (it.repeat === 'daily') for (let d = done.has(today) ? today : addDays(today, -1); done.has(d); d = addDays(d, -1)) streak++;
      return {
        ...it,
        done_today: done.has(today),
        done_on: it.repeat === 'once' ? ever.get(it.id)?.day ?? null : null,
        history: it.repeat === 'daily' ? daysList.map((d) => (d < createdDay ? null : done.has(d))) : null,
        streak: it.repeat === 'daily' ? streak : null,
      };
    }),
  };
}

// Week close: enough perfect days -> "personal responsibility" honorable mention. No points, ever.
export function weeklyPersonalBadges(ctx) {
  const s = getSettings(ctx.db);
  const prev = addDays(weekStart(ctx.now(), s.week_reset_day), -7);
  job(ctx, `personal:${prev}`, () => {
    const users = ctx.db.prepare("SELECT DISTINCT user_id FROM personal_items WHERE active=1 AND repeat='daily'").all();
    for (const { user_id: uid } of users) {
      const n = perfectDays(ctx.db, uid, prev, addDays(prev, 6));
      if (n < s.personal_badge_days) continue;
      ctx.db.prepare("INSERT INTO badges (user_id, label, icon, ref_type, created_at) VALUES (?, 'אחריות אישית', 'hand-heart', 'personal', ?)").run(uid, nowIso(ctx));
      feed(ctx, { userId: uid, text: `ציון לשבח: ${nameOf(ctx.db, uid)} עמד/ה ברשימה האישית ${n} ימים השבוע`, icon: 'hand-heart', refType: 'personal' });
      ctx.notify([uid], { title: 'ציון לשבח: אחריות אישית', body: `${n} ימים מושלמים השבוע`, url: '/app/#chores' });
    }
  });
}
