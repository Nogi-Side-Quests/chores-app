# Running the chores app on nogi-server behind a Cloudflare Tunnel

This guide takes the app from this repo to `https://chores.curlyinhead.com` on the family's phones.

> **Which OS?** nogi-server runs **Ubuntu 24.04 with Docker**, so the commands use `apt` and Docker. If the server ever moves to Fedora, swap `apt` for `dnf`; everything else stays the same.

## What you end up with

```
phone (Chrome / installed app)
   │  HTTPS
   ▼
Cloudflare edge  ── certificate, DDoS protection, hides your home IP
   │  the tunnel (outbound connection from your server, no open ports)
   ▼
cloudflared on nogi-server
   │  plain HTTP, only on 127.0.0.1
   ▼
chores app on 127.0.0.1:8080  ──►  /opt/chores-app/data  (database, photos, push keys)
```

**Why HTTPS is required:** Android only offers **Install app** and **push notifications** for sites served over HTTPS. The tunnel gives you HTTPS with Cloudflare's certificate, and your router opens no ports, because `cloudflared` dials *out* to Cloudflare.

**Why the app listens only on 127.0.0.1:** then the only way in is through the tunnel. Nobody on the home Wi-Fi or the internet can reach port 8080 directly and skip HTTPS.

---

## Step 1: get the code

```bash
sudo mkdir -p /opt/chores-app
sudo chown "$USER":"$USER" /opt/chores-app
git clone -b dev https://github.com/Nogi-Side-Quests/chores-app.git /opt/chores-app
cd /opt/chores-app
```

