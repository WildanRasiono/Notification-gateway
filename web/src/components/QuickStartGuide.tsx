import { useEffect, useState } from "react";
import { adminApi, AdminProject, WahaStatus } from "../lib/api";

export type ConsoleTab = "overview" | "projects" | "playground" | "logs";

export interface QuickStartGuideProps {
  onNavigate: (tab: ConsoleTab) => void;
}

type LangTab = "curl" | "node" | "php";

interface ChecklistStep {
  id: string;
  stepNumber: string;
  title: string;
  detail: string;
  done: boolean;
  optional?: boolean;
  actionLabel: string;
  targetTab: ConsoleTab;
}

const SYSTEM_RECOMMENDATIONS = [
  {
    parameter: "Delay WhatsApp",
    recommendation: "2500-5000 ms",
    note: "Jeda antar pesan keluar pada worker untuk menekan risiko pemblokiran nomor."
  },
  {
    parameter: "Rate Limit Tenant",
    recommendation: "20 / 60 / 300 per menit",
    note: "Gunakan 20/min untuk WA baru, 60/min standar internal, 300/min khusus email."
  },
  {
    parameter: "Attachment URL",
    recommendation: "Maks 10 MB (HTTPS publik)",
    note: "URL lampiran harus HTTPS dan lolos proteksi anti-SSRF sebelum diunduh worker."
  },
  {
    parameter: "Penjadwalan (Schedule)",
    recommendation: "Maks 30 hari ke depan",
    note: "Isi schedule_at dengan format ISO 8601; job berstatus scheduled bisa dibatalkan."
  },
  {
    parameter: "Webhook HMAC",
    recommendation: "X-Gateway-Timestamp + X-Gateway-Signature",
    note: "Verifikasi signature HMAC-SHA256 atas `${timestamp}.${rawBody}` sebelum memproses callback."
  }
];

const API_SNIPPETS: Record<LangTab, string> = {
  curl: `# 1. Kirim notifikasi custom, template, attachment, atau terjadwal
curl -X POST https://notify.example.com/api/v1/notify \\
  -H "Content-Type: application/json" \\
  -H "X-API-Key: ng_live_xxxxxxxxx" \\
  -d '{
    "channel": "whatsapp",
    "recipient": "6281200000000",
    "message": "Halo, tagihan #INV-042 sudah terbit.",
    "attachment": {
      "url": "https://cdn.example.com/invoices/inv-042.pdf",
      "filename": "INV-042.pdf",
      "mimetype": "application/pdf"
    },
    "schedule_at": "2026-12-30T09:00:00+07:00"
  }'

# Kirim ke Grup WA (@g.us) dengan template_slug:
# "recipient": "120363000000000001@g.us",
# "template_slug": "alert-it-grup",
# "variables": { "level": "HIGH", "layanan": "API", "ringkasan": "Latency > 2s", "waktu": "14:05 WIB", "pic": "Tim Infra" }

# 2. Batalkan pengiriman terjadwal
curl -X POST https://notify.example.com/api/v1/notify/JOB_ID/cancel \\
  -H "Authorization: Bearer ng_live_xxxxxxxxx"

# 3. Cek log pengiriman milik project Anda
curl "https://notify.example.com/api/v1/logs?limit=20" \\
  -H "X-API-Key: ng_live_xxxxxxxxx"`,

  node: `const BASE_URL = "https://notify.example.com";
const API_KEY = process.env.NOTIFY_API_KEY;

// 1. Kirim Email HTML atau WhatsApp (support template_slug, @g.us, attachment, schedule_at)
const sendRes = await fetch(\`\${BASE_URL}/api/v1/notify\`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "X-API-Key": API_KEY
  },
  body: JSON.stringify({
    channel: "email",
    recipient: "user@example.com",
    subject: "Invoice #INV-042 Terbit",
    html: "<h1>Tagihan Baru</h1><p>Total tagihan Anda Rp 150.000.</p>",
    message: "Tagihan baru Anda Rp 150.000.",
    attachment: {
      url: "https://cdn.example.com/invoices/inv-042.pdf",
      filename: "INV-042.pdf",
      mimetype: "application/pdf"
    }
  })
});
const { job_id } = await sendRes.json();

// 2. Batalkan job terjadwal jika diperlukan
await fetch(\`\${BASE_URL}/api/v1/notify/\${job_id}/cancel\`, {
  method: "POST",
  headers: { Authorization: \`Bearer \${API_KEY}\` }
});

// 3. Ambil log pengiriman project Anda
const logs = await fetch(\`\${BASE_URL}/api/v1/logs?limit=20\`, {
  headers: { "X-API-Key": API_KEY }
}).then((r) => r.json());`,

  php: `<?php
// Contoh Laravel Http Client (atau cURL standar)
use Illuminate\\Support\\Facades\\Http;

$baseUrl = 'https://notify.example.com';
$apiKey  = config('services.notify.key');

// 1. Kirim notifikasi via template_slug atau pesan custom
$response = Http::withHeaders([
    'X-API-Key' => $apiKey,
])->post("{$baseUrl}/api/v1/notify", [
    'channel'       => 'whatsapp',
    'recipient'     => '6281200000000', // atau '120363000000000001@g.us' untuk grup
    'template_slug' => 'invoice-terbit',
    'variables'     => [
        'nama'          => 'Acme Corp',
        'nomor_invoice' => 'INV-042',
        'nominal'       => 'Rp 150.000',
        'jatuh_tempo'   => '31 Des 2026',
        'link_bayar'    => 'https://app.example.com/pay/inv-042',
    ],
    'schedule_at'   => '2026-12-30T09:00:00+07:00',
]);

$jobId = $response->json('job_id');

// 2. Batalkan job terjadwal
Http::withToken($apiKey)->post("{$baseUrl}/api/v1/notify/{$jobId}/cancel");

// 3. Ambil log pengiriman project Anda
$logs = Http::withHeaders(['X-API-Key' => $apiKey])->get("{$baseUrl}/api/v1/logs", ['limit' => 20])->json();`
};

