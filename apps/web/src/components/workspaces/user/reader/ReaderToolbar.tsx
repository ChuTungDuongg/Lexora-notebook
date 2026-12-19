"use client";
import type { Dispatch, SetStateAction } from "react";
import { ChevronLeft, ChevronRight, FileText, ZoomIn, ZoomOut, MoreHorizontal, Layers, Download, Maximize2, Minimize2, Bot } from "lucide-react";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui";
import { documentVersionContentUrl, type DocumentDetailResponse, type DocumentVersionItem } from "@/lib/api";
import { useLocale } from "@/lib/i18n";
import { workspaceText } from "@/lib/workspace-copy";
export function ReaderToolbar({detail,activeVersion,currentPage,pageCount,setCurrentPage,zoom,setZoom,showThumbnails,setShowThumbnails,isFullscreen,toggleFullscreen,rightOpen,setRightOpen,mobileTab,setMobileTab}: {
 detail:DocumentDetailResponse;activeVersion:DocumentVersionItem;currentPage:number;pageCount:number;zoom:number;showThumbnails:boolean;isFullscreen:boolean;rightOpen:boolean;mobileTab:string;
 setCurrentPage:Dispatch<SetStateAction<number>>;setZoom:Dispatch<SetStateAction<number>>;setShowThumbnails:Dispatch<SetStateAction<boolean>>;setRightOpen:Dispatch<SetStateAction<boolean>>;setMobileTab:Dispatch<SetStateAction<string>>;toggleFullscreen:()=>void;
}) { const {locale}=useLocale();const t=(text:string)=>workspaceText(locale,text);return (        <header className="lx-reader-toolbar flex min-h-12 shrink-0 items-center justify-between gap-1 border-b border-border bg-surface px-3.5">
          <div className="hidden min-w-0 items-center gap-2.5 md:flex">
            {/* Active Document Tab Pill */}
            <div className="inline-flex min-w-0 max-w-[340px] items-center gap-2 text-sm font-medium text-ink">
              <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{detail.document.title}</span>
              <span className="font-mono text-[10px] opacity-80">
                v{activeVersion.version_number}
              </span>
            </div>
            <span className="hidden truncate border-l border-border pl-3 text-xs text-ink-muted xl:inline">
              {detail.notebook?.title ?? ""}
            </span>
          </div>

        <div className="min-w-0 md:hidden">
          <div
            role="tablist"
            aria-label={t("Nội dung đọc")}
            className="flex w-full bg-surface gap-2"
            onKeyDown={(event) => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
              event.preventDefault();
              const next = event.key === "Home" ? "original" : event.key === "End" ? "translation" : mobileTab === "original" ? "translation" : "original";
              setMobileTab(next);
              event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next === "original" ? 0 : 1]?.focus();
            }}
          >
            <button
              role="tab"
              tabIndex={mobileTab === "original" ? 0 : -1}
              aria-controls="reader-original-pane"
              aria-selected={mobileTab === "original"}
              onClick={() => setMobileTab("original")}
              className={`whitespace-nowrap border-b-2 py-2 text-xs ${mobileTab === "original" ? "border-primary font-medium text-primary" : "border-transparent text-ink-muted"}`}
            >
              {t("Gốc")}
            </button>
            <button
              role="tab"
              tabIndex={mobileTab === "translation" ? 0 : -1}
              aria-controls="reader-translation-pane"
              aria-selected={mobileTab === "translation"}
              onClick={() => setMobileTab("translation")}
              className={`whitespace-nowrap border-b-2 py-2 text-xs ${mobileTab === "translation" ? "border-primary font-medium text-primary" : "border-transparent text-ink-muted"}`}
            >
              {t("Bản dịch")}
            </button>
          </div>
        </div>
          <button data-testid="reader-ai-toggle" aria-label={t("Mở trợ lý AI")} aria-expanded={rightOpen} onClick={()=>setRightOpen(!rightOpen)} className="ml-auto inline-flex items-center gap-1 rounded-md border border-border px-2 text-xs text-primary"><Bot size={16} aria-hidden/><span className="hidden sm:inline">{locale === "vi" ? "Trợ lý" : "Assistant"}</span></button>
          {/* Page & Zoom Controls */}
          <div className="flex shrink-0 items-center gap-1.5">
            <div className="flex items-center gap-1 px-1 text-xs">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                aria-label={t("Trang trước")}
                className="inline-flex h-6 w-6 items-center justify-center rounded text-ink-secondary hover:bg-surface disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <span className="px-1.5 font-mono text-[11px] text-ink">
                {currentPage} / {pageCount}
              </span>
              <button
                type="button"
                disabled={currentPage >= pageCount}
                onClick={() =>
                  setCurrentPage((p) => Math.min(pageCount, p + 1))
                }
                aria-label={t("Trang sau")}
                className="inline-flex h-6 w-6 items-center justify-center rounded text-ink-secondary hover:bg-surface disabled:opacity-40"
              >
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="hidden items-center gap-1 border-l border-border px-2 text-xs md:flex">
              <button
                type="button"
                disabled={zoom <= 75}
                onClick={() => setZoom((z) => Math.max(75, z - 25))}
                aria-label={t("Thu nhỏ")}
                className="inline-flex h-6 w-6 items-center justify-center rounded text-ink-secondary hover:bg-surface disabled:opacity-40"
              >
                <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <span className="min-w-[40px] text-center font-mono text-[11px] text-ink">
                {zoom}%
              </span>
              <button
                type="button"
                disabled={zoom >= 175}
                onClick={() => setZoom((z) => Math.min(175, z + 25))}
                aria-label={t("Phóng to")}
                className="inline-flex h-6 w-6 items-center justify-center rounded text-ink-secondary hover:bg-surface disabled:opacity-40"
              >
                <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  aria-label={t("Công cụ PDF và trợ lý")}
                  className="flex h-9 w-9 items-center justify-center rounded-md text-ink-secondary hover:bg-canvas"
                >
                  <MoreHorizontal size={20} aria-hidden />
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
                  <Bot size={15} aria-hidden />
                  {t("Mở trợ lý AI")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>);}
