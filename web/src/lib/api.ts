export interface AdminProject {
  id: string;
  name: string;
  api_key_prefix: string;
  rate_limit_per_min: number;
  is_active: boolean;
  webhook_url: string | null;
  has_webhook_secret: boolean;
  has_custom_smtp: boolean;
  total_logs: number;
  created_at: string;
  updated_at: string;
}

export interface ProjectDetail extends AdminProject {
  smtp_host: string | null;
  smtp_port: number | null;
  smtp_secure: boolean;
  smtp_user: string | null;
  smtp_from_name: string | null;
  smtp_from_email: string | null;
  has_smtp_pass: boolean;
  quiet_hours_enabled: boolean;
  quiet_hours_start: string;
  quiet_hours_end: string;
  quiet_hours_tz: string;
}

export interface ProjectSecretResponse {
  id: string;
  name: string;
  api_key_prefix: string;
  api_key?: string;
  webhook_secret?: string | null;
  webhook_url?: string | null;
  has_custom_smtp?: boolean;
}

export interface AdminLogItem {
  id: string;
  project_id: string;
  project_name: string;
  channel: "whatsapp" | "email";
  provider: string;
  recipient: string;
  subject: string | null;
  message_preview: string;
  status: "queued" | "processing" | "sent" | "failed" | "scheduled" | "cancelled";
  webhook_status: "none" | "delivered" | "failed";
  attempts: number;
  error_message: string | null;
  template_slug: string | null;
  scheduled_at: string | null;
  created_at: string;
  sent_at: string | null;
}

export interface MessageTemplate {
  id: string;
  project_id: string;
  slug: string;
  name: string;
  channel: "whatsapp" | "email";
  subject_template: string | null;
  body_template: string;
  html_template: string | null;
  created_at: string;
  updated_at: string;
}

export interface WahaGroup {
  id: string;
  name: string;
}

export interface AdminAuthStatus {
  authenticated: boolean;
  username: string;
}

export interface WahaStatus {
  session: string;
  status: string;
  healthy: boolean;
  me: { id?: string; pushName?: string } | null;
}

