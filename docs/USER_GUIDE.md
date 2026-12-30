# Panduan Pengguna Notification Gateway (v1.4.0)

Panduan praktis ini menjelaskan cara menyiapkan **Notification Gateway** dari nol, mengelola konfigurasi produksi yang aman, memanfaatkan 10 *starter templates*, hingga mengintegrasikan **Public API v1** (gaya *full customize* mirip Fonnte) ke aplikasi Anda.

---

## 1. Alur Pengguna Pertama Kali (First-Time Setup)

Ikuti 5 langkah berikut setelah stack Docker Compose berjalan:

### Langkah 1 — Login ke Admin Console (`/admin`)
1. Buka browser Anda dari laptop maupun HP melalui HTTPS (tidak wajib VPN) dan akses:
   ```
   https://notify.example.com/admin
   ```
   *(Membuka `https://notify.example.com` juga otomatis mengarah ke `/admin`. Untuk pengembangan lokal: `http://127.0.0.1:4100/admin`)*
2. Masukkan **`ADMIN_BASIC_USER`** dan **`ADMIN_BASIC_PASS`** sesuai konfigurasi `.env`.
3. Centang **Ingat saya** bila ingin sesi bertahan **7 hari** (default: **24 jam**). Sistem akan menyimpan cookie `ngw_admin_session` (*HttpOnly*, *SameSite=Lax*, ditandatangani HMAC-SHA256).
   > **Catatan Keamanan:** Login dibatasi maksimal **10 percobaan gagal per 15 menit** per IP (termasuk jalur fallback Basic Auth). Cookie sesi mendukung revokasi sisi server (*Logout* & *Logout Semua Perangkat*), serta **2FA TOTP opsional** (`ADMIN_TOTP_SECRET` untuk Google Authenticator / Authy). Cookie yang sama juga berlaku untuk membuka Swagger UI (`/docs`) dan Bull Board (`/admin/queues`).

### Langkah 2 — Hubungkan WhatsApp (Scan QR WAHA)
1. Setelah masuk, buka menu **Sesi WAHA & QR** (*Overview*).
2. Pastikan status sesi `default` siap melakukan pairing, lalu klik **Muat / Refresh QR**.
3. Di ponsel WhatsApp Anda, buka **Perangkat Tertaut (*Linked Devices*) → Tautkan Perangkat**, lalu pindai QR code yang tampil di layar.
4. Tunggu beberapa detik hingga status berubah menjadi **`WORKING`**.

### Langkah 3 — Buat Project & Simpan API Key
1. Buka menu **Projects & API Keys**, lalu klik **Buat Project**.
2. Isi nama project (mis. `MyApp`) dan pilih preset **Rate Limit**:
   - **WA Aman (`20/min`)**: untuk nomor WA baru.
   - **Standar Internal (`60/min`)**: untuk OTP, tiket helpdesk, dan operasional harian.
   - **High-Volume Email (`300/min`)**: khusus tenant email bervolume tinggi.
3. *(Opsional)* Isi **Webhook URL** (`https://...`) dan **Webhook Secret** jika ingin menerima callback status pengiriman (`notification.sent` / `notification.failed`).
4. Setelah project dibuat, **salin dan simpan `X-API-Key` (`ngw_live_...`)** di `.env` aplikasi client Anda. Kunci ini hanya ditampilkan satu kali.

### Langkah 4 — Opsional: Custom SMTP & Starter Templates
1. Klik **Detail** pada project yang baru dibuat untuk membuka halaman **Detail Project**.
2. **Tab Settings & SMTP:** Jika project ini harus mengirim email menggunakan domain/akun pengirim sendiri, isi konfigurasi SMTP (tersedia preset 1-klik untuk **Brevo**, **Resend**, **Gmail App Password**, **Amazon SES**, dan **Hostinger / cPanel SMTP**), lalu klik **Test SMTP** sebelum menyimpan. Jika dikosongkan, sistem otomatis memakai SMTP global dari `.env`.
3. **Tab Templates:** Klik **Tambah dari Starter Templates** untuk memasang template siap pakai (WA & Email) dengan sekali klik.

