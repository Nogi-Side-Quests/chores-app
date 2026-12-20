// Entry point: one small Node process serves the API, the phone app (PWA) and the admin panel.
process.env.TZ = process.env.TZ || 'Asia/Jerusalem';

const { default: express } = await import('express');
const { default: cookieParser } = await import('cookie-parser');
const path = await import('node:path');
const { openDb } = await import('./db.js');
const { seed } = await import('./seed.js');
const { initPush, makeNotifier } = await import('./push.js');
const { apiRouter, uploadsHandler } = await import('./routes/api.js');
const { adminRouter } = await import('./routes/admin.js');
const { startScheduler } = await import('./scheduler.js');

const db = openDb();
if (seed(db)) console.log('First run: household seeded. Run "npm run create-admin" to create the admin login.');
initPush();
const ctx = { db, now: () => new Date(), random: Math.random, notify: makeNotifier(db) };

const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY) app.set('trust proxy', process.env.TRUST_PROXY); // e.g. "1" behind Cloudflare Tunnel / Nginx
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'",
  });
  next();
});
app.use(express.json({ limit: '200kb' }));
app.use(cookieParser());

const pub = path.resolve('public');
app.use('/api/admin', adminRouter(ctx));
app.use('/api', apiRouter(ctx));
app.get('/uploads/:name', uploadsHandler(db));
app.get('/sw.js', (_req, res) => res.set('Service-Worker-Allowed', '/').sendFile(path.join(pub, 'sw.js')));
app.use(express.static(pub, { extensions: ['html'] }));
app.get('/', (_req, res) => res.redirect('/app/'));

startScheduler(ctx);
const port = Number(process.env.PORT || 8080);
app.listen(port, process.env.HOST || '0.0.0.0', () => console.log(`Chores app on http://localhost:${port}  (app: /app/  admin: /admin/)`));
