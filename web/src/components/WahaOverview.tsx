import { useEffect, useState } from "react";
import { adminApi, WahaGroup, WahaStatus } from "../lib/api";
import { WaDevicePoolPanel } from "./WaDevicePoolPanel";

interface WahaOverviewProps {
  onOpenQuickStart?: () => void;
}

export function WahaOverview({ onOpenQuickStart }: WahaOverviewProps) {
  const [status, setStatus] = useState<WahaStatus | null>(null);
  const [projectCount, setProjectCount] = useState<number | null>(null);
  const [qrKey, setQrKey] = useState<number>(Date.now());
  const [initialLoading, setInitialLoading] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [groups, setGroups] = useState<WahaGroup[]>([]);
  const [groupSearch, setGroupSearch] = useState("");
  const [subTab, setSubTab] = useState<"sessions" | "groups">("sessions");
  const [groupsLoading, setGroupsLoading] = useState(false);
  const [groupsError, setGroupsError] = useState<string | null>(null);
  const [groupsLoadedOnce, setGroupsLoadedOnce] = useState(false);
  const [copiedGroupId, setCopiedGroupId] = useState<string | null>(null);

  const fetchStatus = async () => {
    try {
      setError(null);
      const data = await adminApi.getWahaStatus();
      setStatus(data);
      if (data.status === "SCAN_QR_CODE") {
        setQrKey(Date.now());
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat status WAHA");
    } finally {
      setInitialLoading(false);
    }
  };

  useEffect(() => {
    void fetchStatus();
    adminApi
      .getProjects()
      .then((res) => setProjectCount(res.data.length))
      .catch(() => setProjectCount(null));
  }, []);

  const fetchGroups = async () => {
    setGroupsLoading(true);
    setGroupsError(null);
    try {
      const res = await adminApi.getWahaGroups();
      setGroups(res.data);
      setGroupsLoadedOnce(true);
    } catch (err) {
      setGroupsError(err instanceof Error ? err.message : "Gagal memuat daftar grup WhatsApp");
    } finally {
      setGroupsLoading(false);
    }
  };

  useEffect(() => {
    if (status?.status === "WORKING" && !groupsLoadedOnce) {
      void fetchGroups();
    }
  }, [status?.status, groupsLoadedOnce]);

  const copyGroupId = (id: string) => {
    void navigator.clipboard.writeText(id);
    setCopiedGroupId(id);
    window.setTimeout(() => {
      setCopiedGroupId((prev) => (prev === id ? null : prev));
    }, 1800);
  };

  // Polling otomatis setiap 4 detik HANYA saat SCAN_QR_CODE (berhenti saat WORKING)
  useEffect(() => {
    if (status?.status !== "SCAN_QR_CODE") return;
    const timer = window.setInterval(() => {
      void fetchStatus();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [status?.status]);

  const handleAction = async (action: "restart" | "logout") => {
    setLoading(true);
    setError(null);
    try {
      await adminApi.wahaAction(action);
      await fetchStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Gagal ${action} WAHA`);
    } finally {
      setLoading(false);
    }
  };

  const statusTone =
    status?.status === "WORKING"
      ? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok-ink)]"
      : status?.status === "SCAN_QR_CODE"
      ? "border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-ink)]"
      : "border-[var(--err-border)] bg-[var(--err-bg)] text-[var(--err-ink)]";

  const showQuickStartPrompt =
    Boolean(onOpenQuickStart) &&
    !initialLoading &&
    (status?.status !== "WORKING" || projectCount === 0);

  const filteredGroups = groups.filter((g) => {
    const q = groupSearch.trim().toLowerCase();
    if (!q) return true;
    return (g.name || "").toLowerCase().includes(q) || g.id.toLowerCase().includes(q);
  });

  return (
    <div className="space-y-6">
      {/* Sub-tabs: Sesi & Multi-Device vs Daftar Grup */}
      <div role="tablist" aria-label="Bagian WAHA" className="flex flex-wrap gap-2">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "sessions"}
          onClick={() => setSubTab("sessions")}
          className={`min-h-11 rounded-md border px-4 text-sm font-semibold transition-colors ${
            subTab === "sessions"
              ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
              : "border-[var(--border-strong)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-hover)]"
          }`}
        >
          Sesi &amp; Multi-Device Pool
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "groups"}
          onClick={() => setSubTab("groups")}
          className={`min-h-11 rounded-md border px-4 text-sm font-semibold transition-colors ${
            subTab === "groups"
              ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
              : "border-[var(--border-strong)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-hover)]"
          }`}
        >
          Daftar Grup WA {groups.length > 0 ? `(${groups.length})` : ""}
        </button>
      </div>

      {subTab === "sessions" ? (
        <div className="grid gap-6 lg:grid-cols-12">
      {showQuickStartPrompt && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-[var(--border-strong)] bg-[var(--surface-subtle)] p-4 lg:col-span-12">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-[var(--ink)]">
              Setup Awal Belum Lengkap
            </h2>
            <p className="mt-0.5 text-sm text-[var(--ink-muted)]">
              {status?.status !== "WORKING" && projectCount === 0
                ? "Sesi WhatsApp belum aktif dan belum ada project terdaftar."
                : status?.status !== "WORKING"
                ? "Sesi WhatsApp belum berstatus WORKING untuk mengirim notifikasi."
                : "Belum ada project/tenant terdaftar untuk mendapatkan API Key."}
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenQuickStart}
            className="min-h-11 shrink-0 rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
          >
            Buka Panduan &amp; Quick Start
          </button>
        </div>
      )}

      {/* Left: Session Identity & Controls */}
      <section className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface)] p-6 lg:col-span-7">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-subtle)] pb-5">
          <div>
            <h2 className="text-base font-semibold text-[var(--ink)]">WAHA WhatsApp Session</h2>
            <p className="mt-1 text-sm text-[var(--ink-muted)]">
              Kelola koneksi engine WhatsApp untuk seluruh tenant.
            </p>
          </div>
          <span className={`rounded-sm border px-2.5 py-1 font-mono text-xs font-semibold ${statusTone}`}>
            {initialLoading ? "MEMUAT..." : (status?.status ?? "TIDAK TERSEDIA")}
          </span>
        </div>

        {initialLoading && (
          <p role="status" className="mt-4 text-sm text-[var(--ink-muted)]">
            Memuat status sesi WAHA...
          </p>
        )}

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-md border border-[var(--err-border)] bg-[var(--err-bg)] p-3.5 text-sm text-[var(--err-ink)]"
          >
            {error}
          </div>
        )}

        <dl className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-4">
            <dt className="text-xs font-medium uppercase tracking-wide text-[var(--ink-muted)]">
              Session ID
            </dt>
            <dd className="mt-1 font-mono text-sm font-semibold text-[var(--ink)]">
              {status?.session ?? "default"}
            </dd>
          </div>
          <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-4">
            <dt className="text-xs font-medium uppercase tracking-wide text-[var(--ink-muted)]">
              Akun Terhubung
            </dt>
            <dd className="mt-1 text-sm font-semibold text-[var(--ink)]">
              {status?.me?.pushName ?? "Belum terhubung"}
            </dd>
          </div>
        </dl>

        <div className="mt-6 flex flex-wrap gap-3 border-t border-[var(--border-subtle)] pt-5">
          <button
            type="button"
            onClick={() => void handleAction("restart")}
            disabled={loading}
            className="min-h-11 rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            Restart / Start Session
          </button>
          <button
            type="button"
            onClick={() => void fetchStatus()}
            disabled={loading}
            className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-2 text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-50"
          >
            Refresh Status
          </button>
          <button
            type="button"
            onClick={() => void handleAction("logout")}
            disabled={loading}
            className="min-h-11 rounded-md border border-[var(--err-border)] bg-[var(--err-bg)] px-4 py-2 text-sm font-semibold text-[var(--err-ink)] transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            Logout WA
          </button>
        </div>
      </section>

      {/* Right: QR Pairing / Readiness Stage */}
      <section className="flex flex-col justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--surface)] p-6 lg:col-span-5">
        {status?.status === "SCAN_QR_CODE" ? (
          <div className="flex flex-col items-center text-center">
            <h3 className="text-sm font-semibold text-[var(--ink)]">Pairing Perangkat WhatsApp</h3>
            <p className="mt-1 text-xs text-[var(--ink-muted)]">
              Buka WhatsApp &gt; Linked Devices lalu pindai kode di bawah. Refresh otomatis tiap 4 detik.
            </p>
            <div className="mt-4 rounded-md border border-[var(--border-subtle)] bg-white p-3">
              <img
                src={`/api/admin/waha/qr?t=${qrKey}`}
                alt="WAHA QR Code"
                width={256}
                height={256}
                className="h-56 w-56"
              />
            </div>
          </div>
        ) : status?.status === "WORKING" ? (
          <div className="space-y-2">
            <div className="font-mono text-xs font-semibold uppercase tracking-wider text-[var(--ok-ink)]">
              SIAP MENGIRIM
            </div>
            <h3 className="text-base font-semibold text-[var(--ink)]">
              Sesi WhatsApp aktif dan terhubung
            </h3>
            <p className="text-sm text-[var(--ink-muted)]">
              Notifikasi WhatsApp dari seluruh project aktif akan langsung diproses oleh worker.
              Gunakan menu Test Playground untuk mengirim pesan uji.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="font-mono text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
              MENUNGGU SESI
            </div>
            <h3 className="text-base font-semibold text-[var(--ink)]">
              Kode QR belum ditampilkan
            </h3>
            <p className="text-sm text-[var(--ink-muted)]">
              Klik &ldquo;Restart / Start Session&rdquo; untuk memulai sesi baru dan memunculkan kode QR
              pairing di area ini.
            </p>
          </div>
        )}
      </section>

      {/* Multi-Device WA Pool Manager */}
      <WaDevicePoolPanel />
        </div>
      ) : (
      /* Tab 2: Active WhatsApp Groups with Live Search */
      <section className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface)] p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-subtle)] pb-4">
          <div>
            <h2 className="text-base font-semibold text-[var(--ink)]">
              Daftar Grup WhatsApp Aktif
            </h2>
            <p className="mt-0.5 text-sm text-[var(--ink-muted)]">
              Cari dan salin Group ID (@g.us) untuk mengirim notifikasi ke grup melalui API atau Test Playground.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              aria-label="Cari nama atau ID grup WhatsApp"
              value={groupSearch}
              onChange={(e) => setGroupSearch(e.target.value)}
              placeholder="Cari nama atau ID grup..."
              className="min-h-11 w-56 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
            />
            <button
              type="button"
              onClick={() => void fetchGroups()}
              disabled={groupsLoading}
              className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-2 text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-50"
            >
              {groupsLoading ? "Memuat..." : groupsLoadedOnce ? "Refresh Grup" : "Muat Grup"}
            </button>
          </div>
        </div>

        {groupsError && (
          <div
            role="alert"
            className="mt-4 rounded-md border border-[var(--err-border)] bg-[var(--err-bg)] p-3.5 text-sm text-[var(--err-ink)]"
          >
            {groupsError}
          </div>
        )}

        {groupsLoading && (
          <p role="status" className="mt-4 text-sm text-[var(--ink-muted)]">
            Memuat daftar grup WhatsApp...
          </p>
        )}

        {!groupsLoading && !groupsError && filteredGroups.length === 0 && (
          <p className="mt-4 text-sm text-[var(--ink-muted)]">
            {groupsLoadedOnce
              ? groupSearch.trim()
                ? `Tidak ada grup yang cocok dengan "${groupSearch}".`
                : "Tidak ada grup WhatsApp yang ditemukan pada sesi ini."
              : "Belum ada daftar grup yang dimuat. Pastikan sesi berstatus WORKING lalu klik \"Muat Grup\"."}
          </p>
        )}

        {!groupsLoading && filteredGroups.length > 0 && (
          <ul className="mt-4 divide-y divide-[var(--border-subtle)] rounded-md border border-[var(--border-subtle)]">
            {filteredGroups.map((group) => (
              <li
                key={group.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-[var(--surface-subtle)]"
              >
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium text-[var(--ink)]">
                    {group.name || "Grup Tanpa Nama"}
                  </div>
                  <div className="mt-0.5 truncate font-mono text-xs text-[var(--ink-muted)]">
                    {group.id}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => copyGroupId(group.id)}
                  className="min-h-11 shrink-0 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium text-[var(--ink)] transition-colors hover:bg-[var(--surface-hover)]"
                >
                  {copiedGroupId === group.id ? "Tersalin ✓" : "Salin ID"}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      )}
    </div>
  );
}