### Langkah 5 — Uji Kirim di Test Playground
1. Buka menu **Test Playground**.
2. Pilih project, kanal (**WhatsApp** atau **Email**), masukkan nomor tujuan (mis. `6281200000000` atau ID grup `@g.us`) atau email tujuan, lalu isi pesan atau pilih template.
3. Periksa **Pratinjau Pesan** di sisi kanan, lalu klik **Kirim Test**.
4. Pantau hasil pengirimannya secara real-time di menu **Delivery Logs**.

---

## 2. Rekomendasi Konfigurasi Produksi

| Aspek | Rekomendasi | Penjelasan & Batas Sistem |
| :--- | :--- | :--- |
| **Delay & Kuota WA Anti-Ban** | `WAHA_MIN_DELAY_MS=2500`<br>`WAHA_MAX_DELAY_MS=5000`<br>`WAHA_MAX_PER_HOUR=60`<br>`WAHA_MAX_PER_DAY=500` | Worker WhatsApp berjalan dengan `concurrency: 1`, jeda acak di antara rentang delay, serta kuota per-jam/per-hari berbasis Redis (job ditunda otomatis saat kuota tercapai tanpa gagal). Aktifkan juga **Quiet Hours** per project di Detail Project agar pesan non-urgent di malam hari otomatis digeser ke jam kirim aman (`priority: "high"` tetap terkirim segera). |
| **Rate Limit per Use-Case** | • Nomor WA baru: `20/min`<br>• Operasional/OTP: `60/min`<br>• Email Relay khusus: `300/min` | Diatur per project melalui Redis rate limiter. Request yang melewati batas akan ditolak dengan HTTP `429 Too Many Requests`. |
| **Attachment URL** | • Wajib `https://` publik<br>• Maksimal **10 MB** (`ATTACHMENT_MAX_BYTES=10485760`)<br>• Timeout unduh **10 detik** | MIME type yang diizinkan: `application/pdf`, `image/jpeg`, `image/png`, `image/webp`, `image/gif`. Proteksi anti-SSRF memblokir IP privat, loopback, metadata cloud, rentang CGNAT (RFC6598), serta hostname internal Docker (`waha`, `redis`, `postgres`). |
| **Penjadwalan (`schedule_at`)** | ISO 8601 dengan offset timezone, maksimal **30 hari** ke depan | Contoh: `2026-12-30T09:00:00+07:00`. Waktu di masa lalu atau `> 30 hari` ditolak `400 Bad Request`. |
| **Backup & Security (2 Lapis)** | • **Infrastruktur (Privat/VPN):** SSH server & container PostgreSQL/Redis/WAHA terisolasi tanpa port host publik<br>• **Web (`/admin` via HTTPS):** password kuat, cookie `HttpOnly+Secure`, rate limit login `10/15m`<br>• Backup PostgreSQL harian (`pg_dump`) & Redis AOF<br>• Pisahkan `APP_ENCRYPTION_KEY` & `ADMIN_SESSION_SECRET` | Redis AOF menjaga job `scheduled` tetap aman saat container restart. `APP_ENCRYPTION_KEY` digunakan untuk enkripsi AES-256-GCM password SMTP & webhook secret, sedangkan `ADMIN_SESSION_SECRET` khusus untuk menandatangani cookie `ngw_admin_session`. Dashboard `/admin` dapat dibuka dari laptop/HP lewat HTTPS tanpa VPN; IP/VPN allowlist di Nginx bersifat opsional (butuh Split-DNS + matikan Browser Secure DNS/DoH jika diaktifkan). |
| **Retensi `payload_json`** | `LOG_PAYLOAD_RETENTION_DAYS=14` | Worker menjalankan repeatable job harian untuk mengosongkan `payload_json = NULL` pada log berstatus `sent`/`failed` yang lebih tua dari 14 hari (metadata audit tetap tersimpan). |

