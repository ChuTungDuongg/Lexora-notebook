"use client";

import { ReactNode } from "react";
import { BookOpen, LogOut, RefreshCw } from "lucide-react";
import { Avatar, Badge, Button } from "@/components/ui";
import { AuthMeResponse } from "@/lib/api";
import { LanguageToggle, useLocale } from "@/lib/i18n";
import { ThemeToggle } from "@/lib/theme";
import { cn } from "@/lib/utils";

export interface OpsNavTab {
  id: string;
  label: string;
  badge?: number;
}

export function OpsShell({
  workspaceLabel,
  session,
  tabs,
  activeTab,
  onSelectTab,
  onRefresh,
  refreshing = false,
  subtoolbarLeft,
  logout,
  children,
}: {
  workspaceLabel: string;
  session: AuthMeResponse;
  tabs: OpsNavTab[];
  activeTab: string;
  onSelectTab: (id: string) => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  subtoolbarLeft?: ReactNode;
  logout: () => Promise<void>;
  children: ReactNode;
}) {
  const { locale } = useLocale();

  return (
    <div className="flex min-h-dvh flex-col bg-canvas text-ink">
      {/* Compact Sypher-inspired Top Utility Bar + Dedicated Tab Bar (zero label clipping) */}
      <header className="sticky top-0 z-30 border-b border-border bg-surface">
        <div className="mx-auto flex h-13 max-w-[1600px] items-center justify-between gap-3 px-4 lg:px-6">
          {/* Left: Clean Brand & Role Badge */}
          <div className="flex shrink-0 items-center gap-2.5">
            <span className="inline-flex items-center gap-2 text-lg font-bold tracking-tight text-primary">
              <BookOpen className="h-5 w-5" aria-hidden="true" />
              <span>Lexora</span>
            </span>
            <span className="h-4 w-px bg-border" aria-hidden="true" />
            <Badge>{workspaceLabel}</Badge>
          </div>

          {/* Right: Utilities & Sign Out */}
          <div className="flex shrink-0 items-center gap-2">
            <ThemeToggle />
            <LanguageToggle compact />
            <div className="hidden items-center gap-2 pl-1 md:flex">
              <Avatar name={session.user.display_name} />
              <span className="max-w-[200px] truncate text-xs font-medium text-ink-secondary">
                {session.user.display_name}
              </span>
            </div>
            <Button
              variant="secondary"
              onClick={() => void logout()}
              className="!min-h-8 !px-3 !py-1 !text-xs"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{locale === "vi" ? "Đăng xuất" : "Sign out"}</span>
            </Button>
          </div>
        </div>

        {/* Full-width Crisp Horizontal Navigation Tabs */}
        {tabs.length > 0 ? (
          <div className="border-t border-border/80 bg-surface">
            <nav
              aria-label={locale === "vi" ? "Điều hướng khu vực" : "Workspace navigation"}
              className="mx-auto flex h-11 max-w-[1600px] items-center gap-1 overflow-x-auto px-4 no-scrollbar lg:px-6"
            >
              {tabs.map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => onSelectTab(tab.id)}
                    className={cn(
                      "relative flex h-full shrink-0 items-center gap-1.5 whitespace-nowrap px-3 text-[13px] font-medium transition-colors",
                      isActive ? "text-primary" : "text-ink-muted hover:text-ink",
                    )}
                  >
                    <span>{tab.label}</span>
                    {tab.badge !== undefined && tab.badge > 0 ? (
                      <span
                        aria-hidden="true"
                        className="rounded-full bg-primary-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold text-primary"
                      >
                        {tab.badge}
                      </span>
                    ) : null}
                    {isActive ? (
                      <span
                        className="absolute inset-x-2 bottom-0 h-[2px] rounded-full bg-primary"
                        aria-hidden="true"
                      />
                    ) : null}
                  </button>
                );
              })}
            </nav>
          </div>
        ) : null}

        {/* Crisp Operational Sub-Toolbar */}
        <div className="border-t border-border bg-surface-muted/80">
          <div className="mx-auto flex min-h-10 max-w-[1600px] flex-wrap items-center justify-between gap-2 px-4 py-1.5 text-xs text-ink-muted lg:px-6">
            <div className="flex flex-wrap items-center gap-3">{subtoolbarLeft}</div>
            {onRefresh ? (
              <button
                type="button"
                onClick={onRefresh}
                disabled={refreshing}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1 text-[11.5px] font-medium text-ink-secondary transition-colors hover:border-primary/40 hover:text-primary disabled:opacity-50"
              >
                <RefreshCw
                  className={cn("h-3 w-3", refreshing && "animate-spin")}
                  aria-hidden="true"
                />
                <span>{locale === "vi" ? "Làm mới" : "Refresh"}</span>
              </button>
            ) : null}
          </div>
        </div>
      </header>

      {/* Main Operations Surface */}
      <main id="main-content" className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-5 lg:px-6">
        {children}
      </main>
    </div>
  );
}
