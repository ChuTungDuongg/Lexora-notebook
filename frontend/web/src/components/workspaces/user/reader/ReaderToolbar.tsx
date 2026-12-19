"use client";

import type { Dispatch, SetStateAction } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  Layers,
  Link2,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Sparkles,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui";
import {
  documentVersionContentUrl,
  type DocumentDetailResponse,
  type DocumentVersionItem,
} from "@/lib/api";
import { useLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { workspaceText } from "@/lib/workspace-copy";

export function ReaderToolbar({
  detail,
  activeVersion,
  currentPage,
  pageCount,
  setCurrentPage,
  zoom,
  setZoom,
  syncScroll,
  setSyncScroll,
  showThumbnails,
  setShowThumbnails,
  isFullscreen,
  toggleFullscreen,
  rightOpen,
  setRightOpen,
  mobileTab,
  setMobileTab,
}: {
  detail: DocumentDetailResponse;
  activeVersion: DocumentVersionItem;
  currentPage: number;
  pageCount: number;
  zoom: number;
  syncScroll?: boolean;
  setSyncScroll?: Dispatch<SetStateAction<boolean>>;
  showThumbnails: boolean;
  isFullscreen: boolean;
  rightOpen: boolean;
  mobileTab: string;
  setCurrentPage: Dispatch<SetStateAction<number>>;
  setZoom: Dispatch<SetStateAction<number>>;
  setShowThumbnails: Dispatch<SetStateAction<boolean>>;
  setRightOpen: Dispatch<SetStateAction<boolean>>;
  setMobileTab: Dispatch<SetStateAction<string>>;
  toggleFullscreen: () => void;
}) {
  const { locale } = useLocale();
  const t = (text: string) => workspaceText(locale, text);

  return (
    <header className="lx-reader-toolbar mx-3 mt-3 flex min-h-14 shrink-0 items-center justify-between gap-2 rounded-2xl border border-border bg-surface px-3.5 shadow-xs">
      {/* Left: Back + Mini Cover + Title */}
      <div className="hidden min-w-0 items-center gap-3 md:flex">
        <Link
          href="/app"
          aria-label={locale === "vi" ? "Quay về thư viện" : "Back to library"}
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-secondary transition-colors hover:bg-canvas hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        </Link>
        <div
          className="flex h-9 w-7 shrink-0 items-end rounded-md bg-gradient-to-br from-blue-600 via-indigo-600 to-slate-900 p-1 text-[6px] font-bold text-white shadow-xs"
          aria-hidden="true"
        >
          PDF
        </div>
        <div className="min-w-0 max-w-[260px]">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-sm font-semibold text-ink">
              {detail.document.title}
            </span>
            <span className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
              v{activeVersion.version_number}
            </span>
          </div>
          {detail.notebook?.title ? (
            <p className="truncate text-[11px] text-ink-muted">
              {detail.notebook.title}
            </p>
          ) : null}
        </div>
      </div>

      {/* Mobile Tab Switcher */}
      <div className="min-w-0 md:hidden">
        <div
          role="tablist"
          aria-label={t("Nội dung đọc")}
          className="flex w-full gap-2 bg-surface"
          onKeyDown={(event) => {
            if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key))
              return;
            event.preventDefault();
            const next =
              event.key === "Home"
                ? "original"
                : event.key === "End"
                  ? "translation"
                  : mobileTab === "original"
                    ? "translation"
                    : "original";
            setMobileTab(next);
            event.currentTarget
              .querySelectorAll<HTMLButtonElement>('[role="tab"]')
              [next === "original" ? 0 : 1]?.focus();
          }}
        >
          <button
            role="tab"
            tabIndex={mobileTab === "original" ? 0 : -1}
            aria-controls="reader-original-pane"
            aria-selected={mobileTab === "original"}
            onClick={() => setMobileTab("original")}
            className={`whitespace-nowrap border-b-2 py-2 text-xs ${
              mobileTab === "original"
                ? "border-primary font-semibold text-primary"
                : "border-transparent text-ink-muted"
            }`}
          >
            {t("Gốc")}
          </button>
          <button
            role="tab"
            tabIndex={mobileTab === "translation" ? 0 : -1}
            aria-controls="reader-translation-pane"
            aria-selected={mobileTab === "translation"}
            onClick={() => setMobileTab("translation")}
            className={`whitespace-nowrap border-b-2 py-2 text-xs ${
              mobileTab === "translation"
                ? "border-primary font-semibold text-primary"
                : "border-transparent text-ink-muted"
            }`}
          >
            {t("Bản dịch")}
          </button>
        </div>
      </div>

      {/* Center: Page, Zoom & Sync Scroll Switch */}
      <div className="flex shrink-0 items-center gap-2">
        <div className="flex items-center gap-1 rounded-xl border border-border bg-canvas/60 px-1.5 py-1 text-xs">
          <button
            type="button"
            disabled={currentPage <= 1}
            onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            aria-label={t("Trang trước")}
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-secondary hover:bg-surface disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <span className="px-1.5 font-mono text-[11px] font-medium text-ink">
            {currentPage} / {pageCount}
          </span>
          <button
            type="button"
            disabled={currentPage >= pageCount}
            onClick={() => setCurrentPage((p) => Math.min(pageCount, p + 1))}
            aria-label={t("Trang sau")}
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-secondary hover:bg-surface disabled:opacity-40"
          >
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        <div className="hidden items-center gap-1 rounded-xl border border-border bg-canvas/60 px-1.5 py-1 text-xs md:flex">
          <button
            type="button"
            disabled={zoom <= 75}
            onClick={() => setZoom((z) => Math.max(75, z - 25))}
            aria-label={t("Thu nhỏ")}
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-secondary hover:bg-surface disabled:opacity-40"
          >
            <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <span className="min-w-[40px] text-center font-mono text-[11px] font-medium text-ink">
            {zoom}%
          </span>
          <button
            type="button"
            disabled={zoom >= 175}
            onClick={() => setZoom((z) => Math.min(175, z + 25))}
            aria-label={t("Phóng to")}
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-secondary hover:bg-surface disabled:opacity-40"
          >
            <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        {setSyncScroll ? (
          <button
            type="button"
            role="switch"
            aria-checked={!!syncScroll}
            onClick={() => setSyncScroll((v) => !v)}
            className="hidden items-center gap-2 rounded-xl border border-border bg-canvas/60 px-2.5 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:text-ink lg:inline-flex"
          >
            <Link2 className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            <span>{locale === "vi" ? "Cuộn đồng bộ" : "Sync scroll"}</span>
            <span
              className={cn(
                "relative inline-flex h-4 w-7 items-center rounded-full transition-colors",
                syncScroll ? "bg-primary" : "bg-border",
              )}
            >
              <span
                className={cn(
                  "inline-block h-3 w-3 rounded-full bg-white shadow-2xs transition-transform",
                  syncScroll ? "translate-x-3.5" : "translate-x-0.5",
                )}
              />
            </span>
          </button>
        ) : null}
      </div>

      {/* Right: Chat AI Toggle + Quick Download/Fullscreen + Menu */}
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          data-testid="reader-ai-toggle"
          aria-label={t("Mở trợ lý AI")}
          aria-expanded={rightOpen}
          onClick={() => setRightOpen(!rightOpen)}
          className={cn(
            "inline-flex min-h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors",
            rightOpen
              ? "border-primary bg-primary text-on-primary shadow-xs"
              : "border-border bg-surface text-primary hover:border-primary/40 hover:bg-primary-soft",
          )}
        >
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">
            {locale === "vi" ? "Chat AI" : "AI Chat"}
          </span>
        </button>

        <a
          href={documentVersionContentUrl(activeVersion.id, true)}
          download
          aria-label={t("Tải PDF gốc")}
          title={t("Tải PDF gốc")}
          className="hidden h-9 w-9 items-center justify-center rounded-xl text-ink-secondary transition-colors hover:bg-canvas hover:text-ink xl:inline-flex"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
        </a>

        <button
          type="button"
          onClick={toggleFullscreen}
          aria-label={
            isFullscreen ? t("Thoát toàn màn hình") : t("Toàn màn hình")
          }
          title={isFullscreen ? t("Thoát toàn màn hình") : t("Toàn màn hình")}
          className="hidden h-9 w-9 items-center justify-center rounded-xl text-ink-secondary transition-colors hover:bg-canvas hover:text-ink xl:inline-flex"
        >
          {isFullscreen ? (
            <Minimize2 className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Maximize2 className="h-4 w-4" aria-hidden="true" />
          )}
        </button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              aria-label={t("Công cụ PDF và trợ lý")}
              className="flex h-9 w-9 items-center justify-center rounded-xl text-ink-secondary hover:bg-canvas"
            >
              <MoreHorizontal size={18} aria-hidden />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setShowThumbnails((v) => !v)}>
              <Layers size={15} aria-hidden />
              {showThumbnails
                ? t("Ẩn trang thu nhỏ")
                : t("Hiện trang thu nhỏ")}
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <a
                href={documentVersionContentUrl(activeVersion.id, true)}
                download
              >
                <Download size={15} aria-hidden />
                {t("Tải PDF gốc")}
              </a>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={toggleFullscreen}>
              {isFullscreen ? (
                <Minimize2 size={15} aria-hidden />
              ) : (
                <Maximize2 size={15} aria-hidden />
              )}
              {isFullscreen ? t("Thoát toàn màn hình") : t("Toàn màn hình")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setRightOpen(true)}>
              <Sparkles size={15} aria-hidden />
              {t("Mở trợ lý AI")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