export interface WaDeviceItem {
  id: string;
  name: string;
  base_url: string;
  session_name: string;
  role: "ALL" | "INTERNAL" | "CLIENT_POOL" | "DEDICATED";
  assigned_project_id: string | null;
  assigned_project_name: string | null;
  max_per_hour: number;
  max_per_day: number;
  status: "active" | "paused" | "cooldown";
  quota: {
    hour_used: number;
    hour_limit: number;
    day_used: number;
    day_limit: number;
  };
  live: {
    healthy: boolean;
    status: string;
    me?: { id?: string; pushName?: string } | null;
  } | null;
  last_used_at: string | null;
  created_at: string;
}

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(cb: (() => void) | null): void {
  unauthorizedHandler = cb;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {};
  if (init?.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const res = await fetch(path, {
    credentials: "include",
    ...init,
    headers: {
      ...headers,
      ...(init?.headers ?? {})
    }
  });

  if (!res.ok) {
    if (res.status === 401 && !path.startsWith("/api/admin/auth/") && unauthorizedHandler) {
      unauthorizedHandler();
    }
    const errBody = (await res.json().catch(() => null)) as {
      error?: { message?: string };
    } | null;
    throw new Error(errBody?.error?.message ?? `HTTP ${res.status}`);
  }

  return (await res.json()) as T;
}

export const adminApi = {
  authConfig: () => request<{ totp_required: boolean }>("/api/admin/auth/config"),
  authMe: () => request<AdminAuthStatus>("/api/admin/auth/me"),
  authLogin: (payload: {
    username: string;
    password: string;
    remember_me?: boolean;
    totp_code?: string;
  }) =>
    request<AdminAuthStatus>("/api/admin/auth/login", {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  authLogout: () =>
    request<{ authenticated: boolean }>("/api/admin/auth/logout", {
      method: "POST",
      body: JSON.stringify({})
    }),
  authLogoutAll: () =>
    request<{ authenticated: boolean; revoked_all: boolean }>("/api/admin/auth/logout-all", {
      method: "POST",
      body: JSON.stringify({})
    }),
  getWahaStatus: () => request<WahaStatus>("/api/admin/waha/status"),
  getWahaGroups: () => request<{ data: WahaGroup[] }>("/api/admin/waha/groups"),
  wahaAction: (action: "restart" | "logout") =>
    request<{ status: string }>("/api/admin/waha/restart", {
      method: "POST",
      body: JSON.stringify({ action })
    }),
  getWaDevices: (includeStatus = true) =>
    request<{ data: WaDeviceItem[] }>(
      `/api/admin/wa-devices${includeStatus ? "?include_status=true" : ""}`
    ),
  seedDefaultWaDevice: () =>
    request<{ seeded: boolean; id: string; message?: string }>(
      "/api/admin/wa-devices/seed-default",
      { method: "POST", body: JSON.stringify({}) }
    ),
  createWaDevice: (payload: {
    name: string;
    base_url: string;
    api_key: string;
    session_name?: string;
    role: "ALL" | "INTERNAL" | "CLIENT_POOL" | "DEDICATED";
    assigned_project_id?: string | null;
    max_per_hour?: number;
    max_per_day?: number;
  }) =>
    request<WaDeviceItem>("/api/admin/wa-devices", {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  updateWaDevice: (
    id: string,
    payload: Partial<{
      name: string;
      role: "ALL" | "INTERNAL" | "CLIENT_POOL" | "DEDICATED";
      assigned_project_id: string | null;
      max_per_hour: number;
      max_per_day: number;
      status: "active" | "paused" | "cooldown";
    }>
  ) =>
    request<WaDeviceItem>(`/api/admin/wa-devices/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    }),
  deleteWaDevice: (id: string) =>
    request<{ deleted: boolean }>(`/api/admin/wa-devices/${id}`, {
      method: "DELETE"
    }),
  restartWaDevice: (id: string) =>
    request<{ restarted: boolean }>(`/api/admin/wa-devices/${id}/restart`, {
      method: "POST",
      body: JSON.stringify({})
    }),
  getProjects: () => request<{ data: AdminProject[] }>("/api/admin/projects"),
  getProject: (id: string) => request<ProjectDetail>(`/api/admin/projects/${id}`),
  createProject: (payload: {
    name: string;
    rate_limit_per_min: number;
    webhook_url: string | null;
  }) =>
    request<ProjectSecretResponse>("/api/admin/projects", {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  updateProject: (
    id: string,
    payload: {
      name?: string;
      rate_limit_per_min?: number;
      is_active?: boolean;
      webhook_url?: string | null;
      smtp_host?: string | null;
      smtp_port?: number | null;
      smtp_secure?: boolean;
      smtp_user?: string | null;
      smtp_pass?: string | null;
      smtp_from_name?: string | null;
      smtp_from_email?: string | null;
      quiet_hours_enabled?: boolean;
      quiet_hours_start?: string;
      quiet_hours_end?: string;
      quiet_hours_tz?: string;
    }
  ) =>
    request<ProjectSecretResponse>(`/api/admin/projects/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    }),
  testSmtp: (
    id: string,
    payload?: {
      smtp_host?: string;
      smtp_port?: number;
      smtp_secure?: boolean;
      smtp_user?: string;
      smtp_pass?: string;
    }
  ) =>
    request<{ ok: boolean; message: string }>(`/api/admin/projects/${id}/test-smtp`, {
      method: "POST",
      body: JSON.stringify(payload ?? {})
    }),
  rotateKey: (id: string) =>
    request<ProjectSecretResponse>(`/api/admin/projects/${id}/rotate-key`, {
      method: "POST",
      body: JSON.stringify({})
    }),
  getTemplates: (projectId: string, channel?: "whatsapp" | "email") => {
    const qs = channel ? `?channel=${encodeURIComponent(channel)}` : "";
    return request<{ data: MessageTemplate[] }>(
      `/api/admin/projects/${projectId}/templates${qs}`
    );
  },
  createTemplate: (
    projectId: string,
    payload: {
      slug: string;
      name: string;
      channel: "whatsapp" | "email";
      subject_template?: string | null;
      body_template: string;
      html_template?: string | null;
    }
  ) =>
    request<MessageTemplate>(`/api/admin/projects/${projectId}/templates`, {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  updateTemplate: (
    templateId: string,
    payload: {
      name?: string;
      subject_template?: string | null;
      body_template?: string;
      html_template?: string | null;
    }
  ) =>
    request<MessageTemplate>(`/api/admin/templates/${templateId}`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    }),
  deleteTemplate: (templateId: string) =>
    request<{ deleted: boolean }>(`/api/admin/templates/${templateId}`, {
      method: "DELETE"
    }),
  getLogs: (params: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== "") qs.set(k, String(v));
    });
    return request<{
      data: AdminLogItem[];
      pagination: { page: number; limit: number; total: number; total_pages: number };
    }>(`/api/admin/logs?${qs.toString()}`);
  },
  retryLog: (id: string) =>
    request<{ job_id: string; status: string }>(`/api/admin/logs/${id}/retry`, {
      method: "POST",
      body: JSON.stringify({})
    }),
  cancelLog: (jobId: string) =>
    request<{ job_id: string; status: string }>(`/api/admin/logs/${jobId}/cancel`, {
      method: "POST",
      body: JSON.stringify({})
    }),
  testSend: (payload: {
    project_id: string;
    channel: "whatsapp" | "email";
    recipient: string;
    subject?: string;
    message?: string;
    html?: string;
    template_slug?: string;
    variables?: Record<string, string | number | boolean>;
    attachment?: {
      url: string;
      filename: string;
      mimetype: string;
    };
    schedule_at?: string;
  }) =>
    request<{ job_id: string; status: string; channel: string; scheduled_at?: string }>(
      "/api/admin/test-send",
      {
        method: "POST",
        body: JSON.stringify(payload)
      }
    )
};
