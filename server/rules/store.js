// Reward store, savings goals, chore/shift swaps and requests.
import {
  fail, getSettings, hold, refund, feed, nameOf, parentIds, requireParent, getUser, balance, assertNotBanned,
} from './core.js';
import { whyCannotTake } from './babyduty.js';

const one = (db, table, id) => db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id) || fail('לא נמצא', 404);

export function buy(ctx, user, itemId) {
  const item = one(ctx.db, 'store_items', itemId);
  if (!item.active) fail('הפריט לא זמין');
  if (item.kind === 'swap') fail('החלפת מטלה נעשית ממסך המטלות (כפתור "החלפה")');
  return ctx.db.transaction(() => {
    const status = item.needs_approval ? 'pending' : 'approved';
    const pid = ctx.db.prepare('INSERT INTO purchases (user_id, item_id, item_name, price, status) VALUES (?,?,?,?,?)')
      .run(user.id, item.id, item.name, item.price, status).lastInsertRowid;
    const lid = hold(ctx, user.id, item.price, 'purchase', 'purchase', pid, item.name);
    ctx.db.prepare('UPDATE purchases SET hold_ledger_id=? WHERE id=?').run(lid, pid);
    if (status === 'approved') deliver(ctx, pid);
    else ctx.notify(parentIds(ctx.db), { title: 'קנייה מחכה לאישור 🛒', body: `${user.display_name}: ${item.name}`, url: '/app/#approve' });
    return pid;
  })();
}

function deliver(ctx, pid) {
  const p = one(ctx.db, 'purchases', pid);
  const item = p.item_id ? ctx.db.prepare('SELECT * FROM store_items WHERE id=?').get(p.item_id) : null;
  if (item?.kind === 'request_pass') ctx.db.prepare("INSERT INTO inventory (user_id, kind, purchase_id) VALUES (?, 'request_pass', ?)").run(p.user_id, pid);
  feed(ctx, { userId: p.user_id, text: `${nameOf(ctx.db, p.user_id)} קנה/תה בחנות: ${p.item_name}`, icon: item?.icon ?? '🎁', refType: 'purchase', refId: pid });
  ctx.notify([p.user_id], { title: 'הקנייה אושרה 🎁', body: p.item_name, url: '/app/#store' });
}

export function decidePurchase(ctx, parent, pid, approve) {
  requireParent(parent);
  const p = one(ctx.db, 'purchases', pid);
  if (p.status !== 'pending') fail('כבר טופל');
  ctx.db.transaction(() => {
    ctx.db.prepare('UPDATE purchases SET status=?, decided_by=? WHERE id=?').run(approve ? 'approved' : 'declined', parent.id, pid);
    if (approve) deliver(ctx, pid);
    else {
      refund(ctx, p.user_id, p.price, 'refund', 'purchase', pid, `החזר: ${p.item_name}`);
      ctx.notify([p.user_id], { title: 'הקנייה לא אושרה', body: `${p.item_name} — הנקודות חזרו אליך`, url: '/app/#store' });
    }
  })();
}

export function setGoal(ctx, user, itemId) {
  if (!itemId) return ctx.db.prepare('DELETE FROM goals WHERE user_id=?').run(user.id);
  one(ctx.db, 'store_items', itemId);
  ctx.db.prepare('INSERT INTO goals (user_id, item_id) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET item_id=excluded.item_id').run(user.id, itemId);
}

export function goalOf(ctx, userId) {
  const g = ctx.db.prepare('SELECT i.* FROM goals g JOIN store_items i ON i.id=g.item_id WHERE g.user_id=?').get(userId);
  if (!g) return null;
  const bal = balance(ctx.db, userId);
  return { item: g, balance: bal, pct: Math.min(100, Math.round((100 * bal) / Math.max(1, g.price))) };
}

// ---------- swaps (chore swap is a store item; shift swaps between caretakers use the same rule) ----------
function swapPrice(db) {
  const item = db.prepare("SELECT * FROM store_items WHERE kind='swap' AND active=1 ORDER BY id LIMIT 1").get();
  if (!item) fail('החלפות לא זמינות כרגע בחנות');
  return item.price;
}

