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
| `/etc/nginx/sites-available/*.conf` (real domain, TLS certs, optional IP allowlist) | Server only | **No** (`.gitignore`) |
| Database backups (`backups/*.sql.gz`) & Docker volumes (`pg_data`, `redis_data`, `waha_sessions`) | Server only | **No** (`.gitignore`) |

---

## 2. Initial Production Deployment

> **Execution User:** Run the commands and `./scripts/deploy.sh` as your dedicated non-root deploy user (e.g., `deploy`), **not** as `root`.
> - Ensure the deploy user owns the application directory (and `BACKUP_DIR`, if set) so `git pull`, `.env` (`chmod 600`), and backups work without root privileges.
> - The deploy user should have direct Docker access (no `sudo` required); `scripts/deploy.sh` runs `docker` directly and fails fast if the current user cannot access the Docker daemon.

1. **Clone the repository on your Linux server (as your non-root deploy user, e.g. `deploy`):**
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
   - Git sync: runs `git pull --ff-only` automatically (unless `--skip-pull` is passed).
   - Preflight check: verifies `.env` has no placeholder secrets, checks Docker access, and ensures `>= 5 GB` free disk space.
   - Pre-deploy backup: runs `pg_dump | gzip` into `BACKUP_DIR` (defaults to `./backups`, keeps the latest 7 backups) if `ngw-postgres` is already running.
   - Build & migrate: builds `docker-compose.yml` + `docker-compose.prod.yml`, waits for `ngw-postgres` and `ngw-redis` to become healthy, and runs `npx prisma migrate deploy` before starting `ngw-api` and `ngw-worker`.
   - Post-deploy audit: polls `http://127.0.0.1:${API_HOST_PORT:-4100}/health` for `200 OK`, prints `docker stats`, and fails if any `ngw-*` container exposes a `0.0.0.0:` or `:::` host port.

   Optional flags:
   - `./scripts/deploy.sh --skip-pull` — skip automatic `git pull --ff-only`.
   - `./scripts/deploy.sh --skip-backup` — skip pre-deploy `pg_dump`.
   - `./scripts/deploy.sh --no-cache` — rebuild Docker images without layer cache.
   - `BACKUP_DIR=/var/backups/notification-gateway ./scripts/deploy.sh` — override backup destination.
   - **Optional 2nd WhatsApp number (`waha-secondary`):** Start with `docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile multi-wa up -d`, then register `http://waha-secondary:3000` inside `/admin` → **Sesi WAHA & QR** → **Multi-Device WA Pool**.

4. **Configure your Reverse Proxy + TLS (Private Config on Host):**
   - Use `nginx/notify.conf.example` as a starting point in your private server configuration and terminate TLS (e.g., via Certbot).
   - **Two-Layer Security Model:**
     - **Infrastructure Layer (Private / VPN Only):** Keep server SSH restricted to your VPN/management network, and keep PostgreSQL, Redis, and WAHA isolated with zero host port exposure.
     - **Web Application Layer (Public via HTTPS):** By default, `/admin`, `/api/admin/`, `/docs`, `/admin/queues`, `/api/v1/`, and `/health` are publicly accessible over HTTPS (and `/` redirects `302` to `/admin`) so you can open `/admin` from any laptop or phone without a VPN. Admin routes are protected by strong credentials, `HttpOnly` + `Secure` session cookies (`ngw_admin_session`), and login rate limiting (`10/15m`, using anti-spoofing `X-Forwarded-For $remote_addr`).
     - **Optional IP/VPN Allowlist:** Commented out by default in `nginx/notify.conf.example`. Only enable `allow <VPN_CIDR>; deny all;` if you also configure Split-DNS and disable Browser Secure DNS (DoH).

---

## 3. Routine Release / Update Workflow

When new commits land on `main`:

```bash
cd notification-gateway
./scripts/deploy.sh
```

`scripts/deploy.sh` automatically pulls the latest commits (`git pull --ff-only`), backs up PostgreSQL before running `prisma migrate deploy`, and recreates only updated containers with `--remove-orphans`, making updates repeatable and safe.

---

## 4. When to Use a Private Overlay or Fork

Stay on the **1-repo workflow** (`main` + local `.env` + host Nginx config) as long as all differences are configuration-only. Only introduce a private overlay repo or private fork if you need:
- Custom internal branding, proprietary UI copy, or company-specific starter templates that cannot be public.
- Custom internal provider adapters or business logic tied to private infrastructure.

---

## 5. Optional GitHub Repository Settings

No manual GitHub Secrets are required for [`.github/workflows/ci.yml`](../.github/workflows/ci.yml): `GITHUB_TOKEN` is provided automatically, the `verify` job uses safe dummy environment variables, and production `.env` secrets must remain strictly on your server.

For stronger open-source hygiene and leak prevention, enable these 4 optional settings on GitHub:

1. **Settings → Code security:** Enable **Secret scanning**, **Push protection** (free for public repositories, acting as a second line of defense alongside local `.git/hooks/pre-push`), and **Dependabot alerts**.
2. **Settings → Branches / Rulesets (`main`):** Enable **Require status checks to pass** and select `Typecheck, Build, Test & Compose Lint` and `Secret Scan (Gitleaks)`. Solo maintainers can leave *Require a pull request* unchecked if pushing directly to `main`.
3. **Settings → Actions → General:** Ensure GitHub Actions is enabled and **Workflow permissions** is set to **Read repository contents**.
4. **Repository About:** Add a short project description and topics (e.g., `notification-gateway`, `whatsapp`, `waha`, `fastify`, `bullmq`, `prisma`, `typescript`, `docker`).
