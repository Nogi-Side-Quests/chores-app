// fetch wrapper: JSON in/out, cookies for the session, Hebrew error messages from the server.
import { toast } from './ui.js';

export async function api(path, { method = 'GET', body, form } = {}) {
  const opts = { method, credentials: 'same-origin', headers: {} };
  if (form) {
    const fd = new FormData();
    for (const [k, v] of Object.entries(form)) if (v != null && v !== '') fd.append(k, v);
    opts.body = fd;
  } else if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(path, opts);
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    const err = new Error(data?.error || `שגיאה ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// Runs an action, shows the error as a toast instead of crashing the screen.
export async function act(fn, okMsg) {
  try {
    const out = await fn();
    if (okMsg) toast(okMsg);
    return out ?? true;
  } catch (e) {
    toast(e.message, 'bad');
    return null;
  }
}
