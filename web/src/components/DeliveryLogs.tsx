import { useEffect, useRef, useState } from "react";
import { adminApi, AdminLogItem, AdminProject } from "../lib/api";

interface DeliveryLogsProps {
  fixedProjectId?: string;
}

export function DeliveryLogs({ fixedProjectId }: DeliveryLogsProps) {
  const [logs, setLogs] = useState<AdminLogItem[]>([]);
  const [projects, setProjects] = useState<AdminProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [projectId, setProjectId] = useState(fixedProjectId ?? "");
  const [channel, setChannel] = useState("");
  const [status, setStatus] = useState("");
  const [recipient, setRecipient] = useState("");
  const [selected, setSelected] = useState<AdminLogItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lastFocusRef = useRef<HTMLElement | null>(null);

  const activeProjectId = fixedProjectId ?? projectId;
  const hasActiveFilter = Boolean(
    (!fixedProjectId && activeProjectId) || channel || status || recipient.trim()
  );

  const loadLogs = async () => {
    setLoading(true);
    try {
      setError(null);
      const res = await adminApi.getLogs({
        page,
        limit: 15,
        project_id: activeProjectId || undefined,
        channel: channel || undefined,
        status: status || undefined,
        recipient: recipient.trim() || undefined
      });
      setLogs(res.data);
      setTotalPages(res.pagination.total_pages);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat delivery logs");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (fixedProjectId) {
      setProjectId(fixedProjectId);
      return;
    }
    adminApi
      .getProjects()
      .then((res) => setProjects(res.data))
      .catch(() => undefined);
  }, [fixedProjectId]);

  useEffect(() => {
    void loadLogs();
  }, [page, activeProjectId, channel, status]);

  const openDetail = (log: AdminLogItem) => {
    lastFocusRef.current = document.activeElement as HTMLElement | null;
    setSelected(log);
  };

  const closeDetail = () => {
    setSelected(null);
    lastFocusRef.current?.focus();
  };

  useEffect(() => {
    if (!selected) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeDetail();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selected]);

  const handleRetry = async (log: AdminLogItem) => {
    try {
      await adminApi.retryLog(log.id);
      closeDetail();
      await loadLogs();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal melakukan retry");
    }
  };

  const handleCancel = async (log: AdminLogItem) => {
    try {
      setError(null);
      await adminApi.cancelLog(log.id);
      if (selected?.id === log.id) closeDetail();
      await loadLogs();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal membatalkan jadwal pengiriman");
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 rounded-md border border-[var(--border-subtle)] bg-[var(--surface)] p-4">
        {!fixedProjectId && (
          <select
            aria-label="Filter berdasarkan project"
            value={projectId}
            onChange={(e) => {
              setPage(1);
              setProjectId(e.target.value);
            }}
            className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
          >
            <option value="">Semua Project</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}

        <select
          aria-label="Filter berdasarkan channel"
          value={channel}
          onChange={(e) => {
            setPage(1);
            setChannel(e.target.value);
          }}
          className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
        >
          <option value="">Semua Channel</option>
          <option value="whatsapp">WhatsApp</option>
          <option value="email">Email</option>
        </select>

        <select
          aria-label="Filter berdasarkan status"
          value={status}
          onChange={(e) => {
            setPage(1);
            setStatus(e.target.value);
          }}
          className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
        >
          <option value="">Semua Status</option>
          <option value="queued">queued</option>
          <option value="scheduled">scheduled</option>
          <option value="processing">processing</option>
          <option value="sent">sent</option>
          <option value="failed">failed</option>
          <option value="cancelled">cancelled</option>
        </select>

        <input
          aria-label="Cari berdasarkan recipient"
          value={recipient}
          onChange={(e) => setRecipient(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void loadLogs()}
          placeholder="Cari recipient..."
          className="min-h-11 flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
        />

        <button
          type="button"
          onClick={() => {
            setPage(1);
            void loadLogs();
          }}
          className="min-h-11 rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]"
        >
          Cari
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
              <th className="px-4 py-3">Waktu</th>
              <th className="px-4 py-3">Project</th>
              <th className="px-4 py-3">Channel</th>
              <th className="px-4 py-3">Recipient</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Webhook</th>
              <th className="px-4 py-3 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {loading && (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-[var(--ink-muted)]">
                  Memuat delivery logs...
                </td>
              </tr>
            )}
            {!loading &&
              logs.map((log) => (
                <tr key={log.id} className="transition-colors hover:bg-[var(--surface-subtle)]">
                  <td className="px-4 py-3 font-mono text-xs text-[var(--ink-muted)]">
                    {new Date(log.created_at).toLocaleString()}
                  </td>
                  <td className="px-4 py-3 font-medium text-[var(--ink)]">{log.project_name}</td>
                  <td className="px-4 py-3 capitalize text-[var(--ink)]">{log.channel}</td>
                  <td className="px-4 py-3 font-mono text-xs text-[var(--ink)]">
                    <div>{log.recipient}</div>
                    {log.template_slug && (
                      <div className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
                        tpl: {log.template_slug}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-sm border px-2 py-0.5 font-mono text-xs font-semibold uppercase ${
                        log.status === "sent"
                          ? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok-ink)]"
                          : log.status === "failed"
                          ? "border-[var(--err-border)] bg-[var(--err-bg)] text-[var(--err-ink)]"
                          : log.status === "scheduled"
                          ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-ink)]"
                          : log.status === "cancelled"
                          ? "border-[var(--border-strong)] bg-[var(--surface-subtle)] text-[var(--ink-muted)]"
                          : "border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-ink)]"
                      }`}
                    >
                      {log.status}
                    </span>
                    {log.scheduled_at && (
                      <div className="mt-1 font-mono text-[11px] text-[var(--ink-muted)]">
                        Jadwal: {new Date(log.scheduled_at).toLocaleString()}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-[var(--ink-muted)]">
                    {log.webhook_status}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openDetail(log)}
                        className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                      >
                        Detail
                      </button>
                      {log.status === "scheduled" && (
                        <button
                          type="button"
                          onClick={() => void handleCancel(log)}
                          className="min-h-11 rounded-md border border-[var(--err-border)] bg-[var(--err-bg)] px-3.5 py-2 text-xs font-semibold text-[var(--err-ink)] hover:opacity-90"
                        >
                          Cancel
                        </button>
                      )}
                      {log.status === "failed" && (
                        <button
                          type="button"
                          onClick={() => void handleRetry(log)}
                          className="min-h-11 rounded-md bg-[var(--retry-bg)] px-3.5 py-2 text-xs font-semibold text-[var(--retry-ink)] hover:bg-[var(--retry-hover)]"
                        >
                          Retry
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            {!loading && logs.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-[var(--ink-muted)]">
                  {hasActiveFilter
                    ? "Tidak ada log yang cocok dengan filter saat ini. Coba ubah atau kosongkan filter."
                    : "Belum ada delivery log. Kirim notifikasi dari Test Playground atau API untuk mulai mencatat log."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-sm text-[var(--ink-muted)]">
        <span className="font-mono text-xs">
          Halaman {page} / {totalPages}
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-2 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)] disabled:opacity-40"
          >
            Prev
          </button>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => p + 1)}
            className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-2 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)] disabled:opacity-40"
          >
            Next
          </button>
        </div>
      </div>

      {selected && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="log-detail-title"
          className="fixed inset-0 z-50 flex justify-end bg-[var(--backdrop)]"
        >
          <div className="h-full w-full max-w-md space-y-4 overflow-y-auto border-l border-[var(--border-strong)] bg-[var(--surface)] p-6">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
              <h3 id="log-detail-title" className="text-lg font-semibold text-[var(--ink)]">
                Detail Delivery Log
              </h3>
              <button
                type="button"
                onClick={closeDetail}
                className="min-h-11 rounded-md px-3 text-sm font-medium text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
              >
                Tutup
              </button>
            </div>
            <div className="space-y-3 text-sm">
              <div>
                <span className="text-xs font-medium uppercase text-[var(--ink-muted)]">Job ID</span>
                <div className="mt-0.5 font-mono text-xs text-[var(--ink)]">{selected.id}</div>
              </div>
              <div>
                <span className="text-xs font-medium uppercase text-[var(--ink-muted)]">Status</span>
                <div className="mt-0.5 text-[var(--ink)]">
                  {selected.status} (attempts: {selected.attempts})
                </div>
              </div>
              <div>
                <span className="text-xs font-medium uppercase text-[var(--ink-muted)]">
                  Webhook Status
                </span>
                <div className="mt-0.5 font-mono text-xs text-[var(--ink)]">
                  {selected.webhook_status}
                </div>
              </div>
              {selected.template_slug && (
                <div>
                  <span className="text-xs font-medium uppercase text-[var(--ink-muted)]">
                    Template Slug
                  </span>
                  <div className="mt-0.5 font-mono text-xs text-[var(--ink)]">
                    {selected.template_slug}
                  </div>
                </div>
              )}
              {selected.scheduled_at && (
                <div>
                  <span className="text-xs font-medium uppercase text-[var(--ink-muted)]">
                    Dijadwalkan Untuk
                  </span>
                  <div className="mt-0.5 font-mono text-xs text-[var(--ink)]">
                    {new Date(selected.scheduled_at).toLocaleString()}
                  </div>
                </div>
              )}
              <div>
                <span className="text-xs font-medium uppercase text-[var(--ink-muted)]">
                  Pesan Preview
                </span>
                <pre className="mt-1 whitespace-pre-wrap rounded-md bg-[var(--code-bg)] p-3 font-mono text-xs text-[var(--code-ink)]">
                  {selected.message_preview}
                </pre>
              </div>
              {selected.error_message && (
                <div>
                  <span className="text-xs font-medium uppercase text-[var(--err-ink)]">
                    Error Message
                  </span>
                  <pre className="mt-1 whitespace-pre-wrap rounded-md border border-[var(--err-border)] bg-[var(--err-bg)] p-3 font-mono text-xs text-[var(--err-ink)]">
                    {selected.error_message}
                  </pre>
                </div>
              )}
            </div>
            {selected.status === "scheduled" && (
              <button
                type="button"
                onClick={() => void handleCancel(selected)}
                className="min-h-11 w-full rounded-md border border-[var(--err-border)] bg-[var(--err-bg)] py-2 text-sm font-semibold text-[var(--err-ink)] hover:opacity-90"
              >
                Cancel Pengiriman Terjadwal
              </button>
            )}
            {selected.status === "failed" && (
              <button
                type="button"
                onClick={() => void handleRetry(selected)}
                className="min-h-11 w-full rounded-md bg-[var(--retry-bg)] py-2 text-sm font-semibold text-[var(--retry-ink)] hover:bg-[var(--retry-hover)]"
              >
                Retry Job Ini
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
