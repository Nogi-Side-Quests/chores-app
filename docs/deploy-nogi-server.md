# Running the chores app on nogi-server behind a Cloudflare Tunnel

This guide takes the app from this repo to `https://chores.curlyinhead.com` on the family's phones.

> **Which OS?** nogi-server runs **Ubuntu 24.04**, so the commands use `apt` and Ubuntu's own repos. The app runs in a **rootless Podman** container managed by systemd (a Quadlet unit). Nothing here needs Docker. If the server ever moves to Fedora, swap `apt` for `dnf`; everything else stays the same (Fedora ships Podman by default).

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
chores app in a rootless Podman container, published on 127.0.0.1:8080
   │  bind mount
   ▼
/opt/chores-app/data  (database, photos, push keys)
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

## Step 3: install Podman and run the app as a systemd user service

**Why Podman, rootless, with Quadlet:**

- **Podman** runs containers without a background daemon. Each container is just a process.
- **Rootless** means the container runs as *your* user, not root. If the app were ever broken into, the attacker would have your user's rights inside a user namespace, not root on the server.
- **Quadlet** is Podman's way to hand a container to **systemd**: you write a small `.container` file, and systemd generates a normal service from it. systemd then restarts the app after a crash (`Restart=always`) and starts it at boot, and its logs go to the journal like any other service.
- **Linger** lets your user's services run at boot even when you're not logged in. Without it, a rootless service only runs while you have a session open.

```bash
sudo apt update
sudo apt install -y podman uidmap slirp4netns
podman --version
grep "^$USER:" /etc/subuid /etc/subgid
mkdir -p data
podman build -t localhost/chores-app:latest .
podman run --rm -it --userns=keep-id:uid=1000,gid=1000 -v /opt/chores-app/data:/data:Z -e DATA_DIR=/data localhost/chores-app:latest node server/cli/create-admin.js admin
mkdir -p ~/.config/containers/systemd
cp deploy/chores-app.container ~/.config/containers/systemd/
systemctl --user daemon-reload
systemctl --user start chores-app
sudo loginctl enable-linger "$USER"
systemctl --user status chores-app --no-pager
curl -sI http://127.0.0.1:8080/app/ | head -1
```

1. Refreshes the package lists from Ubuntu's repos.
2. Installs Podman from Ubuntu's official repos (Ubuntu 24.04 ships Podman 4.9, which includes Quadlet). `uidmap` gives rootless containers their range of user IDs; `slirp4netns` gives them networking without root.
3. Shows the version. Anything from 4.4 up has Quadlet; 4.9 is expected.
4. Checks that your user has a sub-UID/GID range (lines like `nogi:100000:65536`). Rootless Podman needs these to create the users inside the container. Ubuntu adds them for normal users; if nothing prints, run `sudo usermod --add-subuids 100000-165535 --add-subgids 100000-165535 "$USER"`.
5. Creates the `data` folder, owned by you. It holds the database, photos and push keys, and survives rebuilds and updates.
6. Builds the image from `Containerfile`: Node 22 (from `docker.io/library/node`, written out in full so Podman never has to guess the registry), the pinned libraries from `package-lock.json`, and the app code. It's tagged `localhost/chores-app` so it's clearly a local build.
7. Runs the one-time **admin login** setup in a throwaway container (`--rm`), interactively (`-it`) so it can ask for the admin password (8+ characters) on the terminal. The first run also creates the database with the six family members, default chores, store and side quests. The other flags match the service, explained in step 8.
8. Creates the folder where Podman looks for your user's Quadlet files.
9. Copies the unit file from the repo. What it says:
   - `Image=localhost/chores-app:latest`: the image from step 6.
   - `PublishPort=127.0.0.1:8080:8080`: only the server itself (cloudflared) can reach the app.
   - `EnvironmentFile=/opt/chores-app/.env`: loads your settings from Step 2. `DATA_DIR=/data` points the app at the mounted folder.
   - `UserNS=keep-id:uid=1000,gid=1000`: inside the container the app runs as user `node` (UID 1000). This maps *your* host user to that UID, so files the app writes in `data/` belong to you on the host, and no `chown` is needed.
   - `Volume=/opt/chores-app/data:/data:Z`: mounts the data folder. `:Z` is the SELinux label; Ubuntu uses AppArmor, so it's ignored there but keeps the file portable to Fedora.
   - `Restart=always` and `WantedBy=default.target`: restart after crashes, start at boot.
