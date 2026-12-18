/* Typed API client for Lexora Web with automatic CSRF handling and structured errors. */

export interface AuthUser {
  id: string;
  email: string;
  display_name: string;
  role: "user" | "staff" | "admin";
  status: "active" | "suspended" | "disabled";
  plan_code: "free" | "plus" | "pro" | "ultra";
}

export interface StaffScopeGrant {
  id: string;
  scope: string;
  ticket_ids: string[];
  expires_at: number;
}

export interface AuthMeResponse {
  authenticated: boolean;
  auth_mode: "oidc" | "dev_idp";
  service_mode: "demo" | "production";
  user: AuthUser;
  workspace_home: string;
  active_scopes: StaffScopeGrant[];
  csrf_token: string;
  session: {
    created_at: number;
    expires_at: number;
  };
}

export interface DevAccountOption {
  email: string;
  display_name: string;
  role: "user" | "staff" | "admin";
  note: string;
}

export interface AuthProvidersResponse {
  auth_mode: "oidc" | "dev_idp";
  env: string;
  oidc_configured: boolean;
  dev_idp_enabled: boolean;
  dev_accounts: DevAccountOption[];
}

export interface ReleaseLookupResponse {
  status:
    | "update_available"
    | "up_to_date"
    | "ahead_of_latest"
    | "no_compatible_release"
    | "service_unavailable";
  current_version: string;
  latest_version: string | null;
  minimum_supported_version: string | null;
  is_current_supported: boolean | null;
  channel: string;
  os: string;
  arch: string;
  update_policy: "optional" | "recommended" | "required" | null;
  release_notes: string | null;
  download_url: string | null;
  published_at: string | null;
  checked_at: string;
  message: string;
}

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function readCsrfCookie(): string {
  if (typeof document === "undefined") {
    return "";
  }
  const match = document.cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("lexora_csrf="));
  return match ? decodeURIComponent(match.slice("lexora_csrf=".length)) : "";
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { csrfToken?: string } = {},
): Promise<T> {
  const method = (options.method ?? "GET").toUpperCase();
  const headers = new Headers(options.headers);
  if (!headers.has("Accept")) {
    headers.set("Accept", "application/json");
  }
  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
    const csrf = options.csrfToken || readCsrfCookie();
    if (csrf) {
      headers.set("X-CSRF-Token", csrf);
    }
  }

  const response = await fetch(path, {
    ...options,
    method,
    headers,
    credentials: "include",
    cache: "no-store",
  });

  if (!response.ok) {
    let code = "request_failed";
    let message = `Yêu cầu thất bại (${response.status}).`;
    try {
      const payload = await response.json();
      if (payload?.detail && typeof payload.detail === "object") {
        code = payload.detail.code ?? code;
        message = payload.detail.message ?? message;
      } else if (typeof payload?.detail === "string") {
        message = payload.detail;
      } else if (payload?.code || payload?.message) {
        code = payload.code ?? code;
        message = payload.message ?? message;
      }
    } catch {
      // Fall back to default message.
    }
    throw new ApiError(response.status, code, message);
  }

  return (await response.json()) as T;
}

export async function fetchMe(): Promise<AuthMeResponse> {
  return apiFetch<AuthMeResponse>("/api/auth/me");
}

export async function fetchAuthProviders(): Promise<AuthProvidersResponse> {
  return apiFetch<AuthProvidersResponse>("/api/auth/providers");
}

export async function logoutSession(csrfToken?: string): Promise<void> {
  await apiFetch<{ ok: boolean }>("/api/auth/logout", {
    method: "POST",
    csrfToken,
  });
}

export async function lookupLatestRelease(params: {
  os: string;
  arch: string;
  channel: string;
  current_version: string;
}): Promise<ReleaseLookupResponse> {
  const qs = new URLSearchParams(params).toString();
  return apiFetch<ReleaseLookupResponse>(`/v1/releases/latest?${qs}`);
}
