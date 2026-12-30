# Technical Blueprint: Multi-Tenant Notification Gateway (v1.4.0 — Hybrid Multi-Device WA Pool)

* **Dokumen:** `docs/notification_gateway_blueprint.md`
* **Target Stack:** Node.js 22 LTS, TypeScript, Fastify, Zod, BullMQ, Redis, PostgreSQL (Prisma), WAHA (`NOWEB`), SMTP Relay (`nodemailer`), React + Vite + Tailwind CSS (Static Admin SPA), Reverse Proxy + TLS, Docker Compose
* **Target Resource:** `2 vCPU`, `8 GB RAM` (guardrail total `mem_limit` container `< 2.5 GB` untuk 1 WAHA; `~3.3 GB` bila `--profile multi-wa` aktif)
* **Status:** Open-Source Architecture & API Contract (v1.4.0)

## 1. Problem Statement & Tujuan Sistem

### Masalah

Aplikasi modern yang terpisah (seperti sistem tiket/helpdesk, portal web, CMS, maupun SaaS) sering membutuhkan pengiriman notifikasi **WhatsApp** dan **Email** secara terpusat. Tanpa gateway terpusat:

* Isi pesan di-hardcode di tiap aplikasi client; mengubah kalimat notifikasi memaksa deploy ulang aplikasi client.
* Belum mendukung pengiriman terjadwal (*reminder* jatuh tempo / *follow-up*), pengiriman ke **Grup WhatsApp**, maupun lampiran **PDF/gambar**.
* Jeda kirim WA statis kurang natural dibanding jeda acak (*random delay*) untuk mitigasi ban.
* Konfigurasi SMTP tunggal di `.env` membatasi multi-tenant yang membutuhkan akun pengirim email sendiri secara mandiri.

### Tujuan Arsitektur

1. Menyediakan **Notification Gateway** terpusat (WA + Email) yang 100% *self-hosted* dengan privasi data penuh.
2. Menghadirkan fitur transaksional & alert penting (**Template + Variable**, **Schedule**, **Random Delay**, **WA Group + Attachment URL**, **Per-Project SMTP**, dan **Project Logs + Global Logs**) dalam batas resource ringan (`< 2.5 GB`).
3. Menjaga arsitektur backend/full-stack berstandar produksi (*Clean Architecture*, *Provider Adapter Pattern*, *OpenAPI*, *anti-SSRF*, *automated tests*).

## 2. Scope & Batasan

### In-Scope (Core v1.1.1 + Penambahan v1.2)

* **Baseline v1.1.1 (Dipertahankan Penuh):** Multi-tenant `X-API-Key` (SHA-256), `POST /api/v1/notify`, `GET /api/v1/notify/:job_id`, `Idempotency-Key` (24 jam), BullMQ backoff 3x + DLQ, WAHA QR Proxy (`NOWEB`, `WHATSAPP_START_SESSION=default`), Test Playground, Delivery Logs + Manual Retry, Outbound Delivery Webhook (HMAC-SHA256 + anti-SSRF), Swagger (`/docs`), dan Bull Board (`/admin/queues`).
* **Fitur Baru v1.2:**
  1. **Message Templates & Variables (`{{var}}`):** CRUD template pesan per project untuk kanal `whatsapp` dan `email` di Dashboard (dengan live preview variabel). Client dapat mengirim via `template_slug` + `variables` pada `POST /api/v1/notify`.
  2. **Scheduled Notification (`schedule_at`) & Cancel:** Mendukung penjadwalan kirim hingga 30 hari ke depan memanfaatkan fitur `delay` bawaan BullMQ, serta pembatalan job berstatus `scheduled` via Dashboard.
  3. **Random Delay Anti-Ban:** Worker WhatsApp menerapkan jeda acak antara `WAHA_MIN_DELAY_MS` dan `WAHA_MAX_DELAY_MS` (`2500–5000ms`) pada `concurrency: 1`.
  4. **WhatsApp Group (`@g.us`) & Attachment URL (PDF/Gambar):** `recipient` WA mendukung nomor personal (`628...`) maupun Group ID (`...@g.us`), disertai helper daftar grup di Dashboard. Mendukung lampiran opsional `attachment` (`url`, `filename`, `mimetype`) untuk WAHA dan Email dengan batas ukuran `10 MB` dan proteksi anti-SSRF.
  5. **Per-Project SMTP Config & Project Detail/Logs:** Konfigurasi SMTP opsional per project (password terenkripsi AES-256-GCM) dengan *fallback* otomatis ke SMTP global `.env`, tombol *Test SMTP*, serta halaman **Detail Project** yang menampilkan tab *Settings/SMTP*, *Templates*, dan *Project Logs* (berdampingan dengan *Global Logs*).
  6. **Payload Audit untuk Manual Retry Utuh:** Menyimpan `payload_json` ringkas pada `notification_logs` agar tombol **Retry** dapat mengirim ulang pesan panjang, HTML email, maupun attachment secara utuh tanpa terpotong `message_preview`.

