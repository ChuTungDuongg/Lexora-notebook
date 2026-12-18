"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, LogOut, ShieldAlert } from "lucide-react";
import { AuthMeResponse, fetchMe, logoutSession } from "@/lib/api";
import { LanguageToggle, useLocale } from "@/lib/i18n";
import { ThemeToggle } from "@/lib/theme";

export default function ForbiddenPage() {
  const { locale } = useLocale();
  const router = useRouter();
  const [me, setMe] = useState<AuthMeResponse | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    fetchMe()
      .then(setMe)
      .catch(() => setMe(null));
  }, []);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await logoutSession(me?.csrf_token);
    } finally {
      router.replace("/login?reason=logged_out");
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4 py-12 text-ink">
      <div className="w-full max-w-lg rounded-[28px] border border-border bg-surface p-8 text-center shadow-md sm:p-10">
        <div className="mb-4 flex items-center justify-end gap-2">
          <ThemeToggle />
          <LanguageToggle compact />
        </div>
        <div className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-danger-bg text-danger">
          <ShieldAlert className="h-7 w-7" aria-hidden="true" />
        </div>
        <p className="mt-5 font-mono text-xs font-semibold tracking-[0.16em] text-danger uppercase">
          {locale === "vi" ? "HTTP 403 · TRUY CẬP BỊ TỪ CHỐI" : "HTTP 403 · ACCESS DENIED"}
        </p>
        <h1 className="mt-2 text-2xl font-medium tracking-tight text-ink sm:text-3xl">
          {locale === "vi"
            ? "Bạn không có quyền mở khu vực này"
            : "You do not have permission to open this workspace"}
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-ink-secondary">
          Quyền truy cập được xác thực trực tiếp trên máy chủ theo vai trò và
          phạm vi công việc còn hiệu lực. Mọi yêu cầu vượt quyền đều bị chặn và
          ghi nhật ký kiểm tra.
        </p>

        {me ? (
          <div className="mt-6 rounded-2xl border border-border bg-surface-muted p-4 text-left text-xs text-ink-secondary">
            <p>
              <strong className="text-ink">Tài khoản hiện tại:</strong>{" "}
              {me.user.display_name} ({me.user.email})
            </p>
            <p className="mt-1">
              <strong className="text-ink">Vai trò được máy chủ cấp:</strong>{" "}
              <span className="font-mono uppercase text-primary">
                {me.user.role}
              </span>
            </p>
          </div>
        ) : null}

        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          <Link
            href={me?.workspace_home ?? "/login"}
            className="inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-on-primary transition-colors hover:bg-primary-hover"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>
              {me ? "Quay về không gian được phép" : "Đi tới trang đăng nhập"}
            </span>
          </Link>
          {me ? (
            <button
              type="button"
              disabled={loggingOut}
              onClick={handleLogout}
              className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-5 py-2.5 text-sm font-medium text-ink-secondary transition-colors hover:border-danger hover:text-danger disabled:opacity-60"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>{loggingOut ? "Đang đăng xuất..." : "Đăng xuất"}</span>
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
