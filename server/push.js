// Web Push (the open VAPID standard): works on Android Chrome for an installed PWA, no Google
// Firebase account or SDK. Keys are generated on first start and kept in data/, never in git.
import webpush from 'web-push';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './db.js';

let keys = null;

export function initPush() {
  const file = path.join(DATA_DIR, 'vapid.json');
  if (fs.existsSync(file)) keys = JSON.parse(fs.readFileSync(file, 'utf8'));
  else {
    keys = webpush.generateVAPIDKeys();
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(keys), { mode: 0o600 });
  }
  webpush.setVapidDetails(process.env.PUSH_CONTACT || 'mailto:admin@localhost', keys.publicKey, keys.privateKey);
  return keys.publicKey;
}

export const publicKey = () => keys?.publicKey ?? null;

export function makeNotifier(db) {
  return (userIds, { title, body = '', url = '/app/' }) => {
    if (!keys || !userIds?.length) return;
    const subs = db.prepare(`SELECT * FROM push_subs WHERE user_id IN (${userIds.map(() => '?').join(',')})`).all(...userIds);
    const payload = JSON.stringify({ title, body, url });
    for (const s of subs) {
      webpush.sendNotification({ endpoint: s.endpoint, keys: JSON.parse(s.keys) }, payload, { TTL: 3600 })
        .catch((err) => {
          if (err.statusCode === 404 || err.statusCode === 410) db.prepare('DELETE FROM push_subs WHERE endpoint=?').run(s.endpoint);
        });
    }
  };
}
