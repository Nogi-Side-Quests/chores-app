// Web admin panel: users and passwords, every setting, chore templates, roles, store, side quests.
import { api, act } from '../shared/api.js';
import { h, toast, ask, confirmBox, avatar, WEEKDAYS, ICON_CHOICES } from '../shared/ui.js';

const root = () => document.getElementById('view');
let tab = 'overview';
let users = [];

const SETTING_LABELS = {
  household_name: 'שם הבית', baby_name: 'שם התינוקת (לתורנות)', week_reset_day: 'יום איפוס שבועי (0=ראשון … 6=שבת)',
  balances_public: 'כולם רואים את היתרות של כולם', chore_points: 'ערכי מטלות {small, medium, big}', dog_care_points: 'נקודות לטיפול בכלבים ליום (ברירת מחדל לתפקיד)',
  baby_shift_points: 'נקודות למשמרת תינוקת', baby_max_days_per_parent: 'מקסימום ימי תורנות לכל הורה לכל מטפל/ת בשבוע',
  streak_days: 'ימים לרצף', streak_bonus_pct: 'בונוס רצף (%)', mystery_multiplier: 'מכפיל מטלת מסתורין', mystery_enabled: 'מטלת מסתורין יומית',
  overdue_grab_after_min: 'דקות אחרי הדדליין עד שהמטלה פתוחה לתפיסה', overdue_deduct_after_min: 'דקות אחרי הדדליין עד הורדת נקודות (אם אף אחד לא תפס)',
  overdue_deduct_pct: 'כמה % מערך המטלה יורד', empty_ban_days: 'ימי חסימה כשהנקודות נגמרות', bounty_window_min: 'דקות להצעות על טובה',
  request_cost: 'מחיר בקשה בנקודות (בלי כרטיס)', personal_badge_days: 'ימים מושלמים ברשימה האישית בשבוע לתג "אחריות אישית" (ציון לשבח, בלי נקודות)', side_quest_points: 'נקודות לכל משימת צד', side_quest_monthly_boost: 'בוסט חודשי למלך משימות הצד',
  side_quests_for_parents: 'גם ההורים מקבלים משימות צד', dinner_reward: 'מנצח/ת השבוע בוחר/ת ארוחה',
};

async function start() {
  try { await api('/api/admin/me'); } catch { return login(); }
  draw();
}

function login() {
  const f = h('form', { class: 'card stack', onsubmit: async (e) => {
    e.preventDefault();
    if (await act(() => api('/api/admin/login', { method: 'POST', body: { username: f.u.value, password: f.p.value } }))) draw();
  } }, h('h2', {}, 'כניסת מנהל'),
  h('input', { name: 'u', placeholder: 'שם משתמש', autocomplete: 'username', autocapitalize: 'none' }),
  h('input', { name: 'p', type: 'password', placeholder: 'סיסמה', autocomplete: 'current-password' }),
  h('button', { class: 'btn primary' }, 'כניסה'),
  h('p', { class: 'muted small' }, 'אין עדיין מנהל? בשרת: npm run create-admin -- admin'));
  root().replaceChildren(f);
}

async function draw() {
  users = await api('/api/admin/users');
  const tabs = [['overview', 'סקירה'], ['users', 'משתמשים'], ['settings', 'הגדרות'], ['templates', 'מטלות קבועות'], ['roles', 'תפקידים'], ['store', 'חנות'], ['quests', 'משימות צד']];
  const body = await ({ overview, users: usersTab, settings, templates, roles, store, quests })[tab]();
  root().replaceChildren(
    h('div', { class: 'row between' }, h('h1', {}, ':i:gear: לוח הניהול'), h('div', { class: 'row' },
      h('button', { class: 'btn small ghost', onclick: changeOwnPassword }, 'סיסמת מנהל'),
      h('button', { class: 'btn small ghost', onclick: async () => { await api('/api/admin/logout', { method: 'POST' }); login(); } }, 'יציאה'))),
    h('div', { class: 'tabs' }, tabs.map(([k, t]) => h('button', { class: `btn small ${tab === k ? 'on' : ''}`, onclick: () => { tab = k; draw(); } }, t))),
    body);
}

