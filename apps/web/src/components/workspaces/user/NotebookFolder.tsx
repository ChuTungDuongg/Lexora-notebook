"use client";

import { KeyboardEvent } from "react";
import { ArrowUpRight, Pencil } from "lucide-react";
import { NotebookItem } from "@/lib/api";
import { cn, formatBytes, formatDateShort } from "@/lib/utils";

export function NotebookFolder({
  notebook,
  selected,
  locale,
  previewText,
  onSelect,
  onOpen,
  onRename,
}: {
  notebook: NotebookItem;
  selected: boolean;
  locale: "vi" | "en";
  previewText?: string;
  onSelect: () => void;
  onOpen: () => void;
  onRename: () => void;
}) {
  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      onOpen();
    } else if (e.key === " ") {
      e.preventDefault();
      onSelect();
    }
  };

  const docLabel =
    locale === "vi"
      ? `${notebook.document_count} tài liệu`
      : `${notebook.document_count} ${notebook.document_count === 1 ? "document" : "documents"}`;

  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={`${notebook.title} — ${docLabel}`}
      onClick={onSelect}
      onDoubleClick={onOpen}
      onKeyDown={handleKeyDown}
      className={cn(
        "lx-folder-card group relative flex cursor-pointer flex-col justify-end rounded-[22px] text-left transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
        selected ? "lx-folder-selected" : "lx-folder-default",
      )}
    >
      {/* Back folder tab & shell */}
      <div className="lx-folder-back" aria-hidden="true">
        <div className="lx-folder-tab" />
      </div>

      {/* Layered paper sheets tucked inside the folder */}
      <div className="lx-folder-paper-rear" aria-hidden="true" />
      <div className="lx-folder-paper-front" aria-hidden="true">
        <div className="px-3.5 pt-2.5 text-[10px] leading-snug text-ink-muted">
          {previewText ? (
            <p className="line-clamp-2 font-medium text-ink-secondary">{previewText}</p>
          ) : (
            <div className="space-y-1.5 pt-0.5">
              <div className="h-1.5 w-3/4 rounded-full bg-border/75" />
              <div className="h-1.5 w-1/2 rounded-full bg-border/55" />
            </div>
          )}
        </div>
      </div>

      {/* Sculpted front folder flap with stepped notch */}
      <div className="lx-folder-flap relative z-10 flex flex-col justify-between p-4 pt-6">
        <svg
          className="lx-folder-notch pointer-events-none absolute inset-x-0 -top-[18px] h-[19px] w-full"
          viewBox="0 0 320 20"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d="M0,20 L0,6 Q0,0 8,0 L122,0 Q132,0 140,8 L148,15 Q154,20 164,20 Z" />
        </svg>

        {/* Contextual hover/selected actions */}
        <div className="absolute right-3 top-2 z-20 flex items-center gap-1 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRename();
            }}
            aria-label={locale === "vi" ? `Đổi tên ${notebook.title}` : `Rename ${notebook.title}`}
            title={locale === "vi" ? "Đổi tên notebook" : "Rename notebook"}
            className={cn(
              "inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors",
              selected
                ? "bg-white/15 text-white hover:bg-white/25"
                : "bg-surface/90 text-ink-secondary hover:bg-primary-soft hover:text-primary",
            )}
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpen();
            }}
            aria-label={locale === "vi" ? `Mở ${notebook.title}` : `Open ${notebook.title}`}
            title={locale === "vi" ? "Mở notebook" : "Open notebook"}
            className={cn(
              "inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-medium transition-colors",
              selected
                ? "bg-white text-primary hover:bg-primary-soft"
                : "bg-primary text-on-primary hover:bg-primary-hover",
            )}
          >
            <span>{locale === "vi" ? "Mở" : "Open"}</span>
            <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-1 pr-10">
          <h3
            className={cn(
              "line-clamp-2 text-[15px] font-semibold tracking-tight",
              selected ? "text-white" : "text-ink",
            )}
          >
            {notebook.title}
          </h3>
          <p
            className={cn(
              "text-xs font-medium",
              selected ? "text-white/85" : "text-ink-secondary",
            )}
          >
            {docLabel}
          </p>
        </div>

        <div
          className={cn(
            "mt-4 flex items-center justify-between border-t pt-2.5 text-[11px]",
            selected
              ? "border-white/20 text-white/80"
              : "border-border/70 text-ink-muted",
          )}
        >
          <span className="font-mono">{formatBytes(notebook.total_file_size)}</span>
          <span>{formatDateShort(notebook.updated_at, locale)}</span>
        </div>
      </div>
    </div>
  );
}
