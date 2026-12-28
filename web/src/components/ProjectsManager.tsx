import { FormEvent, useEffect, useRef, useState } from "react";
import { adminApi, AdminProject, ProjectSecretResponse } from "../lib/api";
import { RATE_LIMIT_PRESETS } from "../data/presets";

interface ProjectsManagerProps {
  onSelectProject: (id: string) => void;
}

export function ProjectsManager({ onSelectProject }: ProjectsManagerProps) {
  const [projects, setProjects] = useState<AdminProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<AdminProject | null>(null);
  const [name, setName] = useState("");
  const [rateLimit, setRateLimit] = useState(30);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [secretModal, setSecretModal] = useState<ProjectSecretResponse | null>(null);
  const lastFocusRef = useRef<HTMLElement | null>(null);

  const loadProjects = async () => {
    setLoading(true);
    try {
      setError(null);
      const res = await adminApi.getProjects();
      setProjects(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat daftar project");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadProjects();
  }, []);

  const closeModal = () => {
    setShowModal(false);
    lastFocusRef.current?.focus();
  };

  const closeSecretModal = () => {
    setSecretModal(null);
    lastFocusRef.current?.focus();
  };

  useEffect(() => {
    if (!showModal && !secretModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (secretModal) closeSecretModal();
        else if (showModal) closeModal();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showModal, secretModal]);

  const openCreate = () => {
    lastFocusRef.current = document.activeElement as HTMLElement | null;
    setEditing(null);
    setName("");
    setRateLimit(30);
    setWebhookUrl("");
    setShowModal(true);
  };

  const openEdit = (p: AdminProject) => {
    lastFocusRef.current = document.activeElement as HTMLElement | null;
    setEditing(p);
    setName(p.name);
    setRateLimit(p.rate_limit_per_min);
    setWebhookUrl(p.webhook_url ?? "");
    setShowModal(true);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      if (editing) {
        const res = await adminApi.updateProject(editing.id, {
          name,
          rate_limit_per_min: Number(rateLimit),
          webhook_url: webhookUrl.trim() || null
        });
        setShowModal(false);
        if (res.webhook_secret) setSecretModal(res);
      } else {
        const res = await adminApi.createProject({
          name,
          rate_limit_per_min: Number(rateLimit),
          webhook_url: webhookUrl.trim() || null
        });
        setShowModal(false);
        setSecretModal(res);
      }
      await loadProjects();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan project");
    }
  };

  const handleToggleActive = async (p: AdminProject) => {
    try {
      await adminApi.updateProject(p.id, { is_active: !p.is_active });
      await loadProjects();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengubah status project");
    }
  };

  const handleRotateKey = async (p: AdminProject) => {
    if (!window.confirm(`Rotate API Key untuk "${p.name}"? Key lama akan langsung tidak berlaku.`)) {
      return;
    }
    try {
      const res = await adminApi.rotateKey(p.id);
      setSecretModal(res);
      await loadProjects();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal rotate key");
    }
  };

  const copyText = (text: string) => {
    void navigator.clipboard.writeText(text);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-[var(--ink-muted)]">
          Setiap project memiliki API key, batas rate limit, dan webhook HMAC terpisah.
        </p>
        <button
          type="button"
          onClick={openCreate}
          className="min-h-11 rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
        >
          + Buat Project
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-md border border-[var(--err-border)] bg-[var(--err-bg)] p-3.5 text-sm text-[var(--err-ink)]"
        >
          {error}
        </div>
      )}

      <div className="overflow-x-auto rounded-md border border-[var(--border-subtle)] bg-[var(--surface)]">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-[var(--border-subtle)] bg-[var(--surface-subtle)] text-xs font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
            <tr>
              <th className="px-4 py-3">Project</th>
              <th className="px-4 py-3">Key Prefix</th>
              <th className="px-4 py-3">Rate Limit</th>
              <th className="px-4 py-3">Webhook URL</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {loading && (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-[var(--ink-muted)]">
                  Memuat daftar project...
                </td>
              </tr>
            )}
            {!loading &&
              projects.map((p) => (
                <tr key={p.id} className="transition-colors hover:bg-[var(--surface-subtle)]">
                  <td className="px-4 py-3 font-semibold text-[var(--ink)]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span>{p.name}</span>
                      {p.has_custom_smtp && (
                        <span className="rounded-sm border border-[var(--accent)] bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--accent-soft-ink)]">
                          SMTP Custom
                        </span>
                      )}
                    </div>
                    <div className="font-mono text-xs font-normal text-[var(--ink-muted)]">
                      {p.total_logs} log
                    </div>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-[var(--ink)]">
                    {p.api_key_prefix}***
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-[var(--ink)]">
                    {p.rate_limit_per_min}/min
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-[var(--ink-muted)]">
                    {p.webhook_url ?? "Tidak diatur"}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => void handleToggleActive(p)}
                      className={`min-h-11 rounded-sm border px-3 py-1.5 font-mono text-xs font-semibold transition-opacity hover:opacity-90 ${
                        p.is_active
                          ? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok-ink)]"
                          : "border-[var(--border-strong)] bg-[var(--surface-subtle)] text-[var(--ink)]"
                      }`}
                    >
                      {p.is_active ? "ACTIVE" : "INACTIVE"}
                    </button>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectProject(p.id)}
                        className="min-h-11 rounded-md border border-[var(--accent)] bg-[var(--accent-soft)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-soft-ink)] hover:opacity-90"
                      >
                        Detail
                      </button>
                      <button
                        type="button"
                        onClick={() => openEdit(p)}
                        className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRotateKey(p)}
                        className="min-h-11 rounded-md border border-[var(--warn-border)] bg-[var(--warn-bg)] px-3.5 py-2 text-xs font-semibold text-[var(--warn-ink)] hover:opacity-90"
                      >
                        Rotate Key
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            {!loading && projects.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-[var(--ink-muted)]">
                  Belum ada project terdaftar. Klik &ldquo;+ Buat Project&rdquo; untuk membuat project pertama.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {showModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="project-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--backdrop)] p-4"
        >
          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="w-full max-w-md space-y-4 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] p-6"
          >
            <h3 id="project-modal-title" className="text-lg font-semibold text-[var(--ink)]">
              {editing ? "Edit Project" : "Buat Project Baru"}
            </h3>
            <div>
              <label htmlFor="project-name" className="mb-1.5 block text-xs font-medium text-[var(--ink-muted)]">
                Nama Project
              </label>
              <input
                id="project-name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
              />
            </div>
            <div>
              <label htmlFor="project-rate-limit" className="mb-1.5 block text-xs font-medium text-[var(--ink-muted)]">
                Rate Limit (req / menit)
              </label>
              <input
                id="project-rate-limit"
                type="number"
                min={1}
                max={10000}
                required
                value={rateLimit}
                onChange={(e) => setRateLimit(Number(e.target.value))}
                className="min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
              />
              <div className="mt-2 flex flex-wrap gap-2">
                {RATE_LIMIT_PRESETS.map((preset) => {
                  const active = Number(rateLimit) === preset.rate_limit_per_min;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setRateLimit(preset.rate_limit_per_min)}
                      aria-pressed={active}
                      className={`min-h-11 rounded-md border px-3 py-1.5 text-xs transition-colors ${
                        active
                          ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent-soft-ink)]"
                          : "border-[var(--border-strong)] bg-[var(--surface)] font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
              {RATE_LIMIT_PRESETS.find((p) => p.rate_limit_per_min === Number(rateLimit)) && (
                <p className="mt-1.5 text-xs text-[var(--ink-muted)]">
                  {RATE_LIMIT_PRESETS.find((p) => p.rate_limit_per_min === Number(rateLimit))?.note}
                </p>
              )}
            </div>
            <div>
              <label htmlFor="project-webhook-url" className="mb-1.5 block text-xs font-medium text-[var(--ink-muted)]">
                Webhook URL (Opsional, wajib https:// publik)
              </label>
              <input
                id="project-webhook-url"
                type="url"
                placeholder="https://app.example.com/webhooks/notify"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
              />
            </div>
            <div className="flex justify-end gap-2 border-t border-[var(--border-subtle)] pt-4">
              <button
                type="button"
                onClick={closeModal}
                className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-2 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)]"
              >
                Batal
              </button>
              <button
                type="submit"
                className="min-h-11 rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]"
              >
                Simpan
              </button>
            </div>
          </form>
        </div>
      )}

      {secretModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="secret-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--backdrop)] p-4"
        >
          <div className="max-h-[90vh] w-full max-w-xl space-y-4 overflow-y-auto rounded-md border border-[var(--warn-border)] bg-[var(--surface)] p-6">
            <h3 id="secret-modal-title" className="text-lg font-semibold text-[var(--ink)]">
              Simpan Kredensial Ini Sekarang (Hanya Ditampilkan 1x)
            </h3>
            {secretModal.api_key && (
              <div>
                <div className="mb-1 flex items-center justify-between text-xs font-medium text-[var(--ink-muted)]">
                  <span>X-API-Key</span>
                  <button
                    type="button"
                    onClick={() => copyText(secretModal.api_key!)}
                    className="min-h-11 px-2 font-semibold text-[var(--accent)] hover:underline"
                  >
                    Salin
                  </button>
                </div>
                <pre className="overflow-x-auto rounded-md bg-[var(--code-bg)] p-3 font-mono text-xs text-[var(--code-ink)]">
                  {secretModal.api_key}
                </pre>
              </div>
            )}
            {secretModal.webhook_secret && (
              <div>
                <div className="mb-1 flex items-center justify-between text-xs font-medium text-[var(--ink-muted)]">
                  <span>Webhook Secret (HMAC-SHA256)</span>
                  <button
                    type="button"
                    onClick={() => copyText(secretModal.webhook_secret!)}
                    className="min-h-11 px-2 font-semibold text-[var(--accent)] hover:underline"
                  >
                    Salin
                  </button>
                </div>
                <pre className="overflow-x-auto rounded-md bg-[var(--code-bg)] p-3 font-mono text-xs text-[var(--code-ink)]">
                  {secretModal.webhook_secret}
                </pre>
              </div>
            )}
            {secretModal.api_key && (
              <div className="space-y-2">
                <div className="text-xs font-medium text-[var(--ink-muted)]">Snippet cURL</div>
                <pre className="overflow-x-auto rounded-md bg-[var(--code-bg)] p-3 font-mono text-xs text-[var(--code-ink)]">
{`curl -X POST ${window.location.origin}/api/v1/notify \\
  -H "Content-Type: application/json" \\
  -H "X-API-Key: ${secretModal.api_key}" \\
  -d '{"channel":"whatsapp","recipient":"6281234567890","message":"Halo!"}'`}
                </pre>
                <div className="text-xs font-medium text-[var(--ink-muted)]">Snippet fetch (JS/TS)</div>
                <pre className="overflow-x-auto rounded-md bg-[var(--code-bg)] p-3 font-mono text-xs text-[var(--code-ink)]">
{`await fetch("${window.location.origin}/api/v1/notify", {
  method: "POST",
  headers: { "Content-Type": "application/json", "X-API-Key": "${secretModal.api_key}" },
  body: JSON.stringify({ channel: "whatsapp", recipient: "6281234567890", message: "Halo!" })
});`}
                </pre>
              </div>
            )}
            <div className="flex justify-end border-t border-[var(--border-subtle)] pt-4">
              <button
                type="button"
                onClick={closeSecretModal}
                className="min-h-11 rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]"
              >
                Saya Sudah Menyimpannya
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
