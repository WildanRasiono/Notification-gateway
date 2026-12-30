import { KeyboardEvent, useCallback, useEffect, useState } from "react";
import { adminApi, MessageTemplate, ProjectDetail } from "../lib/api";
import { STARTER_TEMPLATES, StarterTemplate } from "../data/presets";
import { SmtpConfigForm } from "../components/SmtpConfigForm";
import { TemplateEditorModal } from "../components/TemplateEditorModal";
import { DeliveryLogs } from "../components/DeliveryLogs";

interface ProjectDetailPageProps {
  projectId: string;
  onBack: () => void;
}

type DetailTab = "settings" | "templates" | "logs";

const TABS: { id: DetailTab; label: string }[] = [
  { id: "settings", label: "Settings & SMTP" },
  { id: "templates", label: "Templates" },
  { id: "logs", label: "Project Logs" }
];

export function ProjectDetailPage({ projectId, onBack }: ProjectDetailPageProps) {
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<DetailTab>("settings");

  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [templatesError, setTemplatesError] = useState<string | null>(null);
  const [channelFilter, setChannelFilter] = useState<"" | "whatsapp" | "email">("");
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<MessageTemplate | null>(null);
  const [presetTemplate, setPresetTemplate] = useState<Partial<MessageTemplate> | null>(null);
  const [showStarterPanel, setShowStarterPanel] = useState(false);
  const [installingAll, setInstallingAll] = useState(false);
  const [templatesNotice, setTemplatesNotice] = useState<string | null>(null);

  const [qhEnabled, setQhEnabled] = useState(false);
  const [qhStart, setQhStart] = useState("08:00");
  const [qhEnd, setQhEnd] = useState("20:00");
  const [qhTz, setQhTz] = useState("Asia/Jakarta");
  const [qhSaving, setQhSaving] = useState(false);
  const [qhNotice, setQhNotice] = useState<string | null>(null);
  const [qhError, setQhError] = useState<string | null>(null);

  const loadProject = useCallback(async () => {
    setLoading(true);
    try {
      setError(null);
      const data = await adminApi.getProject(projectId);
      setProject(data);
      setQhEnabled(Boolean(data.quiet_hours_enabled));
      setQhStart(data.quiet_hours_start || "08:00");
      setQhEnd(data.quiet_hours_end || "20:00");
      setQhTz(data.quiet_hours_tz || "Asia/Jakarta");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat detail project.");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  const loadTemplates = useCallback(async () => {
    setTemplatesLoading(true);
    try {
      setTemplatesError(null);
      const res = await adminApi.getTemplates(
        projectId,
        channelFilter === "" ? undefined : channelFilter
      );
      setTemplates(res.data);
    } catch (err) {
      setTemplatesError(err instanceof Error ? err.message : "Gagal memuat daftar template.");
    } finally {
      setTemplatesLoading(false);
    }
  }, [projectId, channelFilter]);

  useEffect(() => {
    void loadProject();
  }, [loadProject]);

  useEffect(() => {
    if (activeTab === "templates") {
      void loadTemplates();
    }
  }, [activeTab, loadTemplates]);

  const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null;
    if (e.key === "ArrowRight") nextIndex = (index + 1) % TABS.length;
    else if (e.key === "ArrowLeft") nextIndex = (index - 1 + TABS.length) % TABS.length;
    else if (e.key === "Home") nextIndex = 0;
    else if (e.key === "End") nextIndex = TABS.length - 1;

    if (nextIndex !== null) {
      e.preventDefault();
      const nextTab = TABS[nextIndex];
      setActiveTab(nextTab.id);
      document.getElementById(`project-tab-${nextTab.id}`)?.focus();
    }
  };

  const handleDeleteTemplate = async (tpl: MessageTemplate) => {
    if (!window.confirm(`Hapus template "${tpl.name}" (${tpl.slug})?`)) {
      return;
    }
    try {
      setTemplatesError(null);
      setTemplatesNotice(null);
      await adminApi.deleteTemplate(tpl.id);
      await loadTemplates();
    } catch (err) {
      setTemplatesError(err instanceof Error ? err.message : "Gagal menghapus template.");
    }
  };

  const handleUseStarterPreset = (starter: StarterTemplate) => {
    setEditingTemplate(null);
    setPresetTemplate({
      slug: starter.slug,
      name: starter.name,
      channel: starter.channel,
      subject_template: starter.subject_template,
      body_template: starter.body_template,
      html_template: starter.html_template
    });
    setModalOpen(true);
  };

  const handleSaveQuietHours = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!project) return;
    setQhSaving(true);
    setQhError(null);
    setQhNotice(null);
    try {
      await adminApi.updateProject(project.id, {
        quiet_hours_enabled: qhEnabled,
        quiet_hours_start: qhStart,
        quiet_hours_end: qhEnd,
        quiet_hours_tz: qhTz
      });
      setQhNotice("Pengaturan Quiet Hours WhatsApp berhasil disimpan.");
      await loadProject();
    } catch (err) {
      setQhError(err instanceof Error ? err.message : "Gagal menyimpan Quiet Hours.");
    } finally {
      setQhSaving(false);
    }
  };

  const handleInstallAllStarterTemplates = async () => {
    if (!project) return;
    setInstallingAll(true);
    setTemplatesError(null);
    setTemplatesNotice(null);
    try {
      const allExisting = await adminApi.getTemplates(project.id);
      const existingSlugs = new Set(allExisting.data.map((t) => t.slug));
      const missing = STARTER_TEMPLATES.filter((t) => !existingSlugs.has(t.slug));

      if (missing.length === 0) {
        setTemplatesNotice("Semua template rekomendasi sudah terpasang di project ini.");
        return;
      }

      for (const tpl of missing) {
        await adminApi.createTemplate(project.id, {
          slug: tpl.slug,
          name: tpl.name,
          channel: tpl.channel,
          subject_template: tpl.subject_template,
          body_template: tpl.body_template,
          html_template: tpl.html_template
        });
      }

      await loadTemplates();
      const skippedCount = STARTER_TEMPLATES.length - missing.length;
      setTemplatesNotice(
        `${missing.length} template rekomendasi berhasil dipasang${
          skippedCount > 0 ? ` (${skippedCount} slug yang sudah ada dilewati)` : ""
        }.`
      );
    } catch (err) {
      setTemplatesError(
        err instanceof Error ? err.message : "Gagal memasang template rekomendasi."
      );
    } finally {
      setInstallingAll(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface)] p-6">
        <p className="text-sm text-[var(--ink-muted)]">Memuat detail project...</p>
      </div>
    );
  }

  if (error || !project) {
    return (
      <div className="space-y-4 rounded-md border border-[var(--err-border)] bg-[var(--err-bg)] p-6">
        <p className="text-sm text-[var(--err-ink)]">
          {error ?? "Project tidak ditemukan."}
        </p>
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={onBack}
            className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-2 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)]"
          >
            Kembali ke Projects
          </button>
          <button
            type="button"
            onClick={() => void loadProject()}
            className="min-h-11 rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]"
          >
            Muat Ulang
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <header className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface)] p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <button
              type="button"
              onClick={onBack}
              className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-2 text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--surface-hover)]"
            >
              Kembali ke Projects
            </button>
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <h2 className="text-xl font-bold tracking-tight text-[var(--ink)]">
                {project.name}
              </h2>
              <span
                className={`rounded-sm border px-2 py-0.5 font-mono text-xs font-medium ${
                  project.is_active
                    ? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok-ink)]"
                    : "border-[var(--err-border)] bg-[var(--err-bg)] text-[var(--err-ink)]"
                }`}
              >
                {project.is_active ? "AKTIF" : "NONAKTIF"}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--ink-muted)]">
              <span>
                API Key Prefix:{" "}
                <code className="rounded-sm bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[var(--ink)]">
                  {project.api_key_prefix}...
                </code>
              </span>
              <span>Rate Limit: {project.rate_limit_per_min} req/menit</span>
              <span>Total Logs: {project.total_logs}</span>
            </div>
          </div>
        </div>

        {/* Accessible Tabs */}
        <div
          role="tablist"
          aria-label="Detail project"
          className="mt-5 flex flex-wrap gap-2 border-t border-[var(--border-subtle)] pt-4"
        >
          {TABS.map((tab, idx) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                id={`project-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={`project-panel-${tab.id}`}
                tabIndex={selected ? 0 : -1}
                onClick={() => setActiveTab(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                className={`min-h-11 rounded-md border px-4 py-2 text-sm font-medium transition-colors ${
                  selected
                    ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
                    : "border-[var(--border-strong)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </header>

      {/* Tab 1: Settings & SMTP */}
      {activeTab === "settings" && (
        <div
          id="project-panel-settings"
          role="tabpanel"
          aria-labelledby="project-tab-settings"
          className="space-y-6"
        >
          <section
            aria-labelledby="webhook-info-heading"
            className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface)] p-5"
          >
            <h2 id="webhook-info-heading" className="text-base font-semibold text-[var(--ink)]">
              Informasi Webhook Project
            </h2>
            <dl className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="rounded-sm border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-3.5 py-3">
                <dt className="text-xs font-medium uppercase tracking-wider text-[var(--ink-muted)]">
                  Webhook URL
                </dt>
                <dd className="mt-1 break-all font-mono text-sm text-[var(--ink)]">
                  {project.webhook_url || "Tidak dikonfigurasi"}
                </dd>
              </div>
              <div className="rounded-sm border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-3.5 py-3">
                <dt className="text-xs font-medium uppercase tracking-wider text-[var(--ink-muted)]">
                  Webhook Signing Secret
                </dt>
                <dd className="mt-1 text-sm text-[var(--ink)]">
                  {project.has_webhook_secret
                    ? "Aktif (HMAC-SHA256 tersimpan terenkripsi)"
                    : "Belum dibuat"}
                </dd>
              </div>
            </dl>
          </section>

          <section
            aria-labelledby="quiet-hours-heading"
            className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface)] p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 id="quiet-hours-heading" className="text-base font-semibold text-[var(--ink)]">
                  Quiet Hours WhatsApp (Jam Kirim Aman)
                </h2>
                <p className="mt-1 text-xs text-[var(--ink-muted)]">
                  Pesan WhatsApp berprioritas normal/low di luar jam kirim aman otomatis dijadwalkan ke jam mulai berikutnya. Prioritas{" "}
                  <code className="font-mono">high</code> (mis. OTP) tetap dikirim langsung.
                </p>
              </div>
              <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium text-[var(--ink)]">
                <input
                  type="checkbox"
                  checked={qhEnabled}
                  onChange={(e) => setQhEnabled(e.target.checked)}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
                Aktifkan Quiet Hours
              </label>
            </div>

            <form onSubmit={handleSaveQuietHours} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <label className="block text-xs font-medium uppercase tracking-wider text-[var(--ink-muted)]">
                  Jam Mulai Boleh Kirim
                  <input
                    type="time"
                    value={qhStart}
                    onChange={(e) => setQhStart(e.target.value)}
                    disabled={!qhEnabled}
                    className="mt-1.5 min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 font-mono text-sm text-[var(--ink)] disabled:opacity-50"
                  />
                </label>
                <label className="block text-xs font-medium uppercase tracking-wider text-[var(--ink-muted)]">
                  Jam Akhir Boleh Kirim
                  <input
                    type="time"
                    value={qhEnd}
                    onChange={(e) => setQhEnd(e.target.value)}
                    disabled={!qhEnabled}
                    className="mt-1.5 min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 font-mono text-sm text-[var(--ink)] disabled:opacity-50"
                  />
                </label>
                <label className="block text-xs font-medium uppercase tracking-wider text-[var(--ink-muted)]">
                  Timezone (IANA)
                  <input
                    type="text"
                    value={qhTz}
                    onChange={(e) => setQhTz(e.target.value)}
                    disabled={!qhEnabled}
                    placeholder="Asia/Jakarta"
                    className="mt-1.5 min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 font-mono text-sm text-[var(--ink)] disabled:opacity-50"
                  />
                </label>
              </div>

              {qhError && (
                <p className="rounded-sm border border-[var(--err-border)] bg-[var(--err-bg)] px-3 py-2 text-xs text-[var(--err-ink)]">
                  {qhError}
                </p>
              )}
              {qhNotice && (
                <p className="rounded-sm border border-[var(--ok-border)] bg-[var(--ok-bg)] px-3 py-2 text-xs text-[var(--ok-ink)]">
                  {qhNotice}
                </p>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={qhSaving}
                  className="min-h-11 rounded-md border border-[var(--accent)] bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-ink)] hover:opacity-90 disabled:opacity-50"
                >
                  {qhSaving ? "Menyimpan..." : "Simpan Quiet Hours"}
                </button>
              </div>
            </form>
          </section>

          <SmtpConfigForm project={project} onSaved={loadProject} />
        </div>
      )}

      {/* Tab 2: Templates */}
      {activeTab === "templates" && (
        <div
          id="project-panel-templates"
          role="tabpanel"
          aria-labelledby="project-tab-templates"
          className="space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--border-subtle)] bg-[var(--surface)] p-4">
            <div className="flex flex-wrap items-center gap-3">
              <select
                aria-label="Filter template berdasarkan channel"
                value={channelFilter}
                onChange={(e) =>
                  setChannelFilter(e.target.value as "" | "whatsapp" | "email")
                }
                className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
              >
                <option value="">Semua Channel</option>
                <option value="whatsapp">WhatsApp</option>
                <option value="email">Email</option>
              </select>
              <button
                type="button"
                onClick={() => void loadTemplates()}
                className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-2 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)]"
              >
                Refresh
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-expanded={showStarterPanel}
                onClick={() => setShowStarterPanel((v) => !v)}
                className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-2 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)]"
              >
                {showStarterPanel ? "Tutup Template Rekomendasi" : "Muat Template Rekomendasi"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingTemplate(null);
                  setPresetTemplate(null);
                  setModalOpen(true);
                }}
                className="min-h-11 rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]"
              >
                Buat Template
              </button>
            </div>
          </div>

          {showStarterPanel && (
            <section
              aria-label="Daftar template rekomendasi"
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface)]"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-4 py-3.5">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--ink)]">
                    Template Rekomendasi ({STARTER_TEMPLATES.length})
                  </h3>
                  <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
                    Pilih satu template untuk disesuaikan terlebih dahulu atau pasang semua yang belum ada.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={installingAll}
                  onClick={() => void handleInstallAllStarterTemplates()}
                  className="min-h-11 shrink-0 rounded-md bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  {installingAll ? "Memasang..." : "Pasang Semua yang Belum Ada"}
                </button>
              </div>
              <ul className="divide-y divide-[var(--border-subtle)]">
                {STARTER_TEMPLATES.map((starter) => {
                  const alreadyExists = templates.some((t) => t.slug === starter.slug);
                  return (
                    <li
                      key={starter.slug}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-[var(--surface-subtle)]"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-[var(--ink)]">
                            {starter.name}
                          </span>
                          <span className="rounded-sm border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[11px] uppercase text-[var(--ink-muted)]">
                            {starter.channel}
                          </span>
                          {alreadyExists && (
                            <span className="rounded-sm border border-[var(--ok-border)] bg-[var(--ok-bg)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--ok-ink)]">
                              Sudah ada
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 font-mono text-xs text-[var(--ink-muted)]">
                          {starter.slug}
                        </div>
                        <p className="mt-1 text-xs text-[var(--ink-muted)]">
                          {starter.description}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleUseStarterPreset(starter)}
                        className="min-h-11 shrink-0 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                      >
                        Pakai &amp; Edit
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {templatesNotice && (
            <div
              role="status"
              className="rounded-md border border-[var(--ok-border)] bg-[var(--ok-bg)] px-4 py-3 text-sm text-[var(--ok-ink)]"
            >
              {templatesNotice}
            </div>
          )}

          {templatesError && (
            <div
              role="alert"
              className="rounded-md border border-[var(--err-border)] bg-[var(--err-bg)] px-4 py-3 text-sm text-[var(--err-ink)]"
            >
              {templatesError}
            </div>
          )}

          {templatesLoading ? (
            <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface)] p-6 text-sm text-[var(--ink-muted)]">
              Memuat daftar template...
            </div>
          ) : templates.length === 0 ? (
            <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface)] p-6 text-sm text-[var(--ink-muted)]">
              Belum ada template untuk filter ini. Klik "Buat Template" untuk menambahkan template
              baru.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-md border border-[var(--border-subtle)] bg-[var(--surface)]">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-[var(--surface-subtle)] text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                    <th className="px-4 py-3">Nama &amp; Slug</th>
                    <th className="px-4 py-3">Channel</th>
                    <th className="px-4 py-3">Isi Template</th>
                    <th className="px-4 py-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {templates.map((tpl) => (
                    <tr key={tpl.id} className="hover:bg-[var(--surface-hover)]">
                      <td className="px-4 py-3 align-top">
                        <div className="font-medium text-[var(--ink)]">{tpl.name}</div>
                        <div className="mt-0.5 font-mono text-xs text-[var(--ink-muted)]">
                          {tpl.slug}
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top">
                        <span className="rounded-sm border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-2 py-0.5 font-mono text-xs uppercase text-[var(--ink)]">
                          {tpl.channel}
                        </span>
                      </td>
                      <td className="max-w-md px-4 py-3 align-top">
                        {tpl.subject_template && (
                          <div className="mb-1 truncate text-xs font-medium text-[var(--ink)]">
                            Subject: {tpl.subject_template}
                          </div>
                        )}
                        <div className="line-clamp-2 font-mono text-xs text-[var(--ink-muted)]">
                          {tpl.body_template}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right align-top">
                        <div className="inline-flex flex-wrap justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingTemplate(tpl);
                              setPresetTemplate(null);
                              setModalOpen(true);
                            }}
                            className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteTemplate(tpl)}
                            className="min-h-11 rounded-md border border-[var(--err-border)] bg-[var(--err-bg)] px-3 py-1.5 text-xs font-medium text-[var(--err-ink)] hover:opacity-90"
                          >
                            Hapus
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {modalOpen && (
            <TemplateEditorModal
              projectId={project.id}
              template={editingTemplate}
              initialPreset={presetTemplate}
              onClose={() => {
                setModalOpen(false);
                setPresetTemplate(null);
              }}
              onSaved={loadTemplates}
            />
          )}
        </div>
      )}

      {/* Tab 3: Project Logs */}
      {activeTab === "logs" && (
        <div
          id="project-panel-logs"
          role="tabpanel"
          aria-labelledby="project-tab-logs"
        >
          <DeliveryLogs fixedProjectId={project.id} />
        </div>
      )}
    </div>
  );
}
