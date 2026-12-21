"use client";

import { useId, useState } from "react";
import { BookOpen, ChevronDown, ExternalLink, Loader2 } from "lucide-react";
import type { ChatCitation } from "@/lib/chat-api";
import { cn } from "@/lib/utils";

export interface IndexedCitationEntry {
  number: number;
  citation: ChatCitation;
  duplicateIds: string[];
}

export interface CitationIndexMap {
  unique: IndexedCitationEntry[];
  byId: Map<string, IndexedCitationEntry>;
  byOriginalNumber: Map<number, IndexedCitationEntry>;
}

/**
 * Deduplicate citations ONLY when they share the exact same locator
 * (document_version_id + page_number + normalized label).
 * Preserves stable mapping from both original 1-based [N] and citation.id -> compact entry.
 */
export function buildCompactCitationIndex(
  citations: ChatCitation[],
): CitationIndexMap {
  const unique: IndexedCitationEntry[] = [];
  const byLocator = new Map<string, IndexedCitationEntry>();
  const byId = new Map<string, IndexedCitationEntry>();
  const byOriginalNumber = new Map<number, IndexedCitationEntry>();

  citations.forEach((cit, idx) => {
    const normLabel = (cit.label ?? "").trim().normalize("NFC").toLowerCase();
    const locatorKey = `${cit.document_version_id}::${cit.page_number}::${normLabel}`;
    let entry = byLocator.get(locatorKey);
    if (!entry) {
      entry = {
        number: unique.length + 1,
        citation: cit,
        duplicateIds: [cit.id],
      };
      unique.push(entry);
      byLocator.set(locatorKey, entry);
    } else if (!entry.duplicateIds.includes(cit.id)) {
      entry.duplicateIds.push(cit.id);
    }
    byId.set(cit.id, entry);
    byOriginalNumber.set(idx + 1, entry);
  });

  return { unique, byId, byOriginalNumber };
}

export function parseCitationPreview(citation: ChatCitation, vi: boolean): {
  pageTag: string | null;
  title: string;
  excerpt: string;
  hoverTitle: string;
} {
  const hasPage =
    typeof citation.page_number === "number" &&
    Number.isFinite(citation.page_number) &&
    citation.page_number > 0;
  const pageTag = hasPage
    ? vi
      ? `Tr.${citation.page_number}`
      : `p.${citation.page_number}`
    : null;

  const rawLabel = (citation.label ?? "").trim();
  const fallbackTitle = hasPage
    ? vi
      ? `Trang ${citation.page_number}`
      : `Page ${citation.page_number}`
    : vi
      ? "Nguồn tài liệu"
      : "Document source";

  // Split "Title · p.2 — excerpt" or "Title (Tr.2): excerpt" into clean title + excerpt
  let title = rawLabel || fallbackTitle;
  let excerpt = "";

  const sepMatch = rawLabel.match(/^(.+?)(?:\s*[—–]\s*|\s*:\s+)(.{8,})$/);
  if (sepMatch) {
    title = sepMatch[1].trim();
    excerpt = sepMatch[2].trim();
  } else if (rawLabel.length > 72) {
    title = rawLabel.slice(0, 68).trimEnd() + "…";
    excerpt = rawLabel;
  }

  const pageMentionedRe = hasPage
    ? new RegExp(
        `\\b(?:tr\\.?|trang|p\\.?|page)\\s*${citation.page_number}\\b`,
        "i",
      )
    : null;
  const hoverTitle = rawLabel
    ? hasPage && pageMentionedRe && !pageMentionedRe.test(rawLabel)
      ? `${rawLabel} · ${pageTag}`
      : rawLabel
    : fallbackTitle;

  return { pageTag, title, excerpt, hoverTitle };
}