export function proposeSwap(ctx, user, { kind, from_ref, to_user, to_ref = null }) {
  const target = getUser(ctx.db, to_user);
  if (!target || target.id === user.id || target.role !== 'member') fail('צריך לבחור עם מי להחליף');
  if (kind === 'chore') {
    const c = one(ctx.db, 'chores', from_ref);
    if (c.assignee_id !== user.id || c.status !== 'open') fail('אפשר להחליף רק מטלה פתוחה שלך');
    if (to_ref) {
      const t = one(ctx.db, 'chores', to_ref);
      if (t.assignee_id !== target.id || t.status !== 'open') fail('המטלה השנייה לא פתוחה');
    }
  } else if (kind === 'shift') {
    const sh = one(ctx.db, 'shifts', from_ref);
    if (sh.assignee_id !== user.id || sh.status !== 'assigned') fail('אפשר להחליף רק משמרת שלך');
    if (!target.can_baby_duty) fail(`${target.display_name} לא בתורנות`);
    if (to_ref) {
      const t = one(ctx.db, 'shifts', to_ref);
      if (t.assignee_id !== target.id || t.status !== 'assigned') fail('המשמרת השנייה לא פעילה');
    }
  } else fail('סוג החלפה לא מוכר');
  const price = swapPrice(ctx.db);
  return ctx.db.transaction(() => {
    const id = ctx.db.prepare("INSERT INTO swaps (kind, from_user, to_user, from_ref, to_ref, price, status) VALUES (?,?,?,?,?,?,'pending_target')")
      .run(kind, user.id, target.id, from_ref, to_ref, price).lastInsertRowid;
    const lid = hold(ctx, user.id, price, 'swap', 'swap', id, 'החלפה');
    ctx.db.prepare('UPDATE swaps SET hold_ledger_id=? WHERE id=?').run(lid, id);
    ctx.notify([target.id], { title: 'הצעת החלפה 🔄', body: `${user.display_name} רוצה להחליף איתך`, url: '/app/#approve' });
    return id;
  })();
}

function executeSwap(ctx, sw) {
  const { db } = ctx;
  if (sw.kind === 'chore') {
    db.prepare('UPDATE chores SET assignee_id=?, original_assignee_id=? WHERE id=?').run(sw.to_user, sw.to_user, sw.from_ref);
    if (sw.to_ref) db.prepare('UPDATE chores SET assignee_id=?, original_assignee_id=? WHERE id=?').run(sw.from_user, sw.from_user, sw.to_ref);
  } else {
    const a = one(db, 'shifts', sw.from_ref);
    const why = whyCannotTake(ctx, { parentId: a.created_by, caretakerId: sw.to_user, start: new Date(a.start_at), end: new Date(a.end_at), ignoreShiftId: a.id });
    if (why) fail(why);
    if (sw.to_ref) {
      const b = one(db, 'shifts', sw.to_ref);
      const why2 = whyCannotTake(ctx, { parentId: b.created_by, caretakerId: sw.from_user, start: new Date(b.start_at), end: new Date(b.end_at), ignoreShiftId: b.id });
      if (why2) fail(why2);
      db.prepare('UPDATE shifts SET assignee_id=? WHERE id=?').run(sw.from_user, b.id);
    }
    db.prepare('UPDATE shifts SET assignee_id=? WHERE id=?').run(sw.to_user, a.id);
  }
}