### Out-of-Scope & Proteksi Sistem Eksisting

* **100% Backward-Compatible API v1:** Request lama `POST /api/v1/notify` tanpa `template_slug`, `schedule_at`, atau `attachment` wajib tetap berjalan identik (`202 Accepted`).
* **Bukan Broadcast Massal / CSV Blast:** Tidak menyediakan fitur upload CSV atau kirim massal promosi demi menghindari pemblokiran nomor WA.
* **Inbound WA Webhook & Autoreply Flow Ditunda (v2):** Logika balasan chat / chatbot tetap dipisah dari gateway pengiriman ini.
* **Single WAHA Core Session & Model Keamanan 2 Lapis:** Menggunakan 1 container WAHA Core (`default` session, `mem_limit: 1024m`) dengan isolasi penuh pada lapis infrastruktur (SSH via VPN; PostgreSQL, Redis, WAHA zero host port exposure) dan akses web `/admin` publik melalui HTTPS yang dilindungi **HttpOnly Secure Signed Session Cookie (`ngw_admin_session`)** + rate limit login `10/15m` via halaman login `/admin` (menggantikan pop-up Basic Auth di browser, sementara header Basic Auth tetap didukung untuk CLI/automation; `/docs` dan `/admin/queues` menerima session cookie yang sama). Tidak menambah container baru atau tabel multi-user RBAC kompleks di v1.2.
* **Zero Public Container Exposure:** Container `postgres`, `redis`, dan `waha` tetap terisolasi di internal Docker network.

## 3. Acceptance Criteria

Kriteria verifikasi wajib sistem:

1. **Regresi Baseline v1.1.1:** Seluruh alur publik (`401`, `400`, `202 < 200ms`, `429`, `Idempotency-Key`), WAHA QR Proxy, dan Outbound Webhook HMAC tetap lulus tanpa regresi.
2. **Template & Variable Substitution:**
   * Membuat template dengan placeholder `{{ticket_id}}` dan `{{customer}}`, lalu memanggil `POST /api/v1/notify` dengan `template_slug` + `variables` menghasilkan pesan ter-render sempurna; variabel pada `html_template` wajib di-escape (anti-XSS).
   * Variabel yang kurang atau `template_slug` tidak ditemukan/beda kanal wajib ditolak dengan `400 Bad Request`.
3. **Scheduled Notification & Cancel:**
   * Request dengan `schedule_at` di masa depan mengembalikan `202 Accepted` dengan `status: "scheduled"`, tidak langsung dikirim sebelum waktunya, dan berubah ke `sent` saat jadwal tiba.
   * `schedule_at` di masa lalu atau `> 30 hari` ditolak `400 Bad Request`. Menekan **Cancel** pada log `scheduled` membatalkan job BullMQ dan mengubah status menjadi `cancelled`.
4. **Random Delay Anti-Ban:**
   * Worker WA menggunakan jeda acak inklusif antara `WAHA_MIN_DELAY_MS` dan `WAHA_MAX_DELAY_MS` (terverifikasi lewat unit test dan log durasi jeda).
5. **WhatsApp Group & Attachment Security:**
   * `recipient` berformat `120363...@g.us` lolos validasi WA dan diteruskan ke WAHA; `GET /api/admin/waha/groups` mengembalikan daftar grup aktif.
   * `attachment.url` yang memakai `http://`, IP privat/loopback/CGNAT, hostname Docker (`waha`, `redis`), MIME type di luar allowlist, atau ukuran `> 10 MB` wajib ditolak (`400` / gagal validasi SSRF).
6. **Per-Project SMTP & Fallback:**
   * Project dengan konfigurasi SMTP sendiri mengirim email memakai kredensial terdekripsi milik project tersebut (host privat/loopback ditolak); project tanpa konfigurasi SMTP otomatis memakai SMTP global `.env`.
   * `POST /api/admin/projects/:id/test-smtp` memverifikasi koneksi SMTP tanpa mengirim email spam.