const userOpts = (filter = () => true) => [['', '— אף אחד —'], ...users.filter(filter).map((u) => [u.id, u.display_name])];
const nameOf = (id) => users.find((u) => u.id === id)?.display_name ?? '—';

async function changeOwnPassword() {
  const v = await ask('סיסמת מנהל חדשה', [{ name: 'password', label: 'סיסמה (8 תווים לפחות)', type: 'password' }]);
  if (v) await act(() => api('/api/admin/password', { method: 'POST', body: v }), 'עודכן');
}

async function overview() {
  const o = await api('/api/admin/overview');
  return h('div', {},
    o.no_password.length ? h('div', { class: 'card warn flat' }, `:i:warning: עוד אין סיסמה ל: ${o.no_password.join(', ')}. בלי סיסמה אי אפשר להתחבר. לשונית "משתמשים" ← "סיסמה".`) : null,
    h('div', { class: 'grid2' },
      h('div', { class: 'card tile flat' }, h('span', { class: 'big' }, o.open_chores), 'מטלות פתוחות'),
      h('div', { class: 'card tile flat' }, h('span', { class: 'big' }, o.waiting_approval), 'מחכות לאישור')),
    h('div', { class: 'card flat' }, h('h3', {}, 'יתרות'), h('table', {}, users.map((u) => h('tr', {}, h('td', {}, u.display_name), h('td', { class: 'points' }, u.balance))))),
    h('div', { class: 'card flat' }, h('h3', {}, 'תנועות אחרונות'), h('table', { class: 'small' }, o.ledger.map((l) => h('tr', {},
      h('td', {}, l.display_name), h('td', {}, l.kind), h('td', {}, l.note || ''), h('td', {}, `${l.amount > 0 ? '+' : ''}${l.amount}${l.status === 'pending' ? ' :i:hourglass:' : ''}`))))));
}

function userForm(u = {}) {
  const a = u.avatar || {};
  return ask(u.id ? `עריכת ${u.display_name}` : 'משתמש חדש', [
    { name: 'username', label: 'שם משתמש לכניסה (אנגלית קטנה)', value: u.username },
    { name: 'display_name', label: 'שם תצוגה', value: u.display_name },
    { name: 'role', label: 'תפקיד', type: 'select', value: u.role || 'member', options: [['member', 'בן/בת בית (עושה מטלות)'], ['parent', 'הורה (מאשר/ת, משבץ/ת, מעניש/ה)']] },
    { name: 'can_baby_duty', label: 'בתורנות תינוקת', type: 'checkbox', value: u.can_baby_duty },
    { name: 'color', label: 'צבע', type: 'color', value: a.color || '#9b5cff' },
    { name: 'hat', label: 'כובע', type: 'select', value: a.hat || '', options: [['', 'בלי'], ['crown', 'כתר'], ['cap', 'כובע מצחייה'], ['horns', 'קרניים'], ['bow', 'פפיון'], ['propeller', 'פרופלור'], ['antenna', 'אנטנות']] },
    { name: 'is_active', label: 'פעיל/ה', type: 'checkbox', value: u.id ? u.is_active : true },
    ...(u.id ? [] : [{ name: 'password', label: 'סיסמה', type: 'password' }]),
  ]);
}
const userBody = (v) => ({ username: v.username, display_name: v.display_name, role: v.role, can_baby_duty: v.can_baby_duty, is_active: v.is_active, avatar: { color: v.color, hat: v.hat }, password: v.password });

