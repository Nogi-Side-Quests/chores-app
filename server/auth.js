// Username + password logins. Passwords are bcrypt-hashed; sessions are random tokens in an
// httpOnly cookie, so page scripts can never read them.
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';

const DAYS = 60;
const secure = process.env.COOKIE_SECURE === '1';
const cookieOpts = { httpOnly: true, sameSite: 'lax', secure, maxAge: DAYS * 86400000, path: '/' };

export const hashPassword = (pw) => bcrypt.hashSync(pw, 11);
export const checkPassword = (pw, hash) => !!hash && bcrypt.compareSync(pw, hash);

// Tiny brute-force brake: 10 failed tries per username+IP per 15 minutes.
const fails = new Map();
export function tooManyTries(key) {
  const now = Date.now();
  const list = (fails.get(key) || []).filter((t) => now - t < 15 * 60000);
  fails.set(key, list);
  return list.length >= 10;
}
export const noteFail = (key) => fails.set(key, [...(fails.get(key) || []), Date.now()]);

export function startSession(db, res, { userId = null, adminId = null }) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + DAYS * 86400000).toISOString();
  db.prepare('INSERT INTO sessions (token, user_id, admin_id, expires_at) VALUES (?,?,?,?)').run(token, userId, adminId, expires);
  res.cookie(adminId ? 'aid' : 'sid', token, cookieOpts);
}

export function endSession(db, req, res, name) {
  const t = req.cookies?.[name];
  if (t) db.prepare('DELETE FROM sessions WHERE token=?').run(t);
  res.clearCookie(name, { path: '/' });
}

export function userFromReq(db, req) {
  const t = req.cookies?.sid;
  if (!t) return null;
  const row = db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.token=? AND s.expires_at > ? AND u.is_active=1`).get(t, new Date().toISOString());
  return row || null;
}

export function adminFromReq(db, req) {
  const t = req.cookies?.aid;
  if (!t) return null;
  return db.prepare('SELECT a.id, a.username FROM sessions s JOIN admins a ON a.id=s.admin_id WHERE s.token=? AND s.expires_at > ?')
    .get(t, new Date().toISOString()) || null;
}
