// The phone app (installable PWA). Hash routes = screens. Plain ES modules, no build step.
import { api, act } from '../shared/api.js';
import {
  h, ic, ICON_CHOICES, toast, modal, ask, choose, confirmBox, confetti, boing, avatar, fmtTime, fmtDate, fmtDay, ago, WEEKDAYS, localInput,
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
  const items = isParent()
    ? [['home', 'house', 'בית'], ['chores', 'broom', 'מטלות'], ['+'], ['approve', 'check-circle', 'אישורים'], ['more', 'dots-three-circle', 'עוד']]
    : [['home', 'house', 'בית'], ['chores', 'broom', 'מטלות'], ['+'], ['store', 'storefront', 'חנות'], ['more', 'dots-three-circle', 'עוד']];
  document.getElementById('nav').replaceChildren(...items.map(([r, i, t]) => r === '+'
    ? h('button', { class: 'plus', 'aria-label': 'הוספה', onclick: quickAdd }, ic('plus'))
    : h('a', { href: `#${r}`, class: route === r ? 'on' : '' }, h('span', { class: 'i' }, ic(i)), h('span', {}, t))));
}

// The big + button: the most common "add" actions for this person.
async function quickAdd() {
  const acts = isParent()
    ? [['chore', 'push-pin', 'מטלה חדשה'], ['shift', 'baby', `משמרת ${S.boot.settings.baby_name}`], ['event', 'calendar-blank', 'אירוע ביומן'], ['post', 'chat-circle', 'פוסט בפיד']]
    : [['personal', 'list-checks', 'משימה אישית'], ['bonus', 'star', 'בונוס "דרך אגב"'], ['bounty', 'handshake', 'טובה תמורת נקודות'], ['post', 'chat-circle', 'פוסט בפיד']];
  const k = await choose('מה מוסיפים?', acts);
  if (k === 'chore') return newChore();
  if (k === 'shift') return newShift(await api('/api/shifts'));
  if (k === 'event') return newEvent();
  if (k === 'personal') return addPersonal();
  if (k === 'bonus') return logBonus();
  if (k === 'bounty') return newBounty();
  if (k === 'post') {
    const v = await ask('פוסט בפיד', [{ name: 'text', label: 'מה קורה?', type: 'textarea' }], 'לפרסם');
    if (v?.text && await act(() => api('/api/feed', { method: 'POST', body: v }), 'פורסם')) location.hash = '#feed';
  }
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
  h('button', { class: 'btn primary', style: { justifyContent: 'center' } }, 'כניסה'));
  view().replaceChildren(h('div', { class: 'login' },
    h('img', { src: '/art/pirur-calm.png', alt: 'פירור', class: 'login-pirur' }),
    h('h1', { class: 'center' }, 'הבית המשובש'), h('div', { class: 'card' }, form),
    h('p', { class: 'muted center' }, 'שם משתמש וסיסמה מקבלים מהמנהל/ת.')));
}

const reload = () => render();
const header = (title, ...right) => h('div', { class: 'row between head' }, h('h2', {}, title), h('div', { class: 'row' }, ...right));

// ---------------- home ----------------
// Pirur and the room react to the house mood score (0-100) from the server.
function moodScene(score) {
  const calm = score >= 45;
  const say = score >= 75 ? 'אני מאושר!' : score >= 60 ? 'נעים פה' : score >= 30 ? 'אממ... בלגן' : 'גררר!!';
  const filter = score >= 60 ? 'none' : score >= 30 ? 'saturate(.85) brightness(.97)' : 'saturate(.6) brightness(.88) sepia(.15)';
  return h('div', { class: 'scene' },
    h('img', { class: 'room', src: '/art/room.jpg', alt: '', style: { filter } }),
    h('div', { class: 'haze', style: { opacity: score < 30 ? 1 : score < 60 ? 0.5 : 0 } }),
    h('div', { class: `pirur ${calm ? '' : 'feral'}` },
      h('img', { src: '/art/pirur-calm.png', alt: 'פירור רגוע', style: { opacity: calm ? 1 : 0 } }),
      h('img', { class: 'feral', src: '/art/pirur-feral.png', alt: 'פירור כועס', style: { opacity: calm ? 0 : 1 } })),
    h('div', { class: 'bub' }, say));
}
const moodColor = (x) => (x < 25 ? 'var(--pink2)' : x < 50 ? 'var(--peach2)' : x < 75 ? 'var(--yel2)' : 'var(--mint2)');
const DAY_LETTERS = ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'];