---

## 3. Katalog 10 Starter Templates

Anda dapat langsung mengimpor 10 template berikut dari tab **Templates** pada halaman **Detail Project**:

| # | Nama Template | Slug (`template_slug`) | Channel | Variabel `{{var}}` |
| :---: | :--- | :--- | :---: | :--- |
| 1 | Tiket Helpdesk Baru (WA) | `helpdesk-tiket-baru` | `whatsapp` | `{{nama}}`, `{{nomor_tiket}}`, `{{judul}}`, `{{prioritas}}`, `{{sla}}` |
| 2 | OTP Verifikasi (WA) | `otp-verifikasi` | `whatsapp` | `{{aplikasi}}`, `{{otp}}`, `{{menit}}` |
| 3 | Invoice Terbit (WA) | `invoice-terbit` | `whatsapp` | `{{nama}}`, `{{nomor_invoice}}`, `{{nominal}}`, `{{jatuh_tempo}}`, `{{link_bayar}}` |
| 4 | Pengingat Jatuh Tempo (WA) | `reminder-jatuh-tempo` | `whatsapp` | `{{nama}}`, `{{nomor_invoice}}`, `{{nominal}}`, `{{jatuh_tempo}}`, `{{link_bayar}}` |
| 5 | Alert Insiden IT Grup (WA) | `alert-it-grup` | `whatsapp` | `{{level}}`, `{{layanan}}`, `{{ringkasan}}`, `{{waktu}}`, `{{pic}}` |
| 6 | Tiket Helpdesk Baru (Email) | `email-helpdesk-tiket-baru` | `email` | `{{nama}}`, `{{nomor_tiket}}`, `{{judul}}`, `{{prioritas}}`, `{{sla}}` |
| 7 | OTP Verifikasi (Email) | `email-otp-verifikasi` | `email` | `{{nama}}`, `{{aplikasi}}`, `{{otp}}`, `{{menit}}` |
| 8 | Invoice Terbit (Email) | `email-invoice-terbit` | `email` | `{{nama}}`, `{{nomor_invoice}}`, `{{nominal}}`, `{{jatuh_tempo}}`, `{{link_bayar}}` |
| 9 | Pengingat Jatuh Tempo (Email) | `email-reminder-jatuh-tempo` | `email` | `{{nama}}`, `{{nomor_invoice}}`, `{{nominal}}`, `{{jatuh_tempo}}`, `{{link_bayar}}` |
| 10 | Selamat Datang Pengguna Baru (Email) | `email-welcome-user` | `email` | `{{nama}}`, `{{aplikasi}}`, `{{link_login}}` |

> **Keamanan XSS:** Saat merender `html_template` pada email, seluruh nilai `variables` otomatis di-escape (`&`, `<`, `>`, `"`, `'`) oleh template engine.

---

## 4. Panduan Full Customize Public API v1

Public API v1 dirancang agar mudah diintegrasikan (serupa pola Fonnte) dan mendukung dua cara autentikasi:
- Header `X-API-Key: ngw_live_xxxxxxxxx`
- Header `Authorization: Bearer ngw_live_xxxxxxxxx`

### 4.1 Ringkasan Endpoint Public API v1

| Method & Endpoint | Fungsi | Catatan Penting |
| :--- | :--- | :--- |
| `POST /api/v1/notify` | Kirim notifikasi WA/Email (custom, HTML penuh, template, `@g.us`, attachment, atau terjadwal) | Mendukung header `Idempotency-Key` (TTL 24 jam). Mengembalikan `202 Accepted` dengan `job_id`. |
| `GET /api/v1/notify/:job_id` | Cek status pengiriman job | Mengembalikan `status` (`queued`, `scheduled`, `processing`, `sent`, `failed`, `cancelled`), `attempts`, `sent_at`, dan `error_message`. |
| `POST /api/v1/notify/:job_id/cancel` | Batalkan notifikasi terjadwal | Hanya berlaku untuk job milik project tersebut yang berstatus `scheduled`. |
| `GET /api/v1/logs` | Ambil daftar log pengiriman milik project | Query opsional: `page`, `limit` (maks 100), `channel`, `status`, `recipient`. |

