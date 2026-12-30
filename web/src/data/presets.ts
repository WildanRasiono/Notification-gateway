export interface SmtpPreset {
  id: string;
  label: string;
  host: string;
  port: number;
  secure: boolean;
  note: string;
}

export interface RateLimitPreset {
  id: string;
  label: string;
  rate_limit_per_min: number;
  note: string;
}

export interface StarterTemplate {
  slug: string;
  name: string;
  channel: "whatsapp" | "email";
  subject_template: string | null;
  body_template: string;
  html_template: string | null;
  description: string;
}

export const SMTP_PRESETS: SmtpPreset[] = [
  {
    id: "brevo",
    label: "Brevo",
    host: "smtp-relay.brevo.com",
    port: 587,
    secure: false,
    note: "Gunakan SMTP Key dari menu SMTP & API Brevo sebagai password."
  },
  {
    id: "resend",
    label: "Resend",
    host: "smtp.resend.com",
    port: 465,
    secure: true,
    note: "Isi username dengan 'resend' dan password dengan Resend API Key."
  },
  {
    id: "gmail",
    label: "Gmail App Password",
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    note: "Aktifkan 2FA pada akun Google, lalu buat App Password 16 digit."
  },
  {
    id: "ses",
    label: "Amazon SES",
    host: "email-smtp.ap-southeast-1.amazonaws.com",
    port: 587,
    secure: false,
    note: "Sesuaikan region SES Anda dan gunakan SMTP Credentials dari IAM."
  },
  {
    id: "hostinger",
    label: "Hostinger / cPanel SMTP",
    host: "smtp.hostinger.com",
    port: 465,
    secure: true,
    note: "Untuk cPanel, sesuaikan host dengan mail.example.com."
  }
];

export const RATE_LIMIT_PRESETS: RateLimitPreset[] = [
  {
    id: "wa-safe",
    label: "WA Aman (20/min)",
    rate_limit_per_min: 20,
    note: "Disarankan untuk nomor WhatsApp baru agar aman dari pembatasan."
  },
  {
    id: "standard",
    label: "Standar Internal (60/min)",
    rate_limit_per_min: 60,
    note: "Seimbang untuk notifikasi OTP, tiket helpdesk, dan operasional harian."
  },
  {
    id: "high-volume-email",
    label: "High-Volume Email (300/min)",
    rate_limit_per_min: 300,
    note: "Khusus tenant email bervolume tinggi melalui SMTP relay khusus."
  }
];

