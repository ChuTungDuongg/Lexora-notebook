"use client";

import Link from "next/link";
import {
  BookOpen,
  ChevronRight,
  Clock,
  Download,
  Folder,
  FolderOpen,
  Library,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
} from "lucide-react";
import { Avatar } from "@/components/ui";
import { AuthMeResponse, DocumentItem, NotebookItem } from "@/lib/api";
import { LanguageToggle, useLocale } from "@/lib/i18n";
import { ThemeToggle } from "@/lib/theme";
import { cn } from "@/lib/utils";

export type UserNavSection =
  | "library"
  | "chat"
  | "recent"
  | "stats"
  | "ai-settings"
  | "account"
  | "desktop";

export function LibrarySidebar({
  session,
  notebooks,
  recentDocs,
  section,
  activeNotebookId,
  collapsed,
  onToggleCollapse,
  onSelectSection,
  onOpenNotebook,
  onLogout,
}: {
  session: AuthMeResponse;
  notebooks: NotebookItem[];
  recentDocs: DocumentItem[];
  section: UserNavSection;
  activeNotebookId: string | null;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onSelectSection: (section: UserNavSection) => void;
  onOpenNotebook: (notebookId: string) => void;
  onLogout: () => Promise<void>;
}) {
  const { locale } = useLocale();

  return (
    <aside
      aria-label={locale === "vi" ? "Điều hướng thư viện" : "Library navigation"}
      className={cn(
        "flex h-full shrink-0 flex-col border-r border-border bg-surface transition-[width] duration-200",
        collapsed ? "w-[68px]" : "w-[244px]",
      )}
    >
      {/* Brand header */}
      <div className="flex h-14 items-center justify-between border-b border-border px-3.5">
        {!collapsed ? (
          <div className="flex items-center gap-2 overflow-hidden">
            <BookOpen className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
            <span className="text-[17px] font-bold tracking-tight text-primary">Lexora</span>
          </div>
        ) : (
          <span className="mx-auto inline-flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-xs font-bold text-on-primary">
            L
          </span>
        )}
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label={
            collapsed
              ? locale === "vi"
                ? "Mở rộng thanh điều hướng"
                : "Expand sidebar"
              : locale === "vi"
                ? "Thu gọn thanh điều hướng"
                : "Collapse sidebar"
          }
          title={collapsed ? "Mở rộng" : "Thu gọn"}
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-canvas hover:text-ink"
        >
          {collapsed ? (
            <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
          ) : (
            <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* Main navigation */}
      <div className="flex-1 overflow-y-auto px-2.5 py-3">
        <nav className="space-y-1">
          <button
            type="button"
            aria-current={section === "library" && !activeNotebookId ? "page" : undefined}
            onClick={() => onSelectSection("library")}
            className={cn(
              "flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13px] font-medium transition-colors",
              section === "library" && !activeNotebookId
                ? "bg-primary-soft text-primary"
                : "text-ink-secondary hover:bg-canvas hover:text-ink",
            )}
          >
            <Library className="h-4 w-4 shrink-0" aria-hidden="true" />
            {!collapsed ? <span>{locale === "vi" ? "Thư viện" : "Library"}</span> : null}
          </button>

          {/* Nested notebooks list */}
          {!collapsed ? (
            <div className="pt-2">
              <div className="flex items-center justify-between px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                <span>{locale === "vi" ? "Notebooks" : "Notebooks"}</span>
                <span className="font-mono text-[10px]">{notebooks.length}</span>
              </div>
              <div className="space-y-0.5 border-l border-border/80 pl-2 ml-3">
                {notebooks.map((nb) => {
                  const isActive = section === "library" && activeNotebookId === nb.id;
                  return (
                    <button
                      key={nb.id}
                      type="button"
                      aria-current={isActive ? "page" : undefined}
                      onClick={() => onOpenNotebook(nb.id)}
                      className={cn(
                        "flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12.5px] transition-colors",
                        isActive
                          ? "bg-primary-soft font-semibold text-primary shadow-xs"
                          : "text-ink-secondary hover:bg-canvas hover:text-ink",
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        {isActive ? (
                          <FolderOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        ) : (
                          <Folder className="h-3.5 w-3.5 shrink-0 opacity-75" aria-hidden="true" />
                        )}
                        <span className="truncate">{nb.title}</span>
                      </span>
                      <span className="font-mono text-[10px] text-ink-muted">
                        {nb.document_count}
                      </span>
                    </button>
                  );
                })}
                {!notebooks.length ? (
                  <p className="px-2 py-1.5 text-xs text-ink-muted">
                    {locale === "vi" ? "Chưa có notebook" : "No notebooks yet"}
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Recent documents quick links */}
          {!collapsed && recentDocs.length > 0 ? (
            <div className="pt-4">
              <div className="flex items-center gap-1.5 px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                <Clock className="h-3 w-3" aria-hidden="true" />
                <span>{locale === "vi" ? "Gần đây" : "Recent"}</span>
              </div>
              <div className="space-y-0.5">
                {recentDocs.slice(0, 4).map((doc) => (
                  <Link
                    key={doc.id}
                    href={`/app/notebooks/${encodeURIComponent(doc.notebook_id)}/documents/${encodeURIComponent(doc.id)}`}
                    className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] text-ink-secondary no-underline transition-colors hover:bg-canvas hover:text-ink"
                  >
                    <span className="truncate">{doc.title}</span>
                    <ChevronRight className="h-3 w-3 shrink-0 opacity-50" aria-hidden="true" />
                  </Link>
                ))}
              </div>
            </div>
          ) : null}
        </nav>

        <div className="mt-5 border-t border-border pt-3">
          <nav className="space-y-1">
            <button
              type="button"
              aria-current={section === "desktop" ? "page" : undefined}
              onClick={() => onSelectSection("desktop")}
              className={cn(
                "flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13px] font-medium transition-colors",
                section === "desktop"
                  ? "bg-primary-soft text-primary"
                  : "text-ink-secondary hover:bg-canvas hover:text-ink",
              )}
            >
              <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
              {!collapsed ? <span>Lexora Desktop</span> : null}
            </button>

            <button
              type="button"
              aria-current={section === "account" ? "page" : undefined}
              onClick={() => onSelectSection("account")}
              className={cn(
                "flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13px] font-medium transition-colors",
                section === "account"
                  ? "bg-primary-soft text-primary"
                  : "text-ink-secondary hover:bg-canvas hover:text-ink",
              )}
            >
              <Settings className="h-4 w-4 shrink-0" aria-hidden="true" />
              {!collapsed ? (
                <span>{locale === "vi" ? "Tài khoản" : "Account"}</span>
              ) : null}
            </button>
          </nav>
        </div>
      </div>

      {/* Footer: controls + user + logout */}
      <div className="border-t border-border p-3">
        {!collapsed ? (
          <div className="mb-3 flex items-center justify-between gap-2">
            <ThemeToggle />
            <LanguageToggle compact />
          </div>
        ) : null}
        <div
          className={cn(
            "flex items-center gap-2.5",
            collapsed ? "flex-col" : "justify-between",
          )}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <Avatar name={session.user.display_name} />
            {!collapsed ? (
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-ink">
                  {session.user.display_name}
                </p>
                <p className="truncate font-mono text-[10.5px] text-ink-muted">
                  {session.user.email}
                </p>
              </div>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => void onLogout()}
            aria-label={locale === "vi" ? "Đăng xuất" : "Sign out"}
            title={locale === "vi" ? "Đăng xuất" : "Sign out"}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border text-ink-secondary transition-colors hover:border-danger/40 hover:bg-danger-bg hover:text-danger"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </aside>
  );
}