10. Tells systemd to re-read unit files; the Quadlet generator turns the `.container` file into `chores-app.service` at this point.
11. Starts the app now. (Quadlet services can't be `enable`d; the `[Install]` section in the file already does that job.)
12. Turns on linger for your user, so the service starts at boot without you logging in. This is the one command that needs `sudo`.
13. Shows the service status. You want `active (running)`.
14. Asks the app for its start page from the server itself. `HTTP/1.1 200 OK` means it's up.

Logs: `journalctl --user -u chores-app -f`. Stop/start: `systemctl --user stop chores-app` / `start chores-app`.

### Alternative: podman-compose

If you'd rather manage it with a compose file, the repo's `compose.yaml` works with `podman-compose` (`sudo apt install -y podman-compose`, then `podman-compose up -d`). The trade-off: compose's `restart: unless-stopped` needs Podman's restart service to bring containers back after a reboot, and you'd create the admin login with `podman-compose run --rm chores node server/cli/create-admin.js admin`. The Quadlet path above is simpler to keep running, which is why it's the main one.

### Without containers

`deploy/chores-app.service` is a plain systemd unit that runs the app with the host's Node.js. On Ubuntu 24.04 that needs Node 22 from outside Ubuntu's repos (Ubuntu ships Node 18; the app needs 20+), so the container path is the one this guide follows.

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
podman build -t localhost/chores-app:latest .
systemctl --user restart chores-app
podman image prune -f
```

1. Enters the app folder.
2. Downloads the newest code from `dev`.
3. Rebuilds the image with the new code (same tag, so the unit file needs no change).
4. Restarts the service, which starts a fresh container from the new image. The `data` folder is untouched.
5. Deletes the old, now-unused image layers so they don't fill the 250 GB disk over time.

If the update changed `deploy/chores-app.container`, copy it again to `~/.config/containers/systemd/` and run `systemctl --user daemon-reload` before step 4. Database changes are applied automatically on start (`CREATE TABLE IF NOT EXISTS`), so there's no separate migration step for now.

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
| `SQLITE_CANTOPEN` or `EACCES` in logs | `data/` not owned by your user, or the `UserNS=keep-id` line is missing from the unit. `ls -ln data` should show your UID. |
| Service stops when you log out, or isn't up after a reboot | Linger isn't on: `loginctl show-user "$USER" -p Linger` should say `yes`. |
| `systemctl --user` says it can't connect to the bus | You're in a `sudo -i`/`su` shell; log in as your own user (SSH works) instead. |
| `cannot find newuidmap` or `no subuid ranges` | Step 3 command 2 or 4 (the `uidmap` package and `/etc/subuid` entries). |
| Tunnel shows a 502 | App not running, or the tunnel points at the wrong port. `curl -sI http://127.0.0.1:8080/app/` on the server tells you which; `journalctl --user -u chores-app` shows why it stopped. |
| No **Install app** in Chrome | Not on HTTPS, or opened via the IP instead of `chores.curlyinhead.com`. |
| Logins work but drop right away | `COOKIE_SECURE=1` while testing over plain `http://`; test through the HTTPS address instead. |
| No notifications | Notifications allowed for Chrome in Android settings? Battery saver can delay them. |
| "Too many tries" for everyone | `TRUST_PROXY` not set, so every visitor looks like the same IP. |