> **Catatan Grup WhatsApp (`@g.us`):** Demi isolasi antar-tenant, daftar grup WhatsApp tidak diekspos di Public API. Admin dapat menyalin `group_id` (`...@g.us`) langsung dari menu **Sesi WAHA & QR** di dashboard `/admin`, lalu menyimpannya di konfigurasi aplikasi client.

### 4.2 Contoh `cURL`

```bash
# 1. Kirim WhatsApp ke Grup (@g.us) menggunakan Template + Attachment + Schedule
curl -X POST https://notify.example.com/api/v1/notify \
  -H "Content-Type: application/json" \
  -H "X-API-Key: ngw_live_xxxxxxxxx" \
  -H "Idempotency-Key: inv-2026-042-reminder" \
  -d '{
    "channel": "whatsapp",
    "recipient": "120363000000000001@g.us",
    "template_slug": "alert-it-grup",
    "variables": {
      "level": "HIGH",
      "layanan": "Gateway API",
      "ringkasan": "Latency > 2000ms",
      "waktu": "2026-12-28 14:00 WIB",
      "pic": "Tim Infra"
    },
    "attachment": {
      "url": "https://cdn.example.com/reports/incident-042.pdf",
      "filename": "incident-042.pdf",
      "mimetype": "application/pdf"
    },
    "schedule_at": "2026-12-29T09:00:00+07:00"
  }'

# 2. Kirim Email dengan HTML penuh (full customize tanpa template)
curl -X POST https://notify.example.com/api/v1/notify \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer ngw_live_xxxxxxxxx" \
  -d '{
    "channel": "email",
    "recipient": "support@example.com",
    "subject": "Invoice #INV-042 Telah Terbit",
    "message": "Tagihan #INV-042 sebesar Rp 150.000 telah terbit.",
    "html": "<h1>Tagihan #INV-042</h1><p>Total tagihan Anda: <strong>Rp 150.000</strong>.</p>"
  }'

# 3. Cek status job & batalkan job terjadwal
curl -H "Authorization: Bearer ngw_live_xxxxxxxxx" \
  https://notify.example.com/api/v1/notify/JOB_ID

curl -X POST -H "Authorization: Bearer ngw_live_xxxxxxxxx" \
  https://notify.example.com/api/v1/notify/JOB_ID/cancel

# 4. Ambil log project
curl -H "X-API-Key: ngw_live_xxxxxxxxx" \
  "https://notify.example.com/api/v1/logs?page=1&limit=20&status=sent"
```

### 4.3 Contoh `Node.js (fetch)`

```javascript
const BASE_URL = "https://notify.example.com";
const API_KEY = process.env.NOTIFY_API_KEY;

async function sendNotification(orderId) {
  const res = await fetch(`${BASE_URL}/api/v1/notify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${API_KEY}`,
      // Gunakan key deterministik berbasis ID bisnis agar aman saat network retry
      "Idempotency-Key": `order-${orderId}-created`
    },
    body: JSON.stringify({
      channel: "whatsapp",
      recipient: "6281200000000",
      message: `Halo! Pesanan #${orderId} Anda sedang diproses.`,
      schedule_at: "2026-12-29T09:00:00+07:00"
    })
  });

  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message ?? "Gagal mengirim notifikasi");
  return data; // { job_id, status: "scheduled", channel: "whatsapp", scheduled_at }
}

