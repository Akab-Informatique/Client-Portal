# Install AKAB Portal (Docker)

One server with Docker. The portal listens on **port 3000** (plain HTTP); your
HTTPS reverse proxy (e.g. Nginx Proxy Manager) forwards
`https://portail.akab.ca` → `http://<server IP>:3000`.

| Container | Role |
|-----------|------|
| `app` | Web app + API (Node 22) |
| `db` | PostgreSQL 16 — data in volume `akab_pgdata` (**never delete it**) |

## 1. Install Docker (Debian; on Ubuntu replace `debian` with `ubuntu`)

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git openssl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker "$USER"
```

Log out and back in.

## 2. Get the code

```bash
sudo mkdir -p /opt && sudo chown "$USER":"$USER" /opt && cd /opt
git clone -b master https://github.com/Akab-Informatique/Client-Portal.git akab-portal
cd akab-portal
```

## 3. Create `.env`

```bash
cp .env.example .env
openssl rand -hex 16    # → POSTGRES_PASSWORD
openssl rand -hex 32    # → APP_SECRET
nano .env               # fill the REQUIRED block
chmod 600 .env
```

| Variable | Value |
|----------|-------|
| `POSTGRES_PASSWORD` | 1st generated value — never change it after the first start |
| `APP_SECRET` | 2nd generated value — encrypts MFA secrets **and every integration key** (Microsoft, QuickBooks, Stripe, VoIP.ms, Claude). Never change it, and back it up with the database (see Backup) |
| `PUBLIC_URL` | **Required**: `https://portail.akab.ca`. Without it, password and welcome emails are not sent |
| `ADMIN_EMAIL` / `ADMIN_NAME` | First administrator (created once) |
| `ADMIN_PASSWORD` | Leave empty → one-time password in the log (if set: 12 characters minimum, changed at the first sign-in) |
| `APP_PUBLISH` | **Required**: `<this server's LAN IP>:3000` (or `127.0.0.1:3000` when the proxy runs directly on this server, outside Docker) — so port 3000 is not open on every interface. See [Network security](#network-security) |
| `TRUSTED_PROXY_IPS` | **Required behind Nginx Proxy Manager**: the IP the proxy connects from. Without it every visitor looks like the proxy: one person failing logins can block everyone, and the audit log shows the proxy's IP. See [Network security](#network-security) |
| `SMTP_*` | Optional — the mail server can also be set later in **Admin settings › Courriels** (that setting wins over `.env`) |

## 4. Start

```bash
docker compose up -d --build
docker compose ps                                   # app + db "healthy"
docker compose logs app | grep "one-time password"  # first admin password
```

Open `https://portail.akab.ca`, sign in with `ADMIN_EMAIL` and that password,
set up MFA with your authenticator app, then choose your own password.

## 5. Microsoft 365 (Outlook and calendars) — optional

One app registration in AKAB's Microsoft Entra, then **Admin settings ›
Intégrations › Microsoft 365** (tenant ID, application ID, client secret).
`PUBLIC_URL` must be set: the sign-in comes back to it.

1. Entra ID › App registrations › New registration ("Portail AKAB"), accounts
   in this directory only.
2. Authentication › Add a platform › **Web** › redirect URI: the address shown
   on the portal's Microsoft 365 page (`https://portail.akab.ca/api/microsoft/callback`).
3. API permissions › Microsoft Graph:
   - **Delegated** (each technician signs in themselves, profile › Microsoft 365):
     `User.Read`, `offline_access`, `Mail.ReadWrite`, `Mail.Send`, `Mail.ReadWrite.Shared`, `Mail.Send.Shared`, `Calendars.ReadWrite`
     (the two `.Shared` ones let a technician link a mailbox shared with them in Exchange, e.g. support@;
     Microsoft refuses any mailbox they have no access to).
   - **Application** (organisation access, master administrators only: anyone's
     calendar, shared mailboxes): `Calendars.ReadWrite`, `Mail.ReadWrite`, `Mail.Send`.
   - **Grant admin consent**.
4. Certificates & secrets › New client secret → paste it in the portal.

The application permissions reach every mailbox of the tenant. To limit them,
use an Exchange application access policy (`New-ApplicationAccessPolicy`).

## Upgrade (keeps all data)

```bash
cd /opt/akab-portal
git pull
docker compose up -d --build
```

Database migrations run automatically when the app starts.

## Dashboard TV (lobby sign)

The lobby TV sign needs no extra setting or service. Migrations run at start-up as usual; the TV PC, the bots' secret links and the checks after an upgrade are in [docs/dashboard-tv.md](docs/dashboard-tv.md).

## Fleet tracker port

The vehicle trackers (Teltonika, Codec 8) connect by plain TCP to port `5027` of the app (`FLEET_TCP_PORT`, default 5027; `off` turns the receiver off). `docker-compose.yml` publishes it with `FLEET_PUBLISH` (default `5027`, every interface; `FLEET_PUBLISH=<LAN ip>:5027` binds one interface). **Inside Docker keep `FLEET_TCP_PORT` at 5027** (the container side of the mapping is fixed): to use another port on the server, change only the host side with `FLEET_PUBLISH` (for example `FLEET_PUBLISH=5100:5027`). `FLEET_TCP_PORT=off` stops the receiver, but the host port stays published unless you also remove the `FLEET_PUBLISH` mapping from `docker-compose.yml`. The container will not start if the host port is already used by something else.

- **Preferred: a router port forward straight to the Debian host, port 5027.** The receiver then sees each tracker's real IP, so its per-IP limits and temporary bans work per tracker.
- Nginx Proxy Manager can do it too (**Streams**, incoming TCP 5027, forward to the server `:5027`), but the Stream hides the real IPs: every connection comes from the NPM host, so per-IP limits and bans apply to all trackers at once.
- Codec 8 has **no authentication**: the tracker's IMEI is its identity (only a known, active IMEI is accepted). Keep the port open only for that.
- Docker published ports bypass `ufw`: filter in `DOCKER-USER` if the port must be limited (see Firewall).
- No TLS and no UDP in this version.
- **Loi 25**: employees must be told in writing that the vehicle is geolocated continuously, and sign a vehicle-use policy, before a tracker is plugged in.

Device setup: [docs/fleet-tracker-setup.md](docs/fleet-tracker-setup.md).

## Network security

Two settings in `.env`, both required in production. The app trusts the
visitor IP sent by the proxy (`X-Forwarded-For` / `X-Real-IP`) **only** when
the connection comes from an address listed in `TRUSTED_PROXY_IPS`; that IP is
what login limits, MFA limits and the audit log use.

| Setting | What to put | What goes wrong without it |
|---|---|---|
| `APP_PUBLISH` | `<this server's LAN IP>:3000`, e.g. `192.168.1.20:3000`. Proxy installed directly on this host (not in Docker): `127.0.0.1:3000` | Docker publishes port 3000 on every interface (Docker ignores `ufw`). Anyone who reaches it skips the proxy's HTTPS |
| `TRUSTED_PROXY_IPS` | The IP Nginx Proxy Manager connects **from**, exact address, several separated by commas. Proxy on another server: that server's LAN IP. Proxy in Docker on this host: its bridge gateway (often `172.17.0.1` or `172.18.0.1`) | Everyone shares the proxy's IP: one bad password locks everyone out, and the audit log cannot tell people apart |

Check after `docker compose up -d`:

```bash
docker compose port app 3000          # must show the LAN IP (or 127.0.0.1), not 0.0.0.0
docker compose logs app | grep "\[security\]"   # must print nothing once a few pages were opened
```

If the second command prints `requests with X-Forwarded-For come from <IP>`,
that `<IP>` is where your proxy really connects from: if it is the proxy, add
it to `TRUSTED_PROXY_IPS` and restart (`docker compose up -d`). Never list an
address other people can connect from: whoever is trusted can pick any IP.

## Firewall

Port 3000 is plain HTTP: only Nginx Proxy Manager should reach it. Docker's
published ports bypass `ufw`, so filter in Docker's own chain (replace
`192.168.1.20` with the proxy server's IP):

```bash
sudo iptables -I DOCKER-USER -p tcp --dport 3000 ! -s 192.168.1.20 -j DROP
sudo apt install -y iptables-persistent && sudo netfilter-persistent save
```

In Nginx Proxy Manager, turn off the access log (or query strings) for
`/api/sms/hook`: VoIP.ms sends its secret token in the address. If that log
was ever shared, make a new token in **Admin settings › Intégrations › VoIP.ms**.

## Backup

The database **and** `.env` (its `APP_SECRET` decrypts every saved key and
MFA secret: a database restored with another `APP_SECRET` loses them all).

```bash
docker compose exec -T db pg_dump -U akab akab | gzip > akab-$(date +%F).sql.gz
chmod 600 akab-*.sql.gz
```

Every night, keeping 30 days, then copy `/opt/akab-backups` off this server
(another machine, a NAS, cloud storage):

```bash
sudo mkdir -p /opt/akab-backups && sudo chmod 700 /opt/akab-backups
sudo cp /opt/akab-portal/.env /opt/akab-backups/env.backup && sudo chmod 600 /opt/akab-backups/env.backup
( sudo crontab -l 2>/dev/null; echo '30 2 * * * cd /opt/akab-portal && docker compose exec -T db pg_dump -U akab akab | gzip > /opt/akab-backups/akab-$(date +\%F).sql.gz && find /opt/akab-backups -name "akab-*.sql.gz" -mtime +30 -delete' ) | sudo crontab -
```

Restore (test it once, on another machine):

```bash
gunzip -c akab-YYYY-MM-DD.sql.gz | docker compose exec -T db psql -U akab akab
```

Run a single copy of the app (one `app` container): its background jobs and
invoice numbering assume one instance.

## Troubleshooting

| Symptom | Fix |
|---------|-----|
| `POSTGRES_PASSWORD is missing` | No `.env` in this folder, or the line is empty |
| `APP_SECRET is missing …` in the log | Fill `APP_SECRET` (openssl rand -hex 32) |
| Proxy shows **502 Bad Gateway** | `docker compose ps`; check IP/port and scheme **http** in the proxy |
| Login loops back to sign-in | Site must be served over HTTPS (secure cookies) |
| `password authentication failed` | `POSTGRES_PASSWORD` changed after first start — restore the original |
| Lost MFA device | Another admin: Admin settings → user → Security → Reset MFA |
| Lost the first admin one-time password / cannot sign in | `docker compose exec app node --import tsx server/cli/reset-admin.ts` lists the accounts; add the email (and `--mfa` to also reset MFA) to print a new one-time password |
| Forgotten password | "Mot de passe oublié ?" on the sign-in page (needs a mail server), or another admin: user → Security |
