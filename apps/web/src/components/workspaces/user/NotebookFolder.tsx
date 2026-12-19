"use client";

import { KeyboardEvent } from "react";
import { ArrowUpRight, Folder, Pencil } from "lucide-react";
import { NotebookItem } from "@/lib/api";
import { cn, formatBytes, formatDateShort } from "@/lib/utils";

export function NotebookFolder({
  notebook,
  selected,
  locale,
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
      className="group relative flex cursor-pointer flex-col pt-3 text-left transition-transform duration-200 hover:-translate-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
    >
      {/* Folder Top Tab Ear */}
      <div
        className={cn(
          "ml-0.5 h-3.5 w-24 rounded-t-xl border-x border-t transition-colors",
          selected
            ? "border-primary bg-primary"
            : "border-blue-300/80 bg-blue-100/90 group-hover:border-primary/60 group-hover:bg-blue-200/80 dark:border-blue-700/60 dark:bg-blue-950/70",
        )}
        aria-hidden="true"
      />

      {/* Peeking Paper Sheet Inside Folder */}
      <div
        className="pointer-events-none absolute top-4 right-4 left-4 h-4 rounded-t-lg border border-border/70 bg-surface shadow-2xs transition-transform duration-200 group-hover:-translate-y-1"
        aria-hidden="true"
      />

      {/* Folder Body */}
      <div
        className={cn(
          "relative z-10 flex flex-1 flex-col justify-between rounded-b-2xl rounded-tr-2xl border p-4 shadow-xs transition-all duration-200 group-hover:shadow-md",
          selected
            ? "border-primary bg-gradient-to-br from-blue-50 to-indigo-50/90 ring-1 ring-primary/30 dark:from-blue-950/60 dark:to-indigo-950/50"
            : "border-blue-200/80 bg-gradient-to-br from-surface via-surface to-blue-50/50 group-hover:border-primary/50 dark:border-border dark:from-surface dark:to-blue-950/25",
        )}
      >
        {/* Contextual hover/selected actions */}
        <div className="absolute right-3 top-3 z-20 flex items-center gap-1 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRename();
            }}
            aria-label={locale === "vi" ? `Đổi tên ${notebook.title}` : `Rename ${notebook.title}`}
            title={locale === "vi" ? "Đổi tên notebook" : "Rename notebook"}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-surface/90 text-ink-secondary shadow-2xs transition-colors hover:bg-primary-soft hover:text-primary"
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
            className="inline-flex h-7 items-center gap-1 rounded-lg bg-primary px-2 text-[11px] font-medium text-on-primary transition-colors hover:bg-primary-hover"
          >
            <span>{locale === "vi" ? "Mở" : "Open"}</span>
            <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>

        <div className="mb-3 flex items-center gap-2.5 pr-12">
          <span
            className={cn(
              "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors",
              selected
                ? "bg-primary text-on-primary"
                : "bg-primary-soft text-primary",
            )}
          >
            <Folder className="h-4.5 w-4.5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h3 className="line-clamp-2 text-sm font-semibold tracking-tight text-ink">
              {notebook.title}
            </h3>
            <p className="mt-0.5 text-xs font-medium text-ink-secondary">
              {docLabel}
            </p>
          </div>
        </div>

        <div className="mt-2 flex items-center justify-between border-t border-border/70 pt-2.5 text-[11px] text-ink-muted">
          <span className="font-mono">{formatBytes(notebook.total_file_size)}</span>
          <span>{formatDateShort(notebook.updated_at, locale)}</span>
        </div>
      </div>
    </div>
  );
}
