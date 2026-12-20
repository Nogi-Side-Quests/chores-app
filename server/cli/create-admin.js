// Usage: npm run create-admin -- <username>
// Asks for the password on the terminal (not echoed), so it never lands in shell history.
import readline from 'node:readline';
import { openDb } from '../db.js';
import { seed } from '../seed.js';
import { hashPassword } from '../auth.js';

const username = process.argv[2] || 'admin';
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
rl.stdoutMuted = false;
rl._writeToOutput = function (s) { rl.output.write(rl.stdoutMuted ? '*' : s); };
rl.question(`Password for admin "${username}": `, (pw) => {
  rl.close();
  process.stdout.write('\n');
  if (!pw || pw.length < 8) { console.error('Password must be at least 8 characters.'); process.exit(1); }
  const db = openDb();
  seed(db);
  db.prepare('INSERT INTO admins (username, password_hash) VALUES (?, ?) ON CONFLICT(username) DO UPDATE SET password_hash=excluded.password_hash')
    .run(username, hashPassword(pw));
  console.log(`Admin "${username}" is ready. Open /admin to sign in.`);
});
rl.stdoutMuted = true;
