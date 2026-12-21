// Leaderboards, weekly dinner winner, side quests + badges + monthly boost,
// suggestion box, anonymous complaint box, status posts, penalties.
import { dayKey, weekStart, addDays, periodRange, monthKey, parseDay } from '../time.js';
import {
  fail, getSettings, addLedger, feed, nameOf, parentIds, memberIds, requireParent, deduct, ban, nowIso, job,
} from './core.js';

export function leaderboard(ctx, period = 'week') {
  if (!['week', 'month', 'year'].includes(period)) fail('תקופה לא מוכרת'); // no all-time board, on purpose
  const s = getSettings(ctx.db);
  const [from, to] = periodRange(period, ctx.now(), s.week_reset_day);
  return {
    period, from, to,
    rows: ctx.db.prepare(`SELECT u.id, u.display_name, u.avatar, COALESCE(SUM(l.amount),0) AS earned
        FROM users u LEFT JOIN ledger l ON l.user_id=u.id AND l.status='approved' AND l.counts_earned=1 AND l.earned_day BETWEEN ? AND ?
        WHERE u.is_active=1 AND u.role='member' GROUP BY u.id ORDER BY earned DESC, u.display_name`).all(from, to),
  };
}

function earnedBetween(db, from, to) {
  return db.prepare(`SELECT u.id, COALESCE(SUM(l.amount),0) AS earned FROM users u
      LEFT JOIN ledger l ON l.user_id=u.id AND l.status='approved' AND l.counts_earned=1 AND l.earned_day BETWEEN ? AND ?
      WHERE u.is_active=1 AND u.role='member' GROUP BY u.id ORDER BY earned DESC`).all(from, to);
}

// At each week reset: last week's top earner(s) pick a dinner that a parent makes.
export function closeWeek(ctx) {
  const s = getSettings(ctx.db);
  const thisWeek = weekStart(ctx.now(), s.week_reset_day);
  const prev = addDays(thisWeek, -7);
  job(ctx, `week:${prev}`, () => {
    if (!s.dinner_reward) return;
    const rows = earnedBetween(ctx.db, prev, addDays(prev, 6));
    const top = rows[0]?.earned;
    if (!top) return;
    for (const r of rows.filter((x) => x.earned === top)) {
      ctx.db.prepare('INSERT OR IGNORE INTO weekly_winners (week_start, user_id, earned) VALUES (?,?,?)').run(prev, r.id, r.earned);
      feed(ctx, { userId: r.id, text: ` ${nameOf(ctx.db, r.id)} ניצח/ה את השבוע עם ${r.earned} נק׳ ובוחר/ת ארוחה!`, icon: 'trophy', refType: 'week', refId: null });
      ctx.notify([r.id], { title: 'ניצחת את השבוע', body: 'בחר/י איזו ארוחה הורה מכין', url: '/app/#home' });
    }
  });
  assignQuests(ctx, thisWeek);
}

export function chooseDinner(ctx, user, week, choice) {
  const r = ctx.db.prepare('UPDATE weekly_winners SET dinner_choice=? WHERE week_start=? AND user_id=? AND made=0').run(choice, week, user.id);
  if (!r.changes) fail('אין לך ארוחה לבחור כרגע');
  ctx.notify(parentIds(ctx.db), { title: 'בחירת ארוחת הניצחון', body: `${user.display_name}: ${choice}`, url: '/app/#home' });
}
export function dinnerMade(ctx, parent, week, userId) {
  requireParent(parent);
  ctx.db.prepare('UPDATE weekly_winners SET made=1 WHERE week_start=? AND user_id=?').run(week, userId);
}