export function QuickStartGuide({ onNavigate }: QuickStartGuideProps) {
  const [wahaStatus, setWahaStatus] = useState<WahaStatus | null>(null);
  const [projects, setProjects] = useState<AdminProject[]>([]);
  const [logsTotal, setLogsTotal] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [activeLang, setActiveLang] = useState<LangTab>("curl");
  const [copied, setCopied] = useState(false);

  const loadChecklist = async () => {
    setLoading(true);
    setError(null);
    try {
      const [wahaRes, projectsRes, logsRes] = await Promise.all([
        adminApi.getWahaStatus(),
        adminApi.getProjects(),
        adminApi.getLogs({ limit: 1 })
      ]);
      setWahaStatus(wahaRes);
      setProjects(projectsRes.data);
      setLogsTotal(logsRes.pagination.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memeriksa status kesiapan sistem.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadChecklist();
  }, []);

  const steps: ChecklistStep[] = [
    {
      id: "waha",
      stepNumber: "01",
      title: "Hubungkan WhatsApp QR",
      detail:
        wahaStatus?.status === "WORKING"
          ? `Sesi aktif${wahaStatus.me?.pushName ? ` (${wahaStatus.me.pushName})` : ""}. Siap mengirim pesan.`
          : `Status saat ini: ${wahaStatus?.status ?? "belum terhubung"}. Pindai QR untuk mengaktifkan sesi.`,
      done: wahaStatus?.status === "WORKING",
      actionLabel: "Buka Sesi WAHA",
      targetTab: "overview"
    },
    {
      id: "project",
      stepNumber: "02",
      title: "Buat Project & API Key",
      detail:
        projects.length > 0
          ? `${projects.length} project terdaftar. Gunakan API key masing-masing tenant.`
          : "Belum ada project. Buat tenant pertama untuk mendapatkan X-API-Key.",
      done: projects.length > 0,
      actionLabel: "Kelola Projects",
      targetTab: "projects"
    },
    {
      id: "smtp-templates",
      stepNumber: "03",
      title: "Opsional: Setup SMTP & Starter Templates",
      detail: projects.some((p) => p.has_custom_smtp)
        ? "Minimal satu project telah mengaktifkan konfigurasi SMTP custom."
        : "Pilih preset SMTP dan impor starter template pada halaman detail project jika memakai kanal email.",
      done: projects.some((p) => p.has_custom_smtp),
      optional: true,
      actionLabel: "Atur di Projects",
      targetTab: "projects"
    },
    {
      id: "playground",
      stepNumber: "04",
      title: "Uji Kirim di Playground",
      detail:
        logsTotal > 0
          ? `Tercatat ${logsTotal} log pengiriman di sistem.`
          : "Belum ada riwayat pengiriman. Kirim pesan percobaan pertama dari Test Playground.",
      done: logsTotal > 0,
      actionLabel: "Buka Playground",
      targetTab: "playground"
    }
  ];

  const completedRequiredCount = steps.filter((s) => !s.optional && s.done).length;
  const totalRequiredCount = steps.filter((s) => !s.optional).length;

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard.writeText(API_SNIPPETS[activeLang]);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* 1. Live Onboarding Checklist */}
      <section
        aria-labelledby="onboarding-heading"
        className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface)]"
      >
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-subtle)] px-6 py-5">
          <div>
            <h2 id="onboarding-heading" className="text-base font-semibold text-[var(--ink)]">
              Live Onboarding Checklist
            </h2>
            <p className="mt-1 text-sm text-[var(--ink-muted)]">
              Status kesiapan gateway diperiksa langsung dari sesi WAHA, daftar project, dan log pengiriman.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className="rounded-sm border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-2.5 py-1 font-mono text-xs font-semibold text-[var(--ink)]">
              {loading ? "MEMERIKSA..." : `${completedRequiredCount}/${totalRequiredCount} WAJIB SELESAI`}
            </span>
            <button
              type="button"
              onClick={() => void loadChecklist()}
              disabled={loading}
              className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-60"
            >
              Periksa Ulang
            </button>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="mx-6 mt-5 flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--err-border)] bg-[var(--err-bg)] px-4 py-3 text-sm text-[var(--err-ink)]"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void loadChecklist()}
              className="min-h-11 rounded-md border border-[var(--err-border)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)]"
            >
              Coba Lagi
            </button>
          </div>
        )}

        <ol className="divide-y divide-[var(--border-subtle)]">
          {steps.map((step) => {
            const isWahaError =
              step.id === "waha" &&
              !step.done &&
              wahaStatus !== null &&
              ["FAILED", "STOPPED", "UNREACHABLE"].includes(wahaStatus.status);

            const badgeClass = step.done
              ? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok-ink)]"
              : isWahaError
              ? "border-[var(--err-border)] bg-[var(--err-bg)] text-[var(--err-ink)]"
              : step.optional
              ? "border-[var(--border-subtle)] bg-[var(--surface-subtle)] text-[var(--ink-muted)]"
              : "border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-ink)]";

            const badgeText = step.done
              ? "Selesai"
              : isWahaError
              ? "FAILED"
              : step.optional
              ? "Opsional"
              : "Belum";

            const isPrimaryCta = !step.done && !step.optional;
            const actionBtnClass = isPrimaryCta
              ? "min-h-11 min-w-[148px] shrink-0 rounded-md border border-[var(--accent)] bg-[var(--accent)] px-4 text-center text-sm font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
              : "min-h-11 min-w-[148px] shrink-0 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-4 text-center text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--surface-hover)]";

            return (
              <li
                key={step.id}
                className="flex flex-col justify-between gap-4 px-6 py-4 sm:flex-row sm:items-center"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-mono text-xs font-semibold text-[var(--ink-muted)]">
                      {step.stepNumber}
                    </span>
                    <span className="text-sm font-semibold text-[var(--ink)]">{step.title}</span>
                    <span className={`rounded-sm border px-2 py-0.5 font-mono text-[11px] font-semibold ${badgeClass}`}>
                      {badgeText}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-[var(--ink-muted)]">{step.detail}</p>
                </div>

                <button
                  type="button"
                  onClick={() => onNavigate(step.targetTab)}
                  className={actionBtnClass}
                >
                  {step.actionLabel}
                </button>
              </li>
            );
          })}
        </ol>
      </section>

      {/* 2. Rekomendasi Konfigurasi Sistem */}
      <section
        aria-labelledby="recommendations-heading"
        className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface)]"
      >
        <div className="border-b border-[var(--border-subtle)] px-6 py-5">
          <h2 id="recommendations-heading" className="text-base font-semibold text-[var(--ink)]">
            Rekomendasi Konfigurasi Sistem
          </h2>
          <p className="mt-1 text-sm text-[var(--ink-muted)]">
            Batas operasional dan nilai aman untuk menjaga stabilitas antrean serta reputasi pengirim.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--surface-subtle)] text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                <th className="px-6 py-3">Parameter</th>
                <th className="px-6 py-3">Rekomendasi</th>
                <th className="px-6 py-3">Keterangan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {SYSTEM_RECOMMENDATIONS.map((row) => (
                <tr key={row.parameter}>
                  <td className="whitespace-nowrap px-6 py-3.5 font-medium text-[var(--ink)]">
                    {row.parameter}
                  </td>
                  <td className="whitespace-nowrap px-6 py-3.5 font-mono text-xs font-semibold text-[var(--accent)]">
                    {row.recommendation}
                  </td>
                  <td className="px-6 py-3.5 text-[var(--ink-muted)]">{row.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 3. Integrasi API Full Customize */}
      <section
        aria-labelledby="api-integration-heading"
        className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface)]"
      >
        <div className="border-b border-[var(--border-subtle)] px-6 py-5">
          <h2 id="api-integration-heading" className="text-base font-semibold text-[var(--ink)]">
            Integrasi API Full Customize
          </h2>
          <p className="mt-1 text-sm text-[var(--ink-muted)]">
            Autentikasi menggunakan header <code className="font-mono text-xs text-[var(--ink)]">X-API-Key</code> atau{" "}
            <code className="font-mono text-xs text-[var(--ink)]">Authorization: Bearer</code>. Mendukung pesan teks/HTML bebas, grup{" "}
            <code className="font-mono text-xs text-[var(--ink)]">@g.us</code>, <code className="font-mono text-xs text-[var(--ink)]">template_slug</code>,{" "}
            <code className="font-mono text-xs text-[var(--ink)]">attachment</code>, dan <code className="font-mono text-xs text-[var(--ink)]">schedule_at</code>.
          </p>
        </div>

        <div className="grid gap-6 border-b border-[var(--border-subtle)] px-6 py-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <div className="font-mono text-xs font-semibold text-[var(--accent)]">POST /api/v1/notify</div>
            <p className="mt-1 text-xs text-[var(--ink-muted)]">Kirim atau jadwalkan notifikasi WA / Email (grup @g.us dapat disalin dari menu Sesi WAHA & QR).</p>
          </div>
          <div>
            <div className="font-mono text-xs font-semibold text-[var(--accent)]">POST /api/v1/notify/:job_id/cancel</div>
            <p className="mt-1 text-xs text-[var(--ink-muted)]">Batalkan job yang masih berstatus scheduled.</p>
          </div>
          <div>
            <div className="font-mono text-xs font-semibold text-[var(--accent)]">GET /api/v1/logs</div>
            <p className="mt-1 text-xs text-[var(--ink-muted)]">Pantau status pengiriman per tenant.</p>
          </div>
        </div>

        <div className="px-6 py-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div role="tablist" aria-label="Pilih bahasa integrasi API" className="flex flex-wrap gap-2">
              {(
                [
                  { id: "curl", label: "cURL" },
                  { id: "node", label: "Node.js (fetch)" },
                  { id: "php", label: "PHP (Laravel / cURL)" }
                ] as const
              ).map((tab) => {
                const selected = activeLang === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setActiveLang(tab.id)}
                    className={`min-h-11 rounded-md border px-3.5 text-sm font-medium transition-colors ${
                      selected
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-ink)]"
                        : "border-[var(--border-subtle)] bg-[var(--surface)] text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => void handleCopySnippet()}
              className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-4 text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--surface-hover)]"
            >
              {copied ? "Tersalin" : "Salin Kode"}
            </button>
          </div>

          <pre className="mt-4 overflow-x-auto rounded-md border border-[var(--border-subtle)] bg-[var(--code-bg)] p-4 font-mono text-xs leading-relaxed text-[var(--code-ink)]">
            <code>{API_SNIPPETS[activeLang]}</code>
          </pre>
        </div>
      </section>
    </div>
  );
}
