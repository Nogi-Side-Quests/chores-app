# הבית המשובש — family chores app

A chores, points and household-logistics app for one family: a **phone app** (installable on Android), the same thing as a **website**, and a separate **web-only admin panel**. Hebrew, right-to-left, with a warm storybook look: pastel cards, levels and XP, and **Pirur**, the house gremlin, who sits in the living room and is calm while the house is tidy and turns furious as chores pile up.

Everything in the spec is in this one build. Defaults that the spec left open are listed under [Decisions I made for you](#decisions-i-made-for-you); every number is editable in the admin panel.

---

## Quick start (Fedora)

```bash
sudo dnf install -y nodejs npm git
git clone -b dev https://github.com/Nogi-Side-Quests/chores-app.git
cd chores-app
npm ci
npm test
npm run create-admin -- admin
npm start
```

1. Installs Node.js (the server runtime) and npm (its package manager) from Fedora's own repos.
2. Downloads the code, on the `dev` branch.
3. Enters the folder.
4. Installs the exact dependency versions pinned in `package-lock.json` (6 libraries, listed below).
5. Runs the 18 rule tests (points, overdue ladder, baby-duty limits, bounties, streaks, quests…). All should say `ok`.
6. Creates the **admin login** for the web panel. It asks for the password on the terminal, so it never lands in your shell history or in git. The first run also creates the database with the six family members, default chores, store and side quests.
7. Starts the server on port 8080.

Then:

- Admin panel: `http://<server>:8080/admin/` → **משתמשים** (Users) → set a password for each person. Nobody can log in until you do.
- Phone app / website: `http://<server>:8080/app/`

To run it on a server, use a rootless Podman container managed by systemd: the repo has a `Containerfile` and a Quadlet unit (`deploy/chores-app.container`). `compose.yaml` works with `podman-compose` as an alternative.

**Running it on nogi-server behind the Cloudflare Tunnel:** see [docs/deploy-nogi-server.md](docs/deploy-nogi-server.md) for every step, with what each command does and why.

### Getting it on the phones (Android)

Android only offers "Install app" and push notifications for sites served over **HTTPS**. The simplest path with what you already run: a Cloudflare Tunnel hostname (e.g. `chores.<your-domain>`) pointing at `http://localhost:8080`, and in `.env` set `COOKIE_SECURE=1` and `TRUST_PROXY=1`.

On each phone: open the address in Chrome → menu ⋮ → **Install app** (or "Add to Home screen"). It then opens full-screen from its own icon, like any app. Inside the app: **עוד → 🔔 להפעיל התראות** turns on notifications.

---

## The stack, and why

| Piece | Choice | Why |
|---|---|---|
| Server | **Node.js 22 + Express** | One small process; same language as the front end, so one thing to learn and maintain. |
| Database | **SQLite** via `better-sqlite3` | A single file (`data/chores.db`). No database server to run or secure. Backup = copy the file. Synchronous transactions make every points rule atomic (no "points taken but purchase not recorded"). |
| Phone app | **PWA** (Progressive Web App) | One codebase is the website *and* the Android app. Installs from Chrome, keeps working on flaky Wi-Fi, updates instantly without an app store. |
| Push | **Web Push (VAPID)** via `web-push` | Open standard. No Google Firebase account or SDK. Keys are generated on first run into `data/vapid.json`. |
| Front end | **Plain JavaScript modules, no framework, no build step** | Nothing to compile. You can read and edit any screen directly in `public/`. |
| Icons | **Phosphor Icons**, fill weight (MIT), served from `public/vendor/phosphor/` | A consistent, polished icon set instead of emoji. Served from your own server, so the strict security policy (no third-party hosts) still holds. |
| Font | **Rubik** (SIL Open Font License), Hebrew + Latin, served from `public/vendor/rubik/` | Rounded and friendly, made with Hebrew support. Self-hosted for the same reason. |
| Art | `public/art/`: the living room and Pirur (calm and furious) | Your own Nano Banana images from the design preview. Swap a file to change the art; the names stay the same. |
| Logins | `bcryptjs` password hashes + random session tokens in httpOnly cookies | Passwords are never stored in plain text; page scripts can't read the session. |
| Photos | `multer` | Photo-proof uploads, stored in `data/uploads/`, viewable only by signed-in family members. |

All dependencies are open source (MIT): `express`, `better-sqlite3`, `bcryptjs`, `cookie-parser`, `multer`, `web-push`, plus the Phosphor icon font (MIT, license file next to it).

**Why not a native Android app (Kotlin / React Native / Capacitor)?** A native wrapper needs Google's Firebase for push, a second codebase or build chain, and APK side-loading on six phones. The PWA gets install, icon, full screen and push with none of that. If you ever want it in the Play Store, the open-source **Bubblewrap** tool wraps this exact PWA as a Trusted Web Activity with no code changes.

---

## How it's built

```
server/
  index.js          entry: security headers, routes, static files, scheduler
  db.js             the whole schema (one SQL block, read it top to bottom)
  time.js           Israeli-time day/week/month helpers (week starts Saturday)
  seed.js           first-run household, default chores, store, side quests
  auth.js           passwords, sessions, login rate-limit
  push.js           Web Push sender
  scheduler.js      every 30 s: today's chores, overdue ladder, close bounties, weekly winner, quests, monthly boost
  rules/            ALL the household rules, one file per area, no HTTP code in them
    core.js         settings, the points ledger, bans, deductions, feed posts
    chores.js       daily generation, assign/grab/submit/approve, overdue ladder, streaks, house mood
    store.js        store, savings goals, chore & shift swaps, requests
    babyduty.js     baby-duty shifts and their limits
    bounties.js     favor bounties
    social.js       leaderboards, dinner winner, side quests + badges, suggestion & complaint boxes, penalties
    personal.js     private personal to-dos, their history, the weekly "personal responsibility" badge
  (social.js also holds levels/XP; chores.js holds the streak freeze and the week strip)
  routes/api.js     JSON API for the phone app
  routes/admin.js   JSON API for the admin panel
public/
  app/              the phone app (index.html, app.js, app.css)
  admin/            the admin panel
  shared/           tiny UI kit (ui.js), fetch wrapper (api.js), theme.css
  sw.js             service worker: install, offline shell, notifications
scripts/make-icons.js  draws the app icons (no image libraries)
test/rules.test.js  tests for every rule
```

**Why rules are separate from routes:** every household rule is a plain function (`approveChore(ctx, parent, id)`), so the tests call them directly with a fake clock, and the HTTP layer stays thin. To change a rule, you change one function in `server/rules/`.

**The points ledger is the core idea.** Every movement of points is one row in `ledger`: earning, a held purchase, a refund, a deduction. Two numbers come out of it:

- **Balance** (spendable) = sum of all *approved* rows.
- **Earned** (leaderboard) = sum of approved rows marked `counts_earned`, bucketed by the *day the chore was done*.

That's how "points stay pending until a parent verifies, but count for the week they were done" works: submitting a chore writes a `pending` row dated today; approval flips it to `approved` without changing the date. And spending never lowers your leaderboard score, because purchases aren't "earned" rows.

Anything that costs points (store, request, bounty) takes the points immediately (and refunds them if a request or bounty is declined), so nobody can spend the same points twice.

---

## Features → how they behave

| Spec | Behaviour |
|---|---|
| Login | Username + password per person, set only in the admin panel. Admin is a separate account, not one of the six. |
| Roles | Parents (Orly, Arik): assign, delete, approve, penalties, baby-duty shifts, read the complaint box. Members (Nogi, Lia, Gefen, Ariel): do chores, buy, request, post. Alma isn't a user; her name is the "baby" setting. |
| Leaderboards | Week / month / year of **earned** points. No all-time board. Week resets Saturday 00:00. |
| Balances | Private: each member sees only their own (parents see all). Admin toggle `balances_public`. |
| Floor 0 + ban | A deduction never takes a balance below 0. If it empties the balance, an automatic ban starts (`empty_ban_days`, default 3). A ban locks the store, requests, swaps and bounties; chores still work. The kid sees the reason. |
| Photo proof | Per chore (📸). Submitting without a photo is refused. |
| Weekly winner | At the Saturday reset, last week's top earner gets a "pick a dinner" card; parents see the choice and mark it made. |
| Streak | Consecutive days with a done chore and no missed one. At 7+ days, +50% on that day's points (both editable). |
| Chore types | Assigned (by a parent, optional deadline), recurring (daily / chosen weekdays / monthly templates), bonus ("by the way": the kid logs it, the parent sets the points). |
| Default house chores | Dishwasher in/out, set/clear table, living-room clutter, trash, hang laundry, fold laundry, rooms, floor, bathroom. Mostly on Gefen and Ariel, with Nogi and Lia in for fairness. |
| Roles earn points | A role is a daily chore that belongs to someone. Seeded: dog care for Nogi, 5/day. |
| Mystery chore | Daily, random from chores not already on today's list, ×2 points, first to grab. Vanishes at midnight with no penalty. |
| House mood + Pirur | A 0-100 score from today's chores that are already due: done, waiting for approval, or late. Chores due later today don't count yet, so the morning starts calm. On the home screen the living room dims as the score drops, and Pirur swaps from calm to furious below 45, with a speech bubble. |
| Levels and XP | XP = every point ever earned from the house (the same "earned" points as the leaderboard), so spending never lowers a level. Level 1 needs 100 XP, each next level 50 more, with a title every two levels. The home screen shows the XP bar and this week's days (done, frozen, today). |
| Streak freeze | A store item (50). If you miss a day while a streak is going, one freeze is used automatically the next morning and the streak survives. The frozen day doesn't add to the streak; it just doesn't break it. |
| Overdue ladder | 1) At the deadline: reminder push. 2) 60 min later: up for grabs; anyone else can take it and earn it; the owner forfeits. 3) 12 h after the deadline, **only if nobody grabbed it**: the chore's points are deducted from the owner. |
| Store | Small treat 30, movie night 100, big reward 300, chore swap 40, request pass 60, streak freeze 50. **Buying is instant:** points leave and the item lands in the kid's "שלי" (mine) list. **Using it is what a parent approves:** the kid taps "לממש" (use), adds when, and a parent says yes or not now. A "not now" costs nothing; the privilege stays theirs. Items, prices and "using needs approval" are editable per item. |
| Requests | Pay `request_cost` points or use an owned request pass; a parent approves or declines with an answer; a decline refunds the points or returns the pass. |
| Savings goal | 🎯 on any store item → progress bar on the home screen. |
| Calendar | Two-week view: family events, baby-duty shifts, chore counts, and everyone's weekly work/school hours. Each person edits their own hours; parents can edit anyone's. |
| Baby duty | Parents create shifts (work or going out), assigned or open. Each parent may use each caretaker at most 2 days a week. Blocked during the caretaker's own schedule hours, and when nobody is left. Open shift: first to claim takes it, and it counts toward that parent's 2 days. Nogi/Lia can swap shifts. The parent marks it done → 25 points. A live "who's free" check shows while creating a shift. |
| Favor bounties | Posted on the feed; the max is held from the poster; 30-min bid window; the poster can pick any bid, otherwise the lowest wins (earliest breaks a tie); the difference is refunded; the winner is paid when the poster confirms. |
| Personal to-dos | Each person's own private checklist (only they see it): **daily** items that reset every day ("feed the dogs", "homework", "text grandma") and **one-off** items. A 14-day history row shows which days each daily item was done, plus a per-item streak. No points and no effect on the leaderboard or the chore streak. A **perfect day** = every daily item checked; 6 perfect days in a week earns a **"אחריות אישית" (personal responsibility)** badge, an honorable mention on the feed with no points. |
| Newsfeed | Anyone posts. A status post with a "do not disturb" time greys out the avatar. Auto posts: approved chores, streaks, store purchases, requests and answers, calendar events, quests, winners. Emoji reactions. |
| Side quests | Each member gets their own random quest every week (no repeats between people until the pool runs out), kept secret from the others. Done → parent approves → badge. Most completed in a month → 100-point boost. |
| Suggestion box | Chore / reward / idea; a parent approves or declines. |
| Complaint box | Fully anonymous: the `complaints` table has **no user column and no exact time** (day only), and the route never logs who sent it. Nobody, admin included, can trace a sender. |
| Penalties | Parents only: deduct points or ban for N days, with a reason the kid sees. Parents can lift a ban. |
| Push | New chores, approvals, reminders, open shifts, bounties, bans. |

