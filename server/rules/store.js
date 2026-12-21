// Reward store, savings goals, chore/shift swaps and requests.
import {
  fail, getSettings, hold, refund, feed, nameOf, parentIds, requireParent, getUser, balance, assertNotBanned, nowIso,
} from './core.js';
import { whyCannotTake } from './babyduty.js';

const one = (db, table, id) => db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id) || fail('לא נמצא', 404);

// Buying is instant: points leave right away and the privilege lands in the kid's inventory.
// Parents approve USING it (see useItem / decideUse), not buying it.
export function buy(ctx, user, itemId) {
  const item = one(ctx.db, 'store_items', itemId);
  if (!item.active) fail('הפריט לא זמין');
  return ctx.db.transaction(() => {
    const pid = ctx.db.prepare('INSERT INTO purchases (user_id, item_id, item_name, price) VALUES (?,?,?,?)')
      .run(user.id, item.id, item.name, item.price).lastInsertRowid;
    const lid = hold(ctx, user.id, item.price, 'purchase', 'purchase', pid, item.name);
    ctx.db.prepare('UPDATE purchases SET ledger_id=? WHERE id=?').run(lid, pid);
    const invId = ctx.db.prepare('INSERT INTO inventory (user_id, item_id, item_name, icon, kind, needs_approval, purchase_id) VALUES (?,?,?,?,?,?,?)')
      .run(user.id, item.id, item.name, item.icon, item.kind, item.needs_approval, pid).lastInsertRowid;
    feed(ctx, { userId: user.id, text: `${user.display_name} קנה/תה בחנות: ${item.name}`, icon: item.icon, refType: 'purchase', refId: pid });
    return invId;
  })();
}

const getInv = (db, id) => db.prepare('SELECT * FROM inventory WHERE id=?').get(id) || fail('הפריט לא נמצא', 404);

// Use an owned reward (movie night, treat…). Swaps and request passes are used from their own flows.
export function useItem(ctx, user, invId, note = null) {
  const inv = getInv(ctx.db, invId);
  if (inv.user_id !== user.id) fail('זה לא שלך', 403);
  if (inv.status !== 'owned') fail(inv.status === 'pending' ? 'כבר מחכה לאישור הורה' : 'כבר מימשת את זה');
  if (inv.kind === 'swap') fail('החלפה משתמשים בה ממסך המטלות ()');
  if (inv.kind === 'request_pass') fail('כרטיס בקשה משתמשים בו כששולחים בקשה');
  if (inv.kind === 'streak_freeze') fail('הקפאת רצף נוצלת לבד, ביום שפספסת');
  assertNotBanned(ctx, user.id);
  if (!inv.needs_approval) {
    ctx.db.prepare("UPDATE inventory SET status='used', use_note=?, requested_at=?, decided_at=? WHERE id=?").run(note, nowIso(ctx), nowIso(ctx), invId);
    feed(ctx, { userId: user.id, text: `${user.display_name} מימש/ה: ${inv.item_name}`, icon: inv.icon, refType: 'inventory', refId: invId });
    return 'used';
  }
  ctx.db.prepare("UPDATE inventory SET status='pending', use_note=?, requested_at=? WHERE id=?").run(note, nowIso(ctx), invId);
  ctx.notify(parentIds(ctx.db), { title: 'רוצים לממש פריבילגיה', body: `${user.display_name}: ${inv.item_name}${note ? ` (${note})` : ''}`, url: '/app/#approve' });
  return 'pending';
}

