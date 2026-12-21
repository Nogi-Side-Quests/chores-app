// Tiny UI kit, no framework and no build step: h() builds DOM, plus toasts, modals,
// confetti, a silly "boing" sound and the goofy avatars.
// Icons: Phosphor Icons, fill weight (MIT, vendored in /vendor/phosphor). In any text passed to h(),
// ":i:name:" becomes that icon, e.g. "Saved :i:check:".

export const ic = (name, cls = '') => {
  const el = document.createElement('i');
  el.className = `ph-fill ph-${/^[a-z0-9-]+$/.test(name || '') ? name : 'star'}${cls ? ` ${cls}` : ''}`;
  el.setAttribute('aria-hidden', 'true');
  return el;
};
const MARK = /:i:([a-z0-9-]+):/g;
function textWithIcons(str) {
  if (!str.includes(':i:')) return [document.createTextNode(str)];
  const out = [];
  let last = 0;
  for (const m of str.matchAll(MARK)) {
    if (m.index > last) out.push(document.createTextNode(str.slice(last, m.index)));
    out.push(ic(m[1]));
    last = m.index + m[0].length;
  }
  if (last < str.length) out.push(document.createTextNode(str.slice(last)));
  return out;
}

// Icon choices offered in the chore / store / quest forms (all Phosphor names).
export const ICON_CHOICES = [
  ['broom', 'מטאטא'], ['fork-knife', 'סכו״ם'], ['bowl-food', 'קערה'], ['spray-bottle', 'ספריי ניקוי'], ['trash', 'זבל'],
  ['t-shirt', 'כביסה'], ['basket', 'סל כביסה'], ['bed', 'מיטה'], ['couch', 'סלון'], ['drop', 'שטיפה'], ['toilet', 'שירותים'],
  ['dog', 'כלב'], ['baby', 'תינוק/ת'], ['plant', 'צמחים'], ['car', 'רכב'], ['shopping-cart', 'קניות'], ['books', 'שיעורים'],
  ['book-open', 'קריאה'], ['phone', 'טלפון'], ['heart', 'לב'], ['star', 'כוכב'], ['push-pin', 'נעץ'], ['check-circle', 'וי'],
  ['gift', 'מתנה'], ['cookie', 'פינוק'], ['film-slate', 'סרט'], ['game-controller', 'משחק'], ['pizza', 'אוכל'], ['ticket', 'כרטיס'],
  ['arrows-clockwise', 'החלפה'], ['map-trifold', 'מפה'], ['archive', 'מגירה'], ['dress', 'ארון'], ['envelope-simple', 'פתק'], ['brain', 'מוח'],
];

export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') for (const [sk, sv] of Object.entries(v)) { if (sk.startsWith('--')) el.style.setProperty(sk, sv); else el.style[sk] = sv; }
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    if (kid instanceof Node) el.append(kid);
    else el.append(...textWithIcons(String(kid)));
  }
  return el;
}

export function toast(msg, kind = 'ok') {
  const t = h('div', { class: `toast ${kind}` }, msg);
  document.body.append(t);
  setTimeout(() => t.classList.add('gone'), 2600);
  setTimeout(() => t.remove(), 3200);
}

export function modal(title, body, actions = []) {
  return new Promise((resolve) => {
    const close = (v) => { wrap.remove(); resolve(v); };
    const wrap = h('div', { class: 'modal-bg', onclick: (e) => e.target === wrap && close(null) },
      h('div', { class: 'modal wobble-in' },
        h('h3', {}, title),
        body,
        h('div', { class: 'row end' },
          h('button', { class: 'btn ghost', onclick: () => close(null) }, 'ביטול'),
          ...actions.map((a) => h('button', { class: `btn ${a.kind || ''}`, onclick: () => close(a.value ?? true) }, a.label)))));
    document.body.append(wrap);
    wrap.querySelector('input, textarea, select')?.focus();
  });
}

