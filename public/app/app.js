// The phone app (installable PWA). Hash routes = screens. Plain ES modules, no build step.
import { api, act } from '../shared/api.js';
import {
  h, ic, ICON_CHOICES, toast, modal, ask, confirmBox, confetti, boing, avatar, fmtTime, fmtDate, fmtDay, ago, WEEKDAYS, localInput,
} from '../shared/ui.js';

const S = { boot: null, users: {}, chores: [], approvals: null };
const view = () => document.getElementById('view');
const me = () => S.boot.me;
const isParent = () => me().role === 'parent';
const U = (id) => S.users[id] || { display_name: '?', avatar: {} };
const name = (id) => U(id).display_name;
const fmtPts = (n) => `${n} נק׳`;

// ---------------- boot & routing ----------------
async function load() {
  S.boot = await api('/api/bootstrap');
  S.users = Object.fromEntries(S.boot.users.map((u) => [u.id, u]));
}

const ROUTES = { home, chores: choresView, approve, feed: feedView, store: storeView, calendar, baby: babyView, quests, more, board };

async function render() {
  const route = (location.hash.slice(1) || 'home').split('?')[0];
  try {
    await load();
  } catch (e) {
    if (e.status === 401) return loginScreen();
    view().replaceChildren(h('div', { class: 'card' }, 'אין חיבור לשרת. ', h('button', { class: 'btn small', onclick: render }, 'שוב')));
    return;
  }
  document.body.classList.remove('logged-out');
  renderNav(route);
  const fn = ROUTES[route] || home;
  const node = await fn();
  view().replaceChildren(node);
  window.scrollTo({ top: 0 });
}
window.addEventListener('hashchange', render);

function renderNav(route) {
  const items = [['home', ':i:house:', 'בית'], ['chores', ':i:broom:', 'מטלות'], ['feed', ':i:megaphone:', 'פיד'], ['store', ':i:shopping-cart:', 'חנות'], ['more', ':i:list:', 'עוד']];
  if (isParent()) items.splice(2, 0, ['approve', ':i:check-circle:', 'אישורים']);
  document.getElementById('nav').replaceChildren(...items.map(([r, i, t]) =>
    h('a', { href: `#${r}`, class: route === r ? 'on' : '' }, h('span', { class: 'i' }, i), h('span', {}, t))));
}

