"use client";
import { workspaceText } from "@/lib/workspace-copy";
import { useLocale } from "@/lib/i18n";

import { ReactNode, useEffect, useState } from "react";
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
} from "lucide-react";
import { Avatar, Badge, Button, Sheet } from "@/components/ui";
import { AuthMeResponse } from "@/lib/api";
import { LanguageToggle } from "@/lib/i18n";
import { ThemeToggle } from "@/lib/theme";
import { cn } from "@/lib/utils";

export const ADMIN_VIEWS = [
  { id: "overview", label: "Tổng quan" },
  { id: "users", label: "Người dùng", group: "Tài khoản và quyền" },
  {
    id: "staff-grants",
    label: "Nhân viên và quyền",
    group: "Tài khoản và quyền",
  },
  {
    id: "resource-grants",
    label: "Quyền truy cập tài liệu",
    group: "Tài khoản và quyền",
  },
  { id: "models", label: "Mô hình AI", group: "Vận hành AI" },
  { id: "mlops", label: "MLOps", group: "Vận hành AI" },
  { id: "provider-keys", label: "API Keys", group: "Vận hành AI" },
  { id: "finops", label: "FinOps", group: "Chi phí và hạn mức" },
  { id: "plans", label: "Gói và hạn mức", group: "Chi phí và hạn mức" },
  { id: "monitoring", label: "Monitoring", group: "Hệ thống" },
  { id: "releases", label: "Phiên bản Desktop", group: "Hệ thống" },
  {
    id: "audit-logs",
    label: "Nhật ký kiểm toán và truy cập",
    group: "Hệ thống",
  },
];

