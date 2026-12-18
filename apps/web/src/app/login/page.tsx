"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  KeyRound,
  Lock,
  Shield,
  UserCheck,
} from "lucide-react";
import {
  AuthProvidersResponse,
  DevAccountOption,
  fetchAuthProviders,
} from "@/lib/api";
import { LanguageToggle, useLocale } from "@/lib/i18n";
import { ThemeToggle } from "@/lib/theme";

const ERROR_MESSAGES: Record<string, { title: string; body: string; tone: "danger" | "warning" | "info" }> = {
  auth_failed: {
    title: "Xác thực không thành công",
    body: "Nhà cung cấp định danh đã từ chối yêu cầu hoặc trả về phản hồi không hợp lệ. Vui lòng thử lại.",
    tone: "danger",
  },
  invalid_state: {
    title: "Phiên xác thực không khớp (State)",
    body: "Mã trạng thái OIDC không khớp với trình duyệt hiện tại. Hãy bắt đầu đăng nhập lại từ đầu.",
    tone: "danger",
  },
  expired_state: {
    title: "Yêu cầu đăng nhập đã hết hạn",
    body: "Phiên khởi tạo OIDC/PKCE đã quá hạn hoặc đã được sử dụng một lần. Vui lòng thử lại.",
    tone: "warning",
  },
  account_inactive: {
    title: "Tài khoản đang tạm ngừng hoạt động",
    body: "Tài khoản của bạn hiện đang bị đình chỉ hoặc vô hiệu hóa. Liên hệ quản trị viên để được hỗ trợ.",
    tone: "danger",
  },
  session_expired: {
    title: "Phiên làm việc đã hết hạn",
    body: "Vì lý do bảo mật, phiên đăng nhập đã hết hiệu lực. Vui lòng đăng nhập lại để tiếp tục.",
    tone: "warning",
  },
  session_revoked: {
    title: "Phiên làm việc đã bị thu hồi",
    body: "Phiên cũ không còn hợp lệ (đã đăng xuất hoặc quyền đã thay đổi). Hãy tạo phiên đăng nhập mới.",
    tone: "warning",
  },
  unauthenticated: {
    title: "Yêu cầu đăng nhập",
    body: "Vui lòng xác thực tài khoản trước khi truy cập không gian làm việc được bảo vệ.",
    tone: "info",
  },
  logged_out: {
    title: "Đã đăng xuất an toàn",
    body: "Phiên làm việc trên máy chủ đã được thu hồi thành công.",
    tone: "info",
  },
};

const ROLE_LABELS: Record<DevAccountOption["role"], string> = {
  user: "Người dùng (/app)",
  staff: "Nhân viên (/staff)",
  admin: "Quản trị viên (/admin)",
};