// ---------- side quests ----------
function shuffle(ctx, arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(ctx.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function assignQuests(ctx, week) {
  return job(ctx, `quests:${week}`, () => {
    const s = getSettings(ctx.db);
    const pool = ctx.db.prepare('SELECT * FROM quest_pool WHERE active=1').all();
    if (!pool.length) return;
    const users = ctx.db.prepare(`SELECT id FROM users WHERE is_active=1 AND role IN (${s.side_quests_for_parents ? "'member','parent'" : "'member'"})`).all();
    let deck = shuffle(ctx, pool);
    for (const u of users) {
      if (!deck.length) deck = shuffle(ctx, pool); // more people than quests: repeats only once the pool runs out
      const q = deck.pop();
      ctx.db.prepare("INSERT OR IGNORE INTO quest_assignments (user_id, quest_id, quest_text, quest_icon, week_start, status) VALUES (?,?,?,?,?,'open')")
        .run(u.id, q.id, q.text, q.icon, week);
    }
    ctx.notify(users.map((u) => u.id), { title: 'משימת צד חדשה', body: 'יש לך משימה סודית לשבוע', url: '/app/#quests' });
  });
}

export function submitQuest(ctx, user, id, { proof_text = null, photoPath = null }) {
  const q = ctx.db.prepare('SELECT * FROM quest_assignments WHERE id=?').get(id) || fail('לא נמצא', 404);
  if (q.user_id !== user.id) fail('זו לא המשימה שלך', 403);
  if (q.status !== 'open') fail('כבר נשלח');
  ctx.db.prepare("UPDATE quest_assignments SET status='submitted', proof_text=?, photo_path=? WHERE id=?").run(proof_text, photoPath, id);
  ctx.notify(parentIds(ctx.db), { title: 'משימת צד לבדיקה', body: `${user.display_name}: ${q.quest_text}`, url: '/app/#approve' });
}

export function decideQuest(ctx, parent, id, approve) {
  requireParent(parent);
  const q = ctx.db.prepare('SELECT * FROM quest_assignments WHERE id=?').get(id) || fail('לא נמצא', 404);
  if (q.status !== 'submitted') fail('אין מה לבדוק');
  ctx.db.transaction(() => {
    if (!approve) {
      ctx.db.prepare("UPDATE quest_assignments SET status='open' WHERE id=?").run(id);
      ctx.notify([q.user_id], { title: 'משימת הצד צריכה עוד קצת', body: q.quest_text, url: '/app/#quests' });
      return;
    }
    ctx.db.prepare("UPDATE quest_assignments SET status='approved', approved_by=?, approved_at=? WHERE id=?").run(parent.id, nowIso(ctx), id);
    ctx.db.prepare("INSERT INTO badges (user_id, label, icon, ref_type, ref_id, created_at) VALUES (?,?,?,'quest',?,?)").run(q.user_id, q.quest_text, q.quest_icon, id, nowIso(ctx));
    const s = getSettings(ctx.db);
    if (s.side_quest_points > 0) addLedger(ctx, { userId: q.user_id, amount: s.side_quest_points, kind: 'quest', refType: 'quest', refId: id, countsEarned: true });
    feed(ctx, { userId: q.user_id, text: `${nameOf(ctx.db, q.user_id)} השלים/ה משימת צד וקיבל/ה תג ${q.quest_icon}`, icon: 'medal', refType: 'quest', refId: id });
    ctx.notify([q.user_id], { title: 'תג חדש', body: q.quest_text, url: '/app/#quests' });
  })();
}

// First day of a new month: whoever finished the most side quests last month gets the boost.
export function monthlyBoost(ctx) {
  const today = dayKey(ctx.now());
  const d = parseDay(`${monthKey(today)}-01`);
  d.setDate(0);
  const prevMonth = monthKey(dayKey(d));
  job(ctx, `boost:${prevMonth}`, () => {
    const s = getSettings(ctx.db);
    const rows = ctx.db.prepare(`SELECT user_id, COUNT(*) AS n FROM quest_assignments WHERE status='approved' AND substr(approved_at,1,7)=?
        GROUP BY user_id ORDER BY n DESC`).all(prevMonth);
    if (!rows.length) return;
    for (const r of rows.filter((x) => x.n === rows[0].n)) {
      addLedger(ctx, { userId: r.user_id, amount: s.side_quest_monthly_boost, kind: 'boost', refType: 'month', countsEarned: true, note: `הכי הרבה משימות צד ב-${prevMonth}` });
      feed(ctx, { userId: r.user_id, text: ` ${nameOf(ctx.db, r.user_id)} מלך/ת משימות הצד של החודש (+${s.side_quest_monthly_boost})`, icon: 'rocket' });
    }
  });
}

// ---------- suggestion box & anonymous complaint box ----------
export function suggest(ctx, user, { kind = 'idea', text }) {
  if (!text?.trim()) fail('מה ההצעה?');
  ctx.db.prepare("INSERT INTO suggestions (user_id, kind, text, status) VALUES (?,?,?,'pending')").run(user.id, kind, text.trim());
  ctx.notify(parentIds(ctx.db), { title: 'הצעה חדשה', body: text.trim(), url: '/app/#approve' });
}
export function decideSuggestion(ctx, parent, id, approve) {
  requireParent(parent);
  const sg = ctx.db.prepare('SELECT * FROM suggestions WHERE id=?').get(id) || fail('לא נמצא', 404);
  ctx.db.prepare('UPDATE suggestions SET status=?, decided_by=? WHERE id=?').run(approve ? 'approved' : 'declined', parent.id, id);
  if (sg.user_id) ctx.notify([sg.user_id], { title: approve ? 'ההצעה שלך התקבלה' : 'ההצעה לא נכנסה הפעם', body: sg.text, url: '/app/#more' });
  if (approve) feed(ctx, { text: `הצעה חדשה נכנסה לבית: ${sg.text}`, icon: 'mailbox' });
}

// No user id, no exact time, no notify text with content preview tied to anyone.
export function complain(ctx, text) {
  if (!text?.trim()) fail('מה רצית לכתוב?');
  ctx.db.prepare('INSERT INTO complaints (text, created_day) VALUES (?, ?)').run(text.trim().slice(0, 2000), dayKey(ctx.now()));
  ctx.notify(parentIds(ctx.db), { title: 'הודעה אנונימית בתיבה', body: 'מישהו כתב משהו לתיבה האנונימית', url: '/app/#approve' });
}

// ---------- feed posts ----------
export function post(ctx, user, { text, status = false, dnd_until = null }) {
  if (!text?.trim()) fail('ריק');
  return feed(ctx, { userId: user.id, text: text.trim().slice(0, 1000), kind: status ? 'status' : 'post', dndUntil: status && dnd_until ? new Date(dnd_until).toISOString() : null });
}
export function dndMap(ctx) {
  const rows = ctx.db.prepare("SELECT user_id, MAX(dnd_until) AS until, text FROM posts WHERE kind='status' AND dnd_until > ? GROUP BY user_id").all(ctx.now().toISOString());
  return Object.fromEntries(rows.map((r) => [r.user_id, { until: r.until, text: r.text }]));
}

// ---------- penalties (parents only) ----------
export function penalize(ctx, parent, { user_id, kind, amount = 0, days = 1, reason }) {
  requireParent(parent);
  if (!reason?.trim()) fail('חייבים לכתוב סיבה — היא מוצגת למי שנענש/ה');
  if (kind === 'deduction') return deduct(ctx, Number(user_id), Math.floor(Number(amount)), reason.trim(), parent.id);
  if (kind === 'ban') return { until: ban(ctx, Number(user_id), Number(days), reason.trim(), parent.id) };
  fail('סוג עונש לא מוכר');
}
export function liftBan(ctx, parent, penaltyId) {
  requireParent(parent);
  ctx.db.prepare("UPDATE penalties SET lifted=1 WHERE id=? AND kind='ban'").run(penaltyId);
}

// ---------- levels ----------
// XP = every point ever earned from the house (the same "earned" rows as the leaderboard),
// so spending never lowers a level. Level 1 needs 100 XP, each next level 50 more.
const TITLES = ['מתחיל/ה', 'עוזר/ת', 'מסדר/ת', 'מנקה מתחיל/ה', 'מנקה מנוסה', 'שומר/ת הבית', 'אלוף/ת הסדר', 'מאסטר/ית הבית', 'אגדה של הבית'];
export function levelInfo(xp) {
  let level = 1;
  let need = 100;
  let into = Math.max(0, xp);
  while (into >= need) { into -= need; level++; need += 50; }
  return { xp, level, into, need, title: TITLES[Math.min(TITLES.length - 1, Math.floor((level - 1) / 2))] };
}
export function lifetimeXp(db, userId) {
  return db.prepare("SELECT COALESCE(SUM(amount),0) AS x FROM ledger WHERE user_id=? AND status='approved' AND counts_earned=1").get(userId).x;
}
