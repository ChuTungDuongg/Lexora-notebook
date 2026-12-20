"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { BarChart3, Clock, Library, LogOut, MessageSquare, SlidersHorizontal, UserRound } from "lucide-react";
import {
  Avatar,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui";
import { AuthMeResponse, NotebookItem } from "@/lib/api";
import { LanguageToggle, useLocale } from "@/lib/i18n";
import { ThemeToggle } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { LexoraLogo } from "@/components/ui/LexoraLogo";
import { workspaceText } from "@/lib/workspace-copy";
import type { UserNavSection } from "./LibrarySidebar";

export function UserTopBar({
  session,
  section,
  onSection,
  logout,
  fullWidth = false,
  sidebarAligned = false,
}: {
  session: AuthMeResponse;
  section?: UserNavSection;
  notebooks?: NotebookItem[];
  activeNotebookId?: string | null;
  onSection?: (section: UserNavSection) => void;
  onNotebook?: (id: string) => void;
  logout: () => Promise<void>;
  fullWidth?: boolean;
  sidebarAligned?: boolean;
}) {
  const { locale } = useLocale();
  const router = useRouter();
  const t = (text: string) => workspaceText(locale, text);
  const useFullWidth = fullWidth || section === "chat";

  return (
    <header
      className={cn(
        "z-30 flex h-14 min-h-14 shrink-0 items-center border-b border-border bg-surface/95 backdrop-blur-md",
        useFullWidth ? "px-2 sm:px-3 lg:px-0" : "px-2.5 sm:px-4 lg:px-8",
      )}
      data-testid="user-top-navigation"
    >
      <div
        className={cn(
          "flex w-full min-w-0 items-center justify-between gap-1.5 sm:gap-4",
          useFullWidth ? "" : "mx-auto max-w-6xl",
        )}
      >
        <div
          className={cn(
            "flex min-w-0 items-center",
            useFullWidth ? "gap-1.5 sm:gap-3 md:gap-0" : "gap-2 sm:gap-6",
          )}
        >
          <div
            className={cn(
              "flex shrink-0 items-center",
              useFullWidth &&
                (sidebarAligned
                  ? "lg:h-14 lg:w-[264px] lg:border-r lg:border-border lg:px-3"
                  : "lg:pl-3 lg:pr-4"),
            )}
          >
            <Link
              aria-label={locale === "vi" ? "Trang chủ Lexora" : "Lexora home"}
              href="/"
              data-brand="lexora"
              className="group flex items-center gap-2.5 no-underline"
            >
              <LexoraLogo size="md" />
            </Link>
          </div>

          {onSection ? (
            <nav
              aria-label={locale === "vi" ? "Điều hướng chính" : "Primary navigation"}
              className={cn(
                "hidden items-center gap-1 md:flex",
                useFullWidth ? "md:pl-4 lg:pl-5" : "",
              )}
            >
              <button
                type="button"
                data-testid="top-nav-library"
                aria-current={(section ?? "library") === "library" ? "page" : undefined}
                onClick={() => onSection("library")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors",
                  (section ?? "library") === "library"
                    ? "bg-primary-soft text-primary"
                    : "text-ink-muted hover:bg-canvas hover:text-ink",
                )}
              >
                <Library className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{locale === "vi" ? "Thư viện" : "Library"}</span>
              </button>

              <Link
                href="/app/chat"
                data-testid="top-nav-chat-link"
                aria-current={section === "chat" ? "page" : undefined}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold no-underline transition-colors",
                  section === "chat"
                    ? "bg-primary-soft text-primary"
                    : "text-ink-muted hover:bg-canvas hover:text-ink",
                )}
              >
                <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{locale === "vi" ? "Chat AI" : "AI Chat"}</span>
              </Link>

              {(
                [
                  { id: "recent", label: locale === "vi" ? "Đọc gần đây" : "Recent", Icon: Clock },
                  { id: "stats", label: locale === "vi" ? "Thống kê cá nhân" : "Personal Stats", Icon: BarChart3 },
                  { id: "ai-settings", label: locale === "vi" ? "Cài đặt AI" : "AI Behaviour", Icon: SlidersHorizontal },
                ] as const
              ).map(({ id, label, Icon }) => {
                const active = (section ?? "library") === id;
                return (
                  <button
                    key={id}
                    type="button"
                    data-testid={`top-nav-${id}`}
                    aria-current={active ? "page" : undefined}
                    onClick={() => onSection(id)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors",
                      active
                        ? "bg-primary-soft text-primary"
                        : "text-ink-muted hover:bg-canvas hover:text-ink",
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </nav>
          ) : null}

          {onSection ? (
            <nav
              aria-label={locale === "vi" ? "Điều hướng nhanh" : "Quick navigation"}
              className="flex shrink-0 items-center gap-1 md:hidden"
            >
              <button
                type="button"
                data-testid="mobile-nav-library"
                aria-label={locale === "vi" ? "Thư viện" : "Library"}
                aria-current={(section ?? "library") === "library" ? "page" : undefined}
                onClick={() => onSection("library")}
                className={cn(
                  "inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold",
                  (section ?? "library") === "library"
                    ? "bg-primary-soft text-primary"
                    : "text-ink-muted",
                )}
              >
                <Library className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden min-[440px]:inline">
                  {locale === "vi" ? "Thư viện" : "Library"}
                </span>
              </button>
              <Link
                href="/app/chat"
                data-testid="mobile-nav-chat-link"
                aria-label={locale === "vi" ? "Chat AI" : "AI Chat"}
                aria-current={section === "chat" ? "page" : undefined}
                className={cn(
                  "inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold no-underline",
                  section === "chat"
                    ? "bg-primary-soft text-primary"
                    : "text-ink-muted",
                )}
              >
                <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden min-[440px]:inline">Chat</span>
              </Link>
            </nav>
          ) : null}
        </div>

        <div
          className={cn(
            "flex shrink-0 items-center gap-1 sm:gap-2",
            useFullWidth ? "lg:pr-6" : "",
          )}
        >
          <ThemeToggle />
          <LanguageToggle compact />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                aria-label={t("Menu tài khoản")}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full text-ink-secondary transition-colors hover:bg-canvas"
              >
                <Avatar name={session.user.display_name} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>{session.user.display_name}</DropdownMenuLabel>
              <DropdownMenuItem
                onSelect={() => {
                  if (onSection) onSection("account");
                  else router.push("/app?section=account");
                }}
              >
                <UserRound size={15} aria-hidden />
                {locale === "vi" ? t("Tài khoản & hạn mức") : "Account & Quota"}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void logout()}>
                <LogOut size={15} aria-hidden />
                {locale === "vi" ? t("Đăng xuất") : "Sign out"}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>
  );
}
