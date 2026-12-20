// All "days" in the app are local Israeli days. index.js sets process.env.TZ before anything
// else, so plain Date local getters already speak Asia/Jerusalem (including DST changes).
const pad = (n) => String(n).padStart(2, '0');

export function dayKey(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseDay(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0);
}

export function atLocal(key, hhmm = '00:00') {
  const [h, mi] = hhmm.split(':').map(Number);
  const d = parseDay(key);
  d.setHours(h, mi, 0, 0);
  return d;
}

export function addDays(key, n) {
  const d = parseDay(key);
  d.setDate(d.getDate() + n);
  return dayKey(d);
}

export const weekdayOf = (key) => parseDay(key).getDay(); // 0 = Sunday … 6 = Saturday

// Weeks start on the reset day (default Saturday = 6) at 00:00 local time.
export function weekStart(d, resetDay = 6) {
  const key = typeof d === 'string' ? d : dayKey(d);
  const diff = (weekdayOf(key) - resetDay + 7) % 7;
  return addDays(key, -diff);
}

export const monthKey = (d) => (typeof d === 'string' ? d : dayKey(d)).slice(0, 7);
export const yearKey = (d) => (typeof d === 'string' ? d : dayKey(d)).slice(0, 4);

export function hhmm(d) {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function periodRange(period, now, resetDay) {
  const today = dayKey(now);
  if (period === 'week') {
    const start = weekStart(today, resetDay);
    return [start, addDays(start, 6)];
  }
  if (period === 'month') {
    const start = `${monthKey(today)}-01`;
    const d = parseDay(start);
    d.setMonth(d.getMonth() + 1);
    d.setDate(0);
    return [start, dayKey(d)];
  }
  const y = yearKey(today);
  return [`${y}-01-01`, `${y}-12-31`];
}
