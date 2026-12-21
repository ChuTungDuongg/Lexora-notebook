"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  Bookmark,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Compass,
  FileText,
  Languages,
  UserCheck,
} from "lucide-react";
import {
  AuthProvidersResponse,
  DevAccountOption,
  fetchAuthProviders,
} from "@/lib/api";
import { LanguageToggle, Locale, useLocale } from "@/lib/i18n";
import { ThemeToggle } from "@/lib/theme";

type BannerTone = "danger" | "warning" | "info";
type BannerCopy = { title: string; body: string; tone: BannerTone };

const ERROR_MESSAGES: Record<string, { vi: BannerCopy; en: BannerCopy }> = {
  auth_failed: {
    vi: {
      title: "Xác thực không thành công",
      body: "Nhà cung cấp định danh đã từ chối yêu cầu hoặc trả về phản hồi không hợp lệ. Vui lòng thử lại.",
      tone: "danger",
    },
    en: {
      title: "Authentication failed",
      body: "The identity provider rejected the request or returned an invalid response. Please try again.",
      tone: "danger",
    },
  },
  invalid_state: {
    vi: {
      title: "Phiên xác thực không khớp (State)",
      body: "Mã trạng thái OIDC không khớp với trình duyệt hiện tại. Hãy bắt đầu đăng nhập lại từ đầu.",
      tone: "danger",
    },
    en: {
      title: "Sign-in state mismatch",
      body: "The OIDC state parameter did not match this browser session. Please start signing in again.",
      tone: "danger",
    },
  },
  expired_state: {
    vi: {
      title: "Yêu cầu đăng nhập đã hết hạn",
      body: "Phiên khởi tạo OIDC/PKCE đã quá hạn hoặc đã được sử dụng một lần. Vui lòng thử lại.",
      tone: "warning",
    },
    en: {
      title: "Sign-in request expired",
      body: "The OIDC/PKCE initiation session expired or was already used. Please try again.",
      tone: "warning",
    },
  },
  account_inactive: {
    vi: {
      title: "Tài khoản đang tạm ngừng hoạt động",
      body: "Tài khoản của bạn hiện đang bị đình chỉ hoặc vô hiệu hóa. Liên hệ quản trị viên để được hỗ trợ.",
      tone: "danger",
    },
    en: {
      title: "Account inactive",
      body: "This account is currently suspended or disabled. Contact an administrator for assistance.",
      tone: "danger",
    },
  },
  session_expired: {
    vi: {
      title: "Phiên làm việc đã hết hạn",
      body: "Vì lý do bảo mật, phiên đăng nhập đã hết hiệu lực. Vui lòng đăng nhập lại để tiếp tục.",
      tone: "warning",
    },
    en: {
      title: "Your session has expired",
      body: "Choose an account below to start a new session and continue.",
      tone: "warning",
    },
  },
  session_revoked: {
    vi: {
      title: "Phiên làm việc đã bị thu hồi",
      body: "Phiên cũ không còn hợp lệ (đã đăng xuất hoặc quyền đã thay đổi). Hãy tạo phiên đăng nhập mới.",
      tone: "warning",
    },
    en: {
      title: "Your session was revoked",
      body: "Choose an account below to start a new session and continue.",
      tone: "warning",
    },
  },
  unauthenticated: {
    vi: {
      title: "Yêu cầu đăng nhập",
      body: "Vui lòng xác thực tài khoản trước khi truy cập không gian làm việc được bảo vệ.",
      tone: "info",
    },
    en: {
      title: "Sign in to continue",
      body: "Choose an account below to start a new session and continue.",
      tone: "info",
    },
  },
  logged_out: {
    vi: {
      title: "Đã đăng xuất an toàn",
      body: "Phiên làm việc trên máy chủ đã được thu hồi thành công.",
      tone: "info",
    },
    en: {
      title: "Signed out",
      body: "Your previous session has ended.",
      tone: "info",
    },
  },
};

const ROLE_LABELS: Record<Locale, Record<DevAccountOption["role"], string>> = {
  vi: {
    user: "Người dùng (/app)",
    staff: "Nhân viên (/staff)",
    admin: "Quản trị viên (/admin)",
  },
  en: {
    user: "User (/app)",
    staff: "Staff (/staff)",
    admin: "Admin (/admin)",
  },
};