7. **Project Logs, Global Logs & Full Retry:**
   * Halaman Detail Project menampilkan log khusus `project_id` tersebut; menu Global Logs menampilkan seluruh project.
   * Klik **Retry** pada log `failed` (termasuk email HTML atau pesan > 500 karakter) mengirim ulang isi pesan utuh dari `payload_json`.
8. **Resource Guardrail:** Total `mem_limit` stack tetap **`~2.30 GB`** (`< 2.5 GB`) tanpa container tambahan.

## 4. System Design, ERD & API Contract

### 4.1 Arsitektur Komponen (v1.2)

```
[Client Apps]                                 [Admin Browser (HTTPS Login)]
        │  HTTPS (X-API-Key / Bearer)                  │  HTTPS (Session Cookie / Auth)
        ▼                                              ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                Reverse Proxy + TLS (notify.example.com)                     │
│  • Root   : / -> 302 /admin                                                 │
│  • Public : /api/v1/*, /health                                              │
│  • Admin  : /admin (Static SPA), /api/admin/*, /docs, /admin/queues         │
└───────────────────────────────┬─────────────────────────────────────────────┘
                                ▼
                   [Gateway API - Fastify (:4000)]
                      │         │            │
                      │         │            └──► (Proxy Status, QR, Groups)
                      │         ▼                                          │
                      │    [PostgreSQL] (projects, message_templates,      │
                      │                  notification_logs)                │
                      ▼                                                    │
                   [Redis] (BullMQ Queue + Delayed Jobs, Rate Limit,       │
                            Idempotency)                                   │
                      │                                                    │
                      ▼                                                    │
               [Gateway Worker - BullMQ]                                   │
                 ├──► [WA Adapter (Random Delay)] ──► [WAHA NOWEB (:3000)]◄┘
                 ├──► [Email Adapter] ──► [Project SMTP / Fallback .env]
                 └──► [Webhook Service] ──► (Opsional) HMAC POST ──► [Client]
```

### 4.2 Struktur Folder Tambahan (Delta dari v1.1.1)

```
notification-gateway/
├── prisma/
│   ├── schema.prisma                # Tambah tabel message_templates & kolom baru v1.2
│   └── migrations/                  # Migrasi baru v1.2
├── web/src/
│   ├── pages/
│   │   ├── ProjectDetailPage.tsx    # Tab: Settings & SMTP, Templates, Project Logs
│   │   └── ...                      # Overview/WAHA (daftar Grup WA + QuickStartGuide), Projects, Playground, Global Logs
│   ├── data/
│   │   └── presets.ts               # Preset SMTP, Rate Limit, & 10 Starter Templates
│   └── components/                  # LoginPage, QuickStartGuide, TemplateEditorModal, SmtpConfigForm, AttachmentPreview
├── docs/
│   └── USER_GUIDE.md                # Panduan pengguna, rekomendasi produksi, katalog 10 template, & API v1
├── src/
│   ├── core/services/
│   │   ├── admin-session.service.ts # Sign/verify HttpOnly session cookie ngw_admin_session
│   │   ├── template.service.ts      # Render {{var}} + HTML escape & validasi variabel
│   │   ├── ssrf.service.ts          # Shared anti-SSRF validator (Webhook URL, Attachment URL, SMTP Host)
│   │   └── ...                      # CryptoService, WebhookService, NotificationService
│   ├── api/routes/
│   │   ├── admin.auth.route.ts      # POST /api/admin/auth/login, /logout, GET /me + rate limit login
│   │   ├── admin.templates.route.ts # CRUD template per project
│   │   └── ...                      # Update notify (+cancel, /logs, /wa/groups), admin.projects (+test-smtp), admin.logs (+cancel), admin.waha (+groups)
└── tests/                           # Tambah unit/integration test template, schedule, random delay, SSRF attachment, SMTP fallback
```

### 4.3 Rancangan Database (ERD — PostgreSQL)

