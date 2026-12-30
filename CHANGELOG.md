# Changelog

Catatan perubahan **Notification Gateway** dari versi awal hingga pembaruan terbaru, ditulis agar mudah dipahami oleh pengguna.

---

## [1.4.0] - 2026-12-30

### Hybrid Multi-Device WA Pool (Gratis & Open-Source)
- **Tabel `wa_devices` & Routing Pool:** Menambahkan model `WaDevice` (`role`: `ALL`, `INTERNAL`, `CLIENT_POOL`, `DEDICATED` per project; `status`: `active`, `paused`, `cooldown`; kuota per-jam/per-hari per device) dengan enkripsi `api_key_enc` (AES-256-GCM) dan *least-recently-used* round-robin serta 1-hop failover otomatis di worker.
- **100% Backward Compatible:** Jika tabel `wa_devices` masih kosong, worker otomatis menggunakan WAHA default dari `.env` tanpa perubahan konfigurasi.
- **Opsional Dual WAHA Core (`--profile multi-wa`):** Menambahkan service `waha-secondary` opsional pada `docker-compose.yml` & `docker-compose.prod.yml` (tetap gratis dengan engine `NOWEB`, tidak berjalan secara default agar RAM tetap hemat).
- **Admin API & UI Pool Manager:** Menambahkan `/api/admin/wa-devices` (CRUD, 1-klik `seed-default`, live status, proxy QR per device, restart, daftar grup) dan panel **Multi-Device WA Pool (Hybrid)** di menu *Sesi WAHA & QR*.
- **Hardening Login Web (`/admin`):** Menambahkan revokasi sesi sisi server berbasis Redis (`jti` saat logout + tombol/endpoint **Logout Semua Perangkat** `POST /api/admin/auth/logout-all`), rate limit anti-brute-force pada jalur fallback `Authorization: Basic` (+ opsi `ADMIN_ALLOW_BASIC_AUTH=false`), serta dukungan **2FA TOTP opsional** (`ADMIN_TOTP_SECRET` RFC 6238 + input kode 6 digit otomatis di `LoginPage.tsx`).
- **Polish UI Flat Design & Interaktivitas (`/admin`):** Mempertegas kontras warna token Light/Dark (seluruh dot status & border lolos WCAG 2.x), menambahkan *skip-to-content link*, merapikan sidebar 1 baris dengan scroll internal, memindahkan toggle tema ke Top Header Bar, menambahkan **Progress Bar** + **Interactive API Snippet Builder** (cURL/Node.js/PHP) pada *Panduan & Quick Start*, serta sub-tab & live search grup `@g.us` pada halaman *Sesi WAHA & QR*.

---

## [1.3.0] - 2026-12-30

### P0 Delivery Controls & Fonnte-Grade Public API
- **Priority Queue (`priority: "high" | "normal" | "low"`):** Dukungan prioritas native BullMQ pada `POST /api/v1/notify` dan `POST /api/v1/notify/batch` agar OTP dan alert kritikal (`high`) mendahului pengingat massal (`normal`/`low`).
- **Per-Project Quiet Hours (Jam Kirim Aman WhatsApp):** Konfigurasi `quiet_hours_enabled`, `quiet_hours_start`, `quiet_hours_end`, dan `quiet_hours_tz` (IANA timezone) per project di Admin Console; pesan WA non-urgent di luar jam aman otomatis dijadwalkan ke jam mulai berikutnya (`priority: "high"` atau `bypass_quiet_hours: true` tetap terkirim langsung).
- **Kuota WA Per-Jam & Per-Hari (`WAHA_MAX_PER_HOUR`, `WAHA_MAX_PER_DAY`):** Pelacakan kuota berbasis Redis di worker WA yang menunda job secara bersih (`moveToDelayed`) saat batas tercapai tanpa dianggap gagal.
- **Batch Enqueue & Channel Status:** Menambahkan `POST /api/v1/notify/batch` (hingga 50 notifikasi/request) dan `GET /api/v1/status` (read-only status WA & kuota tanpa kebocoran data tenant).

