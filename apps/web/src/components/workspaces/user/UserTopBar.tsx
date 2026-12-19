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
import { LexoraLogo } from "@/components/ui/LexoraLogo";
import { workspaceText } from "@/lib/workspace-copy";
import type { UserNavSection } from "./LibrarySidebar";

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
            <LexoraLogo size="md" />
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