async function usersTab() {
  return h('div', {},
    h('button', { class: 'btn primary', onclick: async () => { const v = await userForm(); if (v && await act(() => api('/api/admin/users', { method: 'POST', body: userBody(v) }), 'נוסף')) draw(); } }, '+ משתמש'),
    ...users.map((u) => h('div', { class: 'card flat' }, h('div', { class: 'row between' },
      h('div', { class: 'row' }, avatar(u, 44), h('div', {}, h('strong', {}, `${u.display_name} `), h('span', { class: 'muted small' }, `@${u.username} · ${u.role === 'parent' ? 'הורה' : 'בן/בת בית'}${u.can_baby_duty ? ' · תורנות :i:baby:' : ''}${u.is_active ? '' : ' · לא פעיל'}`),
        h('div', { class: 'small' }, u.has_password ? ':i:key: יש סיסמה' : ':i:warning: אין סיסמה', ' · ', h('span', { class: 'points' }, `${u.balance} נק׳`)))),
      h('div', { class: 'row' },
        h('button', { class: 'btn small', onclick: async () => { const v = await userForm(u); if (v && await act(() => api(`/api/admin/users/${u.id}`, { method: 'PUT', body: userBody(v) }), 'נשמר')) draw(); } }, 'עריכה'),
        h('button', { class: 'btn small', onclick: async () => { const v = await ask(`סיסמה ל${u.display_name}`, [{ name: 'password', label: 'סיסמה חדשה (מנתקת מכל המכשירים)', type: 'password' }]); if (v && await act(() => api(`/api/admin/users/${u.id}/password`, { method: 'POST', body: v }), 'הסיסמה עודכנה :i:key:')) draw(); } }, 'סיסמה'),
        h('button', { class: 'btn small', onclick: async () => { const v = await ask(`תיקון נקודות ל${u.display_name}`, [{ name: 'amount', label: 'סכום (מינוס להורדה)', type: 'number' }, { name: 'note', label: 'סיבה' }]); if (v && await act(() => api(`/api/admin/users/${u.id}/adjust`, { method: 'POST', body: v }), 'עודכן')) draw(); } }, '± נקודות'))))));
}

async function settings() {
  const { values } = await api('/api/admin/settings');
  const form = h('form', { class: 'card flat stack', onsubmit: async (e) => {
    e.preventDefault();
    const patch = {};
    for (const [k, v] of Object.entries(values)) {
      const el = form.elements[k];
      if (typeof v === 'boolean') patch[k] = el.checked;
      else if (typeof v === 'number') patch[k] = Number(el.value);
      else if (typeof v === 'object') { try { patch[k] = JSON.parse(el.value); } catch { return toast(`JSON לא תקין: ${SETTING_LABELS[k]}`, 'bad'); } }
      else patch[k] = el.value;
    }
    await act(() => api('/api/admin/settings', { method: 'PUT', body: patch }), 'ההגדרות נשמרו');
  } },
  ...Object.entries(values).map(([k, v]) => h('label', { class: 'field' }, h('span', {}, SETTING_LABELS[k] || k),
    typeof v === 'boolean' ? h('input', { type: 'checkbox', name: k, checked: v })
      : h('input', { name: k, type: typeof v === 'number' ? 'number' : 'text', value: typeof v === 'object' ? JSON.stringify(v) : v }))),
  h('button', { class: 'btn primary' }, 'שמירה'));
  return form;
}

// Generic list editor for templates / roles / store / quests.
function listTab(path, fields, title, row) {
  return async () => {
    const items = await api(`/api/admin/${path}`);
    const edit = async (it = {}) => {
      const v = await ask(it.id ? 'עריכה' : 'חדש', fields(it));
      if (!v) return;
      if (await act(() => api(`/api/admin/${path}${it.id ? `/${it.id}` : ''}`, { method: it.id ? 'PUT' : 'POST', body: { ...it, ...v } }), 'נשמר')) draw();
    };
    return h('div', {},
      h('button', { class: 'btn primary', onclick: () => edit() }, `+ ${title}`),
      ...items.map((it) => h('div', { class: `card flat ${it.active ? '' : 'muted'}` }, h('div', { class: 'row between' }, h('div', {}, row(it)),
        h('div', { class: 'row' }, h('button', { class: 'btn small', onclick: () => edit(it) }, 'עריכה'),
          it.active ? h('button', { class: 'btn small ghost', onclick: async () => { if (await confirmBox('להשבית?', 'להשבית') && await act(() => api(`/api/admin/${path}/${it.id}`, { method: 'DELETE' }), 'הושבת')) draw(); } }, 'השבתה') : h('span', { class: 'pill' }, 'מושבת'))))));
  };
}