---

## Decisions I made for you

These were open in the spec. All are settings or one-line changes:

- **Week reset:** Saturday 00:00 (`week_reset_day`).
- **Overdue timing:** up for grabs 60 min after the deadline, deduction 12 h after (only if nobody grabbed), deduction = 100% of the chore's points.
- **Grabbed chores:** once grabbed, the grabber owns it; there's no further penalty step for it.
- **Bounty payouts** don't count on the leaderboard (they move points between people; they aren't earned from the house).
- **Chore swaps:** buying the swap privilege is instant; using it needs the other person to accept *and* a parent to approve. If either says no, the privilege goes back to the kid.
- **Shift swaps** use the same rule and price, and re-check the 2-day and work-hours limits before they go through.
- **Side quests:** members only (toggle `side_quests_for_parents`); 0 points each (badge only) plus the monthly boost (`side_quest_points` to change).
- **Using a store privilege** needs parent approval (movie night, treat, big reward, swap); the request pass is "used" by sending a request, which a parent answers anyway.
- **Levels:** 100 XP for level 2, then 50 more per level; titles change every two levels.
- **Pirur turns furious** below a house mood of 45.
- **Personal responsibility badge:** 6 perfect days out of 7 (`personal_badge_days`), so one slip doesn't cost the week.
- **Schedules:** blocks marked work, school or other all block baby duty.

## Data, backups, privacy

- Everything lives in `data/` (database, uploaded photos, push keys). It's in `.gitignore`; this public repo contains no passwords, keys or family data.
- Backup: `sqlite3 data/chores.db ".backup backup.db"` (safe while running), plus a copy of `data/uploads/`.
- Security headers include a strict Content-Security-Policy (no inline scripts, no third-party hosts), and logins are rate-limited.

## Not done yet

- No license file. The repo is public, so pick one (MIT, AGPL…) when you decide.
- Silly sounds are generated tones (Web Audio). Real sound effects can be dropped in later.
- Avatars are each person's initial in a circle of their colour. Real profile pictures would be a later addition.
- Not yet tried on the actual phones. Tested: the 18 rule tests, the API end to end, and every screen rendering in a headless browser DOM.