1. **Tabel `projects` (Pembaruan v1.2)**
   * *(Kolom v1.1.1 tetap: `id`, `name`, `api_key_prefix`, `api_key_hash`, `rate_limit_per_min`, `webhook_url`, `webhook_secret_enc`, `is_active`, `created_at`, `updated_at`)*
   * `smtp_host`: `VARCHAR(255)` (Nullable)
   * `smtp_port`: `INT` (Nullable, mis. `587` atau `465`)
   * `smtp_secure`: `BOOLEAN` (Nullable, default `false`)
   * `smtp_user`: `VARCHAR(255)` (Nullable)
   * `smtp_pass_enc`: `TEXT` (Nullable — terenkripsi AES-256-GCM menggunakan `APP_ENCRYPTION_KEY`)
   * `smtp_from_name`: `VARCHAR(120)` (Nullable)
   * `smtp_from_email`: `VARCHAR(255)` (Nullable)

2. **Tabel `message_templates` (Baru di v1.2)**
   * `id`: `UUID` (Primary Key)
   * `project_id`: `UUID` (Foreign Key → `projects.id` ON DELETE CASCADE, Indexed)
   * `slug`: `VARCHAR(80)` (Unique bersama `project_id`, format kebab-case mis. `ticket-created`)
   * `name`: `VARCHAR(120)`
   * `channel`: `ENUM('whatsapp', 'email')`
   * `subject_template`: `VARCHAR(255)` (Nullable, khusus email)
   * `body_template`: `TEXT`
   * `html_template`: `TEXT` (Nullable, khusus email)
   * `created_at`: `TIMESTAMPTZ`
   * `updated_at`: `TIMESTAMPTZ`

3. **Tabel `notification_logs` (Pembaruan v1.2)**
   * *(Kolom v1.1.1 tetap: `id`, `project_id`, `idempotency_key`, `channel`, `provider`, `recipient`, `subject`, `message_preview`, `attempts`, `error_message`, `webhook_status`, `created_at`, `sent_at`)*
   * `status`: `ENUM('queued', 'scheduled', 'processing', 'sent', 'failed', 'cancelled')` (Indexed)
   * `template_slug`: `VARCHAR(80)` (Nullable — jejak template yang dipakai)
   * `scheduled_at`: `TIMESTAMPTZ` (Nullable — waktu kirim terjadwal)
   * `payload_json`: `JSONB` (Nullable — payload utuh untuk Manual Retry tanpa terpotong)

### 4.4 Kontrak API

#### A. Public API — Kirim & Kelola Notifikasi (`/api/v1/*` — Diperluas & Backward-Compatible)

* **Headers Autentikasi:** `Content-Type: application/json`, **`X-API-Key: <project_api_key>`** atau **`Authorization: Bearer <project_api_key>`**, serta `Idempotency-Key: <unique_client_key>` (Opsional).
* **Endpoint Public API v1:**
  * `POST /api/v1/notify` — Kirim notifikasi (custom `message`/`html`, `template_slug`, `@g.us`, `attachment`, `schedule_at`).
  * `GET /api/v1/notify/:job_id` — Cek status pengiriman job.
  * `POST /api/v1/notify/:job_id/cancel` — Batalkan job terjadwal berstatus `scheduled` milik project terautentikasi.
  * `GET /api/v1/logs` — Daftar log pengiriman milik project (`page`, `limit`, `channel`, `status`, `recipient`).
  *(Daftar grup WhatsApp `...@g.us` hanya tersedia melalui Admin API `GET /api/admin/waha/groups` di `/admin` demi isolasi antar-tenant).*
* **Allowlist MIME Attachment (`ALLOWED_ATTACHMENT_MIMETYPES`):** `application/pdf`, `image/jpeg`, `image/png`, `image/webp`, `image/gif` (maksimal `10 MB`, `https://` only, anti-SSRF).
* **Contoh Request v1.2 (`POST /api/v1/notify` — WA Group + Template + Schedule + Attachment):**

```json
{
  "channel": "whatsapp",
  "recipient": "120363000000000001@g.us",
  "template_slug": "ticket-reminder",
  "variables": {
    "ticket_id": "1042",
    "customer": "Acme Corp"
  },
  "attachment": {
    "url": "https://cdn.example.com/tickets/1042.pdf",
    "filename": "tiket-1042.pdf",
    "mimetype": "application/pdf"
  },
  "schedule_at": "2026-12-29T09:00:00+07:00"
}
```

* **Aturan Validasi:** Wajib menyertakan salah satu dari `message` **atau** `template_slug`. Jika `schedule_at` diisi, respon `202 Accepted` mengembalikan `status: "scheduled"` dan `scheduled_at`.