function buildFlatEmailHtml(params: {
  tag: string;
  title: string;
  greeting: string;
  bodyHtml: string;
  highlightLabel?: string;
  highlightValue?: string;
  ctaLabel?: string;
  ctaHref?: string;
  footerNote: string;
}): string {
  const highlightBlock =
    params.highlightLabel && params.highlightValue
      ? `<div style="margin:20px 0;padding:16px;background-color:#ece8df;border:1px solid #d8d2c6;border-radius:6px;">
  <div style="font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#524e47;margin-bottom:6px;">${params.highlightLabel}</div>
  <div style="font-family:'IBM Plex Mono',ui-monospace,SFMono-Regular,Menlo,monospace;font-size:20px;font-weight:700;color:#181715;">${params.highlightValue}</div>
</div>`
      : "";

  const ctaBlock =
    params.ctaLabel && params.ctaHref
      ? `<div style="margin:24px 0 8px 0;">
  <a href="${params.ctaHref}" style="display:inline-block;padding:12px 20px;background-color:#0f766e;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;border-radius:6px;">${params.ctaLabel}</a>
</div>`
      : "";

  return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${params.title}</title>
</head>
<body style="margin:0;padding:24px 12px;background-color:#f6f4ef;color:#181715;font-family:'Plus Jakarta Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background-color:#ffffff;border:1px solid #d8d2c6;border-radius:6px;">
    <tr>
      <td style="padding:20px 24px;border-bottom:1px solid #d8d2c6;">
        <span style="display:inline-block;padding:3px 8px;border:1px solid #d8d2c6;border-radius:4px;background-color:#ece8df;color:#524e47;font-family:'IBM Plex Mono',ui-monospace,monospace;font-size:11px;font-weight:600;text-transform:uppercase;">${params.tag}</span>
        <h1 style="margin:12px 0 0 0;font-size:18px;line-height:1.4;font-weight:700;color:#181715;">${params.title}</h1>
      </td>
    </tr>
    <tr>
      <td style="padding:24px;font-size:14px;line-height:1.65;color:#181715;">
        <p style="margin:0 0 14px 0;">${params.greeting}</p>
        ${params.bodyHtml}
        ${highlightBlock}
        ${ctaBlock}
      </td>
    </tr>
    <tr>
      <td style="padding:16px 24px;border-top:1px solid #d8d2c6;background-color:#f6f4ef;font-size:12px;line-height:1.5;color:#524e47;">
        ${params.footerNote}
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export const STARTER_TEMPLATES: StarterTemplate[] = [
  {
    slug: "helpdesk-tiket-baru",
    name: "Tiket Helpdesk Baru (WA)",
    channel: "whatsapp",
    subject_template: null,
    body_template:
      "Halo {{nama}},\n\nTiket bantuan Anda telah tercatat dengan detail berikut:\n- Nomor Tiket: {{nomor_tiket}}\n- Subjek: {{judul}}\n- Prioritas: {{prioritas}}\n- Estimasi Respon: {{sla}}\n\nTim kami akan segera menindaklanjuti laporan Anda.",
    html_template: null,
    description: "Konfirmasi penerimaan tiket helpdesk untuk pelanggan via WhatsApp."
  },
  {
    slug: "otp-verifikasi",
    name: "OTP Verifikasi (WA)",
    channel: "whatsapp",
    subject_template: null,
    body_template:
      "Kode verifikasi {{aplikasi}} Anda adalah *{{otp}}*.\n\nKode ini berlaku selama {{menit}} menit. Demi keamanan akun, jangan bagikan kode ini kepada siapa pun.",
    html_template: null,
    description: "Pengiriman kode OTP sekali pakai via WhatsApp."
  },
  {
    slug: "invoice-terbit",
    name: "Invoice Terbit (WA)",
    channel: "whatsapp",
    subject_template: null,
    body_template:
      "Halo {{nama}},\n\nTagihan baru telah diterbitkan:\n- No. Invoice: {{nomor_invoice}}\n- Total Tagihan: {{nominal}}\n- Jatuh Tempo: {{jatuh_tempo}}\n\nSilakan lakukan pembayaran melalui tautan berikut:\n{{link_bayar}}",
    html_template: null,
    description: "Notifikasi penerbitan tagihan baru beserta tautan pembayaran."
  },
  {
    slug: "reminder-jatuh-tempo",
    name: "Pengingat Jatuh Tempo (WA)",
    channel: "whatsapp",
    subject_template: null,
    body_template:
      "Pengingat Tagihan\n\nHalo {{nama}}, tagihan *{{nomor_invoice}}* sebesar *{{nominal}}* akan jatuh tempo pada *{{jatuh_tempo}}*.\n\nSegera selesaikan pembayaran melalui:\n{{link_bayar}}\n\nAbaikan pesan ini jika Anda sudah melakukan pembayaran.",
    html_template: null,
    description: "Pengingat otomatis menjelang tanggal jatuh tempo pembayaran."
  },
  {
    slug: "alert-it-grup",
    name: "Alert Insiden IT Grup (WA)",
    channel: "whatsapp",
    subject_template: null,
    body_template:
      "[ALERT {{level}}] {{layanan}}\n\nRingkasan: {{ringkasan}}\nWaktu Kejadian: {{waktu}}\nPIC Bertugas: {{pic}}\n\nMohon tim terkait segera melakukan pengecekan pada dashboard monitoring.",
    html_template: null,
    description: "Notifikasi insiden infrastruktur atau aplikasi ke grup WhatsApp (@g.us)."
  },
  {
    slug: "email-helpdesk-tiket-baru",
    name: "Tiket Helpdesk Baru (Email)",
    channel: "email",
    subject_template: "[Tiket #{{nomor_tiket}}] Laporan Diterima: {{judul}}",
    body_template:
      "Halo {{nama}}, tiket Anda #{{nomor_tiket}} ({{judul}}) dengan prioritas {{prioritas}} telah kami terima. Estimasi respon awal: {{sla}}.",
    html_template: buildFlatEmailHtml({
      tag: "HELPDESK",
      title: "Tiket #{{nomor_tiket}} Telah Diterima",
      greeting: "Halo {{nama}},",
      bodyHtml:
        `<p style="margin:0 0 12px 0;">Laporan bantuan Anda sudah masuk ke antrean tim kami dengan rincian berikut:</p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #d8d2c6;border-radius:6px;font-size:13px;">
          <tr><td style="padding:10px 12px;border-bottom:1px solid #d8d2c6;color:#524e47;width:36%;">Subjek</td><td style="padding:10px 12px;border-bottom:1px solid #d8d2c6;font-weight:600;">{{judul}}</td></tr>
          <tr><td style="padding:10px 12px;border-bottom:1px solid #d8d2c6;color:#524e47;">Prioritas</td><td style="padding:10px 12px;border-bottom:1px solid #d8d2c6;">{{prioritas}}</td></tr>
          <tr><td style="padding:10px 12px;color:#524e47;">Estimasi Respon</td><td style="padding:10px 12px;">{{sla}}</td></tr>
        </table>`,
      footerNote: "Email ini dikirim otomatis oleh sistem layanan pelanggan. Simpan nomor tiket untuk referensi."
    }),
    description: "Email konfirmasi tiket bantuan lengkap dengan tabel ringkasan."
  },
  {
    slug: "email-otp-verifikasi",
    name: "OTP Verifikasi (Email)",
    channel: "email",
    subject_template: "Kode Verifikasi {{aplikasi}}: {{otp}}",
    body_template:
      "Halo {{nama}}, kode verifikasi {{aplikasi}} Anda adalah {{otp}}. Kode berlaku selama {{menit}} menit. Jangan bagikan kepada siapa pun.",
    html_template: buildFlatEmailHtml({
      tag: "KEAMANAN AKUN",
      title: "Kode Verifikasi {{aplikasi}}",
      greeting: "Halo {{nama}},",
      bodyHtml:
        `<p style="margin:0;">Gunakan kode satu kali berikut untuk menyelesaikan proses verifikasi akun Anda. Kode ini berlaku selama <strong>{{menit}} menit</strong>.</p>`,
      highlightLabel: "Kode Verifikasi",
      highlightValue: "{{otp}}",
      footerNote: "Jika Anda tidak meminta kode ini, abaikan email ini dan segera periksa keamanan akun Anda."
    }),
    description: "Email verifikasi OTP dengan blok kode monospace yang jelas."
  },
  {
    slug: "email-invoice-terbit",
    name: "Invoice Terbit (Email)",
    channel: "email",
    subject_template: "Invoice {{nomor_invoice}} Telah Terbit",
    body_template:
      "Halo {{nama}}, invoice {{nomor_invoice}} sebesar {{nominal}} telah terbit dengan jatuh tempo {{jatuh_tempo}}. Bayar melalui: {{link_bayar}}",
    html_template: buildFlatEmailHtml({
      tag: "PENAGIHAN",
      title: "Invoice {{nomor_invoice}}",
      greeting: "Halo {{nama}},",
      bodyHtml:
        `<p style="margin:0 0 12px 0;">Tagihan baru untuk layanan Anda telah diterbitkan dengan jatuh tempo pada <strong>{{jatuh_tempo}}</strong>.</p>`,
      highlightLabel: "Total Tagihan",
      highlightValue: "{{nominal}}",
      ctaLabel: "Lihat & Bayar Invoice",
      ctaHref: "{{link_bayar}}",
      footerNote: "Pastikan melakukan pembayaran sebelum tanggal jatuh tempo agar layanan tetap aktif."
    }),
    description: "Email pemberitahuan invoice baru dengan tombol pembayaran."
  },
  {
    slug: "email-reminder-jatuh-tempo",
    name: "Pengingat Jatuh Tempo (Email)",
    channel: "email",
    subject_template: "Pengingat: Invoice {{nomor_invoice}} Jatuh Tempo {{jatuh_tempo}}",
    body_template:
      "Halo {{nama}}, ini adalah pengingat bahwa invoice {{nomor_invoice}} sebesar {{nominal}} akan jatuh tempo pada {{jatuh_tempo}}. Tautan pembayaran: {{link_bayar}}",
    html_template: buildFlatEmailHtml({
      tag: "PENGINGAT",
      title: "Pengingat Jatuh Tempo {{nomor_invoice}}",
      greeting: "Halo {{nama}},",
      bodyHtml:
        `<p style="margin:0 0 12px 0;">Tagihan Anda akan segera memasuki batas waktu pembayaran pada <strong>{{jatuh_tempo}}</strong>. Silakan selesaikan pembayaran agar tidak terjadi penangguhan layanan.</p>`,
      highlightLabel: "Nominal Tagihan",
      highlightValue: "{{nominal}}",
      ctaLabel: "Selesaikan Pembayaran",
      ctaHref: "{{link_bayar}}",
      footerNote: "Abaikan email ini apabila Anda sudah menyelesaikan pembayaran."
    }),
    description: "Email pengingat jatuh tempo tagihan sebelum tanggal batas."
  },
  {
    slug: "email-welcome-user",
    name: "Selamat Datang Pengguna Baru (Email)",
    channel: "email",
    subject_template: "Selamat Datang di {{aplikasi}}, {{nama}}",
    body_template:
      "Halo {{nama}}, akun Anda di {{aplikasi}} sudah aktif. Masuk melalui {{link_login}} untuk mulai menggunakan layanan.",
    html_template: buildFlatEmailHtml({
      tag: "AKUN BARU",
      title: "Selamat Datang di {{aplikasi}}",
      greeting: "Halo {{nama}},",
      bodyHtml:
        `<p style="margin:0 0 12px 0;">Akun Anda telah berhasil dibuat dan siap digunakan. Anda dapat masuk ke dashboard kapan saja menggunakan alamat email yang terdaftar.</p>`,
      ctaLabel: "Masuk ke Dashboard",
      ctaHref: "{{link_login}}",
      footerNote: "Butuh bantuan awal? Balas email ini atau hubungi tim dukungan kami."
    }),
    description: "Email sambutan untuk pengguna baru setelah registrasi berhasil."
  }
];
