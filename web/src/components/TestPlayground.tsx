import { FormEvent, useEffect, useMemo, useState } from "react";
import { adminApi, AdminProject, MessageTemplate } from "../lib/api";

type MessageMode = "manual" | "template";

function extractTemplateVariables(template: MessageTemplate | undefined): string[] {
  if (!template) return [];
  const sources = [
    template.subject_template ?? "",
    template.body_template,
    template.html_template ?? ""
  ];
  const found = new Set<string>();
  const regex = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;
  for (const src of sources) {
    let match: RegExpExecArray | null;
    while ((match = regex.exec(src)) !== null) {
      found.add(match[1]);
    }
  }
  return Array.from(found);
}

export function TestPlayground() {
  const [projects, setProjects] = useState<AdminProject[]>([]);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [projectId, setProjectId] = useState("");
  const [channel, setChannel] = useState<"whatsapp" | "email">("whatsapp");
  const [recipient, setRecipient] = useState("");

  const [mode, setMode] = useState<MessageMode>("manual");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");

  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [templatesError, setTemplatesError] = useState<string | null>(null);
  const [selectedSlug, setSelectedSlug] = useState("");
  const [variables, setVariables] = useState<Record<string, string>>({});

  const [attachmentUrl, setAttachmentUrl] = useState("");
  const [attachmentFilename, setAttachmentFilename] = useState("");
  const [attachmentMimetype, setAttachmentMimetype] = useState("");
  const [scheduleAt, setScheduleAt] = useState("");

  const [result, setResult] = useState<{
    job_id: string;
    status: string;
    channel: string;
    scheduled_at?: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setLoadingProjects(true);
    setProjectsError(null);
    adminApi
      .getProjects()
      .then((res) => {
        const active = res.data.filter((p) => p.is_active);
        setProjects(active);
        if (active.length > 0) setProjectId(active[0].id);
      })
      .catch((err) => {
        setProjectsError(err instanceof Error ? err.message : "Gagal memuat daftar project");
      })
      .finally(() => {
        setLoadingProjects(false);
      });
  }, []);

  useEffect(() => {
    if (!projectId || mode !== "template") return;
    let cancelled = false;
    setTemplatesLoading(true);
    setTemplatesError(null);
    adminApi
      .getTemplates(projectId, channel)
      .then((res) => {
        if (cancelled) return;
        setTemplates(res.data);
        if (res.data.length > 0) {
          setSelectedSlug((prev) =>
            res.data.some((t) => t.slug === prev) ? prev : res.data[0].slug
          );
        } else {
          setSelectedSlug("");
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setTemplatesError(err instanceof Error ? err.message : "Gagal memuat daftar template");
        setTemplates([]);
        setSelectedSlug("");
      })
      .finally(() => {
        if (!cancelled) setTemplatesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, channel, mode]);

  const selectedTemplate = useMemo(
    () => templates.find((t) => t.slug === selectedSlug),
    [templates, selectedSlug]
  );

  const templateVars = useMemo(
    () => extractTemplateVariables(selectedTemplate),
    [selectedTemplate]
  );

  const hasAttachment = attachmentUrl.trim().length > 0;
  const scheduleIso = useMemo(() => {
    if (!scheduleAt) return undefined;
    const d = new Date(scheduleAt);
    return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
  }, [scheduleAt]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setResult(null);

    try {
      const varPayload: Record<string, string> = {};
      for (const key of templateVars) {
        varPayload[key] = variables[key] ?? "";
      }

      const res = await adminApi.testSend({
        project_id: projectId,
        channel,
        recipient: recipient.trim(),
        ...(mode === "template"
          ? {
              template_slug: selectedSlug,
              ...(templateVars.length > 0 ? { variables: varPayload } : {})
            }
          : {
              ...(channel === "email" ? { subject } : {}),
              message
            }),
        ...(hasAttachment
          ? {
              attachment: {
                url: attachmentUrl.trim(),
                filename: attachmentFilename.trim() || "attachment",
                mimetype: attachmentMimetype.trim() || "application/octet-stream"
              }
            }
          : {}),
        ...(scheduleIso ? { schedule_at: scheduleIso } : {})
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengirim notifikasi uji");
    } finally {
      setSubmitting(false);
    }
  };

  const previewPayload = useMemo(() => {
    const varPreview: Record<string, string> = {};
    for (const key of templateVars) {
      varPreview[key] = variables[key] || `<${key}>`;
    }

    return {
      project_id: projectId || "<pilih-project>",
      channel,
      recipient:
        recipient.trim() ||
        (channel === "whatsapp" ? "081234567890" : "user@example.com"),
      ...(mode === "template"
        ? {
            template_slug: selectedSlug || "<pilih-template>",
            ...(templateVars.length > 0 ? { variables: varPreview } : {})
          }
        : {
            ...(channel === "email"
              ? { subject: subject || "[Test] Notification Gateway" }
              : {}),
            message: message || "..."
          }),
      ...(hasAttachment
        ? {
            attachment: {
              url: attachmentUrl.trim(),
              filename: attachmentFilename.trim() || "attachment",
              mimetype: attachmentMimetype.trim() || "application/octet-stream"
            }
          }
        : {}),
      ...(scheduleIso ? { schedule_at: scheduleIso } : {})
    };
  }, [
    projectId,
    channel,
    recipient,
    mode,
    selectedSlug,
    templateVars,
    variables,
    subject,
    message,
    hasAttachment,
    attachmentUrl,
    attachmentFilename,
    attachmentMimetype,
    scheduleIso
  ]);

  const canSubmit =
    Boolean(projectId) &&
    !submitting &&
    (mode === "manual" || Boolean(selectedSlug));

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Left: Dispatch Form */}
      <section className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface)] p-6 lg:col-span-7">
        {loadingProjects && (
          <p role="status" className="mb-4 text-sm text-[var(--ink-muted)]">
            Memuat daftar project aktif...
          </p>
        )}

        {projectsError && (
          <div
            role="alert"
            className="mb-4 rounded-md border border-[var(--err-border)] bg-[var(--err-bg)] p-3.5 text-sm text-[var(--err-ink)]"
          >
            {projectsError}
          </div>
        )}

        {!loadingProjects && !projectsError && projects.length === 0 && (
          <div className="mb-4 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-3.5 text-sm text-[var(--ink-muted)]">
            Belum ada project aktif. Buat atau aktifkan project di menu Projects &amp; API Keys terlebih dahulu.
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
          <div>
            <label
              htmlFor="playground-project"
              className="mb-1.5 block text-xs font-medium text-[var(--ink-muted)]"
            >
              Project
            </label>
            <select
              id="playground-project"
              required
              disabled={loadingProjects || projects.length === 0}
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)] disabled:opacity-50"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <fieldset>
              <legend className="mb-1.5 block text-xs font-medium text-[var(--ink-muted)]">
                Channel
              </legend>
              <div className="flex gap-2">
                {(["whatsapp", "email"] as const).map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    aria-pressed={channel === ch}
                    onClick={() => setChannel(ch)}
                    className={`min-h-11 flex-1 rounded-md border px-3 py-2 text-sm font-medium capitalize transition-colors ${
                      channel === ch
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-ink)]"
                        : "border-[var(--border-strong)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                    }`}
                  >
                    {ch}
                  </button>
                ))}
              </div>
            </fieldset>

            <fieldset>
              <legend className="mb-1.5 block text-xs font-medium text-[var(--ink-muted)]">
                Mode Pesan
              </legend>
              <div className="flex gap-2">
                {(
                  [
                    { id: "manual", label: "Pesan Manual" },
                    { id: "template", label: "Gunakan Template" }
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={mode === item.id}
                    onClick={() => setMode(item.id)}
                    className={`min-h-11 flex-1 rounded-md border px-3 py-2 text-xs font-medium transition-colors sm:text-sm ${
                      mode === item.id
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-ink)]"
                        : "border-[var(--border-strong)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </fieldset>
          </div>

          <div>
            <label
              htmlFor="playground-recipient"
              className="mb-1.5 block text-xs font-medium text-[var(--ink-muted)]"
            >
              {channel === "whatsapp" ? "Recipient WhatsApp" : "Alamat Email"}
            </label>
            <input
              id="playground-recipient"
              required
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
              placeholder={
                channel === "whatsapp"
                  ? "081234567890 atau 120363000000@g.us"
                  : "user@example.com"
              }
              className="min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
            />
            {channel === "whatsapp" && (
              <p className="mt-1 text-xs text-[var(--ink-muted)]">
                Mendukung nomor personal (08... / 628...) maupun Group ID WhatsApp (@g.us).
              </p>
            )}
          </div>

          {mode === "manual" ? (
            <>
              {channel === "email" && (
                <div>
                  <label
                    htmlFor="playground-subject"
                    className="mb-1.5 block text-xs font-medium text-[var(--ink-muted)]"
                  >
                    Subject
                  </label>
                  <input
                    id="playground-subject"
                    required
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="[Test] Notification Gateway"
                    className="min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="playground-message"
                  className="mb-1.5 block text-xs font-medium text-[var(--ink-muted)]"
                >
                  Pesan
                </label>
                <textarea
                  id="playground-message"
                  required
                  rows={4}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
                />
              </div>
            </>
          ) : (
            <div className="space-y-4 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-4">
              <div>
                <label
                  htmlFor="playground-template"
                  className="mb-1.5 block text-xs font-medium text-[var(--ink-muted)]"
                >
                  Pilih Template ({channel})
                </label>
                {templatesLoading ? (
                  <p role="status" className="text-sm text-[var(--ink-muted)]">
                    Memuat template {channel}...
                  </p>
                ) : templatesError ? (
                  <div
                    role="alert"
                    className="rounded-md border border-[var(--err-border)] bg-[var(--err-bg)] p-3 text-xs text-[var(--err-ink)]"
                  >
                    {templatesError}
                  </div>
                ) : templates.length === 0 ? (
                  <p className="text-xs text-[var(--ink-muted)]">
                    Belum ada template {channel} untuk project ini. Tambahkan template di halaman
                    detail project.
                  </p>
                ) : (
                  <select
                    id="playground-template"
                    required
                    value={selectedSlug}
                    onChange={(e) => setSelectedSlug(e.target.value)}
                    className="min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
                  >
                    {templates.map((tpl) => (
                      <option key={tpl.id} value={tpl.slug}>
                        {tpl.name} ({tpl.slug})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {selectedTemplate && (
                <div className="space-y-3">
                  <div className="rounded-sm border border-[var(--border-subtle)] bg-[var(--surface)] p-3">
                    <div className="font-mono text-[11px] uppercase tracking-wide text-[var(--ink-muted)]">
                      Body Template
                    </div>
                    <pre className="mt-1 whitespace-pre-wrap font-mono text-xs text-[var(--ink)]">
                      {selectedTemplate.body_template}
                    </pre>
                  </div>

                  {templateVars.length > 0 ? (
                    <div className="space-y-3">
                      <div className="text-xs font-semibold text-[var(--ink)]">
                        Variabel Template
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        {templateVars.map((varName) => (
                          <div key={varName}>
                            <label
                              htmlFor={`tpl-var-${varName}`}
                              className="mb-1 block font-mono text-xs text-[var(--ink-muted)]"
                            >
                              {`{{${varName}}}`}
                            </label>
                            <input
                              id={`tpl-var-${varName}`}
                              required
                              value={variables[varName] ?? ""}
                              onChange={(e) =>
                                setVariables((prev) => ({
                                  ...prev,
                                  [varName]: e.target.value
                                }))
                              }
                              placeholder={`Nilai ${varName}`}
                              className="min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-[var(--ink-muted)]">
                      Template ini tidak memerlukan variabel tambahan.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Optional Attachment */}
          <fieldset className="space-y-3 rounded-md border border-[var(--border-subtle)] p-4">
            <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
              Attachment URL (Opsional)
            </legend>
            <div>
              <label
                htmlFor="playground-attachment-url"
                className="mb-1 block text-xs font-medium text-[var(--ink-muted)]"
              >
                URL File (https://)
              </label>
              <input
                id="playground-attachment-url"
                type="url"
                value={attachmentUrl}
                onChange={(e) => setAttachmentUrl(e.target.value)}
                placeholder="https://example.com/invoice.pdf"
                className="min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
              />
            </div>
            {hasAttachment && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="playground-attachment-filename"
                    className="mb-1 block text-xs font-medium text-[var(--ink-muted)]"
                  >
                    Nama File
                  </label>
                  <input
                    id="playground-attachment-filename"
                    required
                    value={attachmentFilename}
                    onChange={(e) => setAttachmentFilename(e.target.value)}
                    placeholder="invoice.pdf"
                    className="min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="playground-attachment-mimetype"
                    className="mb-1 block text-xs font-medium text-[var(--ink-muted)]"
                  >
                    MIME Type
                  </label>
                  <input
                    id="playground-attachment-mimetype"
                    required
                    value={attachmentMimetype}
                    onChange={(e) => setAttachmentMimetype(e.target.value)}
                    placeholder="application/pdf"
                    className="min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
                  />
                </div>
              </div>
            )}
          </fieldset>

          {/* Optional Schedule */}
          <div>
            <label
              htmlFor="playground-schedule"
              className="mb-1.5 block text-xs font-medium text-[var(--ink-muted)]"
            >
              Jadwalkan Pengiriman (Opsional, schedule_at)
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                id="playground-schedule"
                type="datetime-local"
                value={scheduleAt}
                onChange={(e) => setScheduleAt(e.target.value)}
                className="min-h-11 flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
              />
              {scheduleAt && (
                <button
                  type="button"
                  onClick={() => setScheduleAt("")}
                  className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                >
                  Hapus Jadwal
                </button>
              )}
            </div>
          </div>

          <button
            type="submit"
            disabled={!canSubmit}
            className="min-h-11 rounded-md bg-[var(--accent)] px-5 py-2 text-sm font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {submitting ? "Mengirim..." : scheduleIso ? "Jadwalkan Test Notifikasi" : "Kirim Test Notifikasi"}
          </button>
        </form>
      </section>

      {/* Right: Live Dispatch Preview & Response */}
      <aside className="space-y-4 lg:col-span-5">
        <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface)] p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
            <h2 className="font-mono text-xs font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
              Live Dispatch Preview
            </h2>
            <span className="rounded-sm border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-2 py-0.5 font-mono text-[11px] uppercase text-[var(--ink)]">
              {channel}
            </span>
          </div>

          <dl className="grid grid-cols-1 gap-2.5 text-xs">
            <div className="flex items-center justify-between gap-2 rounded-sm border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-3 py-2">
              <dt className="font-medium text-[var(--ink-muted)]">Mode</dt>
              <dd className="font-mono font-semibold text-[var(--ink)]">
                {mode === "template" ? `Template (${selectedSlug || "-"})` : "Pesan Manual"}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2 rounded-sm border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-3 py-2">
              <dt className="font-medium text-[var(--ink-muted)]">Attachment</dt>
              <dd className="truncate font-mono text-[var(--ink)]">
                {hasAttachment
                  ? `${attachmentFilename.trim() || "attachment"} (${attachmentMimetype.trim() || "auto"})`
                  : "Tidak ada"}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2 rounded-sm border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-3 py-2">
              <dt className="font-medium text-[var(--ink-muted)]">Jadwal</dt>
              <dd className="font-mono text-[var(--ink)]">
                {scheduleIso ? new Date(scheduleIso).toLocaleString() : "Kirim Segera"}
              </dd>
            </div>
          </dl>

          <div>
            <div className="mb-1.5 font-mono text-[11px] font-medium uppercase tracking-wide text-[var(--ink-muted)]">
              JSON Payload
            </div>
            <pre className="overflow-x-auto rounded-md bg-[var(--code-bg)] p-4 font-mono text-xs text-[var(--code-ink)]">
              {JSON.stringify(previewPayload, null, 2)}
            </pre>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-md border border-[var(--err-border)] bg-[var(--err-bg)] p-4 text-sm text-[var(--err-ink)]"
          >
            <div className="font-semibold">Pengiriman gagal</div>
            <div className="mt-1">{error}</div>
          </div>
        )}

        {result && (
          <div
            role="status"
            className="rounded-md border border-[var(--ok-border)] bg-[var(--ok-bg)] p-4 text-sm text-[var(--ok-ink)]"
          >
            <div className="font-semibold">
              Status: {result.status} ({result.channel})
            </div>
            <div className="mt-1 font-mono text-xs">job_id: {result.job_id}</div>
            {result.scheduled_at && (
              <div className="mt-1 font-mono text-xs">
                scheduled_at: {new Date(result.scheduled_at).toLocaleString()}
              </div>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