async function home() {
  const b = S.boot;
  const m = me();
  const [chores, personal, quest] = await Promise.all([api('/api/chores'), api('/api/personal'), api('/api/quests')]);
  const mine = chores.filter((c) => c.assignee_id === m.id && c.status === 'open' && c.kind !== 'personal');
  const mystery = chores.filter((c) => c.kind === 'mystery' && c.status === 'open' && !c.assignee_id && m.role === 'member');
  const lv = m.level;
  const myWin = b.winners.filter((w) => w.user_id === m.id && !w.dinner_choice);
  const daily = personal.items.filter((i) => i.repeat === 'daily');
  const togglePersonal = (it) => async () => { if (await act(() => api(`/api/personal/${it.id}/check`, { method: 'POST', body: { done: !it.done_today } }))) { if (!it.done_today) boing('ding'); reload(); } };

  return h('div', {},
    h('div', { class: 'row between top' },
      h('div', { class: 'row' }, avatar(m, 46), h('div', {}, h('b', { class: 'hello' }, `היי ${m.display_name}!`), h('div', { class: 'muted small' }, m.role === 'member' ? `רמה ${lv.level} · ${lv.title}` : b.settings.household_name))),
      h('div', { class: 'row' },
        m.role === 'member' && h('span', { class: 'chip', title: 'רצף' }, ic('fire', 'fire'), m.streak),
        h('span', { class: 'chip', title: 'נקודות' }, ic('star', 'pt'), m.balance))),
    m.ban && h('div', { class: 'card warn flat' }, `:i:prohibit: חסימה עד ${fmtDate(m.ban.until)}: ${m.ban.reason}. החנות והבקשות נעולות.`),

    h('div', { class: 'card scene-card' },
      h('h3', { class: 'row between' }, h('span', {}, 'פירור ומצב הבית'), h('span', { class: 'pill' }, b.mood.score < 18 ? 'מוזנח' : b.mood.score < 40 ? 'מבולגן' : b.mood.score < 60 ? 'בסדר' : b.mood.score < 75 ? 'נקי' : 'מבריק')),
      moodScene(b.mood.score),
      h('div', { class: 'mood' }, ic('smiley-sad'), h('div', { class: 'moodbar' }, h('i', { style: { width: `${b.mood.score}%`, background: moodColor(b.mood.score) } })), ic('smiley-wink')),
      h('div', { class: 'muted small center' }, `היום: ${b.mood.approved} אושרו · ${b.mood.submitted} מחכות לאישור · ${b.mood.overdue} באיחור · מתוך ${b.mood.total}`)),

    m.role === 'member' && h('div', { class: 'card lav' },
      h('div', { class: 'lvl' }, h('span', {}, `רמה ${lv.level}`), h('span', {}, `${lv.into}/${lv.need} XP`), h('span', {}, `רמה ${lv.level + 1} `, ic('gift'))),
      h('div', { class: 'xpbar' }, h('i', { style: { width: `${Math.round((100 * lv.into) / lv.need)}%` } })),
      h('div', { class: 'week' }, m.week.map((d) => h('div', { class: `day ${d.done ? 'done' : ''} ${d.frozen ? 'frozen' : ''} ${d.today ? 'today' : ''}` },
        h('span', {}, d.done ? ic('check') : d.frozen ? ic('snowflake') : d.today ? DAY_LETTERS[new Date(`${d.day}T12:00:00`).getDay()] : ''),
        d.today ? 'היום' : DAY_LETTERS[new Date(`${d.day}T12:00:00`).getDay()]))),
      h('div', { class: 'muted small', style: { marginTop: '.5rem' } }, `רצף ${m.streak} ימים · ב-${b.settings.streak_days} ימים בונוס ${b.settings.streak_bonus_pct}%${m.freezes ? ` · ${m.freezes} הקפאות רצף` : ''}${m.pending ? ` · ${m.pending} נק׳ מחכות לאישור` : ''}`)),

    ...myWin.map((w) => h('div', { class: 'card yel' }, h('h3', {}, ':i:trophy: ניצחת את השבוע!'), h('p', {}, 'איזו ארוחה הורה מכין לך?'),
      h('button', { class: 'btn', onclick: async () => {
        const v = await ask('ארוחת הניצחון', [{ name: 'choice', label: 'מה בא לך?', placeholder: 'סושי...' }], 'לשלוח');
        if (v?.choice && await act(() => api(`/api/dinner/${w.week_start}/choice`, { method: 'POST', body: v }), 'נשלח להורים')) reload();
      } }, 'לבחור ארוחה'))),
    ...(isParent() ? b.winners.filter((w) => w.dinner_choice).map((w) => h('div', { class: 'card yel' },
      `:i:bowl-food: ${name(w.user_id)} ניצח/ה ובחר/ה: `, h('strong', {}, w.dinner_choice), ' ',
      h('button', { class: 'btn small good', onclick: async () => (await act(() => api(`/api/dinner/${w.week_start}/${w.user_id}/made`, { method: 'POST' }), 'בתיאבון!')) && reload() }, 'הוכן'))) : []),

    m.role === 'member' && h('div', {},
      h('h3', { class: 'row between' }, h('span', {}, 'המשימות של היום'), h('a', { href: '#chores', class: 'small' }, 'הכל')),
      mystery.map(taskRow), mine.slice(0, 6).map(taskRow),
      !mine.length && !mystery.length && h('div', { class: 'card flat muted' }, 'אין משימות פתוחות. פירור מרוצה.')),

    h('div', { class: 'card mint' },
      h('h3', { class: 'row between' }, h('span', {}, ':i:list-checks: המשימות האישיות שלי'), h('button', { class: 'btn small ghost', onclick: addPersonal }, ic('plus'))),
      daily.length ? h('div', { class: 'stack', style: { gap: '.35rem' } }, daily.map((it) => h('label', { class: 'row' },
        h('input', { type: 'checkbox', checked: it.done_today, onchange: togglePersonal(it) }), `:i:${it.icon}: `, it.title)))
        : h('p', { class: 'muted small' }, 'למשל: להאכיל את הכלבים, שיעורי בית, לסמס לסבתא.'),
      h('div', { class: 'resp' }, ic('hand-heart'), h('div', { class: 'grow' }, h('b', {}, 'ציון לשבח: אחריות אישית'),
        h('div', { class: 'meter' }, h('b', { style: { width: `${Math.min(100, Math.round((100 * personal.week.perfect_days) / Math.max(1, personal.week.target)))}%` } }))),
      h('span', {}, `${personal.week.perfect_days}/${personal.week.target}`)),
      h('div', { class: 'muted small' }, 'מתאפס כל יום · רק את/ה רואה אותן')),

    quest.mine && h('div', { class: 'card yel' }, h('h3', { class: 'row between' }, h('span', {}, ':i:map-trifold: משימת צד שבועית'), h('span', { class: 'pill' }, 'תג')),
      h('div', { style: { marginBottom: '.5rem' } }, `:i:${quest.mine.quest_icon}: ${quest.mine.quest_text}`),
      quest.mine.status === 'open' ? h('a', { class: 'btn', href: '#quests' }, 'סיימתי') : h('span', { class: 'pill' }, quest.mine.status === 'approved' ? 'הושלם' : 'מחכה לבדיקה')),

    m.goal && h('div', { class: 'card pink' }, h('h3', {}, ':i:target: החיסכון שלי'), savingsRing(m.goal)),

    h('div', { class: 'grid2' },
      tile('calendar-blank', 'יומן', '#calendar'), tile('baby', `תורנות ${b.settings.baby_name}`, '#baby'),
      tile('trophy', 'דירוג', '#board'), tile('chat-circle', 'פיד', '#feed')));
}
const tile = (icon, label, href) => h('a', { class: 'card tile flat', href }, h('span', { class: 'big' }, ic(icon)), h('strong', {}, label));