function loginScreen() {
  document.body.classList.add('logged-out');
  document.getElementById('nav').replaceChildren();
  const form = h('form', { class: 'stack', onsubmit: async (e) => {
    e.preventDefault();
    const ok = await act(() => api('/api/login', { method: 'POST', body: { username: form.username.value, password: form.password.value } }));
    if (ok) { boing('ding'); render(); }
  } },
  h('label', { class: 'field' }, 'שם משתמש', h('input', { name: 'username', autocomplete: 'username', autocapitalize: 'none', required: true })),
  h('label', { class: 'field' }, 'סיסמה', h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
  h('button', { class: 'btn primary' }, 'כניסה'));
  view().replaceChildren(h('div', { class: 'login' },
    h('div', { class: 'house', 'data-level': '3' }, h('div', { class: 'chimney' }), h('div', { class: 'roof' }), h('div', { class: 'body' }, h('div', { class: 'win a' }), h('div', { class: 'win b' }), h('div', { class: 'door' })), h('div', { class: 'face' }, ':i:smiley-wink:')),
    h('h1', { class: 'center' }, 'הבית המשובש'), h('div', { class: 'card' }, form),
    h('p', { class: 'muted center' }, 'שם משתמש וסיסמה מקבלים מהמנהל/ת.')));
}

const reload = () => render();
const header = (title, ...right) => h('div', { class: 'row between head' }, h('h2', {}, title), h('div', { class: 'row' }, ...right));

// ---------------- home ----------------
async function home() {
  const b = S.boot;
  const m = me();
  const levelOf = (score) => (score >= 85 ? 0 : score >= 65 ? 1 : score >= 45 ? 2 : score >= 25 ? 3 : 4);
  const chores = await api('/api/chores');
  const mine = chores.filter((c) => c.assignee_id === m.id && c.status === 'open' && c.kind !== 'personal');
  const myWin = b.winners.filter((w) => w.user_id === m.id && !w.dinner_choice);

  return h('div', {},
    h('div', { class: 'row between' },
      h('div', { class: 'row' }, avatar(m, 52), h('div', {}, h('div', { class: 'muted small' }, b.settings.household_name), h('h1', {}, `היי ${m.display_name}`))),
      h('div', { class: 'stat' }, h('div', { class: 'points big' }, m.balance), h('div', { class: 'muted small' }, 'נקודות'))),
    m.ban && h('div', { class: 'card warn flat' }, `:i:prohibit: חסימה עד ${fmtDate(m.ban.until)}: ${m.ban.reason}. החנות והבקשות נעולות.`),
    h('div', { class: 'card hot' },
      h('div', { class: 'house', 'data-level': levelOf(b.mood.score) },
        h('div', { class: 'chimney' }), h('div', { class: 'roof' }),
        h('div', { class: 'body' }, h('div', { class: 'win a' }), h('div', { class: 'win b' }), h('div', { class: 'door' })),
        h('div', { class: 'face' }, ic(b.mood.face))),
      h('div', { class: 'row between' }, h('strong', {}, `מצב הבית: ${b.mood.label}`), h('span', { class: 'muted small' }, `${b.mood.approved}/${b.mood.total} היום`)),
      h('div', { class: 'meter' }, h('b', { style: { width: `${b.mood.score}%` } }))),
    h('div', { class: 'grid2' },
      h('div', { class: 'card tile flat' }, h('span', { class: 'big' }, ':i:hourglass:'), h('strong', {}, fmtPts(m.pending)), h('div', { class: 'muted small' }, 'מחכות לאישור')),
      h('div', { class: 'card tile flat' }, h('span', { class: 'big' }, ':i:fire:'), h('strong', {}, `${m.streak} ימים`), h('div', { class: 'muted small' }, `רצף · ב-${b.settings.streak_days} בונוס ${b.settings.streak_bonus_pct}%`))),
    m.goal && h('div', { class: 'card' }, h('div', { class: 'row between' }, h('strong', {}, `:i:target: חוסכים ל: :i:${m.goal.item.icon}: ${m.goal.item.name}`), h('span', { class: 'points' }, `${m.goal.balance}/${m.goal.item.price}`)),
      h('div', { class: 'meter' }, h('b', { style: { width: `${m.goal.pct}%` } }))),
    ...myWin.map((w) => h('div', { class: 'card hot' }, h('strong', {}, ':i:trophy: ניצחת את השבוע! איזו ארוחה הורה מכין?'),
      h('button', { class: 'btn primary', onclick: async () => {
        const v = await ask('ארוחת הניצחון', [{ name: 'choice', label: 'מה בא לך?', placeholder: 'סושי...' }], 'לשלוח');
        if (v?.choice && await act(() => api(`/api/dinner/${w.week_start}/choice`, { method: 'POST', body: v }), 'נשלח להורים :i:bowl-food:')) reload();
      } }, 'לבחור ארוחה'))),
    ...(isParent() ? b.winners.filter((w) => w.dinner_choice).map((w) => h('div', { class: 'card' },
      `:i:bowl-food: ${name(w.user_id)} ניצח/ה ובחר/ה: `, h('strong', {}, w.dinner_choice), ' ',
      h('button', { class: 'btn small good', onclick: async () => (await act(() => api(`/api/dinner/${w.week_start}/${w.user_id}/made`, { method: 'POST' }), 'בתיאבון!')) && reload() }, 'הוכן :i:check:'))) : []),
    h('div', { class: 'grid2' },
      tile(':i:calendar-blank:', 'יומן', '#calendar'), tile(':i:baby:', `תורנות ${b.settings.baby_name}`, '#baby'),
      tile(':i:map-trifold:', 'משימת צד', '#quests'), tile(':i:trophy:', 'טבלה', '#board')),
    h('div', { class: 'card' }, h('div', { class: 'row between' }, h('strong', {}, 'המטלות שלי עכשיו'), h('a', { href: '#chores' }, 'הכל')),
      mine.length ? h('div', { class: 'list' }, mine.slice(0, 5).map(choreRow)) : h('p', { class: 'muted' }, 'אין מטלות פתוחות. הבית אומר תודה :i:hands-praying:')));
}
const tile = (icon, label, href) => h('a', { class: 'card tile flat', href }, h('span', { class: 'big' }, icon), h('strong', {}, label));

// ---------------- chores ----------------
let choreTab = 'mine';
function choreRow(c) {
  const overdue = c.status === 'open' && c.due_at && new Date(c.due_at) < new Date();
  const pts = Math.round(c.points * c.multiplier);
  const actions = [];
  const m = me();
  if (c.status === 'open' && c.assignee_id === m.id) {
    actions.push(h('button', { class: 'btn small good', onclick: () => submitChore(c) }, 'סיימתי'));
    if (c.kind !== 'mystery') actions.push(h('button', { class: 'btn small ghost', onclick: () => proposeSwap('chore', c) }, ':i:arrows-clockwise:'));
  }
  if (c.status === 'open' && c.grabbable && m.role === 'member' && (c.original_assignee_id !== m.id || c.kind === 'mystery') && c.assignee_id !== m.id)
    actions.push(h('button', { class: 'btn small amber', onclick: async () => { if (await act(() => api(`/api/chores/${c.id}/grab`, { method: 'POST' }), 'תפסת! :i:person-simple-run:')) { boing(); reload(); } } }, 'לתפוס'));
  if (isParent() && c.status !== 'approved') actions.push(h('button', { class: 'btn small ghost', onclick: async () => { if (await confirmBox(`למחוק את "${c.title}"?`, 'למחוק') && await act(() => api(`/api/chores/${c.id}`, { method: 'DELETE' }), 'נמחק')) reload(); } }, ':i:trash:'));
  const statusPill = {
    open: overdue ? h('span', { class: 'pill bad' }, c.grabbable ? 'פתוח לתפיסה :i:target:' : 'באיחור') : null,
    submitted: h('span', { class: 'pill warn' }, 'מחכה לאישור'),
    approved: h('span', { class: 'pill good' }, 'אושר :i:check:'),
    expired: h('span', { class: 'pill bad' }, 'פג'),
  }[c.status];
  return h('div', { class: `chore ${c.status === 'approved' ? 'done' : ''}` },
    h('span', { class: 'ico' }, ic(c.icon)),
    h('div', { class: 'grow' },
      h('div', {}, h('strong', {}, c.title), ' ', c.kind === 'mystery' && h('span', { class: 'pill violet' }, `מסתורין ×${c.multiplier}`), ' ', c.photo_required ? ':i:camera:' : ''),
      h('div', { class: 'muted small row' },
        c.assignee_id ? h('span', { class: 'row' }, avatar(U(c.assignee_id), 20), name(c.assignee_id)) : h('span', {}, 'לכל מי שרוצה'),
        c.due_at && h('span', {}, `עד ${fmtTime(c.due_at)}`), statusPill),
      c.parent_note && h('div', { class: 'small' }, `:i:chat-circle: ${c.parent_note}`)),
    h('div', { class: 'stack', style: { alignItems: 'flex-end' } }, h('span', { class: 'points' }, `+${pts}`), h('div', { class: 'row' }, actions)));
}

async function submitChore(c) {
  const fields = [{ name: 'note', label: 'הערה (לא חובה)', type: 'textarea' }];
  if (c.photo_required) fields.unshift({ name: 'photo', label: 'תמונה כהוכחה :i:camera: (חובה)', type: 'file', accept: 'image/*' });
  else fields.push({ name: 'photo', label: 'תמונה (לא חובה)', type: 'file', accept: 'image/*' });
  const v = await ask(`:i:${c.icon}: ${c.title}`, fields, 'לשלוח לאישור');
  if (!v) return;
  if (await act(() => api(`/api/chores/${c.id}/submit`, { method: 'POST', form: v }), 'נשלח לאישור! הבית כבר פחות עקום')) { boing('fix'); confetti(40); reload(); }
}

async function proposeSwap(kind, item) {
  const members = Object.values(S.users).filter((u) => u.role === 'member' && u.id !== me().id && (kind === 'chore' || u.can_baby_duty));
  const theirs = kind === 'chore'
    ? (await api('/api/chores')).filter((c) => c.status === 'open' && c.assignee_id && c.assignee_id !== me().id && c.kind !== 'mystery')
    : (await api('/api/shifts')).shifts.filter((s) => s.status === 'assigned' && s.assignee_id !== me().id);
  const owned = (await api('/api/store')).inventory.filter((i) => i.kind === 'swap' && i.status === 'owned').length;
  if (!owned) return toast('צריך קודם לקנות "החלפת מטלה" בחנות :i:shopping-cart:', 'bad');
  const v = await ask(`החלפה (יש לך ${owned}, צריך הסכמה ואישור הורה)`, [
    { name: 'to_user', label: 'עם מי?', type: 'select', options: members.map((u) => [u.id, u.display_name]) },
    { name: 'to_ref', label: 'מה מקבלים בחזרה? (לא חובה)', type: 'select', options: [['', '— כלום, רק להעביר —'],
      ...theirs.map((t) => [t.id, kind === 'chore' ? `${name(t.assignee_id)}: ${t.title}` : `${name(t.assignee_id)}: ${fmtDate(t.start_at)} ${fmtTime(t.start_at)}`])] },
  ], 'להציע');
  if (!v) return;
  if (await act(() => api('/api/swaps', { method: 'POST', body: { kind, from_ref: item.id, to_user: Number(v.to_user), to_ref: v.to_ref ? Number(v.to_ref) : null } }), 'ההצעה נשלחה :i:arrows-clockwise:')) reload();
}

async function choresView() {
  S.chores = await api('/api/chores');
  const m = me();
  const today = S.boot.today;
  const lists = {
    mine: S.chores.filter((c) => c.assignee_id === m.id && ['open', 'submitted'].includes(c.status)),
    grab: S.chores.filter((c) => c.status === 'open' && c.grabbable),
    today: S.chores.filter((c) => c.day === today),
  };
  lists.mine = lists.mine.filter((c) => c.kind !== 'personal');
  lists.today = lists.today.filter((c) => c.kind !== 'personal');
  const tabs = [['mine', 'שלי'], ['grab', `לתפיסה (${lists.grab.length})`], ['today', 'כל הבית היום'], ['personal', 'אישי :i:lock:']];
  const body = lists[choreTab] || [];
  return h('div', {},
    header('מטלות',
      choreTab === 'personal' ? h('button', { class: 'btn small primary', onclick: addPersonal }, '+ אישי')
        : isParent() && h('button', { class: 'btn small primary', onclick: newChore }, '+ מטלה'),
      m.role === 'member' && choreTab !== 'personal' && h('button', { class: 'btn small', onclick: logBonus }, ':i:star: בונוס')),
    h('div', { class: 'tabs' }, tabs.map(([k, t]) => h('button', { class: `btn small ${choreTab === k ? 'on' : ''}`, onclick: () => { choreTab = k; reload(); } }, t))),
    choreTab === 'personal' ? await personalList()
      : h('div', { class: 'card flat' }, body.length ? h('div', { class: 'list' }, body.map(choreRow)) : h('p', { class: 'muted' }, 'ריק פה.')));
}

// Personal to-dos: private checklist. Daily ones reset every day and show a 14-day history.
async function personalList() {
  const p = await api('/api/personal');
  const daily = p.items.filter((i) => i.repeat === 'daily');
  const once = p.items.filter((i) => i.repeat === 'once');
  const toggle = (it) => async () => {
    if (await act(() => api(`/api/personal/${it.id}/check`, { method: 'POST', body: { done: !it.done_today } }))) { if (!it.done_today) boing('ding'); reload(); }
  };
  const remove = (it) => async () => { if (await confirmBox(`להסיר את "${it.title}"?`, 'להסיר') && await act(() => api(`/api/personal/${it.id}`, { method: 'DELETE' }))) reload(); };
  const row = (it) => h('div', { class: 'row between' },
    h('button', { class: `btn small ${(it.repeat === 'daily' ? it.done_today : it.done_on) ? 'good' : 'ghost'}`, title: 'סימון', onclick: toggle(it), disabled: it.repeat === 'once' && it.done_on && !it.done_today }, (it.repeat === 'daily' ? it.done_today : it.done_on) ? ':i:check:' : '○'),
    h('div', { class: 'grow' },
      h('div', {}, `:i:${it.icon}: `, h('strong', {}, it.title), it.streak ? h('span', { class: 'muted small' }, ` :i:fire:${it.streak}`) : null),
      it.history && h('div', { class: 'dots', title: '14 הימים האחרונים' }, it.history.map((d, i) => h('i', { class: d === null ? 'na' : d ? 'yes' : 'no', title: p.days[i] }))),
      it.repeat === 'once' && it.done_on && h('div', { class: 'muted small' }, `בוצע ${fmtDay(it.done_on)}`)),
    h('button', { class: 'btn small ghost', onclick: remove(it) }, ':i:x:'));
  return h('div', {},
    h('p', { class: 'muted small' }, 'רק את/ה רואה את הרשימה הזו. היא לא משפיעה על נקודות או על הטבלה.'),
    h('div', { class: 'card hot' }, h('div', { class: 'row between' }, h('strong', {}, ':i:hand-heart: אחריות אישית השבוע'), h('span', {}, `${p.week.perfect_days}/${p.week.target} ימים מושלמים`)),
      h('div', { class: 'meter' }, h('b', { style: { width: `${Math.min(100, Math.round((100 * p.week.perfect_days) / Math.max(1, p.week.target)))}%` } })),
      h('div', { class: 'muted small' }, `יום מושלם = כל המשימות היומיות סומנו. ${p.week.target} כאלה בשבוע = תג "אחריות אישית" (ציון לשבח, בלי נקודות).${p.badges ? ` כבר יש לך ${p.badges}.` : ''}`)),
    h('div', { class: 'card flat' }, h('h3', {}, 'כל יום'), daily.length ? h('div', { class: 'list' }, daily.map(row)) : h('p', { class: 'muted' }, 'למשל: להאכיל את הכלבים, שיעורי בית, לסמס לסבתא.')),
    once.length ? h('div', { class: 'card flat' }, h('h3', {}, 'חד פעמי'), h('div', { class: 'list' }, once.map(row))) : null);
}

async function addPersonal() {
  const v = await ask('מטלה אישית :i:lock:', [
    { name: 'title', label: 'מה לעקוב אחרי?', placeholder: 'לסמס לסבתא' },
    { name: 'icon', label: 'אייקון', type: 'select', value: 'check-circle', options: ICON_CHOICES },
    { name: 'repeat', label: 'כמה פעמים?', type: 'select', options: [['daily', 'כל יום (מתאפס כל בוקר)'], ['once', 'פעם אחת']] },
  ], 'להוסיף');
  if (v?.title && await act(() => api('/api/personal', { method: 'POST', body: v }), 'נוסף :i:lock:')) reload();
}

async function newChore() {
  const pts = S.boot.settings.chore_points;
  const v = await ask('מטלה חדשה', [
    { name: 'title', label: 'מה צריך לעשות?' },
    { name: 'icon', label: 'אייקון', type: 'select', value: 'push-pin', options: ICON_CHOICES },
    { name: 'assignee_id', label: 'למי?', type: 'select', options: [['', 'לכל מי שתופס/ת ראשון/ה'], ...Object.values(S.users).filter((u) => u.role === 'member').map((u) => [u.id, u.display_name])] },
    { name: 'points', label: 'נקודות', type: 'select', value: pts.medium, options: [[pts.small, `קטנה · ${pts.small}`], [pts.medium, `בינונית · ${pts.medium}`], [pts.big, `גדולה · ${pts.big}`]] },
    { name: 'due_at', label: 'עד מתי?', type: 'datetime-local', value: localInput(new Date(Date.now() + 3 * 3600000)) },
    { name: 'photo_required', label: 'צריך תמונה כהוכחה', type: 'checkbox' },
  ], 'לשלוח');
  if (!v?.title) return;
  if (await act(() => api('/api/chores', { method: 'POST', body: { ...v, assignee_id: v.assignee_id ? Number(v.assignee_id) : null, due_at: v.due_at ? new Date(v.due_at).toISOString() : null } }), 'נשלח :i:push-pin:')) reload();
}

async function logBonus() {
  const v = await ask(':i:star: בונוס "דרך אגב"', [
    { name: 'title', label: 'מה עשית?', placeholder: 'סיימתי שיעורי בית / קיבלתי מחמאה מהמורה' },
    { name: 'points', label: 'כמה נקודות נראה לך מגיע? (ההורה מחליט/ה)', type: 'number', value: S.boot.settings.chore_points.small, min: 1 },
    { name: 'note', label: 'פרטים', type: 'textarea' },
    { name: 'photo', label: 'תמונה (לא חובה)', type: 'file', accept: 'image/*' },
  ], 'לשלוח');
  if (v?.title && await act(() => api('/api/bonus', { method: 'POST', form: v }), 'נשלח להורים :i:star:')) reload();
}

// ---------------- approvals ----------------
async function approve() {
  const a = await api('/api/approvals');
  const sec = (title, items, row) => items?.length ? h('div', { class: 'card flat' }, h('h3', {}, `${title} `, h('span', { class: 'badge-n' }, items.length)), h('div', { class: 'list' }, items.map(row))) : null;
  const post = (url, msg) => async () => { if (await act(() => api(url, { method: 'POST' }), msg)) reload(); };
  const yesNo = (base, yes = 'approve', no = 'decline') => h('div', { class: 'row' },
    h('button', { class: 'btn small good', onclick: post(`${base}/${yes}`, 'אושר :i:check-circle:') }, 'אישור'),
    h('button', { class: 'btn small bad', onclick: post(`${base}/${no}`, 'נדחה') }, 'דחייה'));
  const swapText = (s) => `${name(s.from_user)} ↔ ${name(s.to_user)} · ${s.kind === 'chore' ? 'מטלות' : 'משמרות'} · ${s.price} נק׳`;
  const nothing = !a.chores?.length && !a.uses?.length && !a.swaps?.length && !a.requests?.length && !a.quests?.length && !a.suggestions?.length && !a.swaps_for_me?.length;
  return h('div', {}, header('אישורים'),
    sec('הצעות החלפה אליך', a.swaps_for_me, (s) => h('div', { class: 'row between' }, h('span', {}, swapText(s)), yesNo(`/api/swaps/${s.id}`, 'accept', 'decline'))),
    sec('מטלות שבוצעו', a.chores, (c) => h('div', {},
      h('div', { class: 'row between' }, h('div', { class: 'row' }, avatar(U(c.assignee_id), 28), h('strong', {}, `:i:${c.icon}: ${c.title}`), h('span', { class: 'points' }, `+${Math.round(c.points * c.multiplier)}`)),
        h('div', { class: 'row' },
          h('button', { class: 'btn small good', onclick: async () => {
            let body = {};
            if (c.kind === 'bonus') { const v = await ask('כמה נקודות?', [{ name: 'points', label: 'נקודות', type: 'number', value: c.points }], 'אישור'); if (!v) return; body = { points: Number(v.points) }; }
            if (await act(() => api(`/api/chores/${c.id}/approve`, { method: 'POST', body }), 'אושר :i:check-circle:')) { confetti(); boing('ding'); reload(); }
          } }, 'אישור'),
          h('button', { class: 'btn small bad', onclick: async () => { const v = await ask('מה צריך לתקן?', [{ name: 'note', label: 'הערה', type: 'textarea' }], 'להחזיר'); if (v && await act(() => api(`/api/chores/${c.id}/reject`, { method: 'POST', body: v }), 'הוחזר')) reload(); } }, 'להחזיר'))),
      c.note && h('div', { class: 'small' }, `:i:chat-circle: ${c.note}`),
      c.photo_path && h('img', { class: 'photo', src: `/uploads/${c.photo_path}`, loading: 'lazy', alt: 'הוכחה' }))),
    sec('מימוש פריבילגיות :i:ticket:', a.uses, (i) => h('div', { class: 'row between' }, h('span', {}, `:i:${i.icon}: ${name(i.user_id)} רוצה לממש: ${i.item_name}`, i.use_note ? h('span', { class: 'muted small' }, ` · "${i.use_note}"`) : null), yesNo(`/api/inventory/${i.id}`))),
    sec('החלפות', a.swaps, (s) => h('div', { class: 'row between' }, h('span', {}, swapText(s)), yesNo(`/api/swaps/${s.id}`, 'accept', 'decline'))),
    sec('בקשות', a.requests, (r) => h('div', { class: 'row between' }, h('span', {}, `:i:hand-waving: ${name(r.user_id)}: ${r.text} `, h('span', { class: 'muted small' }, r.paid_with === 'pass' ? '(כרטיס בקשה)' : `(${r.cost} נק׳)`)),
      h('div', { class: 'row' }, ...['approve', 'decline'].map((v) => h('button', { class: `btn small ${v === 'approve' ? 'good' : 'bad'}`, onclick: async () => {
        const ans = await ask(v === 'approve' ? 'לאשר את הבקשה' : 'לדחות את הבקשה', [{ name: 'answer', label: 'תשובה (לא חובה)' }], v === 'approve' ? 'אישור' : 'דחייה');
        if (ans && await act(() => api(`/api/requests/${r.id}/${v}`, { method: 'POST', body: ans }), 'נשלח')) reload();
      } }, v === 'approve' ? 'אישור' : 'דחייה'))))),
    sec('משימות צד לבדיקה', a.quests, (q) => h('div', {}, h('div', { class: 'row between' }, h('span', {}, `:i:${q.quest_icon}: ${name(q.user_id)}: ${q.quest_text}`), yesNo(`/api/quests/${q.id}`, 'approve', 'reject')),
      q.proof_text && h('div', { class: 'small' }, `:i:chat-circle: ${q.proof_text}`), q.photo_path && h('img', { class: 'photo', src: `/uploads/${q.photo_path}`, loading: 'lazy', alt: '' }))),
    sec('תיבת הצעות :i:mailbox:', a.suggestions, (s) => h('div', { class: 'row between' }, h('span', {}, `${{ chore: ':i:broom:', idea: ':i:lightbulb:', reward: ':i:gift:' }[s.kind]} ${s.user_id ? name(s.user_id) : ''}: ${s.text}`), yesNo(`/api/suggestions/${s.id}`))),
    isParent() && a.complaints?.length ? h('div', { class: 'card flat' }, h('h3', {}, 'תיבה אנונימית :i:envelope-simple:'), h('p', { class: 'muted small' }, 'אין שום דרך לדעת מי כתב/ה, וזה בכוונה.'),
      h('div', { class: 'list' }, a.complaints.map((c) => h('div', { class: c.is_read ? 'muted' : '' }, h('div', {}, c.text), h('div', { class: 'row between small muted' }, fmtDate(c.created_day),
        !c.is_read && h('button', { class: 'btn small ghost', onclick: post(`/api/complaints/${c.id}/read`) }, 'קראתי')))))) : null,
    nothing && h('div', { class: 'card' }, h('p', {}, 'אין כלום לאשר :i:smiley:')));
}

// ---------------- feed & bounties ----------------
async function feedView() {
  const posts = await api('/api/feed');
  const composer = h('form', { class: 'card flat stack', onsubmit: async (e) => {
    e.preventDefault();
    const isStatus = composer.status.checked;
    const until = composer.until.value;
    if (await act(() => api('/api/feed', { method: 'POST', body: { text: composer.text.value, status: isStatus, dnd_until: isStatus && until ? new Date(until).toISOString() : null } }), 'פורסם')) reload();
  } },
  h('textarea', { name: 'text', rows: 2, placeholder: 'מה קורה? ("מבחן מחר, לא להפריע")', required: true }),
  h('div', { class: 'row' }, h('label', { class: 'row small' }, h('input', { type: 'checkbox', name: 'status' }), 'סטטוס "לא להפריע" עד:'), h('input', { type: 'datetime-local', name: 'until', style: { width: 'auto' } })),
  h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn small amber', onclick: newBounty }, ':i:handshake: טובה תמורת נקודות'), h('button', { class: 'btn small primary' }, 'לפרסם')));
  return h('div', {}, header('הפיד המשפחתי'), composer, ...posts.map(postCard));
}

const REACTIONS = { clap: 'hands-clapping', lol: 'smiley-wink', heart: 'heart', fire: 'fire' };
function postCard(p) {
  const u = p.user_id ? U(p.user_id) : null;
  const counts = {};
  for (const r of p.reactions) counts[r.emoji] = (counts[r.emoji] || 0) + 1;
  const mine = p.reactions.find((r) => r.user_id === me().id)?.emoji;
  const react = (emo) => async () => { await act(() => api(`/api/feed/${p.id}/react`, { method: 'POST', body: { emoji: mine === emo ? '' : emo } })); reload(); };
  const dnd = p.kind === 'status' && p.dnd_until && new Date(p.dnd_until) > new Date();
  return h('div', { class: `card ${p.kind === 'auto' ? '' : 'flat'}` },
    h('div', { class: 'row' }, u ? avatar(u, 34, dnd ? 'dnd' : '') : h('span', { class: 'big' }, ic(p.icon || 'house')),
      h('div', { class: 'grow' }, h('div', {}, p.kind !== 'auto' && u ? h('strong', {}, `${u.display_name}: `) : null, p.text),
        h('div', { class: 'muted small row' }, ago(p.created_at), dnd && h('span', { class: 'pill warn' }, `:i:bell-slash: עד ${fmtTime(p.dnd_until)}`))),
      (p.user_id === me().id || isParent()) && p.kind !== 'auto' && h('button', { class: 'btn small ghost', onclick: async () => { if (await act(() => api(`/api/feed/${p.id}`, { method: 'DELETE' }))) reload(); } }, ':i:x:')),
    p.bounty && bountyBlock(p.bounty),
    h('div', { class: 'row' }, Object.entries(REACTIONS).map(([e, icon]) => h('button', { class: `btn small ${mine === e ? 'on' : 'ghost'}`, onclick: react(e) }, ic(icon), counts[e] ? ` ${counts[e]}` : ''))));
}

function bountyBlock(b) {
  const m = me();
  const left = Math.max(0, Math.round((new Date(b.closes_at) - Date.now()) / 60000));
  const winner = b.bids.find((x) => x.id === b.winner_bid_id);
  const st = { bidding: `פתוח להצעות עוד ${left} דק׳`, awarded: `זוכה: ${winner ? `${name(winner.user_id)} (${winner.amount})` : '?'}`, done: 'בוצע ושולם :i:check:', cancelled: 'בוטל', expired: 'אף אחד לא הציע' }[b.status];
  return h('div', { class: 'card flat', style: { background: 'var(--bg2)' } },
    h('div', { class: 'row between' }, h('strong', {}, `עד ${b.max_points} נק׳`), h('span', { class: 'pill' }, st)),
    b.bids.length ? h('div', { class: 'list small' }, b.bids.map((x) => h('div', { class: 'row between' }, h('span', { class: 'row' }, avatar(U(x.user_id), 22), `${name(x.user_id)}: ${x.amount}`),
      b.status === 'bidding' && b.poster_id === m.id && h('button', { class: 'btn small good', onclick: async () => (await act(() => api(`/api/bounties/${b.id}/pick`, { method: 'POST', body: { bid_id: x.id } }), 'נבחר!')) && reload() }, 'לבחור')))) : null,
    h('div', { class: 'row end' },
      b.status === 'bidding' && b.poster_id !== m.id && h('button', { class: 'btn small amber', onclick: async () => {
        const v = await ask('ההצעה שלך', [{ name: 'amount', label: `כמה נקודות? (עד ${b.max_points}, הנמוכה מנצחת)`, type: 'number', min: 1, max: b.max_points }], 'להציע');
        if (v && await act(() => api(`/api/bounties/${b.id}/bid`, { method: 'POST', body: v }), 'ההצעה נשלחה')) reload();
      } }, 'להציע'),
      b.status === 'awarded' && b.poster_id === m.id && h('button', { class: 'btn small good', onclick: async () => (await act(() => api(`/api/bounties/${b.id}/complete`, { method: 'POST' }), 'שולם :i:handshake:')) && reload() }, 'בוצע, לשלם'),
      ((b.status === 'bidding' && b.poster_id === m.id) || (b.status === 'awarded' && isParent())) && h('button', { class: 'btn small ghost', onclick: async () => (await act(() => api(`/api/bounties/${b.id}/cancel`, { method: 'POST' }), 'בוטל')) && reload() }, 'ביטול')));
}

async function newBounty() {
  const v = await ask(':i:handshake: טובה תמורת נקודות', [
    { name: 'text', label: 'מה צריך?', placeholder: 'מי מביא לי מים לחדר?' },
    { name: 'max_points', label: 'מקסימום נקודות (יורדות ממך עכשיו, היתרה חוזרת)', type: 'number', value: 10, min: 1 },
  ], 'לפרסם');
  if (v && await act(() => api('/api/bounties', { method: 'POST', body: v }), `פורסם. ${S.boot.settings.bounty_window_min} דקות להצעות`)) reload();
}

// ---------------- store ----------------
async function storeView() {
  const st = await api('/api/store');
  const m = me();
  const goalId = m.goal?.item.id;
  return h('div', {}, header('החנות', h('span', { class: 'points' }, fmtPts(m.balance))),
    m.ban && h('div', { class: 'card warn flat' }, `:i:prohibit: החנות נעולה עד ${fmtDate(m.ban.until)}: ${m.ban.reason}`),
    ...st.items.map((i) => h('div', { class: 'card' }, h('div', { class: 'chore' }, h('span', { class: 'ico' }, ic(i.icon)),
      h('div', { class: 'grow' }, h('strong', {}, i.name), h('div', { class: 'muted small' },
        i.kind === 'swap' ? 'קונים עכשיו · משתמשים ממסך המטלות (:i:arrows-clockwise:) באישור הורה' : i.kind === 'request_pass' ? `קונים עכשיו · משתמשים כששולחים בקשה. יש לך: ${m.passes}` : i.needs_approval ? 'קונים עכשיו · המימוש באישור הורה' : 'קונים ומממשים מיד'),
      m.balance < i.price && h('div', { class: 'meter', style: { height: '10px', marginTop: '.3rem' } }, h('b', { style: { width: `${Math.round((100 * m.balance) / i.price)}%` } }))),
      h('div', { class: 'stack', style: { alignItems: 'flex-end' } }, h('span', { class: 'points' }, i.price),
        h('button', { class: 'btn small primary', disabled: m.balance < i.price || !!m.ban, onclick: async () => {
          if (await confirmBox(`לקנות "${i.name}" ב-${i.price} נקודות?`, 'לקנות') && await act(() => api(`/api/store/${i.id}/buy`, { method: 'POST' }), 'נקנה! :i:confetti: מחכה לך ב"שלי"')) { boing('ding'); confetti(30); reload(); }
        } }, 'לקנות'),
        h('button', { class: `btn small ${goalId === i.id ? 'on' : 'ghost'}`, onclick: async () => (await act(() => api('/api/goal', { method: 'POST', body: { item_id: goalId === i.id ? null : i.id } }), goalId === i.id ? 'היעד בוטל' : ':i:target: יעד חיסכון נקבע')) && reload() }, ':i:target:'))))),
    h('div', { class: 'card flat' }, h('h3', {}, ':i:backpack: שלי'),
      st.inventory.length ? h('div', { class: 'list' }, st.inventory.map((v) => h('div', { class: 'row between' },
        h('span', {}, `:i:${v.icon}: ${v.item_name}`),
        v.status === 'pending' ? h('span', { class: 'pill warn' }, 'מחכה לאישור הורה')
          : v.status === 'used' ? h('span', { class: 'pill good' }, 'מומש :i:check:')
            : v.kind === 'swap' ? h('span', { class: 'muted small' }, 'במסך המטלות :i:arrows-clockwise:')
              : v.kind === 'request_pass' ? h('span', { class: 'muted small' }, 'בבקשה מההורים :i:hand-waving:')
                : h('button', { class: 'btn small good', disabled: !!m.ban, onclick: async () => {
                  const x = await ask(`לממש: ${v.item_name}`, [{ name: 'note', label: 'מתי / פרטים (לא חובה)', placeholder: 'מוצאי שבת' }], v.needs_approval ? 'לבקש אישור' : 'לממש');
                  if (x && await act(() => api(`/api/inventory/${v.id}/use`, { method: 'POST', body: x }), v.needs_approval ? 'נשלח לאישור הורה :i:ticket:' : 'מומש! :i:confetti:')) reload();
                } }, 'לממש')))) : h('p', { class: 'muted' }, 'עוד לא קנית כלום.')),
    m.role === 'member' && h('div', { class: 'card hot' }, h('h3', {}, ':i:hand-waving: בקשה מההורים'),
      h('p', { class: 'muted small' }, `משהו שעולה להם כסף או זמן (לצאת עם חברים, הסעה...). עולה ${S.boot.settings.request_cost} נק׳ או כרטיס בקשה. אם נדחה — מקבלים בחזרה.`),
      h('button', { class: 'btn primary', disabled: !!m.ban, onclick: async () => {
        const v = await ask('בקשה מההורים', [{ name: 'text', label: 'מה מבקשים?', type: 'textarea' },
          { name: 'pay', label: 'איך משלמים?', type: 'select', options: [['points', `${S.boot.settings.request_cost} נקודות`], ...(m.passes ? [['pass', `כרטיס בקשה (יש ${m.passes})`]] : [])] }], 'לשלוח');
        if (v?.text && await act(() => api('/api/requests', { method: 'POST', body: v }), 'נשלח :i:hand-waving:')) reload();
      } }, 'לבקש')),
    h('div', { class: 'card flat' }, h('h3', {}, 'ההיסטוריה שלי'), h('div', { class: 'list small' },
      [...st.purchases.map((p) => ({ t: p.created_at, text: `:i:shopping-cart: ${p.item_name} · ${p.price}`, s: 'bought' })),
        ...st.requests.map((r) => ({ t: r.created_at, text: `:i:hand-waving: ${r.text}${r.answer ? ` — "${r.answer}"` : ''}`, s: r.status })),
        ...st.swaps.map((s) => ({ t: s.created_at, text: `:i:arrows-clockwise: ${name(s.from_user)} ↔ ${name(s.to_user)}`, s: s.status }))]
        .sort((a, b) => (a.t < b.t ? 1 : -1)).slice(0, 25)
        .map((x) => h('div', { class: 'row between' }, h('span', {}, x.text), statusPill(x.s))))));
}
const statusPill = (s) => h('span', { class: `pill ${{ approved: 'good', bought: 'good', declined: 'bad' }[s] || 'warn'}` }, { bought: 'נקנה', pending: 'ממתין', pending_target: 'מחכה לצד השני', pending_parent: 'מחכה להורה', approved: 'אושר', declined: 'נדחה' }[s] || s);

// ---------------- calendar & schedules ----------------
async function calendar() {
  const cal = await api('/api/calendar');
  const days = [];
  for (let d = new Date(`${cal.from}T12:00:00`); d <= new Date(`${cal.to}T12:00:00`); d.setDate(d.getDate() + 1)) days.push(new Date(d));
  const key = (d) => d.toLocaleDateString('sv-SE');
  return h('div', {}, header('היומן המשפחתי',
    h('button', { class: 'btn small primary', onclick: newEvent }, '+ אירוע'),
    h('button', { class: 'btn small', onclick: () => editSchedule(me().id) }, 'השעות שלי')),
  ...days.map((d) => {
    const k = key(d);
    const evs = cal.events.filter((e) => key(new Date(e.start_at)) === k);
    const shifts = cal.shifts.filter((s) => s.day === k);
    const sched = cal.schedules.filter((s) => s.weekday === d.getDay());
    const ch = cal.chores.filter((c) => c.day === k);
    const isToday = k === S.boot.today;
    return h('div', { class: `card flat ${isToday ? 'hot' : ''}` },
      h('div', { class: 'row between' }, h('strong', {}, fmtDay(k)), ch.length ? h('span', { class: 'muted small' }, `:i:broom: ${ch.filter((c) => c.status === 'approved').length}/${ch.length}`) : null),
      evs.map((e) => h('div', { class: 'row between' }, h('span', {}, `:i:calendar-blank: ${e.all_day ? '' : `${fmtTime(e.start_at)} `}${e.title}`),
        (e.created_by === me().id || isParent()) && h('button', { class: 'btn small ghost', onclick: async () => (await act(() => api(`/api/events/${e.id}`, { method: 'DELETE' }))) && reload() }, ':i:x:'))),
      shifts.map((s) => h('div', {}, `:i:baby: ${fmtTime(s.start_at)}–${fmtTime(s.end_at)} ${s.assignee_id ? name(s.assignee_id) : 'פתוח!'} (${name(s.created_by)})`)),
      sched.length ? h('div', { class: 'row small muted' }, sched.map((s) => h('span', { class: 'pill' }, `${name(s.user_id)} ${s.kind === 'work' ? ':i:briefcase:' : s.kind === 'school' ? ':i:backpack:' : '•'} ${s.start_time}–${s.end_time}`))) : null);
  }),
  isParent() && h('div', { class: 'card flat' }, h('h3', {}, 'שעות של כל אחד'), h('div', { class: 'row' },
    Object.values(S.users).map((u) => h('button', { class: 'btn small', onclick: () => editSchedule(u.id) }, u.display_name)))));
}

async function newEvent() {
  const v = await ask('אירוע ביומן', [
    { name: 'title', label: 'מה?' },
    { name: 'start_at', label: 'מתי מתחיל?', type: 'datetime-local', value: localInput(new Date()) },
    { name: 'end_at', label: 'מתי נגמר? (לא חובה)', type: 'datetime-local' },
    { name: 'all_day', label: 'כל היום', type: 'checkbox' },
  ], 'להוסיף');
  if (v?.title && await act(() => api('/api/events', { method: 'POST', body: { ...v, start_at: new Date(v.start_at).toISOString(), end_at: v.end_at ? new Date(v.end_at).toISOString() : null } }), 'נוסף :i:calendar-blank:')) reload();
}

async function editSchedule(userId) {
  const cal = await api('/api/calendar');
  let blocks = cal.schedules.filter((s) => s.user_id === userId).map(({ weekday, start_time, end_time, kind, label }) => ({ weekday, start_time, end_time, kind, label }));
  const box = h('div', { class: 'stack' });
  const draw = () => box.replaceChildren(
    ...blocks.map((b, i) => h('div', { class: 'row' },
      h('select', { style: { width: 'auto' }, onchange: (e) => { b.weekday = Number(e.target.value); } }, WEEKDAYS.map((w, d) => h('option', { value: d, selected: d === b.weekday }, w))),
      h('input', { type: 'time', value: b.start_time, style: { width: 'auto' }, onchange: (e) => { b.start_time = e.target.value; } }),
      h('input', { type: 'time', value: b.end_time, style: { width: 'auto' }, onchange: (e) => { b.end_time = e.target.value; } }),
      h('select', { style: { width: 'auto' }, onchange: (e) => { b.kind = e.target.value; } }, [['work', ':i:briefcase: עבודה'], ['school', ':i:backpack: בי״ס'], ['other', '• אחר']].map(([v, t]) => h('option', { value: v, selected: v === b.kind }, t))),
      h('button', { class: 'btn small ghost', onclick: () => { blocks.splice(i, 1); draw(); } }, ':i:x:'))),
    h('button', { class: 'btn small', onclick: () => { blocks.push({ weekday: 0, start_time: '08:00', end_time: '16:00', kind: 'work' }); draw(); } }, '+ שורה'));
  draw();
  const ok = await modal(`השעות הקבועות של ${name(userId)}`, h('div', {}, h('p', { class: 'muted small' }, 'בזמנים האלה אי אפשר לשבץ תורנות.'), box), [{ label: 'שמירה', kind: 'primary' }]);
  if (ok && await act(() => api(`/api/schedules/${userId}`, { method: 'PUT', body: { blocks } }), 'נשמר')) reload();
}

// ---------------- baby duty ----------------
async function babyView() {
  const b = await api('/api/shifts');
  const baby = S.boot.settings.baby_name;
  const m = me();
  const used = (p, c) => b.usage.rows.find((r) => r.created_by === p && r.assignee_id === c)?.n || 0;
  const parents = Object.values(S.users).filter((u) => u.role === 'parent');
  return h('div', {}, header(`תורנות ${baby} :i:baby:`, isParent() && h('button', { class: 'btn small primary', onclick: () => newShift(b) }, '+ משמרת')),
    h('div', { class: 'card flat' }, h('strong', {}, `ימים שנוצלו השבוע (מקסימום ${b.usage.max} לכל הורה)`),
      h('table', {}, h('tr', {}, h('th', {}, ''), parents.map((p) => h('th', {}, p.display_name))),
        b.caretakers.map((c) => h('tr', {}, h('td', {}, name(c)), parents.map((p) => h('td', {}, `${used(p.id, c)}/${b.usage.max}`)))))),
    ...b.shifts.map((s) => {
      const mineShift = s.assignee_id === m.id;
      return h('div', { class: `card ${s.status === 'open' ? 'hot' : 'flat'}` },
        h('div', { class: 'row between' }, h('strong', {}, `${fmtDate(s.start_at)} ${fmtTime(s.start_at)}–${fmtTime(s.end_at)}`), h('span', { class: 'points' }, `+${s.points}`)),
        h('div', { class: 'muted small' }, `${name(s.created_by)} ${s.reason === 'work' ? 'בעבודה' : 'יוצא/ת'}${s.note ? ` · ${s.note}` : ''} · `,
          s.status === 'open' ? 'פתוח, הראשון/ה שתופס/ת' : s.status === 'done' ? `בוצע ע״י ${name(s.assignee_id)} :i:check:` : `שובץ/ה: ${name(s.assignee_id)}`),
        h('div', { class: 'row end' },
          s.status === 'open' && m.can_baby_duty && h('button', { class: 'btn small amber', onclick: async () => (await act(() => api(`/api/shifts/${s.id}/claim`, { method: 'POST' }), 'המשמרת שלך :i:baby:')) && reload() }, 'לקחת'),
          s.status === 'assigned' && mineShift && h('button', { class: 'btn small ghost', onclick: () => proposeSwap('shift', s) }, ':i:arrows-clockwise: החלפה'),
          isParent() && s.status === 'assigned' && h('button', { class: 'btn small good', onclick: async () => (await act(() => api(`/api/shifts/${s.id}/complete`, { method: 'POST' }), 'תודה! נקודות נשלחו')) && reload() }, 'בוצע :i:check:'),
          isParent() && ['assigned', 'open'].includes(s.status) && h('button', { class: 'btn small ghost', onclick: async () => (await act(() => api(`/api/shifts/${s.id}/cancel`, { method: 'POST' }), 'בוטל')) && reload() }, 'ביטול')));
    }),
    !b.shifts.length && h('div', { class: 'card' }, h('p', { class: 'muted' }, 'אין משמרות קרובות.')));
}

async function newShift(b) {
  const start = new Date(); start.setHours(start.getHours() + 1, 0, 0, 0);
  const end = new Date(start.getTime() + 3 * 3600000);
  const status = h('div', { class: 'small stack' });
  const form = h('form', { class: 'stack', onsubmit: (e) => e.preventDefault() },
    h('label', { class: 'field' }, 'מ-', h('input', { type: 'datetime-local', name: 'start_at', value: localInput(start) })),
    h('label', { class: 'field' }, 'עד', h('input', { type: 'datetime-local', name: 'end_at', value: localInput(end) })),
    h('label', { class: 'field' }, 'למה?', h('select', { name: 'reason' }, h('option', { value: 'work' }, 'אני בעבודה'), h('option', { value: 'outing' }, 'יוצאים (קניות, ערב...)'))),
    h('label', { class: 'field' }, 'מי?', h('select', { name: 'assignee_id' }, h('option', { value: '' }, 'משמרת פתוחה, הראשון/ה שתופס/ת'), b.caretakers.map((c) => h('option', { value: c }, name(c))))),
    h('label', { class: 'field' }, 'הערה', h('input', { name: 'note' })), status);
  const check = async () => {
    const res = await api('/api/shifts/check', { method: 'POST', body: { start_at: new Date(form.start_at.value).toISOString(), end_at: new Date(form.end_at.value).toISOString() } }).catch(() => ({}));
    status.replaceChildren(...Object.entries(res).map(([id, why]) => h('div', {}, why ? `:i:prohibit: ${why}` : `:i:check-circle: ${name(Number(id))} פנוי/ה`)));
  };
  form.addEventListener('change', check);
  check();
  const ok = await modal(`משמרת ${S.boot.settings.baby_name}`, form, [{ label: 'לשבץ', kind: 'primary' }]);
  if (!ok) return;
  const body = { start_at: new Date(form.start_at.value).toISOString(), end_at: new Date(form.end_at.value).toISOString(), reason: form.reason.value, note: form.note.value || null, assignee_id: form.assignee_id.value ? Number(form.assignee_id.value) : null };
  if (await act(() => api('/api/shifts', { method: 'POST', body }), 'שובץ :i:baby:')) reload();
}

// ---------------- side quests ----------------
async function quests() {
  const q = await api('/api/quests');
  const mine = q.mine;
  const badges = me().badges;
  return h('div', {}, header('משימת הצד שלך :i:map-trifold:'),
    mine ? h('div', { class: 'card hot' }, h('div', { class: 'chore' }, h('span', { class: 'ico' }, ic(mine.quest_icon)), h('div', { class: 'grow' }, h('strong', {}, mine.quest_text),
      h('div', { class: 'muted small' }, 'סודית: אף אחד לא רואה מה קיבלת, רק אם סיימת.'))),
    mine.status === 'open' ? h('button', { class: 'btn primary', onclick: async () => {
      const v = await ask('סיימתי את משימת הצד', [{ name: 'proof_text', label: 'מה עשית?', type: 'textarea' }, { name: 'photo', label: 'תמונה (למשל שיעורי הבית)', type: 'file', accept: 'image/*' }], 'לשלוח לבדיקה');
      if (v && await act(() => api(`/api/quests/${mine.id}/submit`, { method: 'POST', form: v }), 'נשלח לבדיקה :i:map-trifold:')) reload();
    } }, 'סיימתי!') : h('span', { class: 'pill good' }, mine.status === 'approved' ? 'הושלם! קיבלת תג :i:medal:' : 'מחכה לבדיקה'))
      : h('div', { class: 'card' }, h('p', { class: 'muted' }, isParent() ? 'משימות הצד הן לילדים (אפשר לצרף גם הורים בהגדרות הניהול). כאן רואים מי סיים.' : 'עוד אין משימה השבוע. הן מתחלקות כשהשבוע מתחיל.')),
    h('div', { class: 'card flat' }, h('h3', {}, 'מי סיים השבוע'), h('div', { class: 'row' }, q.week.map((w) => h('span', { class: 'pill' }, avatar(U(w.user_id), 20), name(w.user_id), w.status === 'approved' ? ' :i:check-circle:' : w.status === 'submitted' ? ' :i:hourglass:' : ' …'))),
      h('p', { class: 'muted small' }, `מי שמשלים/ה הכי הרבה משימות צד בחודש מקבל/ת בוסט נקודות :i:rocket:`)),
    h('div', { class: 'card flat' }, h('h3', {}, `התגים שלי (${badges.length})`), badges.length ? h('div', { class: 'row' }, badges.map((b) => h('span', { class: 'pill violet', title: b.label }, b.icon, ' ', fmtDate(b.created_at)))) : h('p', { class: 'muted' }, 'עוד אין. המשימה הראשונה מחכה!')));
}

// ---------------- leaderboard ----------------
let boardPeriod = 'week';
async function board() {
  const lb = await api(`/api/leaderboard?period=${boardPeriod}`);
  const medals = ['gold', 'silver', 'bronze'];
  return h('div', {}, header('טבלת הבית :i:trophy:'),
    h('div', { class: 'tabs' }, [['week', 'שבוע'], ['month', 'חודש'], ['year', 'שנה']].map(([k, t]) => h('button', { class: `btn small ${boardPeriod === k ? 'on' : ''}`, onclick: () => { boardPeriod = k; reload(); } }, t))),
    h('p', { class: 'muted small' }, `נקודות שהורווחו (לא היתרה) · השבוע מתאפס בשבת · ${lb.from} עד ${lb.to}`),
    ...lb.rows.map((r, i) => h('div', { class: `card ${i === 0 && r.earned ? 'hot' : ''}` }, h('div', { class: 'row between' },
      h('div', { class: 'row' }, (medals[i] ? h('span', { class: `big medal ${medals[i]}` }, ic('medal')) : h('span', { class: 'big' }, `${i + 1}.`)), avatar({ ...r, avatar: JSON.parse(r.avatar) }, 40), h('strong', {}, r.display_name)),
      h('span', { class: 'points big' }, r.earned)))));
}

// ---------------- more ----------------
async function more() {
  const m = me();
  const ledger = await api('/api/ledger');
  const kinds = { chore: 'מטלה', streak: 'בונוס רצף', baby_shift: 'משמרת', bounty: 'טובה', bounty_hold: 'טובה (שמור)', purchase: 'חנות', refund: 'החזר', request: 'בקשה', swap: 'החלפה', deduction: 'הורדה', quest: 'משימת צד', boost: 'בוסט חודשי', admin_adjust: 'תיקון מנהל' };
  const pushBtn = h('button', { class: 'btn small', onclick: () => enablePush(pushBtn) }, ':i:bell: להפעיל התראות');
  return h('div', {}, header('עוד'),
    h('div', { class: 'grid2' }, tile(':i:trophy:', 'טבלה', '#board'), tile(':i:calendar-blank:', 'יומן', '#calendar'), tile(':i:baby:', 'תורנות', '#baby'), tile(':i:map-trifold:', 'משימת צד', '#quests')),
    !isParent() && h('div', { class: 'card' }, h('a', { href: '#approve' }, ':i:arrows-clockwise: הצעות החלפה שמחכות לי')),
    h('div', { class: 'card' }, h('h3', {}, ':i:mailbox: תיבת הצעות'), h('p', { class: 'muted small' }, 'רעיון למטלה, לפרס או לשיפור. ההורים מאשרים או לא.'),
      h('button', { class: 'btn', onclick: async () => {
        const v = await ask('תיבת הצעות', [{ name: 'kind', label: 'סוג', type: 'select', options: [['chore', ':i:broom: מטלה'], ['reward', ':i:gift: פרס'], ['idea', ':i:lightbulb: רעיון']] }, { name: 'text', label: 'ההצעה', type: 'textarea' }], 'לשלוח');
        if (v?.text) await act(() => api('/api/suggestions', { method: 'POST', body: v }), 'ההצעה נשלחה :i:mailbox:');
      } }, 'להציע')),
    h('div', { class: 'card' }, h('h3', {}, ':i:envelope-simple: תיבה אנונימית להורים'), h('p', { class: 'muted small' }, 'משהו שמציק או לא נעים? אפשר לכתוב. השם שלך לא נשמר בשום מקום, אפילו לא אצל המנהל.'),
      h('button', { class: 'btn', onclick: async () => {
        const v = await ask('תיבה אנונימית', [{ name: 'text', label: 'מה רצית להגיד?', type: 'textarea' }], 'לשלוח בעילום שם');
        if (v?.text) await act(() => api('/api/complaints', { method: 'POST', body: v }), 'נשלח בעילום שם :i:envelope-simple:');
      } }, 'לכתוב')),
    isParent() && h('div', { class: 'card warn' }, h('h3', {}, ':i:scales: עונשים'), h('p', { class: 'muted small' }, 'הורדת נקודות (לא יורד מתחת ל-0; אם נגמר — חסימה אוטומטית) או חסימה של החנות והבקשות לכמה ימים. הסיבה מוצגת לילד/ה.'),
      h('button', { class: 'btn bad', onclick: penalty }, 'להעניש')),
    h('div', { class: 'card flat' }, h('h3', {}, `הנקודות שלי · ${fmtPts(m.balance)}`), h('div', { class: 'list small' }, ledger.slice(0, 30).map((l) => h('div', { class: 'row between' },
      h('span', {}, `${kinds[l.kind] || l.kind}${l.note ? ` · ${l.note}` : ''}`), h('span', { class: l.amount >= 0 ? 'points' : '' }, `${l.amount > 0 ? '+' : ''}${l.amount}${l.status === 'pending' ? ' :i:hourglass:' : ''}`))))),
    h('div', { class: 'card flat row' }, pushBtn,
      h('button', { class: 'btn small ghost', onclick: () => { localStorage.setItem('mute', localStorage.getItem('mute') === '1' ? '0' : '1'); toast(localStorage.getItem('mute') === '1' ? 'שקט :i:speaker-slash:' : 'עם צלילים :i:speaker-high:'); } }, ':i:speaker-high:/:i:speaker-slash:'),
      h('button', { class: 'btn small ghost', onclick: async () => { await act(() => api('/api/logout', { method: 'POST' })); render(); } }, 'יציאה')));
}

async function penalty() {
  const kids = Object.values(S.users).filter((u) => u.role === 'member');
  const v = await ask('עונש', [
    { name: 'user_id', label: 'למי?', type: 'select', options: kids.map((u) => [u.id, u.display_name]) },
    { name: 'kind', label: 'מה?', type: 'select', options: [['deduction', 'הורדת נקודות'], ['ban', 'חסימת חנות ובקשות']] },
    { name: 'amount', label: 'כמה נקודות (להורדה)', type: 'number', value: 10, min: 1 },
    { name: 'days', label: 'כמה ימים (לחסימה)', type: 'number', value: 2, min: 1 },
    { name: 'reason', label: 'סיבה (מוצגת לילד/ה)', type: 'textarea' },
  ], 'לאשר');
  if (v && await act(() => api('/api/penalties', { method: 'POST', body: v }), 'נרשם')) reload();
}

// ---------------- push ----------------
async function enablePush(btn) {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return toast('הדפדפן הזה לא תומך בהתראות. התקינו את האפליקציה למסך הבית', 'bad');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return toast('ההתראות לא אושרו', 'bad');
  const reg = await navigator.serviceWorker.ready;
  const key = S.boot.vapid;
  const raw = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((key.length + 3) % 4)), (c) => c.charCodeAt(0));
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
  if (await act(() => api('/api/push/subscribe', { method: 'POST', body: sub.toJSON() }), 'התראות פועלות :i:bell:')) btn.disabled = true;
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
render();