### Audit & Patch Keamanan
- **Proteksi CSRF Same-Origin:** Validasi `Origin` / `Referer` / `Sec-Fetch-Site` untuk seluruh permintaan mutasi (`POST`/`PUT`/`PATCH`/`DELETE`) yang diautentikasi menggunakan cookie sesi `ngw_admin_session`.
- **Perbaikan Path Traversal Static SPA:** Memperketat pengecekan path di `admin.spa.route.ts` menggunakan `path.resolve` + `path.relative` (mencegah *prefix-collision*).
- **Single-Source Attachment Validation:** Menyamakan validasi anti-SSRF & MIME allowlist di `NotificationService` (termasuk `/api/admin/test-send`) dengan `validateAttachmentMetaSync()`.
- **Validasi UUID Param & Hardening Production Env:** Validasi UUID pada parameter `:id`/`:job_id`/`:template_id` di route admin (`400 INVALID_ID`), penolakan secret default/placeholder atau duplikat pada `NODE_ENV=production`, perbaikan TTL rate-limit login Redis, dan header keamanan defense-in-depth di Fastify.

---

## [1.2.2] - 2026-12-28

### Keamanan & Hardening Pra-Deploy
- **Isolasi Tenant Grup WhatsApp:** Menghapus `GET /api/v1/wa/groups` dari Public API (`X-API-Key`). Pengambilan daftar ID grup (`@g.us`) kini hanya tersedia melalui Admin Dashboard (`/admin` -> `GET /api/admin/waha/groups`).
- **Outbound Webhook Replay Protection:** Menambahkan header `X-Gateway-Timestamp` dan menandatangani `X-Gateway-Signature` atas `${timestamp}.${raw_body}` untuk event `notification.sent` dan `notification.failed`.
- **Pemisahan Session Secret & Reverse Proxy:** Menambahkan `ADMIN_SESSION_SECRET` terpisah dari `APP_ENCRYPTION_KEY`, mengaktifkan `trustProxy: true` pada Fastify agar rate limit login membaca IP klien asli dari Nginx, serta menyetel flag cookie `Secure` saat `NODE_ENV === "production"`.
- **Retensi Payload Otomatis:** Menambahkan BullMQ repeatable job harian (`LOG_PAYLOAD_RETENTION_DAYS=14`) untuk mengosongkan `payload_json` pada log `sent`/`failed` yang telah melewati batas retensi tanpa menghapus metadata audit.

---

## [1.2.1] - 2026-12-28

### Autentikasi Admin & Kemudahan Penggunaan
- **Halaman Login `/admin` & Session Cookie:** Menggantikan pop-up Basic Auth di browser dengan halaman login khusus menggunakan cookie sesi `ngw_admin_session` (*HttpOnly*, ditandatangani HMAC-SHA256) serta opsi *Ingat saya* (7 hari) dan rate limit percobaan login. Dokumentasi `/docs` dan antrean `/admin/queues` menerima cookie sesi yang sama, sementara Basic Auth tetap didukung untuk CLI/automation.
- **Panduan Mulai Cepat & 10 Starter Templates:** Menambahkan *Quick Start Guide* interaktif di dashboard beserta 10 template siap pakai (WA & Email) untuk helpdesk, OTP, invoice, pengingat jatuh tempo, alert grup IT, dan sambutan pengguna baru.

### Perluasan Public API v1 & Dokumentasi
- **Autentikasi Bearer & Endpoint Baru:** Public API v1 kini mendukung `Authorization: Bearer` selain `X-API-Key`, serta menambahkan `POST /api/v1/notify/:job_id/cancel`, `GET /api/v1/logs`, dan `GET /api/v1/wa/groups`.
- **Dokumentasi Lengkap:** Menambahkan [`docs/USER_GUIDE.md`](docs/USER_GUIDE.md) serta memperbarui `README.md` dan `docs/notification_gateway_blueprint.md`.

---

## [1.2.0] - 2026-12-28