function savingsRing(goal) {
  const r = 40; const c = 2 * Math.PI * r;
  const svg = `<svg class="ring" viewBox="0 0 120 120"><circle cx="60" cy="60" r="48" fill="#fffaf0" stroke="#5a4632" stroke-width="1.5"/><circle cx="60" cy="60" r="${r}" fill="none" stroke="#fffaf0" stroke-width="14"/><circle cx="60" cy="60" r="${r}" fill="none" stroke="#d99a9a" stroke-width="14" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${(c * (1 - goal.pct / 100)).toFixed(1)}" transform="rotate(-90 60 60)" stroke-linecap="round"/><text x="60" y="66" text-anchor="middle" font-weight="900" font-size="20" fill="#4a3a2a">${goal.pct}%</text></svg>`;
  const ring = h('span', {}); ring.innerHTML = svg;
  const left = Math.max(0, goal.item.price - goal.balance);
  return h('div', { class: 'row', style: { gap: '1rem' } }, ring,
    h('div', {}, h('b', {}, `:i:${goal.item.icon}: ${goal.item.name}`), h('div', { class: 'small' }, `${goal.balance} / ${goal.item.price} `, ic('star', 'pt')),
      h('div', { class: 'muted small' }, left ? `עוד ${left} נקודות!` : 'יש לך מספיק! אפשר לקנות.')));
}

