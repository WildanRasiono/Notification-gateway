# Deployment Guide & 1-Repo Workflow

This project follows the **"Public Code, Private Config"** 1-repository workflow. The source code, Dockerfiles, migrations, and `*.example` templates live in Git, while environment secrets and server-specific reverse proxy files live exclusively on the host.

---

## 1. Public Code vs. Private Config

| Artifact | Location | Tracked in Git? |
| :--- | :--- | :---: |
| Application code, `Dockerfile`, `prisma/migrations` | Git repository (`main`) | Yes |
| `docker-compose.yml`, `docker-compose.prod.yml`, `scripts/deploy.sh` | Git repository (`main`) | Yes |
| `.env.example`, `nginx/notify.conf.example` | Git repository (`main`) | Yes |
| `.env` (real DB/Redis/WAHA passwords, `APP_ENCRYPTION_KEY`, `ADMIN_SESSION_SECRET`) | Server only (`chmod 600 .env`) | **No** (`.gitignore`) |
| `/etc/nginx/sites-available/*.conf` (real domain, TLS certs, VPN allowlist) | Server only | **No** (`.gitignore`) |
| Database backups (`backups/*.sql.gz`) & Docker volumes (`pg_data`, `redis_data`, `waha_sessions`) | Server only | **No** (`.gitignore`) |

---

## 2. Initial Production Deployment

1. **Clone the repository on your VPS (Ubuntu 24.04 / 26.04 LTS):**
   ```bash
   git clone https://github.com/WildanRasiono/Notification-gateway.git notification-gateway
   cd notification-gateway
   ```

2. **Create and lock down the production `.env`:**
   ```bash
   cp .env.example .env
   chmod 600 .env
   ```
   Generate strong secrets and fill in `.env` (no `replace_with_*` placeholders remaining):
   ```bash
   openssl rand -hex 32   # run twice: one for APP_ENCRYPTION_KEY, one for ADMIN_SESSION_SECRET
   ```

3. **Run the idempotent deploy script:**
   ```bash
   chmod +x scripts/deploy.sh
   ./scripts/deploy.sh
   ```
   What `scripts/deploy.sh` does automatically:
   - Preflight check: verifies `.env` has no placeholder secrets, checks Docker access, and ensures `>= 5 GB` free disk space.
   - Pre-deploy backup: runs `pg_dump | gzip` into `BACKUP_DIR` (defaults to `./backups`, keeps the latest 7 backups) if `ngw-postgres` is already running.
   - Build & migrate: builds `docker-compose.yml` + `docker-compose.prod.yml`, waits for `ngw-postgres` and `ngw-redis` to become healthy, and runs `npx prisma migrate deploy` before starting `ngw-api` and `ngw-worker`.
   - Post-deploy audit: polls `http://127.0.0.1:${API_HOST_PORT:-4100}/health` for `200 OK`, prints `docker stats`, and fails if any `ngw-*` container exposes a `0.0.0.0:` or `:::` host port.

   Optional flags:
   - `./scripts/deploy.sh --skip-backup` — skip pre-deploy `pg_dump`.
   - `./scripts/deploy.sh --no-cache` — rebuild Docker images without layer cache.
   - `BACKUP_DIR=/var/backups/notification-gateway ./scripts/deploy.sh` — override backup destination.

4. **Configure Nginx Reverse Proxy + TLS:**
   - Copy `nginx/notify.conf.example` to `/etc/nginx/sites-available/notify.example.com` (replace `notify.example.com` with your domain).
   - Keep `proxy_pass http://127.0.0.1:4100;` and ensure `/admin`, `/api/admin/`, `/docs`, and `/admin/queues` are restricted to your VPN/CGNAT subnet (`allow 100.64.0.0/10; deny all;`).
   - Issue TLS certificates via Certbot (`sudo certbot --nginx -d notify.example.com`).

---

## 3. Routine Release / Update Workflow

When new commits land on `main`:

```bash
cd notification-gateway
git pull origin main
./scripts/deploy.sh
```

Because `scripts/deploy.sh` backs up PostgreSQL before running `prisma migrate deploy` and recreates only updated containers with `--remove-orphans`, updates are repeatable and safe.

---

## 4. When to Use a Private Overlay or Fork

Stay on the **1-repo workflow** (`main` + local `.env` + host Nginx config) as long as all differences are configuration-only. Only introduce a private overlay repo or private fork if you need:
- Custom internal branding, proprietary UI copy, or company-specific starter templates that cannot be public.
- Custom internal provider adapters or business logic tied to private infrastructure.
