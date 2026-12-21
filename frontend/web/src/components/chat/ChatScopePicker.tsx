"use client";

import { useMemo, useState } from "react";
import {
  BookOpen,
  Check,
  ChevronDown,
  FileText,
  FolderOpen,
  Globe,
  Library,
  Search,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { Badge, Dialog } from "@/components/ui";
import type { DocumentItem, NotebookItem } from "@/lib/api";
import type { ChatScope } from "@/lib/chat-api";
import { useLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export interface ReaderScopeContext {
  documentId: string;
  documentTitle: string;
  documentVersionId: string;
  notebookId: string;
  notebookTitle?: string;
  currentPage: number;
  selectionCount: number;
  onRequestSelectionPicker?: () => void;
}

export function formatChatScopeLabel(
  scope: ChatScope,
  vi: boolean,
  options: {
    customLabel?: string | null;
    readerContext?: ReaderScopeContext | null;
    notebooks?: NotebookItem[];
    documents?: DocumentItem[];
  } = {},
): string {
  if (options.customLabel) return options.customLabel;
  switch (scope.type) {
    case "none":
      return vi ? "Không chọn PDF" : "No PDF scope";
    case "document": {
      if (
        options.readerContext &&
        options.readerContext.documentVersionId === scope.document_version_id
      ) {
        return options.readerContext.documentTitle;
      }
      const matched = options.documents?.find(
        (d) => d.latest_version_id === scope.document_version_id,
      );
      if (matched) {
        return matched.title.toLowerCase().includes("pdf")
          ? matched.title
          : `PDF · ${matched.title}`;
      }
      return vi ? "Tài liệu PDF" : "PDF document";
    }
    case "page": {
      const pagePrefix = vi
        ? `Trang ${scope.page_number}`
        : `Page ${scope.page_number}`;
      if (
        options.readerContext &&
        options.readerContext.documentVersionId === scope.document_version_id
      ) {
        return `${pagePrefix} · ${options.readerContext.documentTitle}`;
      }
      const matched = options.documents?.find(
        (d) => d.latest_version_id === scope.document_version_id,
      );
      return matched ? `${pagePrefix} · ${matched.title}` : pagePrefix;
    }
    case "selection":
      return vi
        ? `${scope.selection.length} đoạn đã chọn`
        : `${scope.selection.length} selected spans`;
    case "document_versions": {
      if (scope.ids.length === 1) {
        const matched = options.documents?.find(
          (d) => d.latest_version_id === scope.ids[0],
        );
        return matched
          ? matched.title
          : vi
            ? "1 tài liệu PDF"
            : "1 PDF document";
      }
      return vi
        ? `${scope.ids.length} tài liệu PDF`
        : `${scope.ids.length} PDF documents`;
    }
    case "notebook": {
      const nb = options.notebooks?.find((n) => n.id === scope.ids[0]);
      return nb
        ? `${vi ? "Notebook" : "Notebook"}: ${nb.title}`
        : vi
          ? "1 notebook"
          : "1 notebook";
    }
    case "owned_library":
      return vi ? "Thư viện cá nhân" : "Personal library";
    case "library":
      return vi ? "Toàn thư viện (gồm chia sẻ)" : "All library (incl. shared)";
  }
}

export function ChatScopePicker({
  scope,
  scopeLabel,
  onSelectScope,
  notebooks,
  documents,
  readerContext,
  disabled = false,
  compact = false,
}: {
  scope: ChatScope;
  scopeLabel: string | null;
  onSelectScope: (scope: ChatScope, label?: string | null) => void;
  notebooks: NotebookItem[];
  documents: DocumentItem[];
  readerContext?: ReaderScopeContext | null;
  disabled?: boolean;
  compact?: boolean;
}) {
  const { locale } = useLocale();
  const vi = locale === "vi";
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedVersionIds, setSelectedVersionIds] = useState<string[]>(() =>
    scope.type === "document_versions" ? scope.ids : [],
  );

  const notebookMap = useMemo(
    () => new Map(notebooks.map((nb) => [nb.id, nb])),
    [notebooks],
  );

  // Separate personal vs shared documents strictly via notebook access_role.
  const categorizedDocs = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = documents.filter((doc) => {
      if (!doc.latest_version_id) return false;
      if (!q) return true;
      const nbTitle = notebookMap.get(doc.notebook_id)?.title ?? "";
      return (
        doc.title.toLowerCase().includes(q) ||
        doc.original_filename.toLowerCase().includes(q) ||
        nbTitle.toLowerCase().includes(q)
      );
    });
    const owned: DocumentItem[] = [];
    const shared: DocumentItem[] = [];
    for (const d of filtered) {
      const nb = notebookMap.get(d.notebook_id);
      if (nb?.access_role === "shared") shared.push(d);
      else owned.push(d);
    }
    return { owned, shared };
  }, [documents, notebookMap, query]);

  const filteredNotebooks = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return notebooks;
    return notebooks.filter((n) => n.title.toLowerCase().includes(q));
  }, [notebooks, query]);

  // Authorized document inventory summary (only counts currently authorized docs).
  const inventoryStats = useMemo(() => {
    let ready = 0;
    let processing = 0;
    let failed = 0;
    for (const d of documents) {
      if (d.status === "ready") ready += 1;
      else if (d.status === "failed") failed += 1;
      else if (d.status === "processing" || d.status === "pending")
        processing += 1;
    }
    return { total: documents.length, ready, processing, failed };
  }, [documents]);

  const currentLabel = formatChatScopeLabel(scope, vi, {
    customLabel: scopeLabel,
    readerContext,
    notebooks,
    documents,
  });

  const handleOpen = () => {
    setSelectedVersionIds(scope.type === "document_versions" ? scope.ids : []);
    setQuery("");
    setOpen(true);
  };

  const toggleDocVersion = (versionId: string) => {
    setSelectedVersionIds((prev) =>
      prev.includes(versionId)
        ? prev.filter((id) => id !== versionId)
        : [...prev, versionId],
    );
  };

  const applyMultiDocs = () => {
    if (!selectedVersionIds.length) {
      onSelectScope({ type: "none" }, null);
    } else if (selectedVersionIds.length === 1) {
      const doc = documents.find(
        (d) => d.latest_version_id === selectedVersionIds[0],
      );
      onSelectScope(
        { type: "document_versions", ids: selectedVersionIds },
        doc?.title ?? null,
      );
    } else {
      onSelectScope(
        { type: "document_versions", ids: selectedVersionIds },
        vi
          ? `${selectedVersionIds.length} tài liệu PDF`
          : `${selectedVersionIds.length} PDF documents`,
      );
    }
    setOpen(false);
  };

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        data-testid="chat-scope-trigger"
        onClick={handleOpen}
        title={currentLabel}
        aria-label={
          vi
            ? `Chọn nguồn tài liệu (đang chọn: ${currentLabel})`
            : `Choose document scope (current: ${currentLabel})`
        }
        className={cn(
          "inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50",
          scope.type === "none"
            ? "border-border bg-canvas text-ink-secondary hover:border-primary/40 hover:text-ink"
            : "border-primary/40 bg-primary-soft/60 text-primary hover:bg-primary-soft",
          compact && "shrink px-2 py-1 text-[11px]",
        )}
      >
        {scope.type === "none" ? (
          <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        ) : scope.type === "library" ? (
          <Globe className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        ) : scope.type === "owned_library" ? (
          <Library className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        ) : scope.type === "notebook" ? (
          <FolderOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <BookOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        )}
        <span
          className={cn(
            "truncate",
            compact ? "max-w-[126px]" : "max-w-[180px]",
          )}
        >
          {currentLabel}
        </span>
        <ChevronDown className="h-3 w-3 shrink-0 opacity-75" aria-hidden="true" />
      </button>

      <Dialog
        open={open}
        title={vi ? "Chọn nguồn tài liệu cho câu hỏi" : "Choose sources for this question"}
        subtitle={
          inventoryStats.total > 0
            ? vi
              ? `Kho tài liệu được cấp quyền: ${inventoryStats.total} PDF (${inventoryStats.ready} sẵn sàng${inventoryStats.processing ? `, ${inventoryStats.processing} đang xử lý` : ""}${inventoryStats.failed ? `, ${inventoryStats.failed} lỗi` : ""})`
              : `Authorized library: ${inventoryStats.total} PDFs (${inventoryStats.ready} ready${inventoryStats.processing ? `, ${inventoryStats.processing} processing` : ""}${inventoryStats.failed ? `, ${inventoryStats.failed} failed` : ""})`
            : undefined
        }
        onClose={() => setOpen(false)}
        className="!w-[min(600px,calc(100vw-24px))]"
      >
        <div className="space-y-4 pt-1 text-xs">
          {/* Quick Scopes */}
          <div className="grid gap-2 sm:grid-cols-2">
            {readerContext ? (
              <>
                <button
                  type="button"
                  data-testid="scope-opt-reader-doc"
                  onClick={() => {
                    onSelectScope(
                      {
                        type: "document",
                        document_version_id: readerContext.documentVersionId,
                      },
                      readerContext.documentTitle,
                    );
                    setOpen(false);
                  }}
                  className={cn(
                    "flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition-colors",
                    scope.type === "document"
                      ? "border-primary bg-primary-soft/60 text-primary"
                      : "border-border bg-canvas/50 hover:border-primary/40",
                  )}
                >
                  <BookOpen className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-ink">
                      {vi ? "PDF đang đọc" : "Current PDF"}
                    </p>
                    <p className="truncate text-[11px] text-ink-muted">
                      {readerContext.documentTitle}
                    </p>
                  </div>
                </button>
                <button
                  type="button"
                  data-testid="scope-opt-reader-page"
                  onClick={() => {
                    onSelectScope(
                      {
                        type: "page",
                        document_version_id: readerContext.documentVersionId,
                        page_number: readerContext.currentPage,
                      },
                      vi
                        ? `Trang ${readerContext.currentPage} · ${readerContext.documentTitle}`
                        : `Page ${readerContext.currentPage} · ${readerContext.documentTitle}`,
                    );
                    setOpen(false);
                  }}
                  className={cn(
                    "flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition-colors",
                    scope.type === "page"
                      ? "border-primary bg-primary-soft/60 text-primary"
                      : "border-border bg-canvas/50 hover:border-primary/40",
                  )}
                >
                  <FileText className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-ink">
                      {vi
                        ? `Trang hiện tại (${readerContext.currentPage})`
                        : `Current page (${readerContext.currentPage})`}
                    </p>
                    <p className="truncate text-[11px] text-ink-muted">
                      {vi ? "Chỉ xét trang này" : "Only this page"}
                    </p>
                  </div>
                </button>
              </>
            ) : null}

            <button
              type="button"
              data-testid="scope-opt-none"
              onClick={() => {
                onSelectScope({ type: "none" }, null);
                setOpen(false);
              }}
              className={cn(
                "flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition-colors",
                scope.type === "none"
                  ? "border-primary bg-primary-soft/60 text-primary"
                  : "border-border bg-canvas/50 hover:border-primary/40",
              )}
            >
              <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-semibold text-ink">
                  {vi ? "Hội thoại chung (không PDF)" : "General chat (no PDF)"}
                </p>
                <p className="text-[11px] text-ink-muted">
                  {vi ? "Không giới hạn vào tài liệu" : "Not scoped to PDFs"}
                </p>
              </div>
            </button>

            <button
              type="button"
              data-testid="scope-opt-owned-library"
              onClick={() => {
                onSelectScope({ type: "owned_library" }, null);
                setOpen(false);
              }}
              className={cn(
                "flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition-colors",
                scope.type === "owned_library"
                  ? "border-primary bg-primary-soft/60 text-primary"
                  : "border-border bg-canvas/50 hover:border-primary/40",
              )}
            >
              <Library className="h-4 w-4 shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-semibold text-ink">
                  {vi ? "Thư viện cá nhân" : "Owned library only"}
                </p>
                <p className="text-[11px] text-ink-muted">
                  {vi ? "Chỉ PDF của bạn, bỏ tệp chia sẻ" : "Excludes shared grants"}
                </p>
              </div>
            </button>

            <button
              type="button"
              data-testid="scope-opt-all-library"
              onClick={() => {
                onSelectScope({ type: "library" }, null);
                setOpen(false);
              }}
              className={cn(
                "flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition-colors",
                scope.type === "library"
                  ? "border-primary bg-primary-soft/60 text-primary"
                  : "border-border bg-canvas/50 hover:border-primary/40",
              )}
            >
              <Users className="h-4 w-4 shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-semibold text-ink">
                  {vi ? "Toàn thư viện (gồm tệp chia sẻ)" : "All library (incl. shared)"}
                </p>
                <p className="text-[11px] text-ink-muted">
                  {vi ? "Gồm cả tài liệu được chia sẻ" : "Includes shared grants"}
                </p>
              </div>
            </button>
          </div>

          {/* Search input for Notebooks & PDFs */}
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              data-testid="chat-scope-search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                vi ? "Tìm PDF hoặc notebook…" : "Search PDFs or notebooks…"
              }
              aria-label={vi ? "Tìm tài liệu PDF" : "Search PDF documents"}
              className="h-9 w-full rounded-xl border border-border bg-surface-muted pr-8 pl-8 text-xs text-ink placeholder:text-ink-muted focus:border-primary focus:bg-surface focus:outline-none"
            />
            {query ? (
              <button
                type="button"
                aria-label={vi ? "Xóa tìm kiếm" : "Clear search"}
                onClick={() => setQuery("")}
                className="absolute top-1/2 right-2 -translate-y-1/2 text-ink-muted hover:text-ink"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>

          {/* Notebooks */}
          {filteredNotebooks.length > 0 ? (
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                Notebooks
              </p>
              <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
                {filteredNotebooks.map((nb) => {
                  const active =
                    scope.type === "notebook" && scope.ids[0] === nb.id;
                  const isShared = nb.access_role === "shared";
                  return (
                    <button
                      key={nb.id}
                      type="button"
                      onClick={() => {
                        onSelectScope(
                          { type: "notebook", ids: [nb.id] },
                          `Notebook: ${nb.title}`,
                        );
                        setOpen(false);
                      }}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-colors",
                        active
                          ? "border-primary bg-primary-soft font-semibold text-primary"
                          : "border-border bg-surface text-ink-secondary hover:border-primary/40 hover:text-ink",
                      )}
                    >
                      <FolderOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="max-w-[160px] truncate">{nb.title}</span>
                      {isShared ? (
                        <Badge tone="muted">{vi ? "Chia sẻ" : "Shared"}</Badge>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {/* Multi-PDF Picker distinguishing Personal vs Shared */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                {vi ? "Chọn nhiều tệp PDF" : "Select specific PDFs"}
              </p>
              {selectedVersionIds.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setSelectedVersionIds([])}
                  className="text-[11px] font-medium text-danger hover:underline"
                >
                  {vi
                    ? `Bỏ chọn (${selectedVersionIds.length})`
                    : `Clear (${selectedVersionIds.length})`}
                </button>
              ) : null}
            </div>

            <div className="max-h-52 space-y-2.5 overflow-y-auto rounded-xl border border-border bg-canvas/40 p-2.5">
              {/* Personal PDFs */}
              {categorizedDocs.owned.length > 0 ? (
                <div className="space-y-1">
                  <p className="px-1 text-[10.5px] font-semibold text-ink-muted">
                    {vi ? "Tệp cá nhân" : "Personal files"}
                  </p>
                  {categorizedDocs.owned.map((doc) => {
                    const vid = doc.latest_version_id!;
                    const checked = selectedVersionIds.includes(vid);
                    const nbTitle = notebookMap.get(doc.notebook_id)?.title;
                    return (
                      <button
                        key={doc.id}
                        type="button"
                        aria-pressed={checked}
                        onClick={() => toggleDocVersion(vid)}
                        className={cn(
                          "flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors",
                          checked
                            ? "border-primary bg-primary-soft/50 text-ink"
                            : "border-transparent bg-surface hover:border-border",
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className={cn(
                              "inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border",
                              checked
                                ? "border-primary bg-primary text-on-primary"
                                : "border-border-strong bg-surface",
                            )}
                          >
                            {checked ? (
                              <Check className="h-3 w-3" aria-hidden="true" />
                            ) : null}
                          </span>
                          <div className="min-w-0">
                            <p className="truncate font-medium text-ink">
                              {doc.title}
                            </p>
                            <p className="truncate text-[10.5px] text-ink-muted">
                              {nbTitle ? `${nbTitle} · ` : ""}
                              {doc.page_count || doc.pages || 1}{" "}
                              {vi ? "trang" : "p."}
                            </p>
                          </div>
                        </div>
                        <Badge
                          tone={
                            doc.status === "ready"
                              ? "default"
                              : doc.status === "failed"
                                ? "danger"
                                : "warning"
                          }
                        >
                          {doc.status === "ready"
                            ? vi
                              ? "Sẵn sàng"
                              : "Ready"
                            : doc.status === "failed"
                              ? vi
                                ? "Lỗi"
                                : "Failed"
                              : vi
                                ? "Đang xử lý"
                                : "Processing"}
                        </Badge>
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {/* Shared PDFs */}
              {categorizedDocs.shared.length > 0 ? (
                <div className="space-y-1 border-t border-border pt-2">
                  <p className="px-1 text-[10.5px] font-semibold text-ink-muted">
                    {vi ? "Tệp được chia sẻ" : "Shared files"}
                  </p>
                  {categorizedDocs.shared.map((doc) => {
                    const vid = doc.latest_version_id!;
                    const checked = selectedVersionIds.includes(vid);
                    return (
                      <button
                        key={doc.id}
                        type="button"
                        aria-pressed={checked}
                        onClick={() => toggleDocVersion(vid)}
                        className={cn(
                          "flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors",
                          checked
                            ? "border-primary bg-primary-soft/50 text-ink"
                            : "border-transparent bg-surface hover:border-border",
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className={cn(
                              "inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border",
                              checked
                                ? "border-primary bg-primary text-on-primary"
                                : "border-border-strong bg-surface",
                            )}
                          >
                            {checked ? (
                              <Check className="h-3 w-3" aria-hidden="true" />
                            ) : null}
                          </span>
                          <span className="truncate font-medium text-ink">
                            {doc.title}
                          </span>
                        </div>
                        <Badge tone="muted">{vi ? "Chia sẻ" : "Shared"}</Badge>
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {categorizedDocs.owned.length === 0 &&
              categorizedDocs.shared.length === 0 ? (
                <p className="py-4 text-center text-xs text-ink-muted">
                  {vi
                    ? "Không tìm thấy tài liệu PDF phù hợp."
                    : "No matching PDF documents found."}
                </p>
              ) : null}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-xl border border-border bg-surface px-3.5 py-2 text-xs font-medium text-ink-secondary hover:bg-canvas"
            >
              {vi ? "Đóng" : "Close"}
            </button>
            <button
              type="button"
              data-testid="chat-scope-apply-docs"
              disabled={selectedVersionIds.length === 0}
              onClick={applyMultiDocs}
              className="rounded-xl bg-primary px-3.5 py-2 text-xs font-semibold text-on-primary hover:bg-primary-hover disabled:opacity-50"
            >
              {vi
                ? `Áp dụng (${selectedVersionIds.length} PDF)`
                : `Apply (${selectedVersionIds.length} PDFs)`}
            </button>
          </div>
        </div>
      </Dialog>
    </>
  );
}
