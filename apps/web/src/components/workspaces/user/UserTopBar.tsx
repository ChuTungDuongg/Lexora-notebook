"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { LogOut, UserRound } from "lucide-react";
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
import { workspaceText } from "@/lib/workspace-copy";
import type { UserNavSection } from "./LibrarySidebar";

function LexoraBrandMark() {
  return (
    <svg
      viewBox="0 0 40 40"
      className="h-8 w-8 shrink-0 shadow-xs"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="lx-brand-grad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#3B82F6" />
          <stop offset="55%" stopColor="#2563EB" />
          <stop offset="100%" stopColor="#4338CA" />
        </linearGradient>
      </defs>
      <rect width="40" height="40" rx="11" fill="url(#lx-brand-grad)" />
      <path
        d="M8.5 11.2Q14 11.2 19.2 14.5V30.5Q14 27.3 8.5 27.3Z"
        fill="#FFFFFF"
      />
      <path
        d="M20.8 14.5Q26 11.2 31.5 11.2V27.3Q26 27.3 20.8 30.5Z"
        fill="#DBEAFE"
      />
      <path
        d="M25.5 8h3.2v9.8l-1.6-1.6-1.6 1.6Z"
        fill="#93C5FD"
      />
    </svg>
  );
}

export function UserTopBar({
  session,
  section,
  onSection,
  logout,
}: {
  session: AuthMeResponse;
  section?: UserNavSection;
  notebooks?: NotebookItem[];
  activeNotebookId?: string | null;
  onSection?: (section: UserNavSection) => void;
  onNotebook?: (id: string) => void;
  logout: () => Promise<void>;
}) {
  const { locale } = useLocale();
  const router = useRouter();
  const t = (text: string) => workspaceText(locale, text);

  return (
    <header
      className="z-30 flex h-14 min-h-14 shrink-0 items-center border-b border-border bg-surface/95 px-4 backdrop-blur-md lg:px-8"
      data-testid="user-top-navigation"
    >
      <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4">
        <div className="flex items-center gap-6">
          <Link
            aria-label={locale === "vi" ? "Trang chủ Lexora" : "Lexora home"}
            href="/"
            data-brand="lexora"
            className="group flex items-center gap-2.5 no-underline"
          >
            <LexoraBrandMark />
            <span className="flex items-baseline gap-0.5 text-[19px] font-bold tracking-[-0.035em] text-ink">
              <span>Lex</span>
              <span className="text-primary">ora</span>
            </span>
          </Link>

          {onSection ? (
            <nav
              aria-label={locale === "vi" ? "Điều hướng chính" : "Primary navigation"}
              className="hidden items-center gap-1 sm:flex"
            >
              <button
                type="button"
                onClick={() => onSection("library")}
                className={cn(
                  "rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors",
                  section !== "account"
                    ? "bg-primary-soft text-primary"
                    : "text-ink-muted hover:bg-canvas hover:text-ink",
                )}
              >
                {locale === "vi" ? "Thư viện" : "Library"}
              </button>
              <button
                type="button"
                onClick={() => onSection("account")}
                className={cn(
                  "rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors",
                  section === "account"
                    ? "bg-primary-soft text-primary"
                    : "text-ink-muted hover:bg-canvas hover:text-ink",
                )}
              >
                {locale === "vi" ? "Hạn mức & Sổ token" : "Quota & Ledger"}
              </button>
            </nav>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2">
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