export function ChatCitationChip({
  number,
  citation,
  messageId,
  resolvingCitationKey,
  activeCitationId,
  onOpenCitation,
  vi,
  testId = "chat-inline-citation-btn",
}: {
  number: number;
  citation: ChatCitation;
  messageId?: string;
  resolvingCitationKey?: string | null;
  activeCitationId?: string | null;
  onOpenCitation?: (citationId: string) => void;
  vi: boolean;
  testId?: "chat-inline-citation-btn" | "chat-block-citation-btn";
}) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const tooltipId = useId();
  const resolveKey = messageId ? `${messageId}:${citation.id}` : citation.id;
  const isResolving = resolvingCitationKey === resolveKey;
  const isActive = activeCitationId === citation.id;
  const preview = parseCitationPreview(citation, vi);

  return (
    <span
      className="relative inline-flex align-baseline"
      onMouseEnter={() => setPreviewOpen(true)}
      onMouseLeave={() => setPreviewOpen(false)}
    >
      <button
        type="button"
        disabled={Boolean(resolvingCitationKey)}
        data-testid={testId}
        data-citation-id={citation.id}
        data-citation-index={number}
        aria-describedby={previewOpen ? tooltipId : undefined}
        aria-label={
          vi
            ? `Mở nguồn [${number}]: ${preview.hoverTitle}`
            : `Open source [${number}]: ${preview.hoverTitle}`
        }
        onFocus={() => setPreviewOpen(true)}
        onBlur={() => setPreviewOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && previewOpen) {
            e.stopPropagation();
            setPreviewOpen(false);
          }
        }}
        onClick={() => {
          setPreviewOpen(false);
          onOpenCitation?.(citation.id);
        }}
        className={cn(
          "mx-0.5 inline-flex h-[18px] min-w-[22px] items-center justify-center rounded-md px-1 font-mono text-[10.5px] font-semibold leading-none transition-colors focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60",
          isActive
            ? "bg-primary text-on-primary shadow-2xs"
            : "bg-primary-soft text-primary hover:bg-primary hover:text-on-primary",
        )}
      >
        {isResolving ? (
          <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
        ) : (
          `[${number}]`
        )}
      </button>

      {previewOpen ? (
        <span
          id={tooltipId}
          role="tooltip"
          data-testid="chat-citation-preview"
          className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-1.5 w-60 max-w-[min(260px,calc(100vw-32px))] -translate-x-1/2 rounded-xl border border-border bg-surface p-2.5 text-left shadow-md"
        >
          <span className="flex items-center justify-between gap-1.5">
            <span className="inline-flex items-center gap-1 font-mono text-[10.5px] font-bold text-primary">
              <span>[{number}]</span>
              {preview.pageTag ? (
                <span className="rounded bg-primary-soft px-1 py-0.5 text-[10px]">
                  {preview.pageTag}
                </span>
              ) : null}
            </span>
            <span className="text-[10px] text-ink-muted">
              {vi ? "Bấm để mở" : "Click to open"}
            </span>
          </span>
          <span className="mt-1 block line-clamp-2 text-[11.5px] font-semibold leading-snug text-ink">
            {preview.title}
          </span>
          {preview.excerpt ? (
            <span className="mt-1 block line-clamp-3 text-[11px] leading-snug text-ink-secondary">
              {preview.excerpt}
            </span>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}

export function ChatCitationSourcesAccordion({
  messageId,
  entries,
  resolvingCitationKey,
  activeCitationId,
  onOpenCitation,
  compact,
  vi,
}: {
  messageId: string;
  entries: IndexedCitationEntry[];
  resolvingCitationKey?: string | null;
  activeCitationId?: string | null;
  onOpenCitation: (messageId: string, citationId: string) => void;
  compact: boolean;
  vi: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();

  if (entries.length === 0) return null;

  const countLabel = vi
    ? `${entries.length} nguồn tham khảo`
    : `${entries.length} ${entries.length === 1 ? "source" : "sources"}`;

  return (
    <div className="pt-1" data-testid="chat-sources-container">
      <button
        type="button"
        data-testid="chat-sources-toggle"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={() => setExpanded((v) => !v)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-canvas/70 px-2.5 py-1 text-[11px] font-medium text-ink-secondary transition-colors hover:border-primary/40 hover:bg-primary-soft/40 hover:text-ink"
      >
        <BookOpen className="h-3 w-3 shrink-0 text-primary" aria-hidden="true" />
        <span>{countLabel}</span>
        <ChevronDown
          className={cn(
            "h-3 w-3 shrink-0 transition-transform",
            expanded && "rotate-180",
          )}
          aria-hidden="true"
        />
      </button>

      {expanded ? (
        <ul
          id={panelId}
          data-testid="chat-sources-list"
          className={cn(
            "mt-2 space-y-1.5 rounded-xl border border-border bg-canvas/55 p-2",
            compact ? "text-[11px]" : "text-xs",
          )}
        >
          {entries.map(({ number, citation }) => {
            const key = `${messageId}:${citation.id}`;
            const isResolving = resolvingCitationKey === key;
            const isActive = activeCitationId === citation.id;
            const preview = parseCitationPreview(citation, vi);

            return (
              <li key={citation.id}>
                <button
                  type="button"
                  disabled={Boolean(resolvingCitationKey)}
                  data-testid="chat-citation-pill"
                  data-citation-id={citation.id}
                  data-citation-index={number}
                  title={preview.hoverTitle}
                  aria-label={
                    vi
                      ? `Mở nguồn [${number}]: ${preview.hoverTitle}`
                      : `Open source [${number}]: ${preview.hoverTitle}`
                  }
                  onClick={() => onOpenCitation(messageId, citation.id)}
                  className={cn(
                    "flex w-full items-start gap-2 rounded-lg border px-2.5 py-1.5 text-left transition-colors disabled:opacity-60",
                    isActive
                      ? "border-primary bg-primary-soft/75 text-primary"
                      : "border-border/80 bg-surface text-ink hover:border-primary/45 hover:bg-primary-soft/25",
                  )}
                >
                  <span className="mt-0.5 shrink-0 font-mono text-[10.5px] font-bold text-primary">
                    [{number}]
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1.5">
                      {preview.pageTag ? (
                        <span className="shrink-0 rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-secondary">
                          {preview.pageTag}
                        </span>
                      ) : null}
                      <span className="min-w-0 flex-1 truncate font-medium text-ink">
                        {preview.title}
                      </span>
                    </span>
                    {!compact && preview.excerpt ? (
                      <span className="mt-0.5 block line-clamp-2 text-[11px] leading-snug text-ink-secondary">
                        {preview.excerpt}
                      </span>
                    ) : null}
                  </span>
                  {isResolving ? (
                    <Loader2
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-primary"
                      aria-hidden="true"
                    />
                  ) : (
                    <ExternalLink
                      className="mt-0.5 h-3 w-3 shrink-0 text-ink-muted"
                      aria-hidden="true"
                    />
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