const templates = listTab('templates', (t) => [
  { name: 'title', label: 'מטלה', value: t.title }, { name: 'icon', label: 'אייקון', type: 'select', value: t.icon || 'broom', options: ICON_CHOICES },
  { name: 'points', label: 'נקודות', type: 'number', value: t.points ?? 10 },
  { name: 'recurrence', label: 'חזרה', type: 'select', value: t.recurrence || '', options: [['', 'בלי (רק למטלת מסתורין)'], ['daily', 'כל יום'], ['weekly', 'ימים בשבוע'], ['monthly', 'פעם בחודש']] },
  { name: 'rec_days', label: 'ימים (לשבועי): מספרים 0=ראשון…6=שבת, למשל [0,3]', value: t.rec_days || '[]' },
  { name: 'rec_monthday', label: 'יום בחודש (לחודשי)', type: 'number', value: t.rec_monthday || '' },
  { name: 'due_time', label: 'עד שעה', type: 'time', value: t.due_time || '20:00' },
  { name: 'assignee_id', label: 'של מי', type: 'select', value: t.assignee_id || '', options: userOpts((u) => u.role === 'member').map(([v, l]) => [v, v ? l : 'פתוח לכולם (הראשון שתופס)']) },
  { name: 'photo_required', label: 'צריך תמונה כהוכחה', type: 'checkbox', value: t.photo_required },
  { name: 'mystery_eligible', label: 'יכולה להיות מטלת מסתורין', type: 'checkbox', value: t.id ? t.mystery_eligible : true },
], 'מטלה קבועה', (t) => [h('strong', {}, `:i:${t.icon}: ${t.title}`), h('div', { class: 'muted small' },
  `${t.points} נק׳ · ${{ daily: 'כל יום', weekly: `ימים: ${JSON.parse(t.rec_days).map((d) => WEEKDAYS[d]).join(', ')}`, monthly: `ב-${t.rec_monthday} לחודש` }[t.recurrence] || 'בלי חזרה'} · עד ${t.due_time} · ${t.assignee_id ? nameOf(t.assignee_id) : 'פתוח לכולם'}${t.photo_required ? ' · :i:camera:' : ''}`)]);

const roles = listTab('roles', (r) => [
  { name: 'name', label: 'תפקיד', value: r.name }, { name: 'icon', label: 'אייקון', type: 'select', value: r.icon || 'star', options: ICON_CHOICES },
  { name: 'user_id', label: 'של מי', type: 'select', value: r.user_id || '', options: userOpts((u) => u.role === 'member') },
  { name: 'points_per_day', label: 'נקודות ליום', type: 'number', value: r.points_per_day ?? 5 },
  { name: 'due_time', label: 'עד שעה', type: 'time', value: r.due_time || '21:00' },
  { name: 'photo_required', label: 'צריך תמונה', type: 'checkbox', value: r.photo_required },
], 'תפקיד', (r) => [h('strong', {}, `:i:${r.icon}: ${r.name}`), h('div', { class: 'muted small' }, `${nameOf(r.user_id)} · ${r.points_per_day} נק׳ ליום`)]);

const store = listTab('store', (i) => [
  { name: 'name', label: 'פריט', value: i.name }, { name: 'icon', label: 'אייקון', type: 'select', value: i.icon || 'gift', options: ICON_CHOICES },
  { name: 'price', label: 'מחיר', type: 'number', value: i.price ?? 30 },
  { name: 'kind', label: 'סוג', type: 'select', value: i.kind || 'reward', options: [['reward', 'פרס רגיל'], ['swap', 'החלפת מטלה/משמרת'], ['request_pass', 'כרטיס בקשה']] },
  { name: 'needs_approval', label: 'המימוש צריך אישור הורה (הקנייה תמיד מיידית)', type: 'checkbox', value: i.id ? i.needs_approval : true },
], 'פריט', (i) => [h('strong', {}, `:i:${i.icon}: ${i.name}`), h('div', { class: 'muted small' }, `${i.price} נק׳ · ${{ reward: 'פרס', swap: 'החלפה', request_pass: 'כרטיס בקשה' }[i.kind]}${i.needs_approval ? ' · מימוש באישור הורה' : ' · מימוש מיידי'}`)]);

const quests = listTab('quests', (q) => [
  { name: 'text', label: 'משימת צד', value: q.text }, { name: 'icon', label: 'אייקון', type: 'select', value: q.icon || 'map-trifold', options: ICON_CHOICES },
  { name: 'needs_proof', label: 'כדאי להעלות הוכחה', type: 'checkbox', value: q.needs_proof },
], 'משימת צד', (q) => [h('strong', {}, `:i:${q.icon}: ${q.text}`)]);

start();