async function cancelScheduled(jobId) {
  const res = await fetch(`${BASE_URL}/api/v1/notify/${jobId}/cancel`, {
    method: "POST",
    headers: { "X-API-Key": API_KEY }
  });
  return res.json();
}
```

### 4.4 Contoh `PHP (cURL / Laravel)`

#### PHP Native (cURL)
```php
<?php
$ch = curl_init('https://notify.example.com/api/v1/notify');
$payload = json_encode([
    'channel' => 'whatsapp',
    'recipient' => '6281200000000',
    'template_slug' => 'otp-verifikasi',
    'variables' => [
        'aplikasi' => 'MyApp',
        'otp' => '482910',
        'menit' => 5,
    ],
]);

curl_setopt_array($ch, [
    CURLOPT_POST => true,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HTTPHEADER => [
        'Content-Type: application/json',
        'X-API-Key: ' . getenv('NOTIFY_API_KEY'),
        // Gunakan key deterministik berbasis ID bisnis (tetap sama saat retry)
        'Idempotency-Key: otp-user-' . $userId . '-' . $requestId,
    ],
    CURLOPT_POSTFIELDS => $payload,
    CURLOPT_TIMEOUT => 10,
]);

$response = curl_exec($ch);
$httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);
```

#### Laravel (`Http` Facade)
```php
use Illuminate\Support\Facades\Http;

$response = Http::withToken(config('services.notify.api_key'))
    ->withHeaders(['Idempotency-Key' => 'invoice-' . $invoice->id])
    ->post(config('services.notify.url') . '/api/v1/notify', [
        'channel' => 'email',
        'recipient' => $user->email,
        'template_slug' => 'email-invoice-terbit',
        'variables' => [
            'nama' => $user->name,
            'nomor_invoice' => $invoice->number,
            'nominal' => 'Rp 250.000',
            'jatuh_tempo' => '31 Des 2026',
            'link_bayar' => $invoice->payment_url,
        ],
        'attachment' => [
            'url' => $invoice->pdf_url,
            'filename' => $invoice->number . '.pdf',
            'mimetype' => 'application/pdf',
        ],
    ]);
```

### 4.5 Verifikasi Outbound Webhook (HMAC-SHA256 + Replay Protection)

Jika project memiliki **Webhook URL** dan **Webhook Secret**, gateway akan mengirim `POST` JSON ke URL Anda setiap kali notifikasi selesai (`event: "notification.sent"`) atau gagal permanen (`event: "notification.failed"`).

- **Header Timestamp:** `X-Gateway-Timestamp: <unix_epoch_seconds>`
- **Header Signature:** `X-Gateway-Signature: sha256=<hmac_sha256_hex(timestamp + "." + raw_body, webhook_secret)>`
- **Cara Verifikasi:** Pastikan selisih waktu `X-Gateway-Timestamp` berada dalam toleransi (mis. `<= 300 detik`), lalu hitung HMAC-SHA256 atas string `${timestamp}.${rawBody}` menggunakan `webhook_secret` dan bandingkan secara *timing-safe*.

**Contoh Verifikasi di Node.js:**
```javascript
import crypto from "crypto";

function verifyGatewayWebhook(rawBody, timestampHeader, signatureHeader, webhookSecret) {
  if (!timestampHeader || !signatureHeader) return false;

  const ts = Number(timestampHeader);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > 300) {
    return false; // Tolak replay attack (> 5 menit)
  }

  const expected =
    "sha256=" +
    crypto
      .createHmac("sha256", webhookSecret)
      .update(`${timestampHeader}.${rawBody}`, "utf8")
      .digest("hex");

  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signatureHeader, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
```

**Contoh Verifikasi di PHP / Laravel:**
```php
$rawBody = request()->getContent();
$timestamp = (string) request()->header('X-Gateway-Timestamp', '');
$signature = (string) request()->header('X-Gateway-Signature', '');

abort_if(
    $timestamp === '' || !ctype_digit($timestamp) || abs(time() - (int) $timestamp) > 300,
    401,
    'Expired webhook timestamp'
);

$expected = 'sha256=' . hash_hmac('sha256', "{$timestamp}.{$rawBody}", config('services.notify.webhook_secret'));
abort_unless(hash_equals($expected, $signature), 401, 'Invalid webhook signature');
```
