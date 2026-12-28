import { FormEvent, useEffect, useMemo, useState } from "react";
import { adminApi, MessageTemplate } from "../lib/api";

interface TemplateEditorModalProps {
  projectId: string;
  template: MessageTemplate | null;
  initialPreset?: Partial<MessageTemplate> | null;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}

const PLACEHOLDER_REGEX = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;

function extractPlaceholders(sources: string[]): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const src of sources) {
    if (!src) continue;
    const regex = new RegExp(PLACEHOLDER_REGEX.source, "g");
    let match: RegExpExecArray | null;
    while ((match = regex.exec(src)) !== null) {
      const key = match[1];
      if (!seen.has(key)) {
        seen.add(key);
        ordered.push(key);
      }
    }
  }
  return ordered;
}

function renderTemplateText(source: string, vars: Record<string, string>): string {
  return source.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_full, key: string) => {
    const val = vars[key];
    return val !== undefined && val !== "" ? val : `[${key}]`;
  });
}

export function TemplateEditorModal({
  projectId,
  template,
  initialPreset,
  onClose,
  onSaved
}: TemplateEditorModalProps) {
  const isEdit = template !== null;

  const [slug, setSlug] = useState(template?.slug ?? initialPreset?.slug ?? "");
  const [name, setName] = useState(template?.name ?? initialPreset?.name ?? "");
  const [channel, setChannel] = useState<"whatsapp" | "email">(
    template?.channel ?? initialPreset?.channel ?? "whatsapp"
  );
  const [subjectTemplate, setSubjectTemplate] = useState(
    template?.subject_template ?? initialPreset?.subject_template ?? ""
  );
  const [bodyTemplate, setBodyTemplate] = useState(
    template?.body_template ?? initialPreset?.body_template ?? ""
  );
  const [htmlTemplate, setHtmlTemplate] = useState(
    template?.html_template ?? initialPreset?.html_template ?? ""
  );
  const [sampleVars, setSampleVars] = useState<Record<string, string>>({});

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const detectedVars = useMemo(() => {
    const sources =
      channel === "email"
        ? [subjectTemplate, bodyTemplate, htmlTemplate]
        : [bodyTemplate];
    return extractPlaceholders(sources);
  }, [channel, subjectTemplate, bodyTemplate, htmlTemplate]);

  const previewSubject = useMemo(
    () => renderTemplateText(subjectTemplate, sampleVars),
    [subjectTemplate, sampleVars]
  );

  const previewBody = useMemo(
    () => renderTemplateText(bodyTemplate, sampleVars),
    [bodyTemplate, sampleVars]
  );

  const previewHtml = useMemo(
    () => renderTemplateText(htmlTemplate, sampleVars),
    [htmlTemplate, sampleVars]
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!name.trim()) {
      setError("Nama template wajib diisi.");
      return;
    }
    if (!isEdit && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug.trim())) {
      setError("Slug harus berupa kebab-case (huruf kecil, angka, dan tanda hubung).");
      return;
    }
    if (channel === "email" && !subjectTemplate.trim()) {
      setError("Subject template wajib diisi untuk channel email.");
      return;
    }
    if (!bodyTemplate.trim()) {
      setError("Body template wajib diisi.");
      return;
    }

    setSaving(true);
    try {
      if (isEdit && template) {
        await adminApi.updateTemplate(template.id, {
          name: name.trim(),
          subject_template: channel === "email" ? subjectTemplate.trim() : null,
          body_template: bodyTemplate,
          html_template: channel === "email" ? htmlTemplate.trim() || null : null
        });
      } else {
        await adminApi.createTemplate(projectId, {
          slug: slug.trim(),
          name: name.trim(),
          channel,
          subject_template: channel === "email" ? subjectTemplate.trim() : null,
          body_template: bodyTemplate,
          html_template: channel === "email" ? htmlTemplate.trim() || null : null
        });
      }
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan template.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="template-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--backdrop)] p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--surface)]">
        <div className="flex items-center justify-between gap-4 border-b border-[var(--border-subtle)] px-5 py-4">
          <div>
            <h2 id="template-modal-title" className="text-base font-semibold text-[var(--ink)]">
              {isEdit ? `Edit Template: ${template?.slug}` : "Buat Template Pesan"}
            </h2>
            <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
              Gunakan format <code className="font-mono">{"{{nama_variabel}}"}</code> untuk
              placeholder dinamis. Tekan Esc untuk menutup.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)]"
          >
            Tutup
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5">
          {error && (
            <div
              role="alert"
              className="mb-4 rounded-md border border-[var(--err-border)] bg-[var(--err-bg)] px-4 py-3 text-sm text-[var(--err-ink)]"
            >
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Left Column: Template Fields */}
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="tpl-slug"
                    className="mb-1.5 block text-sm font-medium text-[var(--ink)]"
                  >
                    Slug
                  </label>
                  <input
                    id="tpl-slug"
                    type="text"
                    value={slug}
                    disabled={isEdit}
                    onChange={(e) => setSlug(e.target.value)}
                    placeholder="otp-login"
                    className="min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 font-mono text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)] disabled:bg-[var(--surface-subtle)] disabled:text-[var(--ink-muted)]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="tpl-channel"
                    className="mb-1.5 block text-sm font-medium text-[var(--ink)]"
                  >
                    Channel
                  </label>
                  <select
                    id="tpl-channel"
                    value={channel}
                    disabled={isEdit}
                    onChange={(e) => setChannel(e.target.value as "whatsapp" | "email")}
                    className="min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)] disabled:bg-[var(--surface-subtle)] disabled:text-[var(--ink-muted)]"
                  >
                    <option value="whatsapp">WhatsApp</option>
                    <option value="email">Email</option>
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="tpl-name"
                  className="mb-1.5 block text-sm font-medium text-[var(--ink)]"
                >
                  Nama Template
                </label>
                <input
                  id="tpl-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Kode OTP Login"
                  className="min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                />
              </div>

              {channel === "email" && (
                <div>
                  <label
                    htmlFor="tpl-subject"
                    className="mb-1.5 block text-sm font-medium text-[var(--ink)]"
                  >
                    Subject Template
                  </label>
                  <input
                    id="tpl-subject"
                    type="text"
                    value={subjectTemplate}
                    onChange={(e) => setSubjectTemplate(e.target.value)}
                    placeholder="Kode verifikasi untuk {{app_name}}"
                    className="min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="tpl-body"
                  className="mb-1.5 block text-sm font-medium text-[var(--ink)]"
                >
                  Body Template
                </label>
                <textarea
                  id="tpl-body"
                  rows={5}
                  value={bodyTemplate}
                  onChange={(e) => setBodyTemplate(e.target.value)}
                  placeholder="Halo {{name}}, kode OTP Anda adalah {{otp}}. Berlaku {{minutes}} menit."
                  className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 font-mono text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                />
              </div>

              {channel === "email" && (
                <div>
                  <label
                    htmlFor="tpl-html"
                    className="mb-1.5 block text-sm font-medium text-[var(--ink)]"
                  >
                    HTML Template (Opsional)
                  </label>
                  <textarea
                    id="tpl-html"
                    rows={5}
                    value={htmlTemplate}
                    onChange={(e) => setHtmlTemplate(e.target.value)}
                    placeholder="<p>Halo {{name}}, kode OTP Anda: <strong>{{otp}}</strong></p>"
                    className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 font-mono text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                  />
                </div>
              )}
            </div>

            {/* Right Column (Desktop) / Bottom (Mobile): Sample Variables & Live Preview */}
            <div className="space-y-4 border-t border-[var(--border-subtle)] pt-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6">
              <div>
                <h3 className="text-sm font-semibold text-[var(--ink)]">Variabel Terdeteksi</h3>
                {detectedVars.length === 0 ? (
                  <p className="mt-1.5 text-xs text-[var(--ink-muted)]">
                    Belum ada placeholder <code className="font-mono">{"{{var}}"}</code> terdeteksi.
                  </p>
                ) : (
                  <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {detectedVars.map((varName) => (
                      <div key={varName}>
                        <label
                          htmlFor={`sample-var-${varName}`}
                          className="mb-1 block font-mono text-xs text-[var(--ink-muted)]"
                        >
                          {`{{${varName}}}`}
                        </label>
                        <input
                          id={`sample-var-${varName}`}
                          type="text"
                          value={sampleVars[varName] ?? ""}
                          onChange={(e) =>
                            setSampleVars((prev) => ({ ...prev, [varName]: e.target.value }))
                          }
                          placeholder={`Sampel ${varName}`}
                          className="min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="border-t border-[var(--border-subtle)] pt-4">
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-[var(--ink)]">Live Preview</h3>
                  <span className="rounded-sm border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-2 py-0.5 font-mono text-[11px] uppercase text-[var(--ink-muted)]">
                    {channel}
                  </span>
                </div>

                {channel === "email" && (
                  <div className="mb-3 rounded-sm border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-3 py-2">
                    <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--ink-muted)]">
                      Subject
                    </div>
                    <div className="mt-0.5 text-sm font-medium text-[var(--ink)]">
                      {previewSubject || "(Kosong)"}
                    </div>
                  </div>
                )}

                <div className="rounded-sm border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-3">
                  <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--ink-muted)]">
                    Body Text
                  </div>
                  <pre className="mt-1 whitespace-pre-wrap break-words font-sans text-sm text-[var(--ink)]">
                    {previewBody || "(Belum ada isi pesan)"}
                  </pre>
                </div>

                {channel === "email" && htmlTemplate.trim() !== "" && (
                  <div className="mt-3">
                    <div className="mb-1 text-[11px] font-medium uppercase tracking-wider text-[var(--ink-muted)]">
                      HTML Preview
                    </div>
                    <iframe
                      title="Preview HTML Email"
                      sandbox=""
                      srcDoc={previewHtml}
                      className="h-48 w-full rounded-sm border border-[var(--border-subtle)] bg-white"
                    />
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-end gap-3 border-t border-[var(--border-subtle)] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-2 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)]"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-11 rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {saving ? "Menyimpan..." : isEdit ? "Simpan Perubahan" : "Buat Template"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