export function answerSwap(ctx, user, id, accept) {
  const sw = one(ctx.db, 'swaps', id);
  ctx.db.transaction(() => {
    if (sw.status === 'pending_target') {
      if (user.id !== sw.to_user) fail('ההחלפה לא מחכה לך', 403);
      if (accept) {
        ctx.db.prepare("UPDATE swaps SET status='pending_parent' WHERE id=?").run(id);
        ctx.notify(parentIds(ctx.db), { title: 'החלפה מחכה לאישור 🔄', body: `${nameOf(ctx.db, sw.from_user)} ↔ ${user.display_name}`, url: '/app/#approve' });
        return;
      }
    } else if (sw.status === 'pending_parent') {
      requireParent(user);
      if (accept) {
        executeSwap(ctx, sw);
        ctx.db.prepare("UPDATE swaps SET status='approved', decided_by=? WHERE id=?").run(user.id, id);
        feed(ctx, { text: `${nameOf(ctx.db, sw.from_user)} ו${nameOf(ctx.db, sw.to_user)} החליפו ${sw.kind === 'chore' ? 'מטלות' : 'משמרות'} 🔄`, icon: '🔄', refType: 'swap', refId: id });
        ctx.notify([sw.from_user, sw.to_user], { title: 'ההחלפה אושרה 🔄', body: '', url: '/app/#chores' });
        return;
      }
    } else fail('כבר טופל');
    ctx.db.prepare("UPDATE swaps SET status='declined', decided_by=? WHERE id=?").run(user.id, id);
    refund(ctx, sw.from_user, sw.price, 'refund', 'swap', id, 'החזר החלפה');
    ctx.notify([sw.from_user], { title: 'ההחלפה לא יצאה לפועל', body: 'הנקודות חזרו אליך', url: '/app/#chores' });
  })();
}

// ---------- requests: ask the parents for something that costs their money or time ----------
export function createRequest(ctx, user, { text, pay = 'points' }) {
  if (!text?.trim()) fail('מה הבקשה?');
  assertNotBanned(ctx, user.id);
  const s = getSettings(ctx.db);
  return ctx.db.transaction(() => {
    let invId = null;
    let cost = 0;
    if (pay === 'pass') {
      const inv = ctx.db.prepare("SELECT * FROM inventory WHERE user_id=? AND kind='request_pass' AND used=0 ORDER BY id LIMIT 1").get(user.id);
      if (!inv) fail('אין לך כרטיס בקשה. אפשר לקנות בחנות או לשלם בנקודות');
      ctx.db.prepare('UPDATE inventory SET used=1 WHERE id=?').run(inv.id);
      invId = inv.id;
    } else cost = s.request_cost;
    const id = ctx.db.prepare("INSERT INTO requests (user_id, text, paid_with, cost, inventory_id, status) VALUES (?,?,?,?,?,'pending')")
      .run(user.id, text.trim(), pay === 'pass' ? 'pass' : 'points', cost, invId).lastInsertRowid;
    if (cost) {
      const lid = hold(ctx, user.id, cost, 'request', 'request', id, 'בקשה');
      ctx.db.prepare('UPDATE requests SET hold_ledger_id=? WHERE id=?').run(lid, id);
    }
    ctx.notify(parentIds(ctx.db), { title: 'בקשה חדשה 🙋', body: `${user.display_name}: ${text.trim()}`, url: '/app/#approve' });
    return id;
  })();
}

export function decideRequest(ctx, parent, id, approve, answer = null) {
  requireParent(parent);
  const r = one(ctx.db, 'requests', id);
  if (r.status !== 'pending') fail('כבר טופל');
  ctx.db.transaction(() => {
    ctx.db.prepare('UPDATE requests SET status=?, answer=?, decided_by=? WHERE id=?').run(approve ? 'approved' : 'declined', answer, parent.id, id);
    if (!approve) {
      if (r.paid_with === 'pass') ctx.db.prepare('UPDATE inventory SET used=0 WHERE id=?').run(r.inventory_id);
      else refund(ctx, r.user_id, r.cost, 'refund', 'request', id, 'החזר בקשה');
    }
    feed(ctx, { userId: r.user_id, text: `הבקשה של ${nameOf(ctx.db, r.user_id)} ${approve ? 'אושרה ✅' : 'לא אושרה'}: ${r.text}${answer ? ` — "${answer}"` : ''}`, icon: '🙋', refType: 'request', refId: id });
    ctx.notify([r.user_id], { title: approve ? 'הבקשה אושרה! ✅' : 'הבקשה נדחתה', body: answer || r.text, url: '/app/#store' });
  })();
}