#### B. Admin Dashboard API Tambahan v1.2 (`/api/admin/*` — HTTPS + Admin Session Auth)

*(Melengkapi 10 endpoint Admin API v1.1.1)*

| Method & Endpoint | Fungsi | Input / Query Utama | Output Utama |
| :--- | :--- | :--- | :--- |
| `GET /api/admin/projects/:id/templates` | Daftar template milik project | `channel?` | Array template (`id`, `slug`, `name`, `channel`, `subject_template`, `body_template`, `html_template`, `updated_at`) |
| `POST /api/admin/projects/:id/templates` | Buat template baru | `slug`, `name`, `channel`, `body_template`, `subject_template?`, `html_template?` | Data template baru (`201 Created`) |
| `PATCH /api/admin/templates/:template_id` | Edit template | `name?`, `subject_template?`, `body_template?`, `html_template?` | Data template terbaru |
| `DELETE /api/admin/templates/:template_id` | Hapus template | — | `{ "deleted": true }` |
| `POST /api/admin/projects/:id/test-smtp` | Uji koneksi SMTP project (atau payload uji) | Opsional override `smtp_host/port/secure/user/pass` | `{ "ok": true, "message": "SMTP connection verified" }` |
| `POST /api/admin/logs/:job_id/cancel` | Batalkan notifikasi berstatus `scheduled` | — | `{ "job_id": "...", "status": "cancelled" }` |
| `GET /api/admin/waha/groups` | Daftar grup WhatsApp aktif dari WAHA | — | Array `{ "id": "120363...@g.us", "name": "IT Support Team" }` |

#### E. Outbound Delivery Webhook Contract

Jika `webhook_url` dikonfigurasi pada project, worker mengirim `POST` JSON dengan payload:

```json
{
  "event": "notification.sent",
  "job_id": "550e8400-e29b-41d4-a716-446655440000",
  "project_id": "11111111-1111-4111-8111-111111111111",
  "channel": "whatsapp",
  "recipient": "6281200000000",
  "status": "sent",
  "attempts": 1,
  "error_message": null,
  "timestamp": "2026-12-28T11:30:00.000Z"
}
```

* Nilai `event` yang dikirim adalah `"notification.sent"` (saat `status: "sent"`) atau `"notification.failed"` (saat `status: "failed"`).
* **Headers Keamanan (Replay Protection):**
  * `X-Gateway-Timestamp: <unix_epoch_seconds>`
  * `X-Gateway-Signature: sha256=<hmac_sha256_hex(timestamp + "." + raw_body, webhook_secret)>`

## 5. Kebutuhan Infrastruktur & Deployment

### 5.1 Reverse Proxy & Model Keamanan 2 Lapis

* **Lapis Infrastruktur (Privat / VPN Only):** Akses SSH server hanya melalui jaringan VPN privat, sementara container `postgres`, `redis`, dan `waha` terisolasi penuh di Docker internal network (zero host port exposure pada `docker-compose.prod.yml`).
* **Lapis Aplikasi Web (Publik via HTTPS):** `/api/v1/`, `/health`, `/admin`, `/api/admin/`, `/docs`, dan `/admin/queues` dapat diakses secara publik via HTTPS (root `/` redirect `302` ke `/admin`) agar dashboard dapat dibuka dari laptop maupun HP tanpa VPN. Keamanan dijaga oleh password kuat, cookie `ngw_admin_session` (*HttpOnly* + *Secure*), rate limit login `10/15m` (dengan anti-spoofing `X-Forwarded-For $remote_addr` di Nginx), serta `X-API-Key` untuk Public API. IP/VPN allowlist pada `/admin` bersifat **opsional** di `nginx/notify.conf.example` (membutuhkan Split-DNS dan mematikan *Browser Secure DNS / DoH* jika diaktifkan).

### 5.2 Anggaran Resource Docker Compose (Guardrail < 2.5 GB RAM)

| Service | `mem_limit` | Catatan |
| :--- | :--- | :--- |
| `gateway-api` | `256m` | Public API, Admin API v1.2, Static SPA `/admin`, Swagger, & Bull Board |
| `gateway-worker` | `256m` | Worker WA (Random Delay), Email (Per-Project SMTP + Fallback), Scheduled Jobs, & Webhook |
| `waha` | `1024m` | Engine `NOWEB`, `WHATSAPP_START_SESSION=default`, internal network only |
| `postgres` | `512m` | `projects`, `message_templates`, & `notification_logs` |
| `redis` | `256m` | `appendonly yes` (menyimpan antrean aktif & delayed/scheduled jobs) |
| **Total Maksimal** | **`~2.30 GB`** | Guardrail RAM tetap di bawah `2.5 GB` |

