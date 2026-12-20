// Favor bounties: "who'll bring me water for 15 points?" Posted on the feed, paid from the
// poster's own points (held at posting). Bids are open for 30 minutes; the poster may pick any bid,
// otherwise the lowest bid wins when the window closes. The winner is paid when the poster confirms.
import { fail, getSettings, hold, refund, addLedger, feed, nameOf, nowIso, requireParent } from './core.js';

const getB = (db, id) => db.prepare('SELECT * FROM bounties WHERE id=?').get(id) || fail('הבקשה לא נמצאה', 404);

export function postBounty(ctx, user, { text, max_points }) {
  const max = Math.floor(Number(max_points));
  if (!text?.trim() || !(max > 0)) fail('צריך תיאור וסכום');
  const s = getSettings(ctx.db);
  return ctx.db.transaction(() => {
    const closes = new Date(ctx.now().getTime() + s.bounty_window_min * 60000).toISOString();
    const id = ctx.db.prepare("INSERT INTO bounties (poster_id, text, max_points, closes_at, status, created_at) VALUES (?,?,?,?,'bidding',?)")
      .run(user.id, text.trim(), max, closes, nowIso(ctx)).lastInsertRowid;
    const lid = hold(ctx, user.id, max, 'bounty_hold', 'bounty', id, text.trim());
    ctx.db.prepare('UPDATE bounties SET hold_ledger_id=? WHERE id=?').run(lid, id);
    feed(ctx, { userId: user.id, text: `${user.display_name} מחפש/ת טובה: ${text.trim()} · עד ${max} נק׳ · ${s.bounty_window_min} דק׳ להציע`, icon: 'handshake', refType: 'bounty', refId: id });
    ctx.notify(ctx.db.prepare("SELECT id FROM users WHERE is_active=1 AND id<>? AND role='member'").all(user.id).map((r) => r.id),
      { title: 'טובה תמורת נקודות', body: `${user.display_name}: ${text.trim()} (עד ${max})`, url: '/app/#feed' });
    return id;
  })();
}

export function bid(ctx, user, id, amount) {
  const b = getB(ctx.db, id);
  const a = Math.floor(Number(amount));
  if (b.status !== 'bidding' || new Date(b.closes_at) <= ctx.now()) fail('ההצעות נסגרו');
  if (b.poster_id === user.id) fail('אי אפשר להציע על הבקשה של עצמך');
  if (!(a > 0) || a > b.max_points) fail(`ההצעה צריכה להיות בין 1 ל-${b.max_points}`);
  ctx.db.prepare('INSERT INTO bids (bounty_id, user_id, amount, created_at) VALUES (?,?,?,?) ON CONFLICT(bounty_id, user_id) DO UPDATE SET amount=excluded.amount, created_at=excluded.created_at')
    .run(id, user.id, a, nowIso(ctx));
  ctx.notify([b.poster_id], { title: 'הצעה חדשה', body: `${user.display_name} מוכן/ה ב-${a} נק׳`, url: '/app/#feed' });
}

function award(ctx, b, bidRow) {
  ctx.db.prepare("UPDATE bounties SET status='awarded', winner_bid_id=? WHERE id=?").run(bidRow.id, b.id);
  refund(ctx, b.poster_id, b.max_points - bidRow.amount, 'refund', 'bounty', b.id, 'יתרת טובה');
  feed(ctx, { text: `${nameOf(ctx.db, bidRow.user_id)} זכה/תה בטובה של ${nameOf(ctx.db, b.poster_id)} (${bidRow.amount} נק׳)`, icon: 'handshake', refType: 'bounty', refId: b.id });
  ctx.notify([bidRow.user_id], { title: 'זכית בטובה', body: b.text, url: '/app/#feed' });
}

export function pickBid(ctx, user, id, bidId) {
  const b = getB(ctx.db, id);
  if (b.poster_id !== user.id) fail('רק מי שפרסם/ה בוחר/ת', 403);
  if (b.status !== 'bidding') fail('כבר נבחר מישהו');
  const row = ctx.db.prepare('SELECT * FROM bids WHERE id=? AND bounty_id=?').get(bidId, id) || fail('ההצעה לא נמצאה');
  ctx.db.transaction(() => award(ctx, b, row))();
}

// Called by the scheduler: close windows, lowest bid wins (earliest bid breaks a tie).
export function closeBounties(ctx) {
  const due = ctx.db.prepare("SELECT * FROM bounties WHERE status='bidding' AND closes_at <= ?").all(ctx.now().toISOString());
  for (const b of due) {
    ctx.db.transaction(() => {
      const low = ctx.db.prepare('SELECT * FROM bids WHERE bounty_id=? ORDER BY amount ASC, created_at ASC LIMIT 1').get(b.id);
      if (low) award(ctx, b, low);
      else {
        ctx.db.prepare("UPDATE bounties SET status='expired' WHERE id=?").run(b.id);
        refund(ctx, b.poster_id, b.max_points, 'refund', 'bounty', b.id, 'אף אחד לא הציע');
        ctx.notify([b.poster_id], { title: 'אף אחד לא הציע', body: 'הנקודות חזרו אליך', url: '/app/#feed' });
      }
    })();
  }
}

export function completeBounty(ctx, user, id) {
  const b = getB(ctx.db, id);
  if (b.poster_id !== user.id) fail('רק מי שפרסם/ה מאשר/ת', 403);
  if (b.status !== 'awarded') fail('אין זוכה לשלם לו');
  const row = ctx.db.prepare('SELECT * FROM bids WHERE id=?').get(b.winner_bid_id);
  ctx.db.transaction(() => {
    addLedger(ctx, { userId: row.user_id, amount: row.amount, kind: 'bounty', refType: 'bounty', refId: id, note: b.text });
    ctx.db.prepare("UPDATE bounties SET status='done' WHERE id=?").run(id);
    ctx.notify([row.user_id], { title: `+${row.amount} על הטובה`, body: b.text, url: '/app/#home' });
  })();
}

// Poster can cancel while bidding; poster or a parent can cancel after award (refund goes back to poster).
export function cancelBounty(ctx, user, id) {
  const b = getB(ctx.db, id);
  if (b.poster_id !== user.id && user.role !== 'parent') fail('אין הרשאה', 403);
  if (b.status === 'awarded' && b.poster_id === user.id) requireParent(user);
  ctx.db.transaction(() => {
    if (b.status === 'bidding') refund(ctx, b.poster_id, b.max_points, 'refund', 'bounty', id, 'ביטול טובה');
    else if (b.status === 'awarded') {
      const row = ctx.db.prepare('SELECT * FROM bids WHERE id=?').get(b.winner_bid_id);
      refund(ctx, b.poster_id, row.amount, 'refund', 'bounty', id, 'ביטול טובה');
    } else fail('כבר נסגר');
    ctx.db.prepare("UPDATE bounties SET status='cancelled' WHERE id=?").run(id);
  })();
}
