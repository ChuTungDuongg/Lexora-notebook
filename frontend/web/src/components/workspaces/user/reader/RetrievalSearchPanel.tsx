"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  FileSearch,
  FolderOpen,
  Library,
  Loader2,
  Search,
  ShieldAlert,
  X,
} from "lucide-react";
import { Badge, Button } from "@/components/ui";
import {
  ApiError,
  RetrievalHit,
  RetrievalScope,
  resolveRetrieval,
  searchRetrieval,
} from "@/lib/api";
import { useLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { workspaceText } from "@/lib/workspace-copy";

export type RetrievalScopeOption = "current_pdf" | "notebook" | "library";

const MAX_QUERY_LENGTH = 500;

function warningLabel(code: string, locale: "vi" | "en"): string {
  switch (code) {
    case "needs_ocr":
      return locale === "vi"
        ? "Một số trang thiếu lớp chữ (cần OCR) nên có thể không xuất hiện trong kết quả."
        : "Some pages lack a text layer (OCR required) and may not appear in search results.";
    case "index_not_ready":
      return locale === "vi"
        ? "Chỉ mục tìm kiếm của nguồn chưa sẵn sàng. Hãy thử lại sau khi xử lý xong."
        : "The search index for this source is not ready yet. Please try again after processing completes.";
    case "translation_unavailable":
      return locale === "vi"
        ? "Chưa có bản dịch khả dụng cho phạm vi này; chỉ tìm trong lớp chữ gốc."
        : "Translation is unavailable for this scope; searching extracted source text only.";
    case "no_search_terms":
      return locale === "vi"
        ? "Truy vấn không chứa từ khóa tìm kiếm hợp lệ. Hãy thử từ khóa cụ thể hơn."
        : "Query contains no searchable terms. Try more specific keywords.";
    default:
      return code;
  }
}

function ScopeIcon({ s }: { s: RetrievalScopeOption }) {
  if (s === "current_pdf")
    return <BookOpen className="h-3 w-3" aria-hidden="true" />;
  if (s === "notebook")
    return <FolderOpen className="h-3 w-3" aria-hidden="true" />;
  return <Library className="h-3 w-3" aria-hidden="true" />;
}

export function RetrievalSearchPanel({
  userId,
  csrfToken,
  currentVersionId,
  notebookId,
  defaultScope = "current_pdf",
  allowedScopes,
  autoFocus = false,
  compact = false,
  onOpenResolvedHit,
  onUnauthorized,
  onRevokedCurrentDocument,
  onClose,
}: {
  userId: string;
  csrfToken: string;
  currentVersionId?: string | null;
  notebookId?: string | null;
  defaultScope?: RetrievalScopeOption;
  allowedScopes?: RetrievalScopeOption[];
  autoFocus?: boolean;
  compact?: boolean;
  onOpenResolvedHit: (hit: RetrievalHit) => void | Promise<void>;
  onUnauthorized: (err: ApiError) => void;
  onRevokedCurrentDocument?: (err: ApiError) => void;
  onClose?: () => void;
}) {
  const { locale } = useLocale();
  const vi = locale === "vi";
  const t = (text: string) => workspaceText(locale, text);

  const availableScopes = useMemo<RetrievalScopeOption[]>(() => {
    const base: RetrievalScopeOption[] = allowedScopes ?? [
      ...(currentVersionId ? (["current_pdf"] as const) : []),
      ...(notebookId ? (["notebook"] as const) : []),
      "library",
    ];
    return base.filter((s) => {
      if (s === "current_pdf") return Boolean(currentVersionId);
      if (s === "notebook") return Boolean(notebookId);
      return true;
    });
  }, [allowedScopes, currentVersionId, notebookId]);

  const initialScope: RetrievalScopeOption = availableScopes.includes(defaultScope)
    ? defaultScope
    : (availableScopes[0] ?? "library");

  const [scopeChoice, setScopeChoice] =
    useState<RetrievalScopeOption>(initialScope);
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [topK, setTopK] = useState<number>(5);
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [mode, setMode] = useState<string>("lexical");
  const [results, setResults] = useState<RetrievalHit[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [errorState, setErrorState] = useState<{
    kind: "auth" | "denied" | "conflict" | "validation" | "network" | "generic";
    message: string;
    code?: string;
  } | null>(null);
  const [resolvingKey, setResolvingKey] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const resolveAbortRef = useRef<AbortController | null>(null);
  const searchSeqRef = useRef(0);
  const resolveSeqRef = useRef(0);

  const effectiveScopeChoice: RetrievalScopeOption = availableScopes.includes(
    scopeChoice,
  )
    ? scopeChoice
    : (availableScopes[0] ?? "library");

  const scopeObject = useMemo<RetrievalScope | null>(() => {
    if (effectiveScopeChoice === "current_pdf") {
      return currentVersionId
        ? { type: "document_versions", ids: [currentVersionId] }
        : null;
    }
    if (effectiveScopeChoice === "notebook") {
      return notebookId ? { type: "notebook", ids: [notebookId] } : null;
    }
    return { type: "library" };
  }, [effectiveScopeChoice, currentVersionId, notebookId]);

  const scopeKey = useMemo(() => {
    if (!scopeObject) return "none";
    if (scopeObject.type === "library") return "library";
    return `${scopeObject.type}:${scopeObject.ids.join(",")}`;
  }, [scopeObject]);

  const wipePrivateResults = useCallback((clearQuery = false) => {
    searchAbortRef.current?.abort();
    resolveAbortRef.current?.abort();
    searchSeqRef.current += 1;
    resolveSeqRef.current += 1;
    setSearching(false);
    setResolvingKey(null);
    setResults([]);
    setWarnings([]);
    setHasSearched(false);
    setSubmittedQuery("");
    if (clearQuery) {
      setQuery("");
    }
  }, []);

  // Wipe private results and cancel in-flight requests on user switch, scope change, or unmount.
  useEffect(() => {
    const timer = setTimeout(() => {
      wipePrivateResults(false);
      setErrorState(null);
    }, 0);
    return () => {
      clearTimeout(timer);
      searchAbortRef.current?.abort();
      resolveAbortRef.current?.abort();
    };
  }, [userId, scopeKey, wipePrivateResults]);

  // Completely wipe query too when authenticated user changes.
  useEffect(() => {
    const timer = setTimeout(() => {
      wipePrivateResults(true);
      setErrorState(null);
    }, 0);
    return () => clearTimeout(timer);
  }, [userId, wipePrivateResults]);

  useEffect(() => {
    if (autoFocus) {
      const timer = setTimeout(() => inputRef.current?.focus(), 40);
      return () => clearTimeout(timer);
    }
  }, [autoFocus]);

  const executeSearch = useCallback(
    async (rawQuery: string) => {
      const trimmed = rawQuery.trim();
      if (!trimmed) {
        setErrorState({
          kind: "validation",
          message: vi
            ? "Nhập từ khóa hoặc câu hỏi cần tìm trong nội dung PDF."
            : "Enter keywords or a question to search inside PDF content.",
        });
        return;
      }
      if (trimmed.length > MAX_QUERY_LENGTH) {
        setErrorState({
          kind: "validation",
          message: vi
            ? `Truy vấn tối đa ${MAX_QUERY_LENGTH} ký tự.`
            : `Query must be ${MAX_QUERY_LENGTH} characters or fewer.`,
        });
        return;
      }
      if (!scopeObject) {
        setErrorState({
          kind: "validation",
          message: vi
            ? "Phạm vi tìm kiếm chưa sẵn sàng."
            : "Search scope is not available.",
        });
        return;
      }

      searchAbortRef.current?.abort();
      resolveAbortRef.current?.abort();
      const controller = new AbortController();
      searchAbortRef.current = controller;
      const seq = ++searchSeqRef.current;

      setSearching(true);
      setResolvingKey(null);
      setErrorState(null);
      setResults([]);
      setWarnings([]);
      setSubmittedQuery(trimmed);

      try {
        const res = await searchRetrieval(
          {
            query: trimmed,
            scope: scopeObject,
            top_k: topK,
            context: "general",
          },
          { csrfToken, signal: controller.signal },
        );
        if (controller.signal.aborted || seq !== searchSeqRef.current) return;
        setMode(res.mode || "lexical");
        setResults(Array.isArray(res.results) ? res.results : []);
        setWarnings(Array.isArray(res.warnings) ? res.warnings : []);
        setHasSearched(true);
      } catch (err: unknown) {
        if (controller.signal.aborted || seq !== searchSeqRef.current) return;
        if (err instanceof ApiError) {
          if (err.status === 401) {
            wipePrivateResults(true);
            onUnauthorized(err);
            return;
          }
          if (err.status === 403 || err.status === 404) {
            wipePrivateResults(false);
            setErrorState({
              kind: "denied",
              code: err.code,
              message:
                err.message ||
                (vi
                  ? "Không còn quyền truy cập phạm vi tìm kiếm này. Kết quả cũ đã được xóa."
                  : "Access to this search scope is denied or not found. Previous results were cleared."),
            });
            if (
              effectiveScopeChoice === "current_pdf" &&
              onRevokedCurrentDocument
            ) {
              onRevokedCurrentDocument(err);
            }
            return;
          }
          if (err.status === 409) {
            setResults([]);
            setErrorState({
              kind: "conflict",
              code: err.code,
              message:
                err.message ||
                (vi
                  ? "Nguồn chưa sẵn sàng để tìm kiếm (đang xử lý hoặc chưa lập chỉ mục)."
                  : "Source is not ready for search yet."),
            });
            return;
          }
          if (err.status === 422) {
            setResults([]);
            setErrorState({
              kind: "validation",
              code: err.code,
              message:
                err.message ||
                (vi
                  ? "Yêu cầu tìm kiếm không hợp lệ."
                  : "Invalid search request."),
            });
            return;
          }
          setResults([]);
          setErrorState({
            kind: "generic",
            code: err.code,
            message: err.message,
          });
        } else {
          setResults([]);
          setErrorState({
            kind: "network",
            message: vi
              ? "Không thể kết nối tới dịch vụ tìm kiếm. Kiểm tra mạng và thử lại."
              : "Network error while searching PDF content. Check your connection and retry.",
          });
        }
      } finally {
        if (!controller.signal.aborted && seq === searchSeqRef.current) {
          setSearching(false);
        }
      }
    },
    [
      scopeObject,
      topK,
      csrfToken,
      vi,
      wipePrivateResults,
      onUnauthorized,
      effectiveScopeChoice,
      onRevokedCurrentDocument,
    ],
  );

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void executeSearch(query);
  };

  const handleOpenHit = async (hit: RetrievalHit, hitKey: string) => {
    const primarySpan = hit.spans?.[0];
    if (!primarySpan?.block_id) {
      setErrorState({
        kind: "conflict",
        message: vi
          ? "Kết quả này không có tọa độ đoạn hợp lệ để mở nguồn."
          : "This match has no valid block reference to open.",
      });
      return;
    }

    resolveAbortRef.current?.abort();
    const controller = new AbortController();
    resolveAbortRef.current = controller;
    const seq = ++resolveSeqRef.current;

    setResolvingKey(hitKey);
    setErrorState(null);

    try {
      const resolved = await resolveRetrieval(
        {
          document_version_id: hit.document_version_id,
          block_id: primarySpan.block_id,
          source_sentence_id: primarySpan.source_sentence_id ?? null,
        },
        { csrfToken, signal: controller.signal },
      );
      if (controller.signal.aborted || seq !== resolveSeqRef.current) return;
      await onOpenResolvedHit(resolved);
    } catch (err: unknown) {
      if (controller.signal.aborted || seq !== resolveSeqRef.current) return;
      if (err instanceof ApiError) {
        if (err.status === 401) {
          wipePrivateResults(true);
          onUnauthorized(err);
          return;
        }
        if (err.status === 403 || err.status === 404) {
          // Security rule: 403/404 MUST immediately wipe all cached private results/snippets.
          wipePrivateResults(false);
          setErrorState({
            kind: "denied",
            code: err.code,
            message:
              err.message ||
              (vi
                ? "Quyền truy cập nguồn này đã bị thu hồi hoặc không còn tồn tại. Toàn bộ kết quả tìm kiếm đã được xóa."
                : "Access to this source was revoked or no longer exists. All search results have been cleared."),
          });
          if (
            hit.document_version_id === currentVersionId &&
            onRevokedCurrentDocument
          ) {
            onRevokedCurrentDocument(err);
          }
          return;
        }
        if (err.status === 409) {
          setErrorState({
            kind: "conflict",
            code: err.code,
            message:
              err.message ||
              (vi
                ? "Nguồn chưa sẵn sàng để mở."
                : "Source is not ready to open yet."),
          });
          return;
        }
        if (err.status === 422) {
          setErrorState({
            kind: "validation",
            code: err.code,
            message:
              err.message ||
              (vi
                ? "Tham số mở nguồn không hợp lệ."
                : "Invalid source resolve request."),
          });
          return;
        }
        setErrorState({
          kind: "generic",
          code: err.code,
          message: err.message,
        });
      } else {
        setErrorState({
          kind: "network",
          message: vi
            ? "Mất kết nối khi xác minh quyền mở nguồn. Vui lòng thử lại."
            : "Connection lost while verifying source access. Please retry.",
        });
      }
    } finally {
      if (!controller.signal.aborted && seq === resolveSeqRef.current) {
        setResolvingKey(null);
      }
    }
  };

  const scopeLabel = (s: RetrievalScopeOption): string => {
    if (s === "current_pdf") return t("PDF đang đọc");
    if (s === "notebook") return t("Notebook hiện tại");
    return t("Toàn thư viện");
  };

  return (
    <section
      aria-label={t("Tìm nội dung PDF")}
      data-testid="retrieval-search-panel"
      className={cn(
        "flex flex-col bg-surface text-ink",
        compact
          ? "rounded-2xl border border-border p-4 shadow-xs"
          : "h-full min-h-0",
      )}
    >
      {/* Header */}
      <div
        className={cn(
          "flex shrink-0 items-center justify-between gap-2",
          compact
            ? "mb-3"
            : "border-b border-border px-3.5 py-2.5",
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <FileSearch className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <h2 className="truncate text-xs font-semibold text-ink">
            {t("Tìm nội dung PDF")}
          </h2>
          <Badge tone="muted">{scopeLabel(effectiveScopeChoice)}</Badge>
        </div>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label={vi ? "Đóng tìm kiếm nội dung" : "Close content search"}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-canvas hover:text-ink"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {/* Controls: Scope + Query Form */}
      <div
        className={cn(
          "shrink-0 space-y-2.5",
          compact ? "" : "border-b border-border px-3.5 py-3",
        )}
      >
        {availableScopes.length > 1 ? (
          <div
            role="radiogroup"
            aria-label={vi ? "Phạm vi tìm nội dung" : "Content search scope"}
            className="flex flex-wrap items-center gap-1.5"
          >
            {availableScopes.map((opt) => {
              const active = effectiveScopeChoice === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  data-testid={`retrieval-scope-${opt}`}
                  onClick={() => {
                    if (opt !== effectiveScopeChoice) {
                      setScopeChoice(opt);
                    }
                  }}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary",
                    active
                      ? "border-primary bg-primary-soft text-primary"
                      : "border-border bg-canvas text-ink-secondary hover:border-primary/40 hover:text-ink",
                  )}
                >
                  <ScopeIcon s={opt} />
                  <span>{scopeLabel(opt)}</span>
                </button>
              );
            })}
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="space-y-2">
          <div className="flex items-center gap-1.5">
            <div className="relative min-w-0 flex-1">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
                aria-hidden="true"
              />
              <input
                ref={inputRef}
                type="search"
                maxLength={MAX_QUERY_LENGTH}
                data-testid="retrieval-query-input"
                aria-label={
                  vi
                    ? "Tìm từ khóa hoặc câu hỏi trong nội dung PDF"
                    : "Search keywords or question in PDF content"
                }
                placeholder={
                  vi
                    ? "Tìm trong nội dung PDF (không lưu lịch sử)…"
                    : "Search inside PDF text (private, not saved)…"
                }
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    if (query) {
                      e.preventDefault();
                      setQuery("");
                    } else if (onClose) {
                      e.preventDefault();
                      onClose();
                    }
                  }
                }}
                className="h-9 w-full rounded-xl border border-border bg-surface-muted pl-8 pr-3 text-xs text-ink placeholder:text-ink-muted focus:border-primary focus:bg-surface focus:outline-none"
              />
            </div>
            <Button
              type="submit"
              disabled={searching || !query.trim()}
              data-testid="retrieval-submit-btn"
              className="!min-h-9 !rounded-xl !px-3 !text-xs"
            >
              {searching ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Search className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{vi ? "Tìm" : "Search"}</span>
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-muted">
            <span>
              {vi
                ? "Chỉ trả đoạn khớp trực tiếp trong PDF, không suy diễn câu trả lời AI."
                : "Returns direct matching excerpts only; no AI-generated answers."}
            </span>
            <label className="inline-flex items-center gap-1.5">
              <span>{vi ? "Tối đa" : "Top"}</span>
              <select
                aria-label={vi ? "Số kết quả tối đa" : "Maximum results"}
                value={topK}
                onChange={(e) => setTopK(Number(e.target.value))}
                className="h-6 rounded-md border border-border bg-canvas px-1.5 text-[11px] text-ink focus:border-primary focus:outline-none"
              >
                <option value={5}>5</option>
                <option value={10}>10</option>
                <option value={20}>20</option>
              </select>
            </label>
          </div>
        </form>
      </div>

      {/* Results & States Region */}
      <div
        className={cn(
          "space-y-3",
          compact
            ? "mt-3"
            : "min-h-0 flex-1 overflow-y-auto p-3.5",
        )}
      >
        {errorState ? (
          <div
            role="alert"
            data-testid="retrieval-error-alert"
            className={cn(
              "space-y-2 rounded-xl border p-3 text-xs",
              errorState.kind === "denied"
                ? "border-danger/35 bg-danger-bg text-danger"
                : errorState.kind === "conflict"
                  ? "border-warning/35 bg-warning-bg text-warning"
                  : "border-danger/30 bg-danger-bg text-danger",
            )}
          >
            <div className="flex items-start gap-2">
              {errorState.kind === "denied" ? (
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <div className="min-w-0 space-y-0.5">
                <p className="leading-relaxed text-ink">{errorState.message}</p>
                {errorState.code ? (
                  <p className="font-mono text-[10px] opacity-80">
                    {errorState.code}
                  </p>
                ) : null}
              </div>
            </div>
            {errorState.kind === "network" && submittedQuery ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() => void executeSearch(submittedQuery)}
                className="!min-h-7 !px-2.5 !text-[11px]"
              >
                {vi ? "Thử lại" : "Retry"}
              </Button>
            ) : null}
          </div>
        ) : null}

        {warnings.length > 0 ? (
          <div
            role="status"
            data-testid="retrieval-warnings"
            className="space-y-1.5 rounded-xl border border-warning/35 bg-warning-bg p-3 text-xs text-warning"
          >
            {warnings.map((code) => (
              <div key={code} className="flex items-start gap-2">
                <AlertTriangle
                  className="mt-0.5 h-3.5 w-3.5 shrink-0"
                  aria-hidden="true"
                />
                <span className="leading-relaxed">
                  {warningLabel(code, locale)}
                </span>
              </div>
            ))}
          </div>
        ) : null}

        {searching ? (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-center gap-2 rounded-xl border border-border bg-canvas/50 py-8 text-xs text-ink-muted"
          >
            <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
            <span>
              {vi
                ? `Đang tìm trong ${scopeLabel(effectiveScopeChoice).toLowerCase()}…`
                : `Searching ${scopeLabel(effectiveScopeChoice).toLowerCase()}…`}
            </span>
          </div>
        ) : hasSearched ? (
          results.length === 0 ? (
            <div
              role="status"
              aria-live="polite"
              data-testid="retrieval-empty-state"
              className="rounded-xl border border-dashed border-border bg-canvas/40 p-5 text-center text-xs text-ink-secondary"
            >
              <p className="font-semibold text-ink">
                {vi
                  ? "Không tìm thấy đoạn khớp phù hợp"
                  : "No matching source excerpts found"}
              </p>
              <p className="mt-1.5 leading-relaxed text-ink-muted">
                {vi
                  ? `Phạm vi đang tìm: ${scopeLabel(effectiveScopeChoice)}. Hệ thống không tự mở rộng phạm vi sang tài liệu khác.`
                  : `Searched scope: ${scopeLabel(effectiveScopeChoice)}. Scope is never expanded automatically.`}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5" aria-live="polite">
              <div className="flex items-center justify-between gap-2 text-[11px] text-ink-muted">
                <span>
                  {vi
                    ? `${results.length} đoạn khớp nguồn (${mode})`
                    : `${results.length} matched source excerpts (${mode})`}
                </span>
                <button
                  type="button"
                  onClick={() => wipePrivateResults(false)}
                  className="font-medium text-ink-secondary hover:text-primary"
                >
                  {vi ? "Xóa kết quả" : "Clear results"}
                </button>
              </div>

              <ul
                data-testid="retrieval-results-list"
                className="space-y-2.5"
              >
                {results.map((hit, idx) => {
                  const primarySpan = hit.spans?.[0];
                  const hitKey = `${hit.document_version_id}:${primarySpan?.block_id ?? "p" + hit.page_number}:${primarySpan?.source_sentence_id ?? "b"}:${hit.rank}:${idx}`;
                  const isResolving = resolvingKey === hitKey;
                  const precision = primarySpan?.precision;

                  return (
                    <li
                      key={hitKey}
                      data-testid="retrieval-hit-item"
                      data-rank={hit.rank}
                      data-document-id={hit.document_id}
                      data-version-id={hit.document_version_id}
                      data-page-number={hit.page_number}
                      className="rounded-xl border border-border bg-canvas/55 p-3 transition-colors hover:border-primary/40"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <Badge tone="muted">#{hit.rank}</Badge>
                          <span
                            className="max-w-[180px] truncate text-xs font-semibold text-ink"
                            title={hit.title}
                          >
                            {hit.title}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <span className="rounded bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary">
                            v{hit.version_number}
                          </span>
                          <Badge>
                            {vi
                              ? `Trang ${hit.page_number}`
                              : `Page ${hit.page_number}`}
                          </Badge>
                        </div>
                      </div>

                      {/* Safe plain-text excerpt rendering: never inject HTML from PDF */}
                      <p
                        data-testid="retrieval-hit-excerpt"
                        className="mt-2 whitespace-pre-wrap break-words rounded-lg border border-border/60 bg-surface px-2.5 py-2 text-xs leading-relaxed text-ink"
                      >
                        {hit.excerpt}
                      </p>

                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-ink-muted">
                          {precision ? (
                            <span className="rounded bg-surface-muted px-1.5 py-0.5 font-mono">
                              {precision === "sentence"
                                ? t("Mức câu")
                                : precision === "region"
                                  ? vi
                                    ? "Mức vùng"
                                    : "Region"
                                  : precision === "page"
                                    ? vi
                                      ? "Mức trang"
                                      : "Page"
                                    : t("Mức đoạn")}
                            </span>
                          ) : null}
                          {hit.matched_language ? (
                            <span className="font-mono uppercase">
                              {hit.matched_language}
                            </span>
                          ) : null}
                        </div>

                        <Button
                          type="button"
                          variant="secondary"
                          disabled={Boolean(resolvingKey) || !primarySpan?.block_id}
                          data-testid="retrieval-open-source-btn"
                          onClick={() => void handleOpenHit(hit, hitKey)}
                          className="!min-h-8 !rounded-lg !px-2.5 !text-[11.5px]"
                        >
                          {isResolving ? (
                            <>
                              <Loader2
                                className="h-3.5 w-3.5 animate-spin"
                                aria-hidden="true"
                              />
                              <span>{t("Đang mở nguồn…")}</span>
                            </>
                          ) : (
                            <>
                              <span>{t("Mở nguồn")}</span>
                              <ArrowUpRight
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                            </>
                          )}
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )
        ) : (
          <div className="rounded-xl border border-dashed border-border bg-canvas/35 p-4 text-xs leading-relaxed text-ink-muted">
            <p className="font-medium text-ink-secondary">
              {vi
                ? "Tìm trực tiếp trong văn bản PDF đã trích xuất"
                : "Search directly inside extracted PDF text"}
            </p>
            <p className="mt-1">
              {vi
                ? `Mặc định tìm trong ${scopeLabel(effectiveScopeChoice).toLowerCase()}. Bấm “Mở nguồn” trên kết quả sẽ xác minh lại quyền qua API rồi mở đúng phiên bản, trang và vùng khớp.`
                : `Defaults to ${scopeLabel(effectiveScopeChoice).toLowerCase()}. Clicking “Open source” re-verifies authorization via API before opening the exact version, page, and spans.`}
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