### 5.3 Daftar Variabel Environment Baru di `.env.example` (Tanpa Nilai Rahasia)

*(Tambahkan ke daftar env v1.1.1 yang sudah ada)*

```env
# WhatsApp Anti-Ban Random Delay (ms)
WAHA_MIN_DELAY_MS=2500
WAHA_MAX_DELAY_MS=5000

# Session Signing & Encryption (v1.2.2)
APP_ENCRYPTION_KEY=replace_with_32byte_hex
ADMIN_SESSION_SECRET=replace_with_32byte_hex

# Attachment & Retention Guardrails
ATTACHMENT_MAX_BYTES=10485760
ATTACHMENT_TIMEOUT_MS=10000
LOG_PAYLOAD_RETENTION_DAYS=14
```

## 6. Risiko & Edge Cases (Tambahan v1.2)

| Risiko / Edge Case | Dampak | Mitigasi & Rollback |
| :--- | :--- | :--- |
| **SSRF / File Bomb via `attachment.url`** | Worker mengunduh file raksasa (OOM) atau mengakses layanan internal Docker | Terapkan `SsrfService` (`https://` only, DNS check blokir IP privat/loopback/CGNAT, `redirect: 'error'`), cek `Content-Length` & streaming byte cap `10 MB`, serta allowlist MIME type. |
| **SSRF / Salah Kredensial di Per-Project SMTP** | Worker mencoba koneksi ke port internal atau gagal mengirim email project | Tolak `smtp_host` yang mengarah ke IP privat/loopback/Docker internal; sediakan tombol **Test SMTP** (`transporter.verify()`) sebelum simpan, dan tampilkan error jelas di `notification_logs`. |
| **Template Injection / XSS pada Email HTML** | Variabel user merusak layout atau menyisipkan skrip di email | Escape karakter HTML (`&`, `<`, `>`, `"`, `'`) secara otomatis pada nilai `variables` saat merender `html_template`. |
| **Job Terjadwal Hilang Saat Redis Restart** | Pesan `scheduled` tidak terkirim pada waktunya | Redis wajib mengaktifkan `appendonly yes` (AOF) dengan volume persisten agar delayed jobs BullMQ aman melewati restart VPS. |
| **Pertumbuhan Ukuran `payload_json` di PostgreSQL** | Disk NVMe membengkak jika banyak log lama | BullMQ repeatable job harian mengosongkan `payload_json = NULL` pada log `sent`/`failed` yang lebih tua dari `LOG_PAYLOAD_RETENTION_DAYS` (`14 hari`), sementara metadata audit tetap tersimpan. |

## 7. Changelog

### Versi 1.4.0 (2026-12-30) — Hybrid Multi-Device WA Pool
* **Tabel `wa_devices` & Worker Pool Router:** Mendukung 1–2+ nomor WA dengan role `ALL`, `INTERNAL` (prioritas `high`/OTP), `CLIENT_POOL` (LRU round-robin + failover), dan `DEDICATED` (khusus 1 project), kuota per-jam/per-hari per device, serta fallback otomatis ke `.env` bila pool kosong.
* **Opsional Dual WAHA Core (`--profile multi-wa`):** Service `waha-secondary` opsional di Docker Compose (zero host exposure di produksi) + panel manajemen & scan QR multi-device di Admin Console (`/admin`).
* **Hardening Login & Polish UI Flat Design:** Revokasi sesi server-side Redis (`jti` + `POST /api/admin/auth/logout-all`), rate limit Basic Auth (`ADMIN_ALLOW_BASIC_AUTH`), dukungan **2FA TOTP opsional** (`ADMIN_TOTP_SECRET`), kontras dot/border terverifikasi WCAG 2.x, sidebar 1-baris scrollable, *Interactive API Snippet Builder*, dan sub-tab + live search grup WA.

