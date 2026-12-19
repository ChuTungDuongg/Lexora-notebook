"use client";
import { workspaceText } from "@/lib/workspace-copy";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { BookOpen, LogOut, UserRound } from "lucide-react";
import {
  Avatar,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuItem,
} from "@/components/ui";
import { AuthMeResponse, NotebookItem } from "@/lib/api";
import { LanguageToggle, useLocale } from "@/lib/i18n";
import { ThemeToggle } from "@/lib/theme";
import type { UserNavSection } from "./LibrarySidebar";

export function UserTopBar({
  session,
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
    <>
      <header
        className="z-30 flex h-12 min-h-12 shrink-0 items-center justify-between gap-2 border-b border-border bg-surface px-3 lg:px-6"
        data-testid="user-top-navigation"
      >
        <div className="flex items-center gap-2">
          <Link
            aria-label={locale === "vi" ? "Thư viện Lexora" : "Lexora library"}
            href="/app"
            onClick={(e) => {
              if (onSection) {
                e.preventDefault();
                onSection("library");
              }
            }}
            data-brand="lexora"
            className="flex items-center gap-2 text-lg font-semibold text-primary no-underline"
          >
            <BookOpen size={22} aria-hidden />
            <span>Lexora</span>
          </Link>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <ThemeToggle />
          <LanguageToggle compact />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                aria-label={t("Menu tài khoản")}
                className="inline-flex h-9 w-9 items-center justify-center rounded-md text-ink-secondary hover:bg-canvas"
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
      </header>
    </>
  );
}