### Fitur Baru
- **Message Templates & XSS-Safe Rendering:** Project kini dapat menyimpan template pesan (`template_slug`) dengan placeholder `{{variabel}}` untuk WhatsApp dan Email (termasuk HTML yang otomatis di-escape untuk mencegah XSS).
- **Dukungan Grup WhatsApp (`@g.us`):** Endpoint `/api/v1/notify` dan panel admin kini mendukung pengiriman pesan ke ID grup WhatsApp selain nomor personal.
- **Notifikasi Terjadwal (`schedule_at`):** Mendukung penjadwalan pengiriman hingga 30 hari ke depan beserta opsi pembatalan dari Admin API.
- **Lampiran File Aman (Attachments & Anti-SSRF):** Mendukung pengiriman lampiran PDF/gambar via URL HTTPS dengan validasi allowlist MIME, batas ukuran, serta proteksi anti-SSRF (termasuk blokir IP privat, loopback, dan rentang CGNAT RFC6598).
- **Konfigurasi SMTP Per-Project:** Setiap project dapat mengatur server SMTP sendiri (terenkripsi AES-256-GCM) dengan validasi host anti-SSRF.

### Keamanan & Keandalan
- **Anti-Ban Delay WhatsApp:** Worker WhatsApp menambahkan jeda acak di rentang `2500–5000 ms` setelah pengiriman berhasil untuk mengurangi risiko pemblokiran.
- **Pengujian Otomatis v1.2:** Menambahkan unit test dan integration test untuk template engine, proteksi anti-SSRF, normalisasi penerima WhatsApp, anti-ban delay, serta kompatibilitas mundur API v1.2.

---

## [1.1.1] - 2026-12-23

### Tampilan Baru & Mode Terang / Gelap
- **Tampilan lebih rapi dan tidak monoton:** Tampilan panel admin diperbarui dengan warna yang lebih nyaman di mata (tema kertas hangat untuk mode terang dan gelap lembut untuk mode gelap) serta huruf yang lebih mudah dibaca.
- **Tombol ganti tema (Light / Dark):** Pengguna sekarang bisa memilih mode terang atau gelap sesuai kenyamanan, dan pilihan tema akan otomatis diingat saat halaman dibuka kembali.
- **Menu navigasi lebih jelas:** Menu dipindahkan ke sisi kiri (dan otomatis menjadi menu geser di layar HP) agar lebih mudah berpindah antara halaman *Sesi WAHA & QR*, *Delivery Logs*, *Projects & API Keys*, dan *Test Playground*.
- **Halaman kerja lebih informatif:**
  - Di **Sesi WAHA & QR**, informasi status koneksi dan area scan QR dipisah berdampingan agar lebih mudah dipantau.
  - Di **Test Playground**, pratinjau pesan yang akan dikirim langsung terlihat di sebelah kanan formulir.

### Kemudahan Penggunaan & Keterbacaan
- **Tulisan dan tombol lebih jelas dibaca:** Warna tombol (seperti tombol *Retry*) dan label status diperjelas agar tidak buram atau terlalu redup.
- **Lebih nyaman di HP dan keyboard:** Ukuran tombol diperbesar agar mudah ditekan di layar sentuh, jendela pop-up bisa ditutup langsung dengan tombol `Esc`, dan navigasi menggunakan tombol `Tab` kini terlihat jelas.
- **Informasi status lebih lengkap:** Saat data sedang dimuat, kosong, atau terjadi gangguan, halaman sekarang menampilkan keterangan yang jelas beserta langkah yang bisa dilakukan.
- **Terhubung ke layanan utama:** Panel admin sudah dipastikan berjalan dan terhubung langsung ke server Notification Gateway.

---

## [1.1.0] - 2026-12-22

### Versi Awal
- **Layanan kirim notifikasi terpusat:** Mendukung pengiriman pesan WhatsApp dan Email untuk banyak aplikasi/project dalam satu tempat, lengkap dengan pengiriman ulang otomatis jika terjadi gangguan.
- **Panel Admin versi pertama:** Menyediakan 4 halaman utama untuk memantau & scan QR WhatsApp, mengelola daftar project & API key, menguji kirim pesan, serta melihat riwayat pengiriman dan mengulang pesan yang gagal.
- **Siap dijalankan dengan Docker:** Seluruh layanan utama (API, pengirim pesan, WhatsApp, database, dan antrean) sudah dikemas dalam satu paket Docker.