function LoginContent() {
  const { locale } = useLocale();
  const vi = locale === "vi";
  const searchParams = useSearchParams();
  const [providers, setProviders] = useState<AuthProvidersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<string | null>(null);

  const errorCode = searchParams.get("error") || searchParams.get("reason") || "";
  const nextPath = searchParams.get("next") || "";
  const bannerEntry = errorCode ? ERROR_MESSAGES[errorCode] : null;
  const banner = bannerEntry ? bannerEntry[locale] : null;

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
            err instanceof Error && err.message
              ? err.message
              : "__auth_unavailable__",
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
    <div className="min-h-screen bg-canvas px-4 py-6 text-ink sm:px-6 sm:py-8 lg:px-8">
      <div className="mx-auto max-w-5xl">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 sm:mb-8">
          <Link
            href="/"
            className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-4 py-2 text-xs font-medium text-ink-secondary transition-colors hover:border-primary hover:text-ink"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {vi ? "Quay về trang giới thiệu" : "Back to landing page"}
            </span>
          </Link>
          <div className="flex items-center gap-2.5">
            <span className="hidden font-mono text-xs text-ink-muted sm:inline">
              Lexora · Research Studio
            </span>
            <ThemeToggle />
            <LanguageToggle compact />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-stretch lg:gap-8">
          {/* Left editorial + non-interactive bilingual reader preview + source-highlight card */}
          <div className="lx-dot-grid relative flex min-w-0 flex-col gap-5 overflow-hidden rounded-[28px] border border-primary/20 bg-surface p-6 shadow-sm sm:gap-6 sm:p-8 lg:col-span-5 lg:h-full">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-gradient-to-br from-primary-soft/70 via-transparent to-secondary-soft/45"
            />
            <div className="relative flex flex-col gap-5 sm:gap-6">
              <div>
                <p className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium tracking-widest text-primary uppercase">
                  <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden="true" />
                  LEXORA / RESEARCH STUDIO
                </p>
                <h1 className="mt-3 text-3xl leading-[1.12] font-semibold tracking-tight text-ink sm:text-4xl">
                  {vi ? "Tiếp tục mạch đọc." : "Pick up where you left off."}
                </h1>
                <p className="mt-3 text-sm leading-6 text-ink-secondary">
                  {vi
                    ? "Tài liệu, bản dịch và ghi chú của bạn trong một không gian yên tĩnh."
                    : "Your documents, translations and notes in one quiet workspace."}
                </p>
              </div>

              {/* Decorative two-page bilingual reader preview */}
              <div
                aria-hidden="true"
                className="pointer-events-none select-none rounded-2xl border border-primary/15 bg-primary-soft/35 p-2"
              >
                <div className="lx-product-preview overflow-hidden rounded-xl border border-primary/20 bg-surface shadow-sm">
                  <div className="flex items-center justify-between gap-2 border-b border-primary/15 bg-primary-soft/65 px-3 py-2 text-[11px]">
                    <span className="flex min-w-0 items-center gap-1.5 font-medium text-ink">
                      <FileText className="h-3.5 w-3.5 shrink-0 text-primary" />
                      <span className="truncate">Light-and-Color.pdf</span>
                    </span>
                    <span className="shrink-0 rounded-md bg-accent px-1.5 py-0.5 font-mono text-[10px] font-medium text-on-accent">
                      EN → VI
                    </span>
                  </div>

                  <div className="grid grid-cols-2 divide-x divide-primary/15">
                    <div className="min-w-0 p-3">
                      <p className="font-mono text-[9px] font-semibold tracking-wider text-secondary uppercase">
                        ORIGINAL · EN
                      </p>
                      <div className="mt-2 space-y-1.5">
                        <div className="h-1.5 w-full rounded-full bg-secondary/20" />
                        <div className="h-1.5 w-4/5 rounded-full bg-secondary/15" />
                      </div>
                      <div className="mt-2.5 rounded-md border-l-2 border-primary bg-primary-soft/85 px-2 py-1.5">
                        <p className="text-[11px] leading-4 font-medium text-ink">
                          Meaning stays anchored to its source sentence.
                        </p>
                      </div>
                      <div className="mt-2.5 space-y-1.5">
                        <div className="h-1.5 w-11/12 rounded-full bg-secondary/15" />
                        <div className="h-1.5 w-2/3 rounded-full bg-secondary/10" />
                      </div>
                    </div>

                    <div className="min-w-0 bg-primary-soft/20 p-3">
                      <p className="font-mono text-[9px] font-semibold tracking-wider text-primary uppercase">
                        {vi ? "BẢN DỊCH · VI" : "VIETNAMESE · VI"}
                      </p>
                      <div className="mt-2 space-y-1.5">
                        <div className="h-1.5 w-full rounded-full bg-primary/20" />
                        <div className="h-1.5 w-3/4 rounded-full bg-primary/15" />
                      </div>
                      <div className="mt-2.5 rounded-md border-l-2 border-primary bg-primary-soft px-2 py-1.5">
                        <p className="text-[11px] leading-4 font-medium text-ink">
                          Ý nghĩa luôn neo đúng theo từng câu gốc.
                        </p>
                      </div>
                      <div className="mt-2.5 space-y-1.5">
                        <div className="h-1.5 w-5/6 rounded-full bg-primary/15" />
                        <div className="h-1.5 w-3/5 rounded-full bg-primary/10" />
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-primary/15 bg-secondary-soft/55 px-3 py-1.5 text-[10px] text-ink-secondary">
                    <span className="inline-flex min-w-0 items-center gap-1 truncate font-mono text-primary">
                      <Compass className="h-3 w-3 shrink-0" />
                      <span className="truncate">p.03 · bbox</span>
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-1">
                      <Languages className="h-3 w-3 shrink-0 text-secondary" />
                      <span>{vi ? "Song ngữ đồng bộ" : "Synced bilingual"}</span>
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Bounded complementary source-highlight study card */}
            <div
              aria-hidden="true"
              className="pointer-events-none relative flex min-h-0 flex-1 flex-col rounded-2xl border border-warning/20 bg-warning-bg/35 p-2 select-none"
            >
              <div className="flex h-full min-w-0 flex-col justify-between overflow-hidden rounded-xl border border-warning/25 bg-surface shadow-xs">
                <div className="flex items-center justify-between gap-2 border-b border-warning/15 bg-warning-bg/65 px-3 py-2 text-[11px]">
                  <span className="flex min-w-0 items-center gap-1.5 font-medium text-ink">
                    <Bookmark className="h-3.5 w-3.5 shrink-0 text-warning" />
                    <span className="truncate">
                      {vi ? "Thẻ trích dẫn" : "Source highlight"}
                    </span>
                  </span>
                  <span className="shrink-0 rounded-md border border-warning/20 bg-surface/80 px-1.5 py-0.5 font-mono text-[10px] font-medium text-warning">
                    p.03 · #02
                  </span>
                </div>

                <div className="flex flex-1 flex-col justify-center gap-2 p-3">
                  <div className="rounded-lg border-l-2 border-warning bg-warning-bg/55 px-2.5 py-2">
                    <p className="text-[11px] leading-4 font-medium text-ink">
                      “Refraction bends light across each medium boundary.”
                    </p>
                    <p className="mt-1 text-[11px] leading-4 text-ink-secondary">
                      Khúc xạ bẻ cong ánh sáng qua từng ranh giới môi trường.
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-warning/15 bg-warning-bg/35 px-3 py-1.5 text-[10px] text-ink-secondary">
                  <span className="inline-flex min-w-0 items-center gap-1.5 truncate font-mono text-warning">
                    <BookOpen className="h-3 w-3 shrink-0" />
                    <span className="truncate">bbox 60,325 → 550,435</span>
                  </span>
                  <span className="shrink-0 rounded-md border border-warning/25 bg-surface px-1.5 py-0.5 font-mono text-[10px] text-warning">
                    v2
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Right auth card */}
          <div className="rounded-[28px] border border-border bg-surface p-6 shadow-sm sm:p-8 lg:col-span-7 lg:p-10">
            <h2 className="text-xl font-semibold text-ink">
              {vi ? "Đăng nhập vào Lexora" : "Sign in to Lexora"}
            </h2>
            <p className="mt-1.5 text-sm text-ink-secondary">
              {vi
                ? "Xác thực qua dịch vụ định danh để thiết lập phiên làm việc an toàn."
                : "Sign in through the identity provider to start a secure session."}
            </p>

            {banner ? (
              <div
                role="alert"
                className={`mt-5 flex items-start gap-3 rounded-2xl border p-4 text-sm ${
                  banner.tone === "danger"
                    ? "border-danger/30 bg-danger-bg text-danger"
                    : banner.tone === "warning"
                      ? "border-warning/30 bg-warning-bg text-warning"
                      : "border-info/30 bg-info-bg text-info"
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
                {loadError === "__auth_unavailable__"
                  ? vi
                    ? "Không thể kết nối tới dịch vụ xác thực Lexora."
                    : "Unable to connect to the Lexora authentication service."
                  : loadError}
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
                      ? vi
                        ? "Đang chuyển hướng tới nhà cung cấp định danh..."
                        : "Redirecting to identity provider..."
                      : vi
                        ? "Tiếp tục với dịch vụ định danh OIDC"
                        : "Continue with OIDC identity provider"}
                  </span>
                  <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                </a>
              </div>
            ) : (
              <div className="mt-6 space-y-4">
                <details className="group rounded-xl border border-warning/30 bg-warning-bg px-3.5 py-2.5 text-xs text-warning">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
                    <span className="leading-5">
                      <strong className="font-semibold">Local Dev IdP:</strong>{" "}
                      {vi
                        ? "Tài khoản phát triển cục bộ (tự tắt trên production)."
                        : "Local development accounts (disabled in production)."}
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-1 font-medium underline-offset-2 group-hover:underline">
                      <span>{vi ? "Chi tiết" : "Details"}</span>
                      <ChevronDown
                        className="h-3.5 w-3.5 transition-transform group-open:rotate-180"
                        aria-hidden="true"
                      />
                    </span>
                  </summary>
                  <p className="mt-2 border-t border-warning/20 pt-2 leading-5 opacity-90">
                    {vi
                      ? "Mô phỏng đầy đủ luồng OIDC Authorization Code + PKCE S256 khi chưa cấu hình credential nhà cung cấp định danh thật."
                      : "Simulates the full OIDC Authorization Code + PKCE S256 flow when external IdP credentials are not configured."}
                  </p>
                </details>

                <div className="space-y-2.5">
                  {providers?.dev_accounts.map((acc) => (
                    <a
                      key={acc.email}
                      href={buildOidcLoginHref(acc.email)}
                      onClick={() => setSubmitting(acc.email)}
                      className="flex w-full flex-col gap-3 rounded-2xl border border-border bg-surface-muted px-4 py-3.5 text-left transition-colors hover:border-primary hover:bg-canvas sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <span className="mt-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary">
                          <UserCheck className="h-5 w-5" aria-hidden="true" />
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-semibold text-ink">
                              {acc.display_name}
                            </p>
                            <span className="inline-flex items-center rounded-md border border-border bg-surface px-2 py-0.5 font-mono text-[11px] font-medium text-primary">
                              {ROLE_LABELS[locale][acc.role]}
                            </span>
                          </div>
                          <p className="mt-0.5 truncate font-mono text-xs text-ink-muted">
                            {acc.email}
                          </p>
                          {acc.note ? (
                            <p className="mt-1 text-xs text-ink-secondary">
                              {acc.note}
                            </p>
                          ) : null}
                        </div>
                      </div>
                      <span className="inline-flex shrink-0 items-center justify-center gap-1 self-start rounded-full bg-primary px-3.5 py-1.5 text-xs font-medium text-on-primary sm:self-center">
                        <span>
                          {submitting === acc.email
                            ? vi
                              ? "Đang vào..."
                              : "Signing in..."
                            : vi
                              ? "Đăng nhập"
                              : "Sign in"}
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
                    {vi
                      ? "Thử kịch bản đăng nhập thất bại (IdP trả về access_denied)"
                      : "Test failed sign-in flow (IdP returns access_denied)"}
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
