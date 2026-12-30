import { ReactNode, useEffect, useState } from "react";
import { adminApi, AdminAuthStatus, setUnauthorizedHandler, WahaStatus } from "./lib/api";
import { LoginPage } from "./components/LoginPage";
import { QuickStartGuide } from "./components/QuickStartGuide";
import { WahaOverview } from "./components/WahaOverview";
import { ProjectsManager } from "./components/ProjectsManager";
import { TestPlayground } from "./components/TestPlayground";
import { DeliveryLogs } from "./components/DeliveryLogs";
import { ProjectDetailPage } from "./pages/ProjectDetailPage";

type Tab = "quickstart" | "overview" | "projects" | "playground" | "logs";
type Theme = "light" | "dark";

interface NavItem {
  id: Tab;
  label: string;
  hint: string;
}

const NAV_GROUPS: { group: string; items: NavItem[] }[] = [
  {
    group: "Operasional",
    items: [
      { id: "quickstart", label: "Panduan & Quick Start", hint: "Checklist setup & snippet API" },
      { id: "overview", label: "Sesi WAHA & QR", hint: "Status koneksi WhatsApp" },
      { id: "logs", label: "Global Logs", hint: "Riwayat & retry pengiriman" }
    ]
  },
  {
    group: "Konfigurasi",
    items: [
      { id: "projects", label: "Projects & API Keys", hint: "Tenant, rate limit, webhook" },
      { id: "playground", label: "Test Playground", hint: "Uji kirim WhatsApp / Email" }
    ]
  }
];

const ALL_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

