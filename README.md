# Multi-Tenant Notification Gateway

[![CI](https://github.com/WildanRasiono/Notification-gateway/actions/workflows/ci.yml/badge.svg)](https://github.com/WildanRasiono/Notification-gateway/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-teal.svg)](LICENSE)

A self-hosted, multi-tenant asynchronous **Notification Gateway** for **WhatsApp** and **Email**, built with **Node.js 22, TypeScript, Fastify, BullMQ, Redis, PostgreSQL (Prisma), WAHA (`NOWEB`), Nodemailer, and React + Vite + Tailwind CSS**.

Designed to run reliably on a modest `2 vCPU / 8 GB RAM` VPS with a total container memory footprint under **`2.3 GB`** and strict **Zero-Exposure** network isolation.

---

## Key Features

- **Multi-Tenant Auth & Rate Limiting:** Per-project API keys (`X-API-Key` or `Authorization: Bearer`) stored as SHA-256 hashes, paired with Redis-backed per-tenant rate limiting.
- **Asynchronous Queue + Retry + DLQ:** BullMQ queues return `202 Accepted` immediately, with 3x exponential backoff retries and a Dead Letter Queue (`/admin/queues`).
- **Idempotency Guard:** `Idempotency-Key` header (24h Redis TTL) prevents duplicate sends during client network retries.
- **Templates & XSS-Safe Rendering:** Per-project WhatsApp and Email templates (`{{variable}}`) with automatic HTML escaping for email bodies.
- **Scheduled Notifications & Cancel:** Schedule deliveries up to 30 days ahead (`schedule_at`) via BullMQ delayed jobs and cancel pending `scheduled` jobs via API or dashboard.
- **WhatsApp Groups & Anti-Ban Random Delay:** Supports personal numbers (`E.164`) and group IDs (`@g.us`) with randomized worker delays (`WAHA_MIN_DELAY_MS`–`WAHA_MAX_DELAY_MS`) at `concurrency: 1`.
- **Safe Attachment Delivery:** Optional HTTPS attachments (`application/pdf`, `image/*`, max `10 MB`) with SSRF DNS validation, `redirect: "error"`, and streaming byte caps.
- **Per-Project SMTP & Fallback:** Optional per-tenant SMTP credentials encrypted at rest with **AES-256-GCM**, falling back to global `.env` SMTP automatically.
- **HMAC Outbound Webhooks:** Signed delivery callbacks (`X-Gateway-Timestamp` + `X-Gateway-Signature`) with replay protection.
- **Admin Console (`/admin`):** Built-in React SPA protected by `HttpOnly` HMAC-signed session cookies (`ngw_admin_session`), Light/Dark themes, live WAHA QR pairing, Starter Templates, and Test Playground.

---

## Architecture (Zero-Exposure Isolation)

```mermaid
flowchart LR
    Client["Client Apps (API)"] -->|"HTTPS (X-API-Key / Bearer)"| Nginx["Nginx Reverse Proxy + TLS"]
    Admin["Operator Browser (VPN Allowlist)"] -->|"HTTPS (100.64.0.0/10)"| Nginx
    Nginx -->|"127.0.0.1:4100 -> :4000"| API["gateway-api (Fastify + Admin SPA)"]
    API --> PG[("PostgreSQL (Internal Only)")]
    API --> Redis[("Redis AOF + BullMQ (Internal Only)")]
    Redis --> Worker["gateway-worker (BullMQ)"]
    Worker -->|"Random Delay + Safe Attachment"| WAHA["WAHA NOWEB (Internal Only)"]
    Worker -->|"Project AES-GCM SMTP / .env"| SMTP["External SMTP Relay"]
    Worker -->|"HMAC-SHA256 + Timestamp"| Client
```

In production (`docker-compose.prod.yml`), `ngw-postgres`, `ngw-redis`, and `ngw-waha` expose **zero host ports** (`ports: !reset []`). Only `ngw-api` binds to `127.0.0.1:4100`, fronted by Nginx.

---

## Key Engineering Decisions

1. **BullMQ + `Idempotency-Key` over Synchronous Sends:** Decoupling HTTP ingestion from WhatsApp/SMTP I/O keeps API latency predictable (`202 Accepted`), absorbs downstream outages with exponential backoff, and makes client retries safe via 24h Redis idempotency keys.
2. **WAHA `NOWEB` Engine over `WEBJS`:** `NOWEB` avoids headless Chromium overhead, cutting container RAM usage to ~430–720 MiB within a `1024m` limit and minimizing disk I/O on small VPS instances.
3. **Centralized Anti-SSRF (`SsrfService`):** Webhook URLs, attachment URLs, and per-project SMTP hosts share a strict validator blocking loopback, RFC1918 private ranges, CGNAT/VPN subnets (`100.64.0.0/10`), cloud metadata IPs, and internal Docker hostnames—enforced both synchronously and after DNS resolution, with streaming byte caps on downloads.
4. **Replay-Protected Outbound Webhooks:** Webhook payloads are signed over `${timestamp}.${raw_body}` and paired with `X-Gateway-Timestamp` so receivers can reject stale replays before timing-safe HMAC verification.
5. **Separated `ADMIN_SESSION_SECRET` & `APP_ENCRYPTION_KEY`:** Admin session cookie signing (`ngw_admin_session`) uses `ADMIN_SESSION_SECRET` independently of `APP_ENCRYPTION_KEY` (reserved for AES-256-GCM DB column encryption), allowing independent key rotation.

---

## Quick Start (Local Development)

```bash
# 1. Copy environment template and set your local passwords/secrets
cp .env.example .env

# 2. Start the stack (binds 127.0.0.1 non-standard ports: API :4100, PG :15432, Redis :16379, WAHA :13001)
docker compose up -d --build

# 3. Apply database migrations
docker compose exec gateway-api npx prisma migrate deploy
```

Open `http://127.0.0.1:4100/admin` and sign in with `ADMIN_BASIC_USER` / `ADMIN_BASIC_PASS` from `.env`.

For production VPS deployment using the **1-Repo Workflow** (`./scripts/deploy.sh`), see [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

---

## Screenshots

> **Note:** Before adding screenshots of `/admin`, ensure all phone numbers, WhatsApp group IDs (`@g.us`), API keys, and webhook URLs are redacted or captured using synthetic test data.

- *Admin Login & Overview (`WAHA: WORKING` + QR Pairing)* — *(placeholder)*
- *Project Detail (`Settings & SMTP`, `Starter Templates`, `Project Logs`)* — *(placeholder)*
- *Test Playground & Live Onboarding Checklist* — *(placeholder)*

---

## Documentation & Policies

- **Deployment & 1-Repo Workflow:** [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)
- **User Guide & Full API Examples (cURL / Node.js / PHP):** [`docs/USER_GUIDE.md`](docs/USER_GUIDE.md)
- **Technical Blueprint & Contracts:** [`docs/notification_gateway_blueprint.md`](docs/notification_gateway_blueprint.md)
- **Security Policy:** [`SECURITY.md`](SECURITY.md)
- **Changelog:** [`CHANGELOG.md`](CHANGELOG.md)
- **License:** [`LICENSE`](LICENSE)