export function AdminShell({
  session,
  view,
  onSelect,
  onRefresh,
  refreshing,
  logout,
  children,
}: {
  session: AuthMeResponse;
  view: string;
  onSelect: (id: string) => void;
  onRefresh: () => void;
  refreshing: boolean;
  logout: () => Promise<void>;
  children: ReactNode;
}) {
  const { locale } = useLocale();
  const t = (text: string) => workspaceText(locale, text);
  const [collapsed, setCollapsed] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [groups, setGroups] = useState<string[]>([]);
  const active = ADMIN_VIEWS.find((v) => v.id === view) ?? ADMIN_VIEWS[0];
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        const saved: string[] = JSON.parse(
          localStorage.getItem(`lexora.admin.groups.${session.user.id}`) ||
            "[]",
        );
        setGroups([
          ...new Set([...saved, ...(active.group ? [active.group] : [])]),
        ]);
      } catch {
        setGroups(active.group ? [active.group] : []);
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [session.user.id, active.group]);
  const toggle = (group: string) => {
    const next = groups.includes(group)
      ? groups.filter((g) => g !== group)
      : [...groups, group];
    setGroups(next);
    localStorage.setItem(
      `lexora.admin.groups.${session.user.id}`,
      JSON.stringify(next),
    );
  };
  const item = (id: string, label: string) => (
    <a
      key={id}
      href={`?view=${id}`}
      aria-current={view === id ? "page" : undefined}
      onClick={(e) => {
        e.preventDefault();
        onSelect(id);
        setMobileOpen(false);
      }}
      className={cn(
        "block rounded-lg px-3 py-2.5 text-sm no-underline focus-visible:outline-2 focus-visible:outline-primary",
        view === id
          ? "bg-primary-soft font-semibold text-primary"
          : "text-ink-secondary hover:bg-canvas hover:text-ink",
      )}
    >
      {t(label)}
    </a>
  );
  const navigation = (
    <nav aria-label={t("Điều hướng quản trị")} className="space-y-2 p-3">
      {item("overview", t("Tổng quan"))}
      {[...new Set(ADMIN_VIEWS.flatMap((v) => (v.group ? [v.group] : [])))].map(
        (group) => {
          const open = groups.includes(group);
          return (
            <div key={group}>
              <button
                type="button"
                aria-expanded={open}
                onClick={() => toggle(group)}
                className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-left text-xs font-semibold text-ink-muted hover:bg-canvas focus-visible:outline-2 focus-visible:outline-primary"
              >
                {open ? (
                  <ChevronDown size={14} aria-hidden />
                ) : (
                  <ChevronRight size={14} aria-hidden />
                )}
                {open ? (
                  <FolderOpen size={16} className="text-primary" aria-hidden />
                ) : (
                  <Folder size={16} className="text-primary" aria-hidden />
                )}
                {t(group)}
              </button>
              {open ? (
                <div className="ml-4 space-y-1 border-l border-border pl-2">
                  {ADMIN_VIEWS.filter((v) => v.group === group).map((v) =>
                    item(v.id, v.label),
                  )}
                </div>
              ) : null}
            </div>
          );
        },
      )}
    </nav>
  );
  return (
    <div className="lx-dot-grid flex min-h-dvh bg-canvas text-ink">
      <aside
        aria-label={t("Thư mục quản trị")}
        className={cn(
          "sticky top-0 hidden h-dvh shrink-0 overflow-y-auto border-r border-border bg-surface md:block",
          collapsed ? "w-16" : "w-64",
        )}
      >
        <div className="flex h-16 items-center justify-between gap-2 border-b border-border px-3">
          {!collapsed ? (
            <BookOpen className="shrink-0 text-primary" size={23} aria-hidden />
          ) : null}
          {!collapsed ? (
            <span className="flex-1 text-xl font-bold text-primary">
              Lexora
            </span>
          ) : null}
          <button
            type="button"
            aria-label={
              collapsed ? t("Mở rộng điều hướng") : t("Thu gọn điều hướng")
            }
            onClick={() => setCollapsed(!collapsed)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border text-ink-secondary"
          >
            {collapsed ? (
              <PanelLeftOpen size={18} aria-hidden />
            ) : (
              <PanelLeftClose size={18} aria-hidden />
            )}
          </button>
        </div>
        {!collapsed ? navigation : null}
      </aside>
      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 border-b border-border bg-surface px-4 lg:px-6">
          <div className="flex min-h-16 flex-wrap items-center justify-between gap-2 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <button
                aria-label={t("Mở menu quản trị")}
                onClick={() => setMobileOpen(true)}
                className="rounded-lg border border-border p-2 md:hidden"
              >
                <Menu size={18} aria-hidden />
              </button>
              <Badge>{t("Quản trị")}</Badge>
              <span className="hidden text-ink-muted sm:inline">/</span>
              <span className="max-w-56 truncate text-sm font-medium">
                {t(active.label)}
              </span>
            </div>
            <nav
              aria-label={t("Điều hướng nhanh quản trị")}
              className="no-scrollbar hidden items-center gap-1 overflow-x-auto lg:flex"
            >
              {[
                "overview",
                "finops",
                "monitoring",
                "mlops",
                "provider-keys",
                "users",
                "audit-logs",
              ].map((id) => {
                const itemDef = ADMIN_VIEWS.find((v) => v.id === id);
                if (!itemDef) return null;
                const isActive = view === id;
                return (
                  <a
                    key={id}
                    href={`?view=${id}`}
                    aria-current={isActive ? "page" : undefined}
                    onClick={(e) => {
                      e.preventDefault();
                      onSelect(id);
                    }}
                    className={cn(
                      "whitespace-nowrap border-b-2 px-3 py-2 text-xs font-medium no-underline transition-colors",
                      isActive
                        ? "border-primary font-semibold text-ink"
                        : "border-transparent text-ink-muted hover:text-ink",
                    )}
                  >
                    {t(itemDef.label)}
                  </a>
                );
              })}
            </nav>
            <div className="flex items-center gap-2">
            <ThemeToggle />
            <LanguageToggle compact />
            <div className="hidden sm:block">
              <Avatar name={session.user.display_name} />
            </div>
            <Button
              variant="secondary"
              onClick={() => void logout()}
              className="!px-2.5"
            >
              <LogOut size={15} aria-hidden />
              <span className="hidden lg:inline">{t("Đăng xuất")}</span>
            </Button>
          </div>
          </div>
        </header>
        <main
          id="main-content"
          className="mx-auto max-w-[1440px] space-y-5 p-4 lg:p-6"
        >
          <div className="flex items-center justify-between gap-3">
            <div>
              <h1 className="text-xl font-semibold tracking-tight">
                {t(active.label)}
              </h1>
              <p className="mt-1 text-xs text-ink-muted">
                {t("Dữ liệu nội bộ · Quyền quản trị được kiểm tra tại máy chủ")}
              </p>
            </div>
            <Button
              variant="secondary"
              onClick={onRefresh}
              disabled={refreshing}
            >
              <RefreshCw
                size={15}
                className={refreshing ? "animate-spin" : ""}
                aria-hidden
              />
              <span>{t("Làm mới")}</span>
            </Button>
          </div>
          {children}
        </main>
      </div>
      <Sheet
        open={mobileOpen}
        side="left"
        title={t("Lexora · Quản trị")}
        onClose={() => setMobileOpen(false)}
      >
        {navigation}
      </Sheet>
    </div>
  );
}
