import { useCallback, useEffect, useState } from "react";
import { adminApi, AdminProject, WaDeviceItem } from "../lib/api";

export function WaDevicePoolPanel() {
  const [devices, setDevices] = useState<WaDeviceItem[]>([]);
  const [projects, setProjects] = useState<AdminProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showAddForm, setShowAddForm] = useState(false);
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("http://waha-secondary:3000");
  const [apiKey, setApiKey] = useState("");
  const [sessionName, setSessionName] = useState("default");
  const [role, setRole] = useState<"ALL" | "INTERNAL" | "CLIENT_POOL" | "DEDICATED">("CLIENT_POOL");
  const [assignedProjectId, setAssignedProjectId] = useState("");
  const [maxPerHour, setMaxPerHour] = useState(60);
  const [maxPerDay, setMaxPerDay] = useState(500);
  const [saving, setSaving] = useState(false);

  const [qrDeviceId, setQrDeviceId] = useState<string | null>(null);
  const [qrNonce, setQrNonce] = useState<number>(Date.now());

  const loadDevices = useCallback(async () => {
    setLoading(true);
    try {
      setError(null);
      const [devRes, projRes] = await Promise.all([
        adminApi.getWaDevices(true),
        adminApi.getProjects()
      ]);
      setDevices(devRes.data);
      setProjects(projRes.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat daftar WA devices.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDevices();
  }, [loadDevices]);

  const handleSeedDefault = async () => {
    setNotice(null);
    setError(null);
    try {
      const res = await adminApi.seedDefaultWaDevice();
      setNotice(res.seeded ? "WAHA default (.env) berhasil ditambahkan ke pool." : (res.message ?? "Sudah terdaftar."));
      await loadDevices();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengimpor WAHA default.");
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await adminApi.createWaDevice({
        name: name.trim(),
        base_url: baseUrl.trim(),
        api_key: apiKey,
        session_name: sessionName.trim() || "default",
        role,
        assigned_project_id: role === "DEDICATED" ? assignedProjectId || null : null,
        max_per_hour: maxPerHour,
        max_per_day: maxPerDay
      });
      setShowAddForm(false);
      setName("");
      setApiKey("");
      setNotice("WA device baru berhasil ditambahkan ke pool.");
      await loadDevices();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menambahkan WA device.");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (dev: WaDeviceItem) => {
    const nextStatus = dev.status === "active" ? "paused" : "active";
    try {
      setError(null);
      await adminApi.updateWaDevice(dev.id, { status: nextStatus });
      await loadDevices();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengubah status device.");
    }
  };

  const handleRestart = async (dev: WaDeviceItem) => {
    try {
      setError(null);
      setNotice(null);
      await adminApi.restartWaDevice(dev.id);
      setNotice(`Sesi WAHA untuk "${dev.name}" berhasil direstart.`);
      await loadDevices();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal merestart sesi device.");
    }
  };

  const handleDelete = async (dev: WaDeviceItem) => {
    if (!window.confirm(`Hapus WA device "${dev.name}" dari pool?`)) return;
    try {
      setError(null);
      await adminApi.deleteWaDevice(dev.id);
      if (qrDeviceId === dev.id) setQrDeviceId(null);
      await loadDevices();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menghapus device.");
    }
  };

  return (
    <section className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface)] p-6 lg:col-span-12">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-subtle)] pb-4">
        <div>
          <h2 className="text-base font-semibold text-[var(--ink)]">
            Multi-Device WA Pool (Hybrid)
          </h2>
          <p className="mt-0.5 text-sm text-[var(--ink-muted)]">
            Kelola 1–2+ nomor WhatsApp (<code className="font-mono">INTERNAL</code> untuk OTP/prioritas tinggi,{" "}
            <code className="font-mono">CLIENT_POOL</code> untuk bagi beban &amp; failover,{" "}
            <code className="font-mono">DEDICATED</code> khusus 1 project). Jika kosong, worker otomatis memakai WAHA default dari{" "}
            <code className="font-mono">.env</code>.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleSeedDefault()}
            className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)]"
          >
            Import WAHA Default
          </button>
          <button
            type="button"
            onClick={() => setShowAddForm((prev) => !prev)}
            className="min-h-11 rounded-md bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]"
          >
            {showAddForm ? "Tutup Form" : "+ Tambah WA Device"}
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-4 rounded-md border border-[var(--err-border)] bg-[var(--err-bg)] p-3 text-xs text-[var(--err-ink)]"
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="mt-4 rounded-md border border-[var(--ok-border)] bg-[var(--ok-bg)] p-3 text-xs text-[var(--ok-ink)]"
        >
          {notice}
        </div>
      )}

      {showAddForm && (
        <form
          onSubmit={handleCreate}
          className="mt-4 space-y-4 rounded-md border border-[var(--border-strong)] bg-[var(--surface-subtle)] p-4"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <label className="block text-xs font-medium uppercase tracking-wider text-[var(--ink-muted)]">
              Nama Device
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="WA Client Pool 2"
                className="mt-1.5 min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
              />
            </label>
            <label className="block text-xs font-medium uppercase tracking-wider text-[var(--ink-muted)]">
              WAHA Base URL
              <input
                type="text"
                required
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="http://waha-secondary:3000"
                className="mt-1.5 min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 font-mono text-sm text-[var(--ink)]"
              />
            </label>
            <label className="block text-xs font-medium uppercase tracking-wider text-[var(--ink-muted)]">
              WAHA API Key
              <input
                type="password"
                required
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="API key container WAHA"
                className="mt-1.5 min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 font-mono text-sm text-[var(--ink)]"
              />
            </label>
            <label className="block text-xs font-medium uppercase tracking-wider text-[var(--ink-muted)]">
              Role Routing
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as WaDeviceItem["role"])}
                className="mt-1.5 min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
              >
                <option value="ALL">ALL (Semua pesan)</option>
                <option value="INTERNAL">INTERNAL (Prioritas High / OTP)</option>
                <option value="CLIENT_POOL">CLIENT_POOL (Bagi beban &amp; failover)</option>
                <option value="DEDICATED">DEDICATED (Khusus 1 Project)</option>
              </select>
            </label>
            {role === "DEDICATED" ? (
              <label className="block text-xs font-medium uppercase tracking-wider text-[var(--ink-muted)]">
                Project Khusus
                <select
                  required
                  value={assignedProjectId}
                  onChange={(e) => setAssignedProjectId(e.target.value)}
                  className="mt-1.5 min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
                >
                  <option value="">-- Pilih Project --</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label className="block text-xs font-medium uppercase tracking-wider text-[var(--ink-muted)]">
                Session Name
                <input
                  type="text"
                  value={sessionName}
                  onChange={(e) => setSessionName(e.target.value)}
                  placeholder="default"
                  className="mt-1.5 min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 font-mono text-sm text-[var(--ink)]"
                />
              </label>
            )}
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs font-medium uppercase tracking-wider text-[var(--ink-muted)]">
                Maks/Jam
                <input
                  type="number"
                  min={0}
                  value={maxPerHour}
                  onChange={(e) => setMaxPerHour(Number(e.target.value))}
                  className="mt-1.5 min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 font-mono text-sm text-[var(--ink)]"
                />
              </label>
              <label className="block text-xs font-medium uppercase tracking-wider text-[var(--ink-muted)]">
                Maks/Hari
                <input
                  type="number"
                  min={0}
                  value={maxPerDay}
                  onChange={(e) => setMaxPerDay(Number(e.target.value))}
                  className="mt-1.5 min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 font-mono text-sm text-[var(--ink)]"
                />
              </label>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-2 text-xs font-medium text-[var(--ink)]"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-11 rounded-md bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] disabled:opacity-50"
            >
              {saving ? "Menyimpan..." : "Simpan Device"}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <p className="mt-4 text-sm text-[var(--ink-muted)]">Memuat WA Device Pool...</p>
      ) : devices.length === 0 ? (
        <p className="mt-4 text-sm text-[var(--ink-muted)]">
          Belum ada WA device terdaftar di pool. Worker saat ini menggunakan WAHA default dari{" "}
          <code className="font-mono">.env</code>. Klik <strong>Import WAHA Default</strong> untuk mulai
          mengelola multi-device pool.
        </p>
      ) : (
        <div className="mt-4 space-y-3">
          {devices.map((dev) => {
            const liveOk = dev.live?.healthy;
            const liveBadge = liveOk
              ? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok-ink)]"
              : dev.live?.status === "SCAN_QR_CODE"
                ? "border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-ink)]"
                : "border-[var(--err-border)] bg-[var(--err-bg)] text-[var(--err-ink)]";

            return (
              <div
                key={dev.id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-4"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-[var(--ink)]">{dev.name}</span>
                    <span className="rounded-sm border border-[var(--border-strong)] bg-[var(--surface)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--ink)]">
                      {dev.role}
                      {dev.assigned_project_name ? ` · ${dev.assigned_project_name}` : ""}
                    </span>
                    <span className={`rounded-sm border px-2 py-0.5 font-mono text-[11px] font-semibold ${liveBadge}`}>
                      {dev.live?.status ?? "UNKNOWN"}
                    </span>
                    {dev.status !== "active" && (
                      <span className="rounded-sm border border-[var(--warn-border)] bg-[var(--warn-bg)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--warn-ink)]">
                        {dev.status.toUpperCase()}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs text-[var(--ink-muted)]">
                    <span>{dev.base_url} ({dev.session_name})</span>
                    <span>
                      Kuota: {dev.quota.hour_used}/{dev.quota.hour_limit || "∞"} jam · {dev.quota.day_used}/{dev.quota.day_limit || "∞"} hari
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setQrDeviceId((prev) => (prev === dev.id ? null : dev.id));
                      setQrNonce(Date.now());
                    }}
                    className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                  >
                    {qrDeviceId === dev.id ? "Tutup QR" : "Scan QR"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleToggleStatus(dev)}
                    className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                  >
                    {dev.status === "active" ? "Pause" : "Aktifkan"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRestart(dev)}
                    className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                  >
                    Restart
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(dev)}
                    className="min-h-11 rounded-md border border-[var(--err-border)] bg-[var(--err-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--err-ink)]"
                  >
                    Hapus
                  </button>
                </div>

                {qrDeviceId === dev.id && (
                  <div className="mt-2 flex w-full flex-col items-center rounded-md border border-[var(--border-subtle)] bg-[var(--surface)] p-4 text-center">
                    <p className="text-xs text-[var(--ink-muted)]">
                      QR Pairing untuk <strong>{dev.name}</strong> ({dev.base_url})
                    </p>
                    <div className="mt-3 rounded-md border border-[var(--border-subtle)] bg-white p-2.5">
                      <img
                        src={`/api/admin/wa-devices/${dev.id}/qr?t=${qrNonce}`}
                        alt={`QR ${dev.name}`}
                        width={224}
                        height={224}
                        className="h-52 w-52"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setQrNonce(Date.now())}
                      className="mt-3 min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--ink)]"
                    >
                      Refresh QR
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
