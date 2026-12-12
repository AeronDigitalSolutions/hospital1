# Deploying Chikitsaalye on Hostinger

Chikitsaalye needs a **Hostinger VPS (KVM)**. Shared and "Business/Cloud" web hosting cannot
run the API and PostgreSQL together safely, so they are not supported.

Two options on the VPS:

| Option | What runs where | Use when |
| --- | --- | --- |
| **A. Docker Compose** (recommended) | PostgreSQL, API, web, nginx and automatic HTTPS in containers | Fresh VPS, simplest operations |
| **B. PM2** | Node.js processes on the host, PostgreSQL + nginx installed with apt | Docker is not allowed |

Before you start you need: a domain name (e.g. `hms.example.org`) with an **A record pointing at
the VPS IP**, and ports 80 and 443 open in the Hostinger firewall.

> Real patient data must only ever be served over HTTPS. The scripts refuse to run without a
> domain unless you explicitly set `ALLOW_INSECURE_HTTP=true` for a short test with no real data.

---

## 1. Get the code onto the VPS

```bash
ssh root@YOUR_VPS_IP
apt update && apt install -y git curl
git clone <your private repository URL> /opt/chikitsaalye   # or upload and unzip the archive
cd /opt/chikitsaalye
```

Never upload `.env` files inside archives or commit them to git.

## 2. Create `.env`

```bash
cp .env.example .env
nano .env
```

Replace **every** `CHANGE_ME` value. Generate secrets with:

```bash
openssl rand -base64 48     # run separately for JWT_ACCESS_SECRET and JWT_REFRESH_SECRET
openssl rand -hex 24        # POSTGRES_PASSWORD
```

Required values:

| Variable | Example |
| --- | --- |
| `DOMAIN` | `hms.example.org` |
| `LETSENCRYPT_EMAIL` | address that receives certificate expiry notices |
| `CORS_ALLOWED_ORIGINS` | `https://hms.example.org` (exact origin, never `*`) |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | database credentials (Docker option) |
| `DATABASE_URL` | full connection string (PM2 option) |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | two different 48-byte random values |
| `INITIAL_ADMIN_USERNAME` / `INITIAL_ADMIN_EMAIL` / `INITIAL_ADMIN_PASSWORD` | first Super Admin (12+ character password) |

`deploy.sh` stops with a clear message if anything is missing or still a placeholder, and the
API itself refuses to start in production with missing, short or known-default secrets.

## 3A. Deploy with Docker (recommended)

```bash
curl -fsSL https://get.docker.com | sh
./deploy.sh
```

The script:

1. validates `.env`;
2. obtains a Let's Encrypt certificate for `DOMAIN` (first run only);
3. builds and starts PostgreSQL, API, web, nginx and the certificate renewer;
4. the API container applies database migrations and creates reference data plus the first
   Super Admin **before** it accepts traffic (a failed migration stops the container);
5. waits until `https://DOMAIN/api/v1/health` reports healthy.

PostgreSQL is not exposed outside the Docker network. Certificates renew automatically.

Updating to a new version: `git pull && ./deploy.sh`.

## 3B. Deploy with PM2 (no Docker)

```bash
# Node.js 20, PostgreSQL 16, nginx, certbot
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt install -y nodejs postgresql nginx certbot python3-certbot-nginx

sudo -u postgres psql -c "CREATE USER chikitsaalye WITH PASSWORD '<the POSTGRES_PASSWORD you generated>';"
sudo -u postgres psql -c "CREATE DATABASE chikitsaalye OWNER chikitsaalye;"
```

In `.env` set `HOST=127.0.0.1` (the API then only listens locally) and `DATABASE_URL`, then:

```bash
./deploy.sh --pm2
pm2 startup        # follow the printed command so PM2 restarts after a reboot

cp nginx/pm2-site.conf.example /etc/nginx/sites-available/chikitsaalye
nano /etc/nginx/sites-available/chikitsaalye          # set your domain
ln -s /etc/nginx/sites-available/chikitsaalye /etc/nginx/sites-enabled/
certbot --nginx -d hms.example.org                    # adds HTTPS + redirect
nginx -t && systemctl reload nginx
```

## 4. After the first deployment

1. Sign in at `https://DOMAIN` with the `INITIAL_ADMIN_*` account and **change its password**.
2. Remove `INITIAL_ADMIN_PASSWORD` from `.env`.
3. Create named accounts for each staff member (Administration → Users). Do not share accounts.
4. Set up backups (below) and test a restore.

## 5. Backups (required)

Docker option, daily at 02:30, keeping 14 days:

```bash
mkdir -p /var/backups/chikitsaalye
cat > /etc/cron.d/chikitsaalye-backup <<'CRON'
30 2 * * * root cd /opt/chikitsaalye && docker compose --env-file .env -f docker-compose.prod.yml exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > /var/backups/chikitsaalye/db-$(date +\%F).dump && find /var/backups/chikitsaalye -name 'db-*.dump' -mtime +14 -delete
CRON
```

Copy the dumps off the server (e.g. to encrypted object storage). A backup that has never been
restored is not a backup: restore one into a scratch database at least monthly
(`pg_restore -d <scratch_db> db-YYYY-MM-DD.dump`).

## 6. Operations

| Task | Docker | PM2 |
| --- | --- | --- |
| Status | `docker compose -f docker-compose.prod.yml ps` | `pm2 status` |
| Logs | `docker compose -f docker-compose.prod.yml logs -f api` | `pm2 logs chikitsaalye-api` |
| Restart | `docker compose -f docker-compose.prod.yml restart api` | `pm2 reload chikitsaalye-api` |
| Health | `curl https://DOMAIN/api/v1/health` | same |

## 7. If you previously deployed the old version

The earlier package shipped with public default secrets and demo logins. On any server that ran it:

- generate **new** `JWT_*` secrets and a **new** database password;
- delete or disable the old demo accounts (`superadmin`, `dr.sharma`, `reg.desk`, ... with
  password `Hospital@123`) and the old seeded admin `admin@chikitsaalye.upums.ac.in`;
- treat any `.env` / `env.txt` that was zipped or shared as exposed.