// Parent answers a use. A "no" doesn't cost the kid anything: the privilege goes back to them.
export function decideUse(ctx, parent, invId, approve) {
  requireParent(parent);
  const inv = getInv(ctx.db, invId);
  if (inv.status !== 'pending' || inv.kind !== 'reward') fail('אין מה לאשר כאן');
  ctx.db.transaction(() => {
    ctx.db.prepare('UPDATE inventory SET status=?, decided_by=?, decided_at=? WHERE id=?').run(approve ? 'used' : 'owned', parent.id, nowIso(ctx), invId);
    if (approve) feed(ctx, { userId: inv.user_id, text: `${nameOf(ctx.db, inv.user_id)} מימש/ה: ${inv.item_name}`, icon: inv.icon, refType: 'inventory', refId: invId });
    ctx.notify([inv.user_id], { title: approve ? 'אושר!' : 'לא עכשיו', body: approve ? inv.item_name : `${inv.item_name} נשאר אצלך לפעם אחרת`, url: '/app/#store' });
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

export function proposeSwap(ctx, user, { kind, from_ref, to_user, to_ref = null }) {
  const target = getUser(ctx.db, to_user);
  if (!target || target.id === user.id || target.role !== 'member') fail('צריך לבחור עם מי להחליף');
  if (kind === 'chore') {
    const c = one(ctx.db, 'chores', from_ref);
    if (c.assignee_id !== user.id || c.status !== 'open' || c.kind === 'personal') fail('אפשר להחליף רק מטלה פתוחה שלך');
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
  assertNotBanned(ctx, user.id);
  // A swap uses one "chore swap" privilege bought in the store.
  const token = ctx.db.prepare("SELECT * FROM inventory WHERE user_id=? AND kind='swap' AND status='owned' ORDER BY id LIMIT 1").get(user.id);
  if (!token) fail('צריך קודם לקנות "החלפת מטלה" בחנות');
  return ctx.db.transaction(() => {
    const id = ctx.db.prepare("INSERT INTO swaps (kind, from_user, to_user, from_ref, to_ref, price, inventory_id, status) VALUES (?,?,?,?,?,0,?,'pending_target')")
      .run(kind, user.id, target.id, from_ref, to_ref, token.id).lastInsertRowid;
    ctx.db.prepare("UPDATE inventory SET status='pending', requested_at=? WHERE id=?").run(nowIso(ctx), token.id);
    ctx.notify([target.id], { title: 'הצעת החלפה', body: `${user.display_name} רוצה להחליף איתך`, url: '/app/#approve' });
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
        ctx.notify(parentIds(ctx.db), { title: 'החלפה מחכה לאישור', body: `${nameOf(ctx.db, sw.from_user)} ↔ ${user.display_name}`, url: '/app/#approve' });
        return;
      }
    } else if (sw.status === 'pending_parent') {
      requireParent(user);
      if (accept) {
        executeSwap(ctx, sw);
        ctx.db.prepare("UPDATE swaps SET status='approved', decided_by=? WHERE id=?").run(user.id, id);
        ctx.db.prepare("UPDATE inventory SET status='used', decided_by=?, decided_at=? WHERE id=?").run(user.id, nowIso(ctx), sw.inventory_id);
        feed(ctx, { text: `${nameOf(ctx.db, sw.from_user)} ו${nameOf(ctx.db, sw.to_user)} החליפו ${sw.kind === 'chore' ? 'מטלות' : 'משמרות'}`, icon: 'arrows-clockwise', refType: 'swap', refId: id });
        ctx.notify([sw.from_user, sw.to_user], { title: 'ההחלפה אושרה', body: '', url: '/app/#chores' });
        return;
      }
    } else fail('כבר טופל');
    ctx.db.prepare("UPDATE swaps SET status='declined', decided_by=? WHERE id=?").run(user.id, id);
    ctx.db.prepare("UPDATE inventory SET status='owned' WHERE id=?").run(sw.inventory_id);
    ctx.notify([sw.from_user], { title: 'ההחלפה לא יצאה לפועל', body: 'ההחלפה שקנית נשארת אצלך', url: '/app/#chores' });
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
      const inv = ctx.db.prepare("SELECT * FROM inventory WHERE user_id=? AND kind='request_pass' AND status='owned' ORDER BY id LIMIT 1").get(user.id);
      if (!inv) fail('אין לך כרטיס בקשה. אפשר לקנות בחנות או לשלם בנקודות');
      ctx.db.prepare("UPDATE inventory SET status='pending', requested_at=? WHERE id=?").run(nowIso(ctx), inv.id);
      invId = inv.id;
    } else cost = s.request_cost;
    const id = ctx.db.prepare("INSERT INTO requests (user_id, text, paid_with, cost, inventory_id, status) VALUES (?,?,?,?,?,'pending')")
      .run(user.id, text.trim(), pay === 'pass' ? 'pass' : 'points', cost, invId).lastInsertRowid;
    if (cost) {
      const lid = hold(ctx, user.id, cost, 'request', 'request', id, 'בקשה');
      ctx.db.prepare('UPDATE requests SET hold_ledger_id=? WHERE id=?').run(lid, id);
    }
    ctx.notify(parentIds(ctx.db), { title: 'בקשה חדשה', body: `${user.display_name}: ${text.trim()}`, url: '/app/#approve' });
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
      if (r.paid_with === 'pass') ctx.db.prepare("UPDATE inventory SET status='owned' WHERE id=?").run(r.inventory_id);
      else refund(ctx, r.user_id, r.cost, 'refund', 'request', id, 'החזר בקשה');
    }
    if (approve && r.paid_with === 'pass') ctx.db.prepare("UPDATE inventory SET status='used', decided_by=?, decided_at=? WHERE id=?").run(parent.id, nowIso(ctx), r.inventory_id);
    feed(ctx, { userId: r.user_id, text: `הבקשה של ${nameOf(ctx.db, r.user_id)} ${approve ? 'אושרה' : 'לא אושרה'}: ${r.text}${answer ? ` — "${answer}"` : ''}`, icon: 'hand-waving', refType: 'request', refId: id });
    ctx.notify([r.user_id], { title: approve ? 'הבקשה אושרה!' : 'הבקשה נדחתה', body: answer || r.text, url: '/app/#store' });
  })();
}
