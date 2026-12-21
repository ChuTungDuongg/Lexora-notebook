"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  BookMarked,
  Check,
  Copy,
  Info,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { Badge, Button, Sheet } from "@/components/ui";
import { cn } from "@/lib/utils";

export type GlossaryScope = "document" | "personal";

export interface GlossaryEntryItem {
  id: string;
  scope: GlossaryScope;
  source_term: string;
  target_term: string;
  context?: string;
}

export interface GlossaryDraftPrefill {
  sourceTerm: string;
  targetTerm: string;
  context?: string;
  alignmentReliable?: boolean;
}

export function normalizeGlossaryKey(raw: string): string {
  return raw.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function hasUnicodeFormDifference(a: string, b: string): boolean {
  const trimA = a.trim();
  const trimB = b.trim();
  return trimA !== trimB && trimA.normalize("NFC") === trimB.normalize("NFC");
}

/**
 * Resolves effective glossary entries with Document scope taking precedence over Personal scope
 * when both define the same normalized EN term.
 */
export function resolveEffectiveGlossary(entries: GlossaryEntryItem[]): {
  items: Array<GlossaryEntryItem & { overridesPersonal?: boolean; overriddenByDocument?: boolean }>;
} {
  const docKeys = new Set(
    entries
      .filter((e) => e.scope === "document")
      .map((e) => normalizeGlossaryKey(e.source_term)),
  );
  const personalKeys = new Set(
    entries
      .filter((e) => e.scope === "personal")
      .map((e) => normalizeGlossaryKey(e.source_term)),
  );

  const items = entries
    .map((entry) => {
      const key = normalizeGlossaryKey(entry.source_term);
      return {
        ...entry,
        overridesPersonal: entry.scope === "document" && personalKeys.has(key),
        overriddenByDocument: entry.scope === "personal" && docKeys.has(key),
      };
    })
    .sort((a, b) => {
      if (a.scope !== b.scope) return a.scope === "document" ? -1 : 1;
      return a.source_term.localeCompare(b.source_term);
    });

  return { items };
}

export function GlossarySheet({
  open,
  documentTitle,
  locale,
  prefill,
  entries = [],
  backendPersistenceReady = false,
  onClose,
}: {
  open: boolean;
  documentTitle: string;
  locale: "vi" | "en";
  prefill?: GlossaryDraftPrefill | null;
  entries?: GlossaryEntryItem[];
  /** True only when backend Glossary CRUD endpoints exist. */
  backendPersistenceReady?: boolean;
  onClose: () => void;
}) {
  const vi = locale === "vi";
  const [query, setQuery] = useState("");
  const [scopeFilter, setScopeFilter] = useState<"all" | GlossaryScope>("all");
  const [draftScope, setDraftScope] = useState<GlossaryScope>("document");
  const [draftEn, setDraftEn] = useState(prefill?.sourceTerm ?? "");
  const [draftVi, setDraftVi] = useState(prefill?.targetTerm ?? "");
  const [draftContext, setDraftContext] = useState(prefill?.context ?? "");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const resolved = useMemo(() => resolveEffectiveGlossary(entries), [entries]);

  const filteredItems = useMemo(() => {
    const q = normalizeGlossaryKey(query);
    return resolved.items.filter((item) => {
      if (scopeFilter !== "all" && item.scope !== scopeFilter) return false;
      if (!q) return true;
      return (
        normalizeGlossaryKey(item.source_term).includes(q) ||
        normalizeGlossaryKey(item.target_term).includes(q) ||
        normalizeGlossaryKey(item.context ?? "").includes(q)
      );
    });
  }, [query, resolved.items, scopeFilter]);

  const conflictInfo = useMemo(() => {
    const key = normalizeGlossaryKey(draftEn);
    if (!key) return null;
    const sameScopeDup = entries.find(
      (e) =>
        e.scope === draftScope &&
        normalizeGlossaryKey(e.source_term) === key,
    );
    if (sameScopeDup) {
      const unicodeMismatch = hasUnicodeFormDifference(
        draftEn,
        sameScopeDup.source_term,
      );
      return {
        tone: "warning" as const,
        message: unicodeMismatch
          ? vi
            ? `Phát hiện xung đột chuẩn Unicode (NFC/NFD) với thuật ngữ đã có “${sameScopeDup.source_term}” → “${sameScopeDup.target_term}”.`
            : `Unicode normalization (NFC/NFD) conflict with existing term “${sameScopeDup.source_term}” → “${sameScopeDup.target_term}”.`
          : vi
            ? `Thuật ngữ “${sameScopeDup.source_term}” đã tồn tại trong phạm vi này (“${sameScopeDup.target_term}”).`
            : `Term “${sameScopeDup.source_term}” already exists in this scope (“${sameScopeDup.target_term}”).`,
      };
    }
    const otherScopeMatch = entries.find(
      (e) =>
        e.scope !== draftScope &&
        normalizeGlossaryKey(e.source_term) === key,
    );
    if (otherScopeMatch) {
      return {
        tone: "info" as const,
        message:
          draftScope === "document"
            ? vi
              ? `Thuật ngữ này có trong từ điển cá nhân (“${otherScopeMatch.target_term}”). Từ điển tài liệu sẽ được ưu tiên khi dịch tài liệu này.`
              : `Exists in personal glossary (“${otherScopeMatch.target_term}”). Document glossary takes priority for this document.`
            : vi
              ? `Tài liệu này đã có bản ghi riêng (“${otherScopeMatch.target_term}”), sẽ ưu tiên trước từ điển cá nhân.`
              : `This document already defines “${otherScopeMatch.target_term}”, which overrides personal glossary.`,
      };
    }
    return null;
  }, [draftEn, draftScope, entries, vi]);

  const handleCopyTerm = async (item: GlossaryEntryItem) => {
    try {
      await navigator.clipboard?.writeText(
        `${item.source_term} — ${item.target_term}`,
      );
      setCopiedId(item.id);
      setTimeout(
        () => setCopiedId((cur) => (cur === item.id ? null : cur)),
        1500,
      );
    } catch {
      // Clipboard denied gracefully
    }
  };

  return (
    <Sheet
      open={open}
      side="right"
      title={vi ? "Từ điển thuật ngữ" : "Glossary"}
      onClose={onClose}
    >
      <div
        data-testid="reader-glossary-sheet"
        className="flex h-[calc(100dvh-96px)] flex-col gap-3 text-xs text-ink"
      >
        <p className="leading-relaxed text-ink-secondary">
          {vi
            ? `Ưu tiên từ điển tài liệu (“${documentTitle}”) trước từ điển cá nhân khi trùng thuật ngữ. Lưu thuật ngữ không tự gọi Luna hay dịch lại.`
            : `Document glossary (“${documentTitle}”) takes priority over personal glossary on matching terms. Saving terms never calls Luna or triggers retranslation.`}
        </p>

        {/* Backend contract notice */}
        {!backendPersistenceReady ? (
          <div
            role="status"
            data-testid="glossary-backend-notice"
            className="flex items-start gap-2 rounded-xl border border-border bg-surface-muted/80 px-3 py-2 text-[11.5px] leading-relaxed text-ink-secondary"
          >
            <Info
              className="mt-0.5 h-4 w-4 shrink-0 text-primary"
              aria-hidden="true"
            />
            <span>
              {vi
                ? "Chức năng lưu/xóa thuật ngữ trên máy chủ đang chờ backend bổ sung API Glossary (/api/documents/{document_id}/glossary và /api/glossary)."
                : "Server-side glossary save/delete is disabled until backend adds Glossary CRUD endpoints (/api/documents/{document_id}/glossary and /api/glossary)."}
            </span>
          </div>
        ) : null}

        {/* Search & scope filter */}
        <div className="space-y-2">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              data-testid="glossary-search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                vi
                  ? "Tìm thuật ngữ EN hoặc VI…"
                  : "Search EN or VI terms…"
              }
              className="h-8 w-full rounded-xl border border-border bg-canvas pl-8 pr-3 text-xs text-ink placeholder:text-ink-muted outline-none focus:border-primary"
            />
          </div>

          <div
            role="tablist"
            aria-label={vi ? "Phạm vi từ điển" : "Glossary scope"}
            className="inline-flex rounded-xl border border-border bg-canvas p-0.5 text-[11px]"
          >
            {(
              [
                { id: "all", label: vi ? "Tất cả" : "All" },
                { id: "document", label: vi ? "Tài liệu này" : "Document" },
                { id: "personal", label: vi ? "Cá nhân" : "Personal" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={scopeFilter === tab.id}
                onClick={() => setScopeFilter(tab.id)}
                className={cn(
                  "rounded-lg px-2.5 py-1 font-medium transition-colors",
                  scopeFilter === tab.id
                    ? "bg-surface font-semibold text-primary shadow-2xs"
                    : "text-ink-muted hover:text-ink",
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Add / Edit Term Form */}
        <div className="space-y-2 rounded-xl border border-border bg-canvas/55 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-ink">
              {vi ? "Thêm thuật ngữ" : "Add term"}
            </span>
            <select
              aria-label={vi ? "Phạm vi lưu" : "Target scope"}
              value={draftScope}
              onChange={(e) => setDraftScope(e.target.value as GlossaryScope)}
              className="h-7 rounded-lg border border-border bg-surface px-2 text-[11px] font-medium text-ink outline-none focus:border-primary"
            >
              <option value="document">
                {vi ? "Từ điển tài liệu (ưu tiên)" : "Document (priority)"}
              </option>
              <option value="personal">
                {vi ? "Từ điển cá nhân" : "Personal glossary"}
              </option>
            </select>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              type="text"
              data-testid="glossary-term-en"
              maxLength={128}
              value={draftEn}
              onChange={(e) => setDraftEn(e.target.value)}
              placeholder={vi ? "Thuật ngữ EN" : "English term"}
              aria-label={vi ? "Thuật ngữ tiếng Anh" : "English term"}
              className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-ink placeholder:text-ink-muted outline-none focus:border-primary"
            />
            <input
              type="text"
              data-testid="glossary-term-vi"
              maxLength={260}
              value={draftVi}
              onChange={(e) => setDraftVi(e.target.value)}
              placeholder={vi ? "Bản dịch VI" : "Vietnamese translation"}
              aria-label={vi ? "Bản dịch tiếng Việt" : "Vietnamese translation"}
              className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-ink placeholder:text-ink-muted outline-none focus:border-primary"
            />
          </div>

          <input
            type="text"
            maxLength={240}
            value={draftContext}
            onChange={(e) => setDraftContext(e.target.value)}
            placeholder={
              vi ? "Ngữ cảnh / ghi chú (tùy chọn)" : "Context / note (optional)"
            }
            aria-label={vi ? "Ngữ cảnh thuật ngữ" : "Term context"}
            className="h-8 w-full rounded-lg border border-border bg-surface px-2.5 text-xs text-ink placeholder:text-ink-muted outline-none focus:border-primary"
          />

          {conflictInfo ? (
            <div
              role="status"
              data-testid="glossary-conflict-notice"
              className={cn(
                "flex items-start gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px]",
                conflictInfo.tone === "warning"
                  ? "border-warning/40 bg-warning-bg text-warning"
                  : "border-primary/30 bg-primary-soft/50 text-primary",
              )}
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{conflictInfo.message}</span>
            </div>
          ) : null}

          <div className="flex justify-end">
            <Button
              type="button"
              data-testid="glossary-save-btn"
              disabled={
                !backendPersistenceReady || !draftEn.trim() || !draftVi.trim()
              }
              title={
                !backendPersistenceReady
                  ? vi
                    ? "Chờ backend bổ sung API Từ điển"
                    : "Waiting for backend Glossary API"
                  : undefined
              }
              className="!min-h-8 !rounded-lg !px-3 !text-xs"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{vi ? "Lưu thuật ngữ" : "Save term"}</span>
            </Button>
          </div>
        </div>

        {/* Term list */}
        <div className="min-h-0 flex-1 overflow-y-auto space-y-1.5 pr-0.5">
          {filteredItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border py-8 text-center text-ink-muted">
              <BookMarked className="mb-2 h-5 w-5 opacity-60" aria-hidden="true" />
              <p className="text-xs font-medium text-ink-secondary">
                {vi ? "Chưa có thuật ngữ nào" : "No glossary terms yet"}
              </p>
              <p className="mt-1 max-w-[240px] text-[11px]">
                {vi
                  ? "Bôi đen từ khóa trong Reader và chọn «Thêm vào từ điển» để chuẩn bị danh sách thuật ngữ."
                  : "Highlight terms in the Reader and pick Add to glossary to build your term list."}
              </p>
            </div>
          ) : (
            filteredItems.map((item) => (
              <div
                key={item.id}
                className={cn(
                  "rounded-xl border border-border bg-surface p-2.5",
                  item.overriddenByDocument && "opacity-65",
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-ink">
                        {item.source_term}
                      </span>
                      <span className="text-ink-muted">→</span>
                      <span className="font-medium text-primary">
                        {item.target_term}
                      </span>
                    </div>
                    {item.context ? (
                      <p className="mt-1 line-clamp-2 text-[11px] text-ink-muted">
                        {item.context}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Badge tone={item.scope === "document" ? "default" : "muted"}>
                      {item.scope === "document"
                        ? vi
                          ? "Tài liệu"
                          : "Doc"
                        : vi
                          ? "Cá nhân"
                          : "Personal"}
                    </Badge>
                    <button
                      type="button"
                      aria-label={vi ? "Sao chép thuật ngữ" : "Copy term"}
                      onClick={() => void handleCopyTerm(item)}
                      className="inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-muted hover:bg-canvas hover:text-ink"
                    >
                      {copiedId === item.id ? (
                        <Check className="h-3 w-3 text-primary" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3 w-3" aria-hidden="true" />
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={!backendPersistenceReady}
                      aria-label={vi ? "Xóa thuật ngữ" : "Delete term"}
                      className="inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-muted hover:bg-danger-bg hover:text-danger disabled:opacity-35"
                    >
                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </Sheet>
  );
}
