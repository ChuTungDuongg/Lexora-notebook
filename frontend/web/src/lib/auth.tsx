"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ApiError, AuthMeResponse, fetchMe, logoutSession } from "./api";

export type AuthStatus =
  | "loading"
  | "authenticated"
  | "unauthenticated"
  | "session_expired"
  | "forbidden"
  | "error";

export interface UseAuthGuardResult {
  status: AuthStatus;
  session: AuthMeResponse | null;
  errorMessage: string | null;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

/**
 * Resolves identity strictly from server-side /api/auth/me before rendering workspace content.
 * Never trusts client-stored roles or query parameters.
 */
export function useAuthGuard(allowedRoles: Array<"user" | "staff" | "admin">): UseAuthGuardResult {
  const router = useRouter();
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [session, setSession] = useState<AuthMeResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const rolesKey = allowedRoles.join(",");

  useEffect(() => {
    let cancelled = false;

    fetchMe()
      .then((me) => {
        if (cancelled) return;
        const allowed = rolesKey.split(",");
        if (!allowed.includes(me.user.role)) {
          setSession(me);
          setStatus("forbidden");
          router.replace("/forbidden");
          return;
        }
        setSession(me);
        setErrorMessage(null);
        setStatus("authenticated");
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) {
          setSession(null);
          const isExpired = err.code === "session_expired" || err.code === "session_revoked";
          setStatus(isExpired ? "session_expired" : "unauthenticated");
          const reason = isExpired ? err.code : "unauthenticated";
          const currentPath =
            typeof window !== "undefined" ? window.location.pathname : "";
          router.replace(
            `/login?reason=${encodeURIComponent(reason)}&next=${encodeURIComponent(currentPath)}`,
          );
          return;
        }
        if (err instanceof ApiError && err.status === 403) {
          setStatus("forbidden");
          router.replace("/forbidden");
          return;
        }
        setStatus("error");
        setErrorMessage(
          err instanceof Error ? err.message : "Không thể kiểm tra phiên đăng nhập.",
        );
      });

    return () => {
      cancelled = true;
    };
  }, [rolesKey, router, reloadNonce]);

  const refresh = useCallback(async () => {
    setStatus("loading");
    setErrorMessage(null);
    setReloadNonce((n) => n + 1);
  }, []);

  const logout = useCallback(async () => {
    try {
      await logoutSession(session?.csrf_token);
    } finally {
      setSession(null);
      router.replace("/login?reason=logged_out");
    }
  }, [router, session?.csrf_token]);

  return { status, session, errorMessage, refresh, logout };
}