// Form-in-a-modal: fields = [{name, label, type, value, options}]. Resolves to an object or null.
export async function ask(title, fields, okLabel = 'שמירה') {
  const form = h('form', { class: 'stack', onsubmit: (e) => e.preventDefault() },
    fields.map((f) => h('label', { class: 'field' }, h('span', {}, f.label),
      f.type === 'select'
        ? h('select', { name: f.name }, f.options.map(([v, t]) => h('option', { value: v, selected: String(v) === String(f.value ?? '') }, t)))
        : f.type === 'textarea'
          ? h('textarea', { name: f.name, rows: 3, placeholder: f.placeholder || '' }, f.value ?? '')
          : f.type === 'checkbox'
            ? h('input', { type: 'checkbox', name: f.name, checked: !!f.value })
            : h('input', { type: f.type || 'text', name: f.name, value: f.value ?? '', placeholder: f.placeholder || '', accept: f.accept, min: f.min, max: f.max }))));
  const ok = await modal(title, form, [{ label: okLabel, kind: 'primary' }]);
  if (!ok) return null;
  const out = {};
  for (const f of fields) {
    const el = form.elements[f.name];
    out[f.name] = f.type === 'checkbox' ? el.checked : f.type === 'file' ? el.files[0] || null : el.value;
  }
  return out;
}

// A sheet of big choices; resolves to the chosen key, or null.
export function choose(title, options) {
  return new Promise((resolve) => {
    const close = (v) => { wrap.remove(); resolve(v); };
    const wrap = h('div', { class: 'modal-bg', onclick: (e) => e.target === wrap && close(null) },
      h('div', { class: 'modal wobble-in' }, h('h3', {}, title),
        h('div', { class: 'grid2' }, options.map(([key, icon, label]) =>
          h('button', { class: 'card item flat choice', onclick: () => close(key) }, h('span', { class: 'em' }, ic(icon)), h('b', {}, label))))));
    document.body.append(wrap);
  });
}

export const confirmBox = (text, label = 'כן') => modal(text, h('p', {}, ''), [{ label, kind: 'primary' }]);

// ---------- fun ----------
export function confetti(n = 90) {
  const colors = ['#9b5cff', '#3ddc97', '#ffb020', '#ff5c8a', '#5aa9ff', '#fff27a'];
  const layer = h('div', { class: 'confetti' });
  for (let i = 0; i < n; i++) {
    layer.append(h('i', { style: {
      left: `${Math.random() * 100}%`, background: colors[i % colors.length],
      animationDelay: `${Math.random() * 0.4}s`, animationDuration: `${1.4 + Math.random() * 1.3}s`,
      transform: `rotate(${Math.random() * 360}deg)`,
    } }));
  }
  document.body.append(layer);
  setTimeout(() => layer.remove(), 3200);
}

let audio;
export function boing(kind = 'boing') {
  if (localStorage.getItem('mute') === '1') return;
  try {
    audio ||= new (window.AudioContext || window.webkitAudioContext)();
    const o = audio.createOscillator();
    const g = audio.createGain();
    const t = audio.currentTime;
    o.type = kind === 'fix' ? 'square' : 'sine';
    if (kind === 'boing') { o.frequency.setValueAtTime(520, t); o.frequency.exponentialRampToValueAtTime(120, t + 0.35); }
    else if (kind === 'fix') { o.frequency.setValueAtTime(220, t); o.frequency.setValueAtTime(330, t + 0.08); o.frequency.setValueAtTime(660, t + 0.16); }
    else { o.frequency.setValueAtTime(880, t); o.frequency.exponentialRampToValueAtTime(1320, t + 0.12); }
    g.gain.setValueAtTime(0.18, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
    o.connect(g).connect(audio.destination);
    o.start(t); o.stop(t + 0.42);
  } catch { /* sound is optional */ }
}

// Avatar: the person's initial in a soft circle of their colour (set in the admin panel).
export function avatar(user, size = 44, extra = '') {
  const color = /^#[0-9a-f]{6}$/i.test(user?.avatar?.color || '') ? user.avatar.color : '#d99a9a';
  return h('span', {
    class: `avatar ${extra}`, title: user?.display_name || '',
    style: { width: `${size}px`, height: `${size}px`, fontSize: `${Math.round(size * 0.44)}px`, background: `${color}66` },
  }, (user?.display_name || '?').trim().charAt(0));
}

// ---------- formatting ----------
export const fmtTime = (iso) => new Date(iso).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
export const fmtDate = (iso) => new Date(iso).toLocaleDateString('he-IL', { weekday: 'short', day: 'numeric', month: 'numeric' });
export const fmtDay = (key) => new Date(`${key}T12:00:00`).toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'numeric' });
export function ago(iso) {
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  if (m < 1) return 'עכשיו';
  if (m < 60) return `לפני ${m} דק׳`;
  if (m < 1440) return `לפני ${Math.round(m / 60)} שע׳`;
  return fmtDate(iso);
}
export const WEEKDAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
export const localInput = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
