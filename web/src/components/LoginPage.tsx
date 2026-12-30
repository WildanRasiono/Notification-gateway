import { FormEvent, useEffect, useState } from "react";
import { adminApi, AdminAuthStatus } from "../lib/api";

type Theme = "light" | "dark";

export interface LoginPageProps {
  onLoginSuccess: (status: AdminAuthStatus) => void;
}

function getInitialTheme(): Theme {
  const attr = document.documentElement.getAttribute("data-theme");
  if (attr === "dark" || attr === "light") return attr;
  const saved = localStorage.getItem("ng-theme");
  if (saved === "dark" || saved === "light") return saved;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function LoginPage({ onLoginSuccess }: LoginPageProps) {
  const [theme, setTheme] = useState<Theme>(getInitialTheme);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [totpRequired, setTotpRequired] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("ng-theme", theme);
  }, [theme]);

  useEffect(() => {
    adminApi
      .authConfig()
      .then((cfg) => setTotpRequired(Boolean(cfg.totp_required)))
      .catch(() => setTotpRequired(false));
  }, []);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      setError("Username dan password wajib diisi.");
      return;
    }
    if (totpRequired && !/^\d{6}$/.test(totpCode.trim())) {
      setError("Masukkan kode 2FA 6 digit dari aplikasi Authenticator.");
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await adminApi.authLogin({
        username: username.trim(),
        password,
        remember_me: rememberMe,
        ...(totpRequired ? { totp_code: totpCode.trim() } : {})
      });
      onLoginSuccess(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal masuk ke console.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg)] text-[var(--ink)]">
      <header className="flex items-center justify-end px-6 py-4">
        <button
          type="button"
          onClick={() => setTheme((prev) => (prev === "dark" ? "light" : "dark"))}
          aria-pressed={theme === "dark"}
          aria-label={`Ganti tema ke mode ${theme === "dark" ? "terang" : "gelap"}`}
          className="min-h-11 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 font-mono text-xs uppercase text-[var(--ink)] transition-colors hover:bg-[var(--surface-hover)]"
        >
          {theme === "dark" ? "Dark" : "Light"}
        </button>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 pb-12">
        <section
          aria-labelledby="login-heading"
          className="w-full max-w-md rounded-md border border-[var(--border-subtle)] bg-[var(--surface)]"
        >
          <div className="border-b border-[var(--border-subtle)] px-6 py-5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-sm font-semibold tracking-tight text-[var(--ink)]">
                NOTIFY // GW
              </span>
              <span className="rounded-sm border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--ink-muted)]">
                v1.4.0
              </span>
            </div>
            <h1 id="login-heading" className="mt-3 text-lg font-bold tracking-tight text-[var(--ink)]">
              Masuk Admin Console
            </h1>
            <p className="mt-1 text-sm text-[var(--ink-muted)]">
              Akses terpusat untuk mengelola sesi WhatsApp, tenant API key, dan log pengiriman.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4 px-6 py-6" noValidate>
            {error && (
              <div
                role="alert"
                className="rounded-md border border-[var(--err-border)] bg-[var(--err-bg)] px-3.5 py-2.5 text-sm text-[var(--err-ink)]"
              >
                {error}
              </div>
            )}

            <div>
              <label
                htmlFor="login-username"
                className="mb-1.5 block text-sm font-medium text-[var(--ink)]"
              >
                Username
              </label>
              <input
                id="login-username"
                name="username"
                type="text"
                autoComplete="username"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="admin"
                className="min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
              />
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="mb-1.5 block text-sm font-medium text-[var(--ink)]"
              >
                Password
              </label>
              <input
                id="login-password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Masukkan password admin"
                className="min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
              />
            </div>

            {totpRequired && (
              <div>
                <label
                  htmlFor="login-totp"
                  className="mb-1.5 block text-sm font-medium text-[var(--ink)]"
                >
                  Kode 2FA (Authenticator)
                </label>
                <input
                  id="login-totp"
                  name="totp_code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  required
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="123456"
                  className="min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 font-mono text-sm tracking-widest text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                />
              </div>
            )}

            <label
              htmlFor="login-remember"
              className="flex min-h-11 items-center gap-2.5 text-sm text-[var(--ink)]"
            >
              <input
                id="login-remember"
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="h-4 w-4 rounded-sm border border-[var(--border-strong)] accent-[var(--accent)]"
              />
              <span>Tetap masuk 7 hari</span>
            </label>

            <button
              type="submit"
              disabled={loading}
              className="min-h-11 w-full rounded-md bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-60"
            >
              {loading ? "Memverifikasi..." : "Masuk ke Console"}
            </button>
          </form>

          <div className="border-t border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-6 py-3.5 text-xs leading-relaxed text-[var(--ink-muted)]">
            Autentikasi menggunakan <span className="font-mono text-[var(--ink)]">HttpOnly signed session cookie</span> sehingga sesi aman dari akses skrip browser.
          </div>
        </section>
      </main>
    </div>
  );
}
