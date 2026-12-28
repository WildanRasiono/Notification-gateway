import { FormEvent, useEffect, useState } from "react";
import { adminApi, ProjectDetail } from "../lib/api";
import { SMTP_PRESETS, SmtpPreset } from "../data/presets";

interface SmtpConfigFormProps {
  project: ProjectDetail;
  onSaved: () => Promise<void> | void;
}

export function SmtpConfigForm({ project, onSaved }: SmtpConfigFormProps) {
  const [host, setHost] = useState(project.smtp_host ?? "");
  const [port, setPort] = useState(project.smtp_port ? String(project.smtp_port) : "587");
  const [secure, setSecure] = useState(project.smtp_secure);
  const [user, setUser] = useState(project.smtp_user ?? "");
  const [pass, setPass] = useState("");
  const [fromName, setFromName] = useState(project.smtp_from_name ?? "");
  const [fromEmail, setFromEmail] = useState(project.smtp_from_email ?? "");

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [selectedPreset, setSelectedPreset] = useState<SmtpPreset | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setHost(project.smtp_host ?? "");
    setPort(project.smtp_port ? String(project.smtp_port) : "587");
    setSecure(project.smtp_secure);
    setUser(project.smtp_user ?? "");
    setPass("");
    setFromName(project.smtp_from_name ?? "");
    setFromEmail(project.smtp_from_email ?? "");
    setSelectedPreset(null);
  }, [project]);

  const busy = saving || testing || resetting;

  const parsePort = (): number | null => {
    const trimmed = port.trim();
    if (!trimmed) return null;
    const num = Number(trimmed);
    if (!Number.isInteger(num) || num < 1 || num > 65535) {
      throw new Error("Port SMTP harus berupa angka antara 1 sampai 65535.");
    }
    return num;
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const normalizedHost = host.trim();
    if (!normalizedHost) {
      setError("SMTP Host wajib diisi untuk menyimpan konfigurasi SMTP custom.");
      return;
    }

    let parsedPort: number | null = null;
    try {
      parsedPort = parsePort();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Port SMTP tidak valid.");
      return;
    }

    setSaving(true);
    try {
      await adminApi.updateProject(project.id, {
        smtp_host: normalizedHost,
        smtp_port: parsedPort,
        smtp_secure: secure,
        smtp_user: user.trim() || null,
        ...(pass !== "" ? { smtp_pass: pass } : {}),
        smtp_from_name: fromName.trim() || null,
        smtp_from_email: fromEmail.trim() || null
      });
      setPass("");
      setNotice("Konfigurasi SMTP project berhasil disimpan.");
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan konfigurasi SMTP.");
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setError(null);
    setNotice(null);

    const normalizedHost = host.trim();
    if (!normalizedHost && !project.has_custom_smtp) {
      setError("Isi SMTP Host terlebih dahulu sebelum menguji koneksi.");
      return;
    }

    let parsedPort: number | undefined;
    try {
      parsedPort = parsePort() ?? undefined;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Port SMTP tidak valid.");
      return;
    }

    setTesting(true);
    try {
      const res = await adminApi.testSmtp(project.id, {
        ...(normalizedHost ? { smtp_host: normalizedHost } : {}),
        ...(parsedPort !== undefined ? { smtp_port: parsedPort } : {}),
        smtp_secure: secure,
        smtp_user: user.trim(),
        ...(pass !== "" ? { smtp_pass: pass } : {})
      });
      setNotice(res.message || "Koneksi SMTP berhasil diverifikasi.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memverifikasi koneksi SMTP.");
    } finally {
      setTesting(false);
    }
  };

  const handleReset = async () => {
    if (
      !window.confirm(
        "Reset konfigurasi SMTP ke global .env? Pengaturan SMTP khusus project ini akan dihapus."
      )
    ) {
      return;
    }

    setError(null);
    setNotice(null);
    setResetting(true);
    try {
      await adminApi.updateProject(project.id, { smtp_host: null });
      setHost("");
      setPort("587");
      setSecure(false);
      setUser("");
      setPass("");
      setFromName("");
      setFromEmail("");
      setSelectedPreset(null);
      setNotice("Konfigurasi SMTP dikembalikan ke global .env.");
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mereset konfigurasi SMTP.");
    } finally {
      setResetting(false);
    }
  };

  return (
    <section
      aria-labelledby="smtp-config-heading"
      className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface)] p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
        <div>
          <h2 id="smtp-config-heading" className="text-base font-semibold text-[var(--ink)]">
            Konfigurasi SMTP Email
          </h2>
          <p className="mt-1 text-sm text-[var(--ink-muted)]">
            Opsional. Jika kosong, pengiriman email memakai konfigurasi global dari file{" "}
            <code className="font-mono text-xs">.env</code>.
          </p>
        </div>
        <span
          className={`rounded-sm border px-2 py-1 font-mono text-xs font-medium ${
            project.has_custom_smtp
              ? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok-ink)]"
              : "border-[var(--border-subtle)] bg-[var(--surface-subtle)] text-[var(--ink-muted)]"
          }`}
        >
          {project.has_custom_smtp ? "CUSTOM SMTP AKTIF" : "GLOBAL .ENV"}
        </span>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-4 rounded-md border border-[var(--err-border)] bg-[var(--err-bg)] px-4 py-3 text-sm text-[var(--err-ink)]"
        >
          {error}
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="mt-4 rounded-md border border-[var(--ok-border)] bg-[var(--ok-bg)] px-4 py-3 text-sm text-[var(--ok-ink)]"
        >
          {notice}
        </div>
      )}

      <form onSubmit={handleSave} className="mt-5 space-y-4">
        <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-3.5">
          <div className="text-xs font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
            Preset SMTP
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {SMTP_PRESETS.map((preset) => {
              const active =
                selectedPreset?.id === preset.id ||
                (host.trim() === preset.host &&
                  Number(port) === preset.port &&
                  secure === preset.secure);
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    setHost(preset.host);
                    setPort(String(preset.port));
                    setSecure(preset.secure);
                    setSelectedPreset(preset);
                  }}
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
          {selectedPreset && (
            <p className="mt-2.5 text-xs text-[var(--ink-muted)]">
              <span className="font-semibold text-[var(--ink)]">{selectedPreset.label}:</span>{" "}
              {selectedPreset.note}
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label
              htmlFor="smtp-host"
              className="mb-1.5 block text-sm font-medium text-[var(--ink)]"
            >
              SMTP Host
            </label>
            <input
              id="smtp-host"
              type="text"
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder="smtp.example.com"
              className="min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 font-mono text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
            />
          </div>

          <div>
            <label
              htmlFor="smtp-port"
              className="mb-1.5 block text-sm font-medium text-[var(--ink)]"
            >
              SMTP Port
            </label>
            <input
              id="smtp-port"
              type="number"
              min={1}
              max={65535}
              value={port}
              onChange={(e) => setPort(e.target.value)}
              placeholder="587"
              className="min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 font-mono text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
            />
          </div>

          <div>
            <label
              htmlFor="smtp-user"
              className="mb-1.5 block text-sm font-medium text-[var(--ink)]"
            >
              SMTP User
            </label>
            <input
              id="smtp-user"
              type="text"
              value={user}
              onChange={(e) => setUser(e.target.value)}
              placeholder="mailer@example.com"
              autoComplete="username"
              className="min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 font-mono text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
            />
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label htmlFor="smtp-pass" className="block text-sm font-medium text-[var(--ink)]">
                SMTP Password
              </label>
              {project.has_smtp_pass && (
                <span className="rounded-sm border border-[var(--ok-border)] bg-[var(--ok-bg)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--ok-ink)]">
                  Tersimpan
                </span>
              )}
            </div>
            <input
              id="smtp-pass"
              type="password"
              value={pass}
              onChange={(e) => setPass(e.target.value)}
              placeholder={
                project.has_smtp_pass
                  ? "Kosongkan untuk mempertahankan password tersimpan"
                  : "Masukkan password SMTP"
              }
              autoComplete="new-password"
              className="min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
            />
          </div>

          <div>
            <label
              htmlFor="smtp-from-name"
              className="mb-1.5 block text-sm font-medium text-[var(--ink)]"
            >
              From Name
            </label>
            <input
              id="smtp-from-name"
              type="text"
              value={fromName}
              onChange={(e) => setFromName(e.target.value)}
              placeholder="Notification Service"
              className="min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
            />
          </div>

          <div>
            <label
              htmlFor="smtp-from-email"
              className="mb-1.5 block text-sm font-medium text-[var(--ink)]"
            >
              From Email
            </label>
            <input
              id="smtp-from-email"
              type="email"
              value={fromEmail}
              onChange={(e) => setFromEmail(e.target.value)}
              placeholder="noreply@example.com"
              className="min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 font-mono text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
            />
          </div>
        </div>

        <div className="pt-1">
          <label
            htmlFor="smtp-secure"
            className="inline-flex min-h-11 items-center gap-2.5 text-sm font-medium text-[var(--ink)]"
          >
            <input
              id="smtp-secure"
              type="checkbox"
              checked={secure}
              onChange={(e) => setSecure(e.target.checked)}
              className="h-4 w-4 rounded-sm border border-[var(--border-strong)] accent-[var(--accent)]"
            />
            <span>Gunakan koneksi TLS/SSL langsung (umumnya port 465)</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-4">
          <button
            type="button"
            disabled={busy || !project.has_custom_smtp}
            onClick={() => void handleReset()}
            className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-2 text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-50"
          >
            {resetting ? "Mereset..." : "Reset ke Global .env"}
          </button>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleTest()}
              className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-2 text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-50"
            >
              {testing ? "Menguji..." : "Test SMTP"}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="min-h-11 rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {saving ? "Menyimpan..." : "Simpan SMTP"}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
