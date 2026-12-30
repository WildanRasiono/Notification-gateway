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

export function QuickStartGuide({ onNavigate }: QuickStartGuideProps) {
  const [wahaStatus, setWahaStatus] = useState<WahaStatus | null>(null);
  const [projects, setProjects] = useState<AdminProject[]>([]);
  const [logsTotal, setLogsTotal] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [activeLang, setActiveLang] = useState<LangTab>("curl");
  const [guideTab, setGuideTab] = useState<"api" | "config">("api");
  const [baseUrlInput, setBaseUrlInput] = useState(() =>
    typeof window !== "undefined" && window.location.origin.startsWith("http")
      ? window.location.origin
      : "https://notify.example.com"
  );
  const [optPriorityHigh, setOptPriorityHigh] = useState(true);
  const [optSchedule, setOptSchedule] = useState(false);
  const [optAttachment, setOptAttachment] = useState(false);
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
  const progressPercent = Math.round((completedRequiredCount / Math.max(1, totalRequiredCount)) * 100);

  const buildInteractiveSnippet = (lang: LangTab): string => {
    const cleanBase = baseUrlInput.trim().replace(/\/+$/, "") || "https://notify.example.com";
    const payloadObj: Record<string, unknown> = {
      channel: "whatsapp",
      recipient: "6281200000000",
      message: "Halo, tagihan #INV-042 sudah terbit."
    };
    if (optPriorityHigh) payloadObj.priority = "high";
    if (optSchedule) payloadObj.schedule_at = "2026-12-30T09:00:00+07:00";
    if (optAttachment) {
      payloadObj.attachment = {
        url: "https://cdn.example.com/invoices/inv-042.pdf",
        filename: "INV-042.pdf",
        mimetype: "application/pdf"
      };
    }
    const jsonBody = JSON.stringify(payloadObj, null, 2);

    if (lang === "curl") {
      return `# Kirim notifikasi (sesuaikan X-API-Key project Anda)
curl -X POST ${cleanBase}/api/v1/notify \\
  -H "Content-Type: application/json" \\
  -H "X-API-Key: ngw_live_xxxxxxxxx" \\
  -H "Idempotency-Key: inv-042-reminder" \\
  -d '${jsonBody}'

# Cek status kanal & kuota WA
curl "${cleanBase}/api/v1/status" -H "X-API-Key: ngw_live_xxxxxxxxx"`;
    }
    if (lang === "node") {
      return `const res = await fetch("${cleanBase}/api/v1/notify", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "X-API-Key": process.env.NOTIFY_API_KEY,
    "Idempotency-Key": "inv-042-reminder"
  },
  body: JSON.stringify(${jsonBody})
});
const { job_id, status } = await res.json();`;
    }
    return `<?php
use Illuminate\\Support\\Facades\\Http;

$response = Http::withHeaders([
    'X-API-Key'       => config('services.notify.key'),
    'Idempotency-Key' => 'inv-042-reminder',
])->post('${cleanBase}/api/v1/notify', [
    'channel'   => 'whatsapp',
    'recipient' => '6281200000000',
    'message'   => 'Halo, tagihan #INV-042 sudah terbit.',${optPriorityHigh ? "\n    'priority'  => 'high'," : ""}${optSchedule ? "\n    'schedule_at' => '2026-12-30T09:00:00+07:00'," : ""}${optAttachment ? "\n    'attachment' => [\n        'url'      => 'https://cdn.example.com/invoices/inv-042.pdf',\n        'filename' => 'INV-042.pdf',\n        'mimetype' => 'application/pdf',\n    ]," : ""}
]);`;
  };

  const activeSnippet = buildInteractiveSnippet(activeLang);

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard.writeText(activeSnippet);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Live Onboarding Checklist + Progress Track */}
      <section
        aria-labelledby="onboarding-heading"
        className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface)]"
      >
        <div className="border-b border-[var(--border-subtle)] px-6 py-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 id="onboarding-heading" className="text-base font-semibold text-[var(--ink)]">
                Live Onboarding Checklist
              </h2>
              <p className="mt-1 text-sm text-[var(--ink-muted)]">
                Status kesiapan gateway diperiksa langsung dari sesi WAHA, daftar project, dan log pengiriman.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <span
                className={`rounded-sm border px-2.5 py-1 font-mono text-xs font-semibold ${
                  completedRequiredCount === totalRequiredCount && !loading
                    ? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok-ink)]"
                    : "border-[var(--border-subtle)] bg-[var(--surface-subtle)] text-[var(--ink)]"
                }`}
              >
                {loading
                  ? "MEMERIKSA..."
                  : completedRequiredCount === totalRequiredCount
                  ? "SIAP PRODUKSI (100%)"
                  : `${completedRequiredCount}/${totalRequiredCount} WAJIB SELESAI`}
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

          <div
            role="progressbar"
            aria-valuenow={progressPercent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Progres kesiapan onboarding"
            className="mt-4 h-2 w-full overflow-hidden rounded-sm bg-[var(--surface-subtle)]"
          >
            <div
              className="h-full bg-[var(--accent)] transition-all duration-300"
              style={{ width: `${loading ? 0 : progressPercent}%` }}
            />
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

      {/* 2. Tabbed Interactive Reference: API Snippet Builder & Rekomendasi Sistem */}
      <section className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-6 py-4">
          <div role="tablist" aria-label="Bagian panduan" className="flex flex-wrap gap-2">
            <button
              type="button"
              role="tab"
              aria-selected={guideTab === "api"}
              onClick={() => setGuideTab("api")}
              className={`min-h-11 rounded-md border px-4 text-sm font-semibold transition-colors ${
                guideTab === "api"
                  ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
                  : "border-[var(--border-strong)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-hover)]"
              }`}
            >
              Builder Integrasi API
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={guideTab === "config"}
              onClick={() => setGuideTab("config")}
              className={`min-h-11 rounded-md border px-4 text-sm font-semibold transition-colors ${
                guideTab === "config"
                  ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
                  : "border-[var(--border-strong)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-hover)]"
              }`}
            >
              Rekomendasi Produksi
            </button>
          </div>
          <span className="font-mono text-xs text-[var(--ink-muted)]">
            {guideTab === "api" ? "POST /api/v1/notify · /batch · /status" : "Guardrail & Batas Aman"}
          </span>
        </div>

        {guideTab === "config" ? (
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
        ) : (
          <div className="space-y-4 px-6 py-5">
            {/* Interactive Controls */}
            <div className="grid gap-4 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-4 md:grid-cols-12">
              <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)] md:col-span-5">
                Base URL Gateway
                <input
                  type="url"
                  value={baseUrlInput}
                  onChange={(e) => setBaseUrlInput(e.target.value)}
                  className="mt-1.5 min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 font-mono text-xs text-[var(--ink)]"
                />
              </label>
              <div className="md:col-span-7">
                <div className="text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                  Aktifkan Opsi Payload (Live Preview)
                </div>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    aria-pressed={optPriorityHigh}
                    onClick={() => setOptPriorityHigh((v) => !v)}
                    className={`min-h-11 rounded-md border px-3 font-mono text-xs font-semibold transition-colors ${
                      optPriorityHigh
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-ink)]"
                        : "border-[var(--border-strong)] bg-[var(--surface)] text-[var(--ink-muted)]"
                    }`}
                  >
                    {optPriorityHigh ? "✓ " : "+ "}priority: high
                  </button>
                  <button
                    type="button"
                    aria-pressed={optSchedule}
                    onClick={() => setOptSchedule((v) => !v)}
                    className={`min-h-11 rounded-md border px-3 font-mono text-xs font-semibold transition-colors ${
                      optSchedule
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-ink)]"
                        : "border-[var(--border-strong)] bg-[var(--surface)] text-[var(--ink-muted)]"
                    }`}
                  >
                    {optSchedule ? "✓ " : "+ "}schedule_at
                  </button>
                  <button
                    type="button"
                    aria-pressed={optAttachment}
                    onClick={() => setOptAttachment((v) => !v)}
                    className={`min-h-11 rounded-md border px-3 font-mono text-xs font-semibold transition-colors ${
                      optAttachment
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-ink)]"
                        : "border-[var(--border-strong)] bg-[var(--surface)] text-[var(--ink-muted)]"
                    }`}
                  >
                    {optAttachment ? "✓ " : "+ "}attachment PDF
                  </button>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div role="tablist" aria-label="Pilih bahasa integrasi API" className="flex flex-wrap gap-2">
                {(
                  [
                    { id: "curl", label: "cURL" },
                    { id: "node", label: "Node.js (fetch)" },
                    { id: "php", label: "PHP (Laravel)" }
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
                {copied ? "Tersalin ✓" : "Salin Kode"}
              </button>
            </div>

            <pre className="overflow-x-auto rounded-md border border-[var(--border-subtle)] bg-[var(--code-bg)] p-4 font-mono text-xs leading-relaxed text-[var(--code-ink)]">
              <code>{activeSnippet}</code>
            </pre>
          </div>
        )}
      </section>
    </div>
  );
}
