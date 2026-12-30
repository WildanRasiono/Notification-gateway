# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in **Notification Gateway**, please **do not** open a public GitHub issue.

Instead, report it privately via GitHub Security Advisories (**Security → Advisories → Report a vulnerability**) on this repository, and include:
- A clear description of the vulnerability and affected component/endpoint.
- Steps to reproduce or a minimal proof of concept.
- Potential impact (e.g., SSRF, auth bypass, secret exposure).

You can expect an initial acknowledgement within **48 hours** and a remediation plan once verified.

---

## Production Security Baseline

When self-hosting this gateway in production, follow these mandatory guardrails:

1. **Infrastructure Layer (Private / VPN Only)**
   - Restrict server SSH access to your private VPN/management network (e.g., NetBird or WireGuard).
   - Deploy with `docker-compose.yml` + `docker-compose.prod.yml` so `postgres`, `redis`, and `waha` bind **no host ports** (`ports: !reset []`) and communicate strictly over the internal Docker bridge network.
   - Bind `gateway-api` strictly to loopback (`127.0.0.1:4100:4000`) behind a TLS-terminating reverse proxy (e.g., Nginx).

2. **Web Application Layer (Public via HTTPS)**
   - Serve `/admin`, `/api/admin/`, `/docs`, `/admin/queues`, `/api/v1/`, and `/health` over HTTPS so operators can access `/admin` from any laptop or phone without requiring a VPN.
   - Protect admin routes with a strong `ADMIN_BASIC_PASS`, `HttpOnly` + `Secure` HMAC-signed session cookies (`ngw_admin_session`) with server-side Redis `jti` revocation (logout & logout-all), optional 2FA TOTP (`ADMIN_TOTP_SECRET`), and per-IP rate limiting (`10` failed attempts / `15` minutes) across both login and Basic Auth fallback (`ADMIN_ALLOW_BASIC_AUTH=false` recommended in production when CLI Basic Auth is unused).
   - Set `proxy_set_header X-Forwarded-For $remote_addr;` when Nginx acts as the direct edge proxy so clients cannot spoof their IP against the login rate limiter.
   - *(Optional)* If you choose to add an IP/VPN allowlist on `/admin` in Nginx, note that it requires Split-DNS and disabling Browser Secure DNS (DoH) on client devices.

3. **Secret Management & Rotation**
   - Generate independent 32-byte random hex secrets (`openssl rand -hex 32`) for `APP_ENCRYPTION_KEY` (AES-256-GCM DB encryption) and `ADMIN_SESSION_SECRET` (HMAC-SHA256 admin session cookies).
   - Keep `.env` out of Git (`chmod 600 .env`). Never reuse `APP_ENCRYPTION_KEY` across environments.
   - Rotate project API keys (`/api/admin/projects/:id/rotate-key`) and `ADMIN_SESSION_SECRET` periodically or immediately after suspected compromise.

4. **Outbound SSRF & Webhook Integrity**
   - Outbound webhook URLs, attachment URLs, and per-project SMTP hosts are validated by `SsrfService` (HTTPS-only for URLs, private/loopback/CGNAT/Docker DNS blocking, and `10 MB` streaming cap for attachments).
   - Client apps receiving webhooks must verify both `X-Gateway-Timestamp` (replay window) and `X-Gateway-Signature` (`HMAC-SHA256(timestamp + "." + raw_body)`).