### Versi 1.3.0 (2026-12-30) — P0 Delivery Controls & Security Audit Hardening
* **P0 Public API & Worker Controls:** Menambahkan `priority` (`high` / `normal` / `low`), per-project **Quiet Hours** (`quiet_hours_enabled`, `quiet_hours_start`, `quiet_hours_end`, `quiet_hours_tz` + `bypass_quiet_hours`), kuota WA per-jam/per-hari (`WAHA_MAX_PER_HOUR`, `WAHA_MAX_PER_DAY`) dengan auto-defer, `POST /api/v1/notify/batch` (maks 50 item), dan `GET /api/v1/status`.
* **Security Audit Patches:** Proteksi CSRF same-origin pada route admin berbasis cookie, perbaikan path traversal prefix-collision di SPA static route, penyatuan validasi attachment SSRF/MIME di `NotificationService`, validasi UUID param admin (`400 INVALID_ID`), penolakan secret default/duplikat pada `NODE_ENV=production`, perbaikan TTL rate-limit login Redis, serta defense-in-depth security headers di Fastify.

### Versi 1.2.2 (2026-12-28) — Pre-Deploy Security & Contract Hardening
* **Isolasi Tenant WA Groups:** Menghapus `GET /api/v1/wa/groups` dari Public API (pengambilan ID grup `@g.us` hanya melalui Admin Dashboard `GET /api/admin/waha/groups`).
* **Outbound Webhook Replay Protection:** Menambahkan header `X-Gateway-Timestamp` dan menandatangani `X-Gateway-Signature` atas `${timestamp}.${raw_body}` untuk event `notification.sent` / `notification.failed`.
* **Hardening Auth & Proxy:** Memisahkan `ADMIN_SESSION_SECRET` dari `APP_ENCRYPTION_KEY`, mengaktifkan `trustProxy: true` di Fastify agar rate limit login membaca IP klien asli di belakang Nginx, dan mengunci cookie `Secure` pada `NODE_ENV === "production"`.
* **Retensi `payload_json`:** Menambahkan BullMQ repeatable job harian dengan `LOG_PAYLOAD_RETENTION_DAYS=14`.

### Versi 1.2.1 (2026-12-28) — Admin Session Cookie, Public API v1 Expansion & Dokumentasi
* **Admin Session Auth (`/admin`):** Mengganti pop-up Basic Auth browser dengan halaman login `/admin` (`LoginPage.tsx`) dan cookie sesi `ngw_admin_session` (*HttpOnly*, HMAC-SHA256) yang juga diterima oleh `/docs` dan `/admin/queues`; Basic Auth tetap didukung untuk CLI/automation.
* **Perluasan Public API v1:** Mendukung `Authorization: Bearer`, `POST /api/v1/notify/:job_id/cancel`, dan `GET /api/v1/logs`.
* **Onboarding & Panduan:** Menambahkan `QuickStartGuide.tsx`, 10 starter templates di `presets.ts`, serta dokumentasi lengkap di [`docs/USER_GUIDE.md`](USER_GUIDE.md).

### Versi 1.2.0 (Target — 2026-12-28) — Feature Parity Pilihan ala Fonnte
* **Template Pesan + Variable (`{{var}}`)** per project untuk WA & Email.
* **Scheduled Notification (`schedule_at`)** berbasis BullMQ delayed jobs + tombol **Cancel**.
* **Random Delay Anti-Ban** (`WAHA_MIN_DELAY_MS`–`WAHA_MAX_DELAY_MS`) pada worker WA.
* **WhatsApp Group (`@g.us`) + Attachment URL** (PDF/gambar maks `10 MB`, anti-SSRF) + helper daftar grup WA di Dashboard.
* **Per-Project SMTP Config** (terenkripsi AES-256-GCM + fallback `.env` global + Test SMTP) serta **Halaman Detail Project & Project Logs** berdampingan dengan Global Logs.

### Versi 1.1.1 (2026-12-23) — Tuning WAHA & Polish Admin Console
* Engine WAHA dikunci ke `NOWEB` (`mem_limit: 1024m`, `WHATSAPP_START_SESSION=default`); Block I/O turun dari `6.18 GB / 2.84 GB` ke `4.1 kB / 45.1 kB`, RAM idle `431.5 MiB / 1 GiB`.
* Tema Light/Dark, navigasi sidebar/drawer, pratinjau pesan Playground, dan verifikasi end-to-end WA QR + Delivery Logs di lokal.

### Versi 1.1.0 (2026-12-22) — Rilis Awal
* Core Notification Gateway (WA + Email), Admin Dashboard 4 modul, Outbound Webhook HMAC-SHA256, dan Docker Compose stack.