function LoginContent() {
  const { locale } = useLocale();
  const searchParams = useSearchParams();
  const [providers, setProviders] = useState<AuthProvidersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<string | null>(null);

  const errorCode = searchParams.get("error") || searchParams.get("reason") || "";
  const nextPath = searchParams.get("next") || "";
  const banner = errorCode ? ERROR_MESSAGES[errorCode] : null;

  useEffect(() => {
    let active = true;
    fetchAuthProviders()
      .then((data) => {
        if (active) {
          setProviders(data);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (active) {
          setLoadError(
            err instanceof Error
              ? err.message
              : "Không thể kết nối tới dịch vụ xác thực Lexora.",
          );
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const buildOidcLoginHref = (accountEmail?: string, simulateError?: string) => {
    const params = new URLSearchParams();
    if (nextPath) params.set("next", nextPath);
    if (accountEmail) params.set("account", accountEmail);
    if (simulateError) params.set("simulate_error", simulateError);
    const qs = params.toString();
    return `/api/auth/login${qs ? `?${qs}` : ""}`;
  };

  return (
    <div className="min-h-screen bg-canvas px-4 py-8 text-ink sm:px-6 lg:px-8">
      <div className="mx-auto max-w-5xl">
        <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-4 py-2 text-xs font-medium text-ink-secondary transition-colors hover:border-primary hover:text-ink"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {locale === "vi" ? "Quay về trang giới thiệu" : "Back to landing page"}
            </span>
          </Link>
          <div className="flex items-center gap-2.5">
            <span className="hidden font-mono text-xs text-ink-muted sm:inline">
              OIDC · Authorization Code + PKCE
            </span>
            <ThemeToggle />
            <LanguageToggle compact />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          {/* Left editorial explanation */}
          <div className="flex flex-col justify-between rounded-[28px] bg-primary p-8 text-on-primary shadow-md lg:col-span-5 lg:p-10">
            <div>
              <p className="text-xs font-medium tracking-[0.16em] text-accent uppercase">
                XÁC THỰC & PHÂN QUYỀN MÁY CHỦ
              </p>
              <h1 className="mt-4 text-3xl font-light tracking-tight sm:text-4xl">
                Đăng nhập vào Lexora
              </h1>
              <p className="mt-4 text-sm leading-relaxed text-white/80">
                Danh tính và vai trò được xác minh hoàn toàn tại máy chủ thông
                qua cookie phiên HttpOnly và mã bảo vệ CSRF. Trình duyệt không
                bao giờ tự quyết định quyền truy cập.
              </p>
            </div>

            <ul className="mt-8 space-y-3 border-t border-white/15 pt-6 text-xs text-white/85">
              <li className="flex items-start gap-2.5">
                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                <span>Xác minh state, nonce, PKCE S256 và đổi mã phiên mới sau đăng nhập.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Shield className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                <span>Tự động điều hướng về đúng không gian làm việc theo vai trò được cấp.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                <span>Đăng xuất thu hồi phiên trực tiếp trong cơ sở dữ liệu máy chủ.</span>
              </li>
            </ul>
          </div>

          {/* Right auth card */}
          <div className="rounded-[28px] border border-border bg-surface p-6 shadow-sm sm:p-10 lg:col-span-7">
            <h2 className="text-xl font-medium text-ink">
              Chọn phương thức xác thực
            </h2>
            <p className="mt-1.5 text-sm text-ink-secondary">
              Hệ thống sẽ chuyển hướng tới dịch vụ định danh, xác minh mã ủy
              quyền một lần và thiết lập phiên làm việc an toàn.
            </p>

            {banner ? (
              <div
                role="alert"
                className={`mt-5 flex items-start gap-3 rounded-2xl border p-4 text-sm ${
                  banner.tone === "danger"
                    ? "border-danger/30 bg-danger-bg text-danger"
                    : banner.tone === "warning"
                      ? "border-warning/30 bg-warning-bg text-warning"
                      : "border-primary/25 bg-info-bg text-primary"
                }`}
              >
                {banner.tone === "info" ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <div>
                  <p className="font-semibold">{banner.title}</p>
                  <p className="mt-0.5 text-xs opacity-90">{banner.body}</p>
                </div>
              </div>
            ) : null}

            {loading ? (
              <div className="mt-6 space-y-3" aria-busy="true">
                <div className="h-14 animate-pulse rounded-xl bg-canvas" />
                <div className="h-14 animate-pulse rounded-xl bg-canvas" />
              </div>
            ) : loadError ? (
              <div
                role="alert"
                className="mt-6 rounded-2xl border border-danger/30 bg-danger-bg p-4 text-sm text-danger"
              >
                {loadError}
              </div>
            ) : providers?.auth_mode === "oidc" ? (
              <div className="mt-6 space-y-4">
                <a
                  href={buildOidcLoginHref()}
                  onClick={() => setSubmitting("oidc")}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3.5 text-sm font-medium text-on-primary transition-colors hover:bg-primary-hover"
                >
                  <span>
                    {submitting
                      ? "Đang chuyển hướng tới nhà cung cấp định danh..."
                      : "Tiếp tục với dịch vụ định danh OIDC"}
                  </span>
                  <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                </a>
              </div>
            ) : (
              <div className="mt-6 space-y-4">
                <div className="rounded-xl border border-warning/30 bg-warning-bg px-4 py-3 text-xs text-warning">
                  <strong>Môi trường phát triển cục bộ (Local Dev IdP):</strong>{" "}
                  Mô phỏng luồng OIDC Authorization Code + PKCE S256 đầy đủ do
                  chưa cấu hình credential nhà cung cấp định danh thật. Chế độ
                  này bị khóa cứng khi chạy ở chế độ production.
                </div>

                <div className="space-y-2.5">
                  {providers?.dev_accounts.map((acc) => (
                    <a
                      key={acc.email}
                      href={buildOidcLoginHref(acc.email)}
                      onClick={() => setSubmitting(acc.email)}
                      className="flex w-full items-center justify-between gap-4 rounded-2xl border border-border bg-surface-muted px-4 py-3.5 text-left transition-colors hover:border-primary hover:bg-canvas"
                    >
                      <div className="flex items-center gap-3">
                        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary">
                          <UserCheck className="h-5 w-5" aria-hidden="true" />
                        </span>
                        <div>
                          <p className="text-sm font-semibold text-ink">
                            {acc.display_name}
                          </p>
                          <p className="font-mono text-xs text-ink-muted">
                            {acc.email}
                          </p>
                          <p className="mt-0.5 text-xs text-ink-secondary">
                            {ROLE_LABELS[acc.role]} · {acc.note}
                          </p>
                        </div>
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary px-3.5 py-1.5 text-xs font-medium text-on-primary">
                        <span>
                          {submitting === acc.email ? "Đang vào..." : "Đăng nhập"}
                        </span>
                        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                    </a>
                  ))}
                </div>

                <div className="border-t border-border pt-4">
                  <a
                    href={buildOidcLoginHref(undefined, "access_denied")}
                    onClick={() => setSubmitting("access_denied")}
                    className="inline-flex items-center gap-2 text-xs font-medium text-ink-muted underline-offset-4 hover:text-danger hover:underline"
                  >
                    Thử kịch bản đăng nhập thất bại (IdP trả về access_denied)
                  </a>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-canvas text-sm text-ink-secondary">
          Đang tải trang xác thực...
        </div>
      }
    >
      <LoginContent />
    </Suspense>
  );
}