function getInitialTheme(): Theme {
  const attr = document.documentElement.getAttribute("data-theme");
  if (attr === "dark" || attr === "light") return attr;
  const saved = localStorage.getItem("ng-theme");
  if (saved === "dark" || saved === "light") return saved;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function NavIcon({ id }: { id: Tab }): ReactNode {
  const baseProps = {
    width: 16,
    height: 16,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.5,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    className: "shrink-0",
    "aria-hidden": true as const
  };

  switch (id) {
    case "quickstart":
      return (
        <svg {...baseProps}>
          <circle cx="12" cy="12" r="9" />
          <polygon points="15.5 8.5 13.5 13.5 8.5 15.5 10.5 10.5 15.5 8.5" />
        </svg>
      );
    case "overview":
      return (
        <svg {...baseProps}>
          <rect x="3" y="3" width="7" height="7" rx="1" />
          <rect x="14" y="3" width="7" height="7" rx="1" />
          <rect x="3" y="14" width="7" height="7" rx="1" />
          <path d="M14 14h3v3h-3zM20 14v3M14 20h6M20 20v0" />
        </svg>
      );
    case "logs":
      return (
        <svg {...baseProps}>
          <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
        </svg>
      );
    case "projects":
      return (
        <svg {...baseProps}>
          <circle cx="8.5" cy="15.5" r="4.5" />
          <path d="M11.7 12.3 20 4M17 7l3 3M14.5 9.5l2 2" />
        </svg>
      );
    case "playground":
      return (
        <svg {...baseProps}>
          <polyline points="4 17 10 11 4 5" />
          <line x1="12" y1="19" x2="20" y2="19" />
        </svg>
      );
  }
}

export default function App() {
  const [authChecking, setAuthChecking] = useState(true);
  const [authUser, setAuthUser] = useState<AdminAuthStatus | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [tab, setTab] = useState<Tab>("overview");
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [theme, setTheme] = useState<Theme>(getInitialTheme);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [wahaStatus, setWahaStatus] = useState<WahaStatus | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("ng-theme", theme);
  }, [theme]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthUser(null);
      setMobileNavOpen(false);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  useEffect(() => {
    let active = true;
    adminApi
      .authMe()
      .then((res) => {
        if (!active) return;
        setAuthUser(res.authenticated ? res : null);
      })
      .catch(() => {
        if (!active) return;
        setAuthUser(null);
      })
      .finally(() => {
        if (active) setAuthChecking(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!authUser?.authenticated) {
      setWahaStatus(null);
      return;
    }

    let active = true;
    const fetchWahaStatus = () => {
      adminApi
        .getWahaStatus()
        .then((res) => {
          if (active) setWahaStatus(res);
        })
        .catch(() => {
          if (active) {
            setWahaStatus({
              session: "default",
              status: "UNREACHABLE",
              healthy: false,
              me: null
            });
          }
        });
    };

    fetchWahaStatus();
    const timer = window.setInterval(fetchWahaStatus, 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [authUser?.authenticated, tab]);

  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileNavOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileNavOpen]);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await adminApi.authLogout();
    } catch {
      // Tetap bersihkan sesi lokal meskipun request logout gagal
    } finally {
      setLoggingOut(false);
      setAuthUser(null);
      setMobileNavOpen(false);
    }
  };

  const handleLogoutAll = async () => {
    if (!window.confirm("Cabut semua sesi admin yang aktif di seluruh perangkat?")) return;
    setLoggingOut(true);
    try {
      await adminApi.authLogoutAll();
    } catch {
      // Tetap bersihkan sesi lokal
    } finally {
      setLoggingOut(false);
      setAuthUser(null);
      setMobileNavOpen(false);
    }
  };

  if (authChecking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] px-4 text-[var(--ink)]">
        <div role="status" className="text-center">
          <div className="font-mono text-sm font-semibold tracking-tight text-[var(--ink)]">
            NOTIFY // GW
          </div>
          <p className="mt-2 text-sm text-[var(--ink-muted)]">Memeriksa sesi admin...</p>
        </div>
      </div>
    );
  }

  if (!authUser?.authenticated) {
    return (
      <LoginPage
        onLoginSuccess={(status) => {
          const currentAttr = document.documentElement.getAttribute("data-theme");
          if (currentAttr === "dark" || currentAttr === "light") {
            setTheme(currentAttr);
          }
          setAuthUser(status);
          setTab("overview");
        }}
      />
    );
  }

  const currentItem = ALL_ITEMS.find((i) => i.id === tab) ?? ALL_ITEMS[0];

  const selectTab = (next: Tab) => {
    setTab(next);
    if (next === "projects") {
      setSelectedProjectId(null);
    }
    setMobileNavOpen(false);
  };

  const renderNavContent = () => (
    <div className="flex h-full flex-col">
      <div className="shrink-0 border-b border-[var(--border-subtle)] px-5 py-4">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-sm font-semibold tracking-tight text-[var(--ink)]">
            NOTIFY // GW
          </span>
          <span className="rounded-sm border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--ink-muted)]">
            v1.4.0
          </span>
        </div>
        <p className="mt-1 text-xs text-[var(--ink-muted)]">Multi-Tenant Dispatch Console</p>
      </div>

      <nav aria-label="Navigasi utama" className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {NAV_GROUPS.map((section) => (
          <div key={section.group}>
            <div className="mb-1.5 px-2.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
              {section.group}
            </div>
            <ul className="space-y-1">
              {section.items.map((item) => {
                const active = tab === item.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      aria-current={active ? "page" : undefined}
                      onClick={() => selectTab(item.id)}
                      title={item.hint}
                      className={`relative flex min-h-11 w-full items-center gap-2.5 rounded-md px-3 py-2 text-left transition-colors active:translate-y-[0.5px] ${
                        active
                          ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent-soft-ink)]"
                          : "font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                      }`}
                    >
                      {active && (
                        <span
                          aria-hidden="true"
                          className="absolute inset-y-1.5 left-0 w-1 rounded-r bg-[var(--accent)]"
                        />
                      )}
                      <NavIcon id={item.id} />
                      <span className="truncate text-sm">{item.label}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="shrink-0 space-y-2 border-t border-[var(--border-subtle)] p-3.5">
        <div className="flex items-center justify-between px-1 text-xs text-[var(--ink-muted)]">
          <span>Admin</span>
          <span className="font-mono font-semibold text-[var(--ink)]">{authUser.username}</span>
        </div>
        <button
          type="button"
          disabled={loggingOut}
          onClick={() => void handleLogout()}
          className="flex min-h-11 w-full items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-sm font-medium text-[var(--ink)] transition-colors hover:border-[var(--err-border)] hover:bg-[var(--err-bg)] hover:text-[var(--err-ink)] disabled:opacity-50"
        >
          {loggingOut ? "Keluar..." : "Logout"}
        </button>
        <button
          type="button"
          disabled={loggingOut}
          onClick={() => void handleLogoutAll()}
          className="flex min-h-9 w-full items-center justify-center rounded-md px-2 text-xs font-medium text-[var(--ink-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink)] disabled:opacity-50"
        >
          Logout Semua Perangkat
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)] lg:flex">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-[var(--accent)] focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-[var(--accent-ink)]"
      >
        Langsung ke konten utama
      </a>

      {/* Desktop Left Rail */}
      <aside className="hidden w-64 shrink-0 border-r border-[var(--border-subtle)] bg-[var(--surface)] lg:block">
        <div className="sticky top-0 h-screen">{renderNavContent()}</div>
      </aside>

      {/* Mobile Top Bar */}
      <header className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-3 lg:hidden">
        <div>
          <div className="font-mono text-sm font-semibold text-[var(--ink)]">NOTIFY // GW</div>
          <div className="text-xs text-[var(--ink-muted)]">{currentItem.label}</div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTheme((prev) => (prev === "dark" ? "light" : "dark"))}
            aria-label={`Ganti tema ke mode ${theme === "dark" ? "terang" : "gelap"}`}
            className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-mono uppercase text-[var(--ink)] hover:bg-[var(--surface-hover)]"
          >
            {theme === "dark" ? "Dark" : "Light"}
          </button>
          <button
            type="button"
            aria-expanded={mobileNavOpen}
            aria-controls="mobile-nav-sheet"
            onClick={() => setMobileNavOpen((v) => !v)}
            className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)]"
          >
            Menu
          </button>
        </div>
      </header>

      {/* Mobile Sheet */}
      {mobileNavOpen && (
        <div
          id="mobile-nav-sheet"
          role="dialog"
          aria-modal="true"
          aria-label="Navigasi"
          className="fixed inset-0 z-50 flex bg-[var(--backdrop)] lg:hidden"
        >
          <div className="h-full w-72 max-w-[85vw] border-r border-[var(--border-subtle)] bg-[var(--surface)]">
            <div className="flex items-center justify-end border-b border-[var(--border-subtle)] px-4 py-2">
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="min-h-11 rounded-md px-3 text-sm font-medium text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
              >
                Tutup
              </button>
            </div>
            <div className="h-[calc(100%-3.5rem)] overflow-y-auto">{renderNavContent()}</div>
          </div>
          <button
            type="button"
            aria-label="Tutup menu navigasi"
            onClick={() => setMobileNavOpen(false)}
            className="flex-1"
          />
        </div>
      )}

      {/* Main Workspace */}
      <div className="min-w-0 flex-1">
        <div className="border-b border-[var(--border-subtle)] bg-[var(--surface)] px-6 py-5 lg:px-10">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="text-xl font-bold tracking-tight text-[var(--ink)]">
                {currentItem.label}
              </h1>
              <p className="mt-0.5 text-sm text-[var(--ink-muted)]">{currentItem.hint}</p>
            </div>

            {(() => {
              const rawStatus = wahaStatus?.status ?? "CHECKING";
              const isWorking = rawStatus === "WORKING";
              const isScanQr = rawStatus === "SCAN_QR_CODE" || rawStatus === "STARTING";

              const pillStyle = isWorking
                ? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok-ink)]"
                : isScanQr
                ? "border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-ink)]"
                : rawStatus === "CHECKING"
                ? "border-[var(--border-subtle)] bg-[var(--surface-subtle)] text-[var(--ink-muted)]"
                : "border-[var(--err-border)] bg-[var(--err-bg)] text-[var(--err-ink)]";

              const dotColor = isWorking
                ? "bg-[var(--ok-dot)]"
                : isScanQr
                ? "bg-[var(--warn-dot)] motion-safe:animate-pulse"
                : rawStatus === "CHECKING"
                ? "bg-[var(--ink-muted)]"
                : "bg-[var(--err-dot)]";

              const labelText = isWorking
                ? "WAHA: WORKING"
                : isScanQr
                ? "WAHA: SCAN QR"
                : rawStatus === "CHECKING"
                ? "WAHA: ..."
                : "WAHA: FAILED";

              return (
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setTheme((prev) => (prev === "dark" ? "light" : "dark"))}
                    aria-pressed={theme === "dark"}
                    aria-label={`Ganti tema ke mode ${theme === "dark" ? "terang" : "gelap"}`}
                    className="hidden min-h-11 items-center gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 font-mono text-xs uppercase text-[var(--ink)] transition-colors hover:bg-[var(--surface-hover)] lg:inline-flex"
                  >
                    <span>Tema:</span>
                    <span className="font-semibold">{theme === "dark" ? "Dark" : "Light"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => selectTab("overview")}
                    title="Buka halaman Sesi WAHA & QR"
                    className={`inline-flex min-h-11 items-center gap-2 rounded-md border px-3 py-1.5 font-mono text-xs font-semibold transition-opacity hover:opacity-85 ${pillStyle}`}
                  >
                    <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${dotColor}`} />
                    <span>{labelText}</span>
                  </button>
                </div>
              );
            })()}
          </div>
        </div>

        <main id="main-content" className="mx-auto max-w-6xl px-6 py-7 lg:px-10">
          {tab === "quickstart" && <QuickStartGuide onNavigate={(next) => selectTab(next)} />}
          {tab === "overview" && (
            <WahaOverview onOpenQuickStart={() => selectTab("quickstart")} />
          )}
          {tab === "projects" &&
            (selectedProjectId ? (
              <ProjectDetailPage
                projectId={selectedProjectId}
                onBack={() => setSelectedProjectId(null)}
              />
            ) : (
              <ProjectsManager onSelectProject={(id) => setSelectedProjectId(id)} />
            ))}
          {tab === "playground" && <TestPlayground />}
          {tab === "logs" && <DeliveryLogs />}
        </main>
      </div>
    </div>
  );
}