1. Creates the folder the app lives in. `/opt` is the usual place for software you install yourself, outside any one user's home.
2. Makes you the owner, so you can update it without `sudo`.
3. Downloads the code from the `dev` branch (the app isn't on `main` yet).
4. Enters the folder; every later command runs from here.

## Step 2: the settings file

```bash
cp .env.example .env
nano .env
chmod 600 .env
```

1. Copies the example settings into `.env`, which git ignores, so nothing you put there reaches the public repo.
2. Opens it for editing. Set these:
   - `TRUST_PROXY=1`: the app sits behind exactly one proxy (cloudflared). With this it reads the visitor's real IP from the forwarded header, so the login brute-force limit blocks the attacker and not everyone at once.
   - `COOKIE_SECURE=1`: login cookies get the `Secure` flag, so a browser only ever sends them over HTTPS.
   - `PUSH_CONTACT=mailto:...`: an address you control. Push services (Google's, for Android Chrome) only use it to contact the site owner if your server misbehaves. It isn't shown to anyone in the family.
   - Leave `PORT=8080`, `TZ=Asia/Jerusalem` as they are.
3. Makes the file readable only by you. Nothing in it is a password, but it's good practice for any config file.

## Step 3: start it (pick how it stays running)

There are three ways to keep it running. **They do the same job; pick one.** I've laid each out so you can compare.

| | A. Docker Compose | B. systemd service | C. script + cron |
|---|---|---|---|
| Node.js on the host | not needed (it's inside the image) | Node 20+ needed | Node 20+ needed |
| Starts on boot | Docker daemon restarts it | systemd starts it | cron's `@reboot` runs the script |
| Restarts after a crash | yes (`restart: unless-stopped`) | yes (`Restart=on-failure`) | no, unless you add a loop |
| Logs | `docker compose logs` | `journalctl -u chores-app` | a log file you choose |
| Fits nogi-server today | Docker is already there | new service alongside cloudflared | simplest, least robust |

**Node version note for B and C:** Ubuntu 24.04's own `nodejs` package is version 18, which is older than this app supports (20+). B or C would need Node 22 from outside Ubuntu's repos (the NodeSource apt repo or the Node.js snap). Option A avoids this because the Node 22 runtime lives inside the container image.

### Option A: Docker Compose

```bash
mkdir -p data
sudo chown 1000:1000 data
docker compose build
docker compose run --rm chores node server/cli/create-admin.js admin
docker compose up -d
docker compose logs --tail 20
curl -sI http://127.0.0.1:8080/app/ | head -1
```

1. Creates the `data` folder that holds the database, photos and push keys. It's mounted into the container, so it survives rebuilds and updates.
2. Hands it to user ID 1000, which is the `node` user the container runs as (it doesn't run as root). Without this the app can't write its database.
3. Builds the image from `Dockerfile`: Node 22, the pinned libraries from `package-lock.json`, and the app code.
4. Runs the one-time **admin login** setup in a throwaway container. It asks for the admin password on the terminal (8+ characters) and never writes it anywhere readable. The first run also creates the database with the six family members, default chores, store and side quests.
5. Starts the app in the background. `compose.yaml` publishes it only on `127.0.0.1:8080` and sets `restart: unless-stopped`, so Docker brings it back after a crash or reboot.
6. Shows the last log lines. You want `Chores app on http://localhost:8080`.
7. Asks the app for its start page from the server itself. `HTTP/1.1 200 OK` means it's up.

### Option B: systemd service

```bash
sudo useradd --system --home /opt/chores-app --shell /usr/sbin/nologin chores
npm ci --omit=dev
sudo chown -R chores:chores /opt/chores-app
sudo -u chores DATA_DIR=/opt/chores-app/data npm run create-admin -- admin
sudo cp deploy/chores-app.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now chores-app
systemctl status chores-app --no-pager
```

(Needs Node 22 installed first; see the note above. The service file expects `node` at `/usr/bin/node`, which is where the NodeSource package puts it; with the snap it's `/snap/bin/node`, so edit `ExecStart` to match.) Also set `HOST=127.0.0.1` in `.env` for this option, because there's no container port mapping to keep it local.

1. Creates a system user `chores` with no login shell, so the app runs with only the rights it needs.
2. Installs the pinned libraries (without the test-only ones).
3. Gives the app folder to that user, so it can write `data/`.
4. Runs the admin-login setup as that user, so the database it creates is owned correctly.
5. Copies the service file. It runs the app as `chores`, restarts it on failure, and makes the rest of the disk read-only for it (`ProtectSystem=strict`, only `data/` writable).
6. Tells systemd to re-read its service files.
7. Starts the service now and on every boot.
8. Shows whether it's running.

### Option C: script + cron

```bash
npm ci --omit=dev
npm run create-admin -- admin
printf '#!/bin/sh\ncd /opt/chores-app || exit 1\nset -a; . ./.env; set +a\nexec node server/index.js >> data/app.log 2>&1\n' > start.sh
chmod +x start.sh
(crontab -l 2>/dev/null; echo "@reboot /opt/chores-app/start.sh") | crontab -
nohup ./start.sh &
```

(Needs Node 22 installed first, and `HOST=127.0.0.1` in `.env`.)

1. Installs the pinned libraries.
2. Creates the admin login (asks for the password).
3. Writes a small start script: it loads `.env` (the app doesn't read that file by itself; Docker and systemd load it for options A and B), then runs the app and appends its output to `data/app.log`.
4. Makes the script executable.
5. Adds a cron entry that runs the script at every boot, keeping your existing cron lines.
6. Starts it now in the background. If it crashes, it stays down until the next reboot or until you start it again; that's the trade-off of this option.

---

## Step 4: publish it through the tunnel

nogi-server already runs the `nogi-lan-connector` tunnel. You add one more public hostname to it. Use whichever way that tunnel is managed.

**If the tunnel is managed in the Cloudflare dashboard** (most likely, since it was set up from Zero Trust):

1. Cloudflare dashboard → **Zero Trust** → **Networks** → **Tunnels** → `nogi-lan-connector` → **Edit**.
2. **Public Hostname** tab → **Add a public hostname**.
3. Subdomain `chores`, domain `curlyinhead.com`, path empty.
4. Service type **HTTP**, URL `localhost:8080`.
5. Save. Cloudflare creates the DNS record and pushes the rule to `cloudflared` within a few seconds; no restart needed.

Why HTTP and not HTTPS here: this hop is from `cloudflared` to the app on the same machine, never on the network. The HTTPS part is phone → Cloudflare, which Cloudflare handles.

**If the tunnel is managed by a local `config.yml`** instead, add this rule above the final catch-all `- service: http_status:404` line, then run the two commands:

```yaml
  - hostname: chores.curlyinhead.com
    service: http://localhost:8080
```

```bash
cloudflared tunnel route dns nogi-lan-connector chores.curlyinhead.com
sudo systemctl restart cloudflared
```

1. Creates the `chores` DNS record pointing at the tunnel.
2. Restarts `cloudflared` so it loads the new rule.

Check from your phone (on mobile data, not Wi-Fi): `https://chores.curlyinhead.com/app/` should show the login screen.

## Step 5: lock down the admin panel (recommended)

The phone app has its own logins, so it should **not** sit behind Cloudflare Access (the kids would face a second login, and the installed app copes badly with Access's expiring cookie). The **admin panel**, though, only needs you, so an extra wall in front of it is cheap:

1. Zero Trust → **Access** → **Applications** → **Add an application** → **Self-hosted**.
2. Domain `chores.curlyinhead.com`, path `admin`. Add a second domain line with the same domain and path `api/admin`.
3. Policy: **Allow**, include **Emails** → your own address.
4. Save.

Why both paths: `/admin` is the page, `/api/admin` is what the page talks to. Protecting only the page would leave the API reachable to anyone who guesses the URL. The admin login still exists behind Access; this just adds a second lock that only your email opens.

## Step 6: passwords for the family

1. Open `https://chores.curlyinhead.com/admin/` and sign in with the admin login from Step 3.
2. **משתמשים** (Users) → **סיסמה** (Password) on each person → set it.
3. Give each person their username (`orly`, `arik`, `nogi`, `lia`, `gefen`, `ariel`) and password.

The overview tab warns about anyone still without a password. Setting a new password also signs that person out on every device.

## Step 7: install on the phones

On each Android phone:

1. Chrome → `https://chores.curlyinhead.com/app/` → sign in.
2. Menu ⋮ → **Install app** (or **Add to Home screen**). It gets its own icon and opens full-screen.
3. In the app: **עוד** (More) → **🔔 להפעיל התראות** → allow.

---

## Updating to a newer version

```bash
cd /opt/chores-app
git pull
```

Then, by option:

- **A:** `docker compose up -d --build`, which rebuilds the image with the new code and swaps the container. The `data` folder is untouched.
- **B:** `npm ci --omit=dev && sudo chown -R chores:chores /opt/chores-app && sudo systemctl restart chores-app`
- **C:** `npm ci --omit=dev`, then stop the running `node server/index.js` and start `./start.sh` again.

Database changes are applied automatically on start (`CREATE TABLE IF NOT EXISTS`), so there's no separate migration step for now.

## Backups

Everything that matters is in `/opt/chores-app/data`. A safe copy while the app runs:

```bash
sudo apt install -y sqlite3
sqlite3 /opt/chores-app/data/chores.db ".backup '/opt/chores-app/data/backup-$(date +%F).db'"
```

1. Installs the SQLite command-line tool from Ubuntu's repos.
2. Makes a consistent copy of the database, even mid-write (unlike a plain `cp`). Copy that file plus `data/uploads/` and `data/vapid.json` somewhere off the server.

Losing `vapid.json` means everyone has to tap **להפעיל התראות** again; losing `chores.db` means losing all points and history.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| `SQLITE_CANTOPEN` or `EACCES` in logs | `data/` not writable by the app user (Option A: user 1000; Option B: `chores`). |
| Tunnel shows a 502 | App not running, or the tunnel points at the wrong port. `curl -sI http://127.0.0.1:8080/app/` on the server tells you which. |
| No **Install app** in Chrome | Not on HTTPS, or opened via the IP instead of `chores.curlyinhead.com`. |
| Logins work but drop right away | `COOKIE_SECURE=1` while testing over plain `http://`; test through the HTTPS address instead. |
| No notifications | Notifications allowed for Chrome in Android settings? Battery saver can delay them. |
| "Too many tries" for everyone | `TRUST_PROXY` not set, so every visitor looks like the same IP. |