// ---------------- chores ----------------
let choreTab = 'mine';
function taskRow(c) {
  const overdue = c.status === 'open' && c.due_at && new Date(c.due_at) < new Date();
  const pts = Math.round(c.points * c.multiplier);
  const actions = [];
  const m = me();
  if (c.status === 'open' && c.assignee_id === m.id) {
    actions.push(h('button', { class: 'btn small', onclick: () => submitChore(c) }, 'סיימתי'));
    if (c.kind !== 'mystery') actions.push(h('button', { class: 'btn small ghost', title: 'החלפה', onclick: () => proposeSwap('chore', c) }, ic('arrows-clockwise')));
  }
  if (c.status === 'open' && c.grabbable && m.role === 'member' && (c.original_assignee_id !== m.id || c.kind === 'mystery') && c.assignee_id !== m.id)
    actions.push(h('button', { class: 'btn small', onclick: async () => { if (await act(() => api(`/api/chores/${c.id}/grab`, { method: 'POST' }), 'תפסת!')) { boing(); reload(); } } }, 'לתפוס'));
  if (c.status === 'submitted') actions.push(h('span', { class: 'btn small wait' }, 'ממתין לאישור'));
  if (isParent() && !['approved', 'expired', 'cancelled'].includes(c.status)) actions.push(h('button', { class: 'btn small ghost', title: 'מחיקה', onclick: async () => { if (await confirmBox(`למחוק את "${c.title}"?`, 'למחוק') && await act(() => api(`/api/chores/${c.id}`, { method: 'DELETE' }), 'נמחק')) reload(); } }, ic('trash')));
  const meta = [
    h('span', {}, `${pts} `, ic('star', 'pt')),
    c.kind === 'mystery' && h('span', {}, `×${c.multiplier} · הראשון שתופס`),
    c.due_at && h('span', {}, `עד ${fmtTime(c.due_at)}`),
    c.photo_required && h('span', {}, ic('camera'), 'צילום הוכחה'),
    c.assignee_id && c.assignee_id !== m.id && h('span', {}, name(c.assignee_id)),
    !c.assignee_id && c.kind !== 'mystery' && h('span', {}, 'פתוח לכולם'),
    overdue && h('span', { class: 'pill bad' }, c.grabbable ? 'באיחור, פתוח לתפיסה' : 'באיחור'),
    c.status === 'approved' && h('span', { class: 'pill' }, 'אושר'),
    c.status === 'expired' && h('span', { class: 'pill bad' }, 'פג'),
  ];
  return h('div', { class: `task ${c.kind === 'mystery' ? 'mystery' : ''} ${c.status === 'approved' ? 'done' : ''}` },
    h('div', { class: `ic c${c.id % 6}` }, ic(c.kind === 'mystery' ? 'gift' : c.icon)),
    h('div', { class: 't' }, h('b', {}, c.kind === 'mystery' ? `משימת מסתורין: ${c.title}` : c.title), h('small', {}, meta),
      c.parent_note && h('small', {}, ic('chat-circle'), c.parent_note)),
    actions.length ? h('div', { class: 'acts' }, actions) : null);
}
const choreRow = taskRow;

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
      : body.length ? h('div', {}, body.map(taskRow)) : h('div', { class: 'card flat muted' }, 'ריק פה.'));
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
    h('div', { class: 'card mint' }, h('div', { class: 'row between' }, h('strong', {}, ':i:hand-heart: אחריות אישית השבוע'), h('span', {}, `${p.week.perfect_days}/${p.week.target} ימים מושלמים`)),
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
  const COLORS = ['yel', 'lav', 'mint', 'peach', 'sky', 'pink'];
  const hint = (i) => (i.kind === 'swap' ? 'משתמשים ממסך המטלות, באישור הורה' : i.kind === 'request_pass' ? `לבקשה מההורים · יש לך ${m.passes}`
    : i.kind === 'streak_freeze' ? `נוצלת לבד ביום שפספסת · יש לך ${m.freezes}` : i.needs_approval ? 'המימוש באישור הורה' : 'קונים ומממשים');
  return h('div', {}, header(':i:storefront: חנות', h('span', { class: 'chip' }, ic('star', 'pt'), m.balance)),
    m.ban && h('div', { class: 'card warn flat' }, `:i:prohibit: החנות נעולה עד ${fmtDate(m.ban.until)}: ${m.ban.reason}`),
    m.goal && h('div', { class: 'card pink' }, h('h3', {}, ':i:target: החיסכון שלי'), savingsRing(m.goal)),
    h('div', { class: 'grid2', style: { marginBottom: '.8rem' } }, st.items.map((i, n) => h('div', { class: `card item ${COLORS[n % COLORS.length]}`, style: i.kind === 'streak_freeze' ? { gridColumn: 'span 2' } : {} },
      h('div', { class: 'em' }, ic(i.icon)), h('b', {}, i.name), h('div', { class: 'muted small' }, hint(i)),
      h('div', { class: 'row', style: { justifyContent: 'center' } },
        h('button', { class: 'btn', disabled: m.balance < i.price || !!m.ban, onclick: async () => {
          if (await confirmBox(`לקנות "${i.name}" ב-${i.price} נקודות?`, 'לקנות') && await act(() => api(`/api/store/${i.id}/buy`, { method: 'POST' }), 'נקנה! מחכה לך ב"הזכויות שלי"')) { boing('ding'); confetti(30); reload(); }
        } }, `${i.price} `, ic('star', 'pt')),
        h('button', { class: `btn small ${goalId === i.id ? 'on' : 'ghost'}`, title: 'יעד חיסכון', onclick: async () => (await act(() => api('/api/goal', { method: 'POST', body: { item_id: goalId === i.id ? null : i.id } }), goalId === i.id ? 'היעד בוטל' : 'יעד חיסכון נקבע')) && reload() }, ic('target')))))),
    h('div', { class: 'card lav' }, h('h3', {}, ':i:backpack: הזכויות שלי'),
      st.inventory.length ? h('div', { class: 'list' }, st.inventory.map((v) => h('div', { class: 'row between' },
        h('span', {}, `:i:${v.icon}: ${v.item_name}`),
        v.status === 'pending' ? h('span', { class: 'pill warn' }, 'מחכה לאישור הורה')
          : v.status === 'used' ? h('span', { class: 'pill good' }, 'מומש')
            : v.kind === 'swap' ? h('span', { class: 'muted small' }, 'במסך המטלות :i:arrows-clockwise:')
              : v.kind === 'request_pass' ? h('span', { class: 'muted small' }, 'בבקשה מההורים :i:hand-waving:')
                : v.kind === 'streak_freeze' ? h('span', { class: 'muted small' }, 'מוכנה ליום שתפספס/י :i:snowflake:')
                : h('button', { class: 'btn small good', disabled: !!m.ban, onclick: async () => {
                  const x = await ask(`לממש: ${v.item_name}`, [{ name: 'note', label: 'מתי / פרטים (לא חובה)', placeholder: 'מוצאי שבת' }], v.needs_approval ? 'לבקש אישור' : 'לממש');
                  if (x && await act(() => api(`/api/inventory/${v.id}/use`, { method: 'POST', body: x }), v.needs_approval ? 'נשלח לאישור הורה :i:ticket:' : 'מומש! :i:confetti:')) reload();
                } }, 'לממש')))) : h('p', { class: 'muted' }, 'עוד לא קנית כלום.'), h('div', { class: 'muted small' }, 'קנייה מיידית · מימוש זכות דורש אישור הורה')),
    m.role === 'member' && h('div', { class: 'card yel' }, h('h3', {}, ':i:hand-waving: בקשה מההורים'),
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
    return h('div', { class: `card ${isToday ? 'yel' : 'flat'}` },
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
      return h('div', { class: `card ${s.status === 'open' ? 'yel' : 'flat'}` },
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
    mine ? h('div', { class: 'card yel' }, h('div', { class: 'chore' }, h('span', { class: 'ico' }, ic(mine.quest_icon)), h('div', { class: 'grow' }, h('strong', {}, mine.quest_text),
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
  const rows = lb.rows.map((r) => ({ ...r, avatar: JSON.parse(r.avatar) }));
  const top = rows.slice(0, 3);
  const max = Math.max(1, ...top.map((r) => r.earned));
  const order = [top[1], top[0], top[2]].filter(Boolean); // podium: 2nd, 1st, 3rd
  const bg = (r) => (r === top[0] ? 'var(--yel2)' : r === top[1] ? 'var(--lav)' : 'var(--mint)');
  return h('div', {}, header(':i:trophy: דירוג', h('span', { class: 'chip' }, 'מתאפס בשבת')),
    h('div', { class: 'tabs' }, [['week', 'שבוע'], ['month', 'חודש'], ['year', 'שנה']].map(([k, t]) => h('button', { class: `btn small ${boardPeriod === k ? 'on' : ''}`, onclick: () => { boardPeriod = k; reload(); } }, t))),
    h('div', { class: 'card peach' }, h('h3', {}, boardPeriod === 'week' ? 'פודיום השבוע' : boardPeriod === 'month' ? 'פודיום החודש' : 'פודיום השנה'),
      h('div', { class: 'podium' }, order.map((r) => h('div', { style: { height: `${Math.max(18, Math.round((100 * r.earned) / max))}%`, background: bg(r) } },
        h('b', {}, r === top[0] && r.earned ? ic('crown', 'pt') : null, ` ${r.earned}`), h('small', {}, r.display_name))))),
    h('div', { class: 'card' }, rows.map((r, i) => h('div', { class: 'rank' }, h('span', { class: 'n' }, i + 1), avatar(r, 26), h('span', { class: 'grow', style: { fontWeight: 700 } }, r.display_name), h('b', {}, r.earned)))),
    h('div', { class: 'card mint' }, h('h3', {}, ':i:bowl-food: פרס השבוע'), h('div', { class: 'small' }, 'המנצח/ת בוחר/ת ארוחת ערב שאחד ההורים מכין')),
    h('p', { class: 'muted small center' }, `נקודות שהורווחו, לא היתרה · ${lb.from} עד ${lb.to}`));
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
