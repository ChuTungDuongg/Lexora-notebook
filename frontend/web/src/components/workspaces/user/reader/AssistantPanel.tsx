"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowUp,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Eye,
  FileCheck2,
  FileText,
  HelpCircle,
  Layers,
  Loader2,
  Quote,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Square,
  Table2,
  X,
} from "lucide-react";
import { Badge, Button } from "@/components/ui";
import {
  CitationItem,
  DocumentVersionItem,
  ExtractedBlockItem,
  ExtractedPageItem,
  QaScope,
  UserQuotaResponse,
} from "@/lib/api";
import { useLocale } from "@/lib/i18n";
import {
  QA_MAX_PROMPT_LENGTH,
  QA_MAX_SELECTION_ITEMS,
  QaErrorState,
  QaPendingRetry,
  QaReadingReturnAnchor,
  QaSelectionEntry,
  QaTurn,
  QaVerifiedCitationState,
  groupPageBlocksByRow,
  qaScopeSummary,
  qaSelectionKey,
} from "@/lib/qa";
import { cn, formatTimestamp } from "@/lib/utils";

const QA_LENGTH_COUNTER_THRESHOLD = 420;

function precisionBadgeLabel(precision: string, vi: boolean): string {
  switch (precision) {
    case "sentence":
      return vi ? "Mức câu" : "Sentence";
    case "block":
      return vi ? "Mức đoạn" : "Block";
    case "region":
      return vi ? "Mức vùng" : "Region";
    case "page":
      return vi ? "Mức trang" : "Page";
    default:
      return precision;
  }
}

function qaErrorTitle(kind: QaErrorState["kind"], vi: boolean): string {
  switch (kind) {
    case "index_not_ready":
      return vi ? "Chưa lập chỉ mục xong" : "Index not ready";
    case "needs_ocr":
      return vi ? "Thiếu lớp chữ (Cần OCR)" : "OCR required";
    case "quota":
      return vi ? "Đã đạt giới hạn sử dụng" : "Usage limit reached";
    case "source_changed":
      return vi ? "Tài liệu đã thay đổi" : "Document source changed";
    case "idempotency_conflict":
      return vi ? "Cần gửi lại câu hỏi mới" : "Please send as a new question";
    case "validation":
      return vi
        ? "Câu hỏi hoặc phạm vi chưa hợp lệ"
        : "Invalid question or selection";
    case "provider":
      return vi ? "Dịch vụ AI tạm thời gián đoạn" : "AI service temporarily unavailable";
    case "network":
      return vi ? "Gián đoạn kết nối" : "Connection interrupted";
    case "denied":
      return vi ? "Không có quyền truy cập" : "Access denied";
    default:
      return vi ? "Không thể xử lý câu hỏi" : "Unable to process question";
  }
}

export function AssistantPanel({
  activeTab,
  onActiveTabChange,
  currentPage,
  citations,
  extractedPages,
  verifiedCitation,
  models,
  selectedModel,
  quota,
  draftPrompt,
  onDraftPromptChange,
  qaScope,
  onQaScopeChange,
  qaSelection,
  onToggleSelectionEntry,
  onSelectRowEntries,
  onClearSelection,
  selectionLostNotice,
  onAcknowledgeSelectionLost,
  qaTurns,
  qaSubmitting,
  qaRefreshingAnswerId,
  resolvingCitationKey,
  qaError,
  pendingRetry,
  verifiedQaCitation,
  previousReadingLocation,
  onReturnPreviousLocation,
  onSelectModel,
  onInspectCitation,
  onSubmitQa,
  onRetryQa,
  onRefreshQaAnswer,
  onOpenQaCitation,
  onOpenVisionPanel,
  hasVisionRegions = false,
}: {
  activeTab: "assistant" | "citations";
  onActiveTabChange: (tab: "assistant" | "citations") => void;
  activeVersion: DocumentVersionItem;
  currentPage: number;
  citations: CitationItem[];
  extractedPages: ExtractedPageItem[];
  verifiedCitation: CitationItem | null;
  models: { name: string; enabled: boolean }[];
  selectedModel: string;
  quota: UserQuotaResponse | null;
  draftPrompt: string;
  onDraftPromptChange: (value: string) => void;
  qaScope: QaScope;
  onQaScopeChange: (scope: QaScope) => void;
  qaSelection: QaSelectionEntry[];
  onToggleSelectionEntry: (entry: QaSelectionEntry) => void;
  onSelectRowEntries: (entries: QaSelectionEntry[]) => void;
  onClearSelection: () => void;
  selectionLostNotice: boolean;
  onAcknowledgeSelectionLost: (nextScope?: QaScope) => void;
  qaTurns: QaTurn[];
  qaSubmitting: boolean;
  qaRefreshingAnswerId: string | null;
  resolvingCitationKey: string | null;
  qaError: QaErrorState | null;
  pendingRetry: QaPendingRetry | null;
  verifiedQaCitation: QaVerifiedCitationState | null;
  previousReadingLocation: QaReadingReturnAnchor | null;
  onReturnPreviousLocation: () => void;
  onSelectModel: (name: string) => void;
  onInspectCitation: (citation: CitationItem) => void;
  onSubmitQa: (prompt: string) => void;
  onRetryQa: () => void;
  onRefreshQaAnswer: (answerId: string) => void;
  onOpenQaCitation: (answerId: string, citationId: string) => void;
  onOpenVisionPanel?: () => void;
  hasVisionRegions?: boolean;
}) {
  const { locale } = useLocale();
  const vi = locale === "vi";

  const [pickerExpanded, setPickerExpanded] = useState(true);
  const scrollBodyRef = useRef<HTMLDivElement>(null);

  const isLimitReached = Boolean(quota && !quota.can_use_ai);
  const resetDateText = quota ? formatTimestamp(quota.reset_at, locale) : "";

  const selectedKeys = useMemo(
    () => new Set(qaSelection.map((entry) => qaSelectionKey(entry))),
    [qaSelection],
  );

  const currentPageBlocks: ExtractedBlockItem[] = useMemo(
    () =>
      extractedPages.find((p) => p.page_number === currentPage)?.blocks ?? [],
    [extractedPages, currentPage],
  );

  const currentPageRows = useMemo(
    () => groupPageBlocksByRow(currentPage, currentPageBlocks),
    [currentPage, currentPageBlocks],
  );

  const totalQaCitationCount = useMemo(
    () =>
      qaTurns.reduce(
        (sum, turn) => sum + (turn.response.citations?.length ?? 0),
        0,
      ),
    [qaTurns],
  );

  const latestTurn = qaTurns.length > 0 ? qaTurns[qaTurns.length - 1] : null;
  const showHeaderMockBadge = Boolean(latestTurn?.response.is_simulated);

  const trimmedDraft = draftPrompt.trim();
  const promptTooLong = trimmedDraft.length > QA_MAX_PROMPT_LENGTH;
  const showLengthCounter =
    draftPrompt.length >= QA_LENGTH_COUNTER_THRESHOLD || promptTooLong;
  const selectionMissing = qaScope === "selection" && qaSelection.length === 0;
  const canSubmit =
    !qaSubmitting &&
    !selectionLostNotice &&
    !selectionMissing &&
    trimmedDraft.length > 0 &&
    !promptTooLong;

  useEffect(() => {
    if (activeTab !== "assistant") return;
    const container = scrollBodyRef.current;
    if (!container || typeof container.scrollTo !== "function") return;
    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    container.scrollTo({
      top: container.scrollHeight,
      behavior: prefersReducedMotion ? "auto" : "smooth",
    });
  }, [activeTab, qaTurns.length, qaSubmitting]);

  const submitPrompt = (text: string) => {
    const clean = text.trim();
    if (
      !clean ||
      clean.length > QA_MAX_PROMPT_LENGTH ||
      qaSubmitting ||
      selectionLostNotice ||
      selectionMissing
    ) {
      return;
    }
    onActiveTabChange("assistant");
    onSubmitQa(clean);
  };

  const quickPrompts = [
    {
      Icon: FileText,
      label: vi ? "Tóm tắt nội dung chính" : "Summarize key points",
      prompt: vi
        ? "Tóm tắt các ý chính trong tài liệu này."
        : "Summarize the main points of this document.",
    },
    {
      Icon: Layers,
      label: vi ? "Trích xuất số liệu chính" : "Extract key figures",
      prompt: vi
        ? "Liệt kê các số liệu và bảng quan trọng trong tài liệu."
        : "List the key figures and tables in this document.",
    },
    {
      Icon: Sparkles,
      label: vi ? "So sánh các khái niệm" : "Compare concepts",
      prompt: vi
        ? "So sánh các khái niệm chính được nêu trong tài liệu."
        : "Compare the main concepts described in this document.",
    },
    {
      Icon: HelpCircle,
      label: vi ? "Kiểm tra điều chưa nêu" : "Check missing details",
      prompt: vi
        ? "Tài liệu có nêu chi phí hoặc lợi nhuận không?"
        : "Does the document mention costs or profit?",
    },
  ];

  const inputPlaceholder = selectionLostNotice
    ? vi
      ? "Chọn phạm vi mới ở trên để tiếp tục…"
      : "Choose a new scope above to continue…"
    : selectionMissing
      ? vi
        ? "Chọn ít nhất 1 đoạn rồi đặt câu hỏi…"
        : "Select at least 1 passage to ask…"
      : qaScope === "page"
        ? vi
          ? `Hỏi về trang ${currentPage}…`
          : `Ask about page ${currentPage}…`
        : qaScope === "selection"
          ? vi
            ? "Hỏi về các đoạn đã chọn…"
            : "Ask about the selected passages…"
          : vi
            ? "Nhập câu hỏi về tài liệu…"
            : "Ask a question about this document…";

  return (
    <div
      data-testid="assistant-panel"
      className="flex h-full min-h-0 flex-col bg-surface"
    >
      {/* 2-Tab Pill Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
        <div
          role="tablist"
          aria-label={
            vi ? "Khu vực trợ lý và trích dẫn" : "Assistant and citations"
          }
          className="flex items-center gap-1.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "assistant"}
            data-testid="assistant-tab-chat"
            onClick={() => onActiveTabChange("assistant")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-primary",
              activeTab === "assistant"
                ? "bg-primary-soft text-primary"
                : "text-ink-muted hover:bg-canvas hover:text-ink",
            )}
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{vi ? "Chat AI" : "AI Chat"}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "citations"}
            data-testid="assistant-tab-citations"
            onClick={() => onActiveTabChange("citations")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-primary",
              activeTab === "citations"
                ? "bg-primary-soft text-primary"
                : "text-ink-muted hover:bg-canvas hover:text-ink",
            )}
          >
            <Quote className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {vi ? "Trích dẫn" : "Citations"} (
              {totalQaCitationCount + citations.length})
            </span>
          </button>
        </div>

        {/* Compact Mock badge ONLY when the response is genuinely simulated */}
        {showHeaderMockBadge ? (
          <Badge tone="warning" data-testid="assistant-mode-badge">
            {vi ? "Mô phỏng" : "Mock"}
          </Badge>
        ) : null}
      </div>

      {/* Previous Reading Location Return Bar */}
      {previousReadingLocation ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-primary-soft/30 px-3.5 py-2 text-[11.5px]">
          <span className="truncate text-ink-secondary">
            {vi
              ? `Đang xem nguồn trích dẫn · vị trí trước: Trang ${previousReadingLocation.pageNumber}`
              : `Viewing citation source · previous: Page ${previousReadingLocation.pageNumber}`}
          </span>
          <button
            type="button"
            data-testid="qa-return-prev-location"
            onClick={onReturnPreviousLocation}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-primary/40 bg-surface px-2 py-1 text-[11px] font-semibold text-primary transition-colors hover:bg-primary-soft focus-visible:outline-2 focus-visible:outline-primary"
          >
            <ArrowLeft className="h-3 w-3" aria-hidden="true" />
            <span>{vi ? "Quay lại vị trí trước" : "Back to prior spot"}</span>
          </button>
        </div>
      ) : null}

      {/* Scrollable Body */}
      <div
        ref={scrollBodyRef}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-4"
      >
        {activeTab === "citations" ? (
          <div className="space-y-4">
            {/* Section 1: Private QA Turn Sources */}
            <section
              aria-label={
                vi ? "Nguồn từ lượt hỏi đáp riêng" : "Private Q&A turn sources"
              }
              data-testid="qa-citations-section"
              className="space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <h3 className="text-xs font-semibold text-ink">
                  {vi ? "Nguồn từ lượt Hỏi đáp" : "Q&A session sources"}
                </h3>
                <Badge tone="muted">
                  {vi ? "Riêng tư · Không chia sẻ" : "Private · Not shared"}
                </Badge>
              </div>

              {verifiedQaCitation ? (
                <div
                  data-testid="qa-verified-citation-card"
                  className="space-y-1.5 rounded-xl border border-primary/35 bg-primary-soft/35 p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-primary">
                      <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {vi
                          ? "Đã xác minh nguồn QA từ máy chủ"
                          : "QA citation verified by server"}
                      </span>
                    </span>
                    <Badge>{verifiedQaCitation.hit.label}</Badge>
                  </div>
                  <p className="font-mono text-[10.5px] text-ink-secondary">
                    {verifiedQaCitation.hit.document_version_id} ·{" "}
                    {vi
                      ? `Trang ${verifiedQaCitation.hit.page_number}`
                      : `Page ${verifiedQaCitation.hit.page_number}`}{" "}
                    · {verifiedQaCitation.hit.spans.length}{" "}
                    {vi ? "vùng" : "spans"}
                  </p>
                  {verifiedQaCitation.hit.spans.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {[
                        ...new Set(
                          verifiedQaCitation.hit.spans.map((s) => s.precision),
                        ),
                      ].map((prec) => (
                        <span
                          key={prec}
                          className="rounded bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary"
                        >
                          {precisionBadgeLabel(prec, vi)}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  {verifiedQaCitation.hit.excerpt ? (
                    <p className="whitespace-pre-wrap break-words rounded-lg border border-border/60 bg-surface px-2.5 py-1.5 text-[11.5px] leading-relaxed text-ink">
                      {verifiedQaCitation.hit.excerpt}
                    </p>
                  ) : null}
                </div>
              ) : null}

              {qaTurns.some((t) => t.response.citations.length > 0) ? (
                <div className="space-y-2.5">
                  {[...qaTurns]
                    .reverse()
                    .filter((t) => t.response.citations.length > 0)
                    .map((turn, idx) => (
                      <div
                        key={turn.answer_id}
                        className="space-y-1.5 rounded-xl border border-border bg-canvas/45 p-2.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] text-ink-muted">
                          <span className="truncate font-medium text-ink-secondary">
                            {vi
                              ? `Lượt #${qaTurns.length - idx}`
                              : `Turn #${qaTurns.length - idx}`}
                            {" · "}
                            {qaScopeSummary(turn.scope, locale, {
                              pageNumber: turn.page_number,
                              selectionCount: turn.selection_count,
                            })}
                          </span>
                          <span className="shrink-0 font-mono text-[10px]">
                            {turn.response.citations.length}{" "}
                            {vi ? "nguồn" : "sources"}
                          </span>
                        </div>
                        <p className="line-clamp-2 text-[11.5px] text-ink">
                          {turn.prompt}
                        </p>
                        <div className="space-y-1.5 pt-0.5">
                          {turn.response.citations.map((cit, cIdx) => {
                            const key = `${turn.answer_id}:${cit.id}`;
                            const isResolving = resolvingCitationKey === key;
                            const isVerified =
                              verifiedQaCitation?.answer_id ===
                                turn.answer_id &&
                              verifiedQaCitation?.citation_id === cit.id;
                            return (
                              <button
                                key={key}
                                type="button"
                                disabled={Boolean(resolvingCitationKey)}
                                data-testid="qa-citations-tab-item"
                                data-answer-id={turn.answer_id}
                                data-citation-id={cit.id}
                                onClick={() =>
                                  onOpenQaCitation(turn.answer_id, cit.id)
                                }
                                className={cn(
                                  "flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60",
                                  isVerified
                                    ? "border-primary bg-primary-soft/50"
                                    : "border-border bg-surface hover:border-primary/45",
                                )}
                              >
                                <div className="flex min-w-0 items-center gap-2">
                                  <span className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-md bg-primary-soft px-1 font-mono text-[10.5px] font-bold text-primary">
                                    [{cIdx + 1}]
                                  </span>
                                  <div className="min-w-0">
                                    <p className="truncate font-semibold text-ink">
                                      {cit.label ||
                                        (vi
                                          ? `Trang ${cit.page_number}`
                                          : `Page ${cit.page_number}`)}
                                    </p>
                                    <p className="truncate font-mono text-[10px] text-ink-muted">
                                      {cit.document_version_id} · p.
                                      {cit.page_number}
                                    </p>
                                  </div>
                                </div>
                                {isResolving ? (
                                  <Loader2
                                    className="h-3.5 w-3.5 shrink-0 animate-spin text-primary"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <span className="shrink-0 text-[11px] font-medium text-primary">
                                    {vi ? "Mở nguồn" : "Open"}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                </div>
              ) : (
                <p className="rounded-xl border border-dashed border-border bg-canvas/35 px-3 py-4 text-center text-xs text-ink-muted">
                  {vi
                    ? "Chưa có nguồn trích dẫn nào trong phiên này. Đặt câu hỏi ở tab Chat AI để xem nguồn chi tiết."
                    : "No Q&A sources in this session yet. Ask a question in AI Chat to see detailed citations."}
                </p>
              )}
            </section>

            {/* Section 2: Existing Library / Document Citations */}
            <section
              aria-label={
                vi
                  ? "Trích dẫn có sẵn trong thư viện"
                  : "Existing library citations"
              }
              data-testid="library-citations-section"
              className="space-y-2.5 border-t border-border pt-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <h3 className="text-xs font-semibold text-ink">
                  {vi ? "Trích dẫn có sẵn của tài liệu" : "Library citations"}
                </h3>
                <Badge tone="muted">{vi ? "Thư viện" : "Library"}</Badge>
              </div>

              {citations.map((cit) => {
                const isSelected = verifiedCitation?.id === cit.id;
                return (
                  <button
                    key={cit.id}
                    type="button"
                    onClick={() => onInspectCitation(cit)}
                    className={cn(
                      "w-full rounded-xl border p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-primary",
                      isSelected
                        ? "border-primary bg-primary-soft/50"
                        : "border-border bg-canvas/50 hover:border-primary/40",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Badge>
                        {vi
                          ? `Trang ${cit.page_number}`
                          : `Page ${cit.page_number}`}
                      </Badge>
                      <span className="font-mono text-[10px] text-ink-muted">
                        {cit.id}
                      </span>
                    </div>
                    <p className="mt-2 break-words text-xs leading-relaxed text-ink">
                      “{cit.excerpt}”
                    </p>
                    <p className="mt-1.5 text-[11px] font-medium text-primary">
                      {cit.source_reference}
                    </p>
                  </button>
                );
              })}

              {!citations.length ? (
                <p className="py-3 text-center text-xs text-ink-muted">
                  {vi
                    ? "Chưa có trích dẫn có sẵn trong thư viện cho phiên bản này."
                    : "No library citations for this version yet."}
                </p>
              ) : null}

              {verifiedCitation ? (
                <div className="rounded-xl border border-primary/35 bg-primary-soft/35 p-3 text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-primary">
                    <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {vi
                        ? "Đã xác minh trích dẫn thư viện"
                        : "Library citation verified via API"}
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-[10.5px] text-ink-secondary">
                    Version: {verifiedCitation.document_version_id} · p.
                    {verifiedCitation.page_number}
                  </p>
                  <p className="mt-0.5 text-[10.5px] text-ink-muted">
                    {formatTimestamp(verifiedCitation.created_at, locale)}
                  </p>
                </div>
              ) : null}
            </section>
          </div>
        ) : (
          <div className="flex min-h-full flex-col gap-5">
            {/* Limit Reached Banner (only shown when actually exhausted) */}
            {isLimitReached ? (
              <div
                role="status"
                data-testid="qa-quota-exhausted-banner"
                className="rounded-xl border border-warning/35 bg-warning-bg p-3 text-xs text-warning"
              >
                <p className="font-semibold">
                  {vi
                    ? "Bạn đã dùng hết lượt hỏi đáp trong kỳ này"
                    : "You have reached your usage limit for this period"}
                </p>
                <p className="mt-1 leading-relaxed text-ink">
                  {vi
                    ? `Giới hạn sẽ được làm mới vào ${resetDateText}. Bạn vẫn có thể đọc PDF gốc bình thường.`
                    : `Your limit resets on ${resetDateText}. The original PDF remains readable as usual.`}
                </p>
              </div>
            ) : null}

            {/* Conversation Thread OR Friendly Empty State */}
            {qaTurns.length > 0 ? (
              <div className="space-y-6" aria-live="polite">
                {qaTurns.map((turn) => {
                  const res = turn.response;
                  const isRefreshing = qaRefreshingAnswerId === turn.answer_id;

                  // Strict server-ordered citation map (1-based index).
                  const citationMap = new Map<
                    string,
                    { index: number; label: string; page_number: number }
                  >();
                  (res.citations ?? []).forEach((cit, idx) => {
                    citationMap.set(cit.id, {
                      index: idx + 1,
                      label:
                        cit.label ||
                        (vi
                          ? `Trang ${cit.page_number}`
                          : `Page ${cit.page_number}`),
                      page_number: cit.page_number,
                    });
                  });

                  return (
                    <article
                      key={turn.answer_id}
                      data-testid="qa-turn"
                      data-answer-id={turn.answer_id}
                      data-answer-status={res.answer_status}
                      data-billing-status={res.billing_status}
                      data-is-simulated={String(res.is_simulated)}
                      className="space-y-3"
                    >
                      {/* User Message: Soft Blue Bubble on the Right */}
                      <div className="flex justify-end">
                        <div className="max-w-[85%] rounded-2xl rounded-br-md bg-primary-soft px-3.5 py-2.5 text-[13px] leading-relaxed text-ink">
                          <p className="whitespace-pre-wrap break-words">
                            {turn.prompt}
                          </p>
                        </div>
                      </div>

                      {/* Assistant Reply: Left-Aligned on Blank Background */}
                      <div className="flex flex-col items-start gap-2 pr-1 text-[13px] leading-[1.65] text-ink">
                        {res.is_simulated ? (
                          <Badge tone="warning" data-testid="qa-mode-badge">
                            {vi ? "Mô phỏng" : "Mock"}
                          </Badge>
                        ) : null}

                        {/* UNKNOWN Reconciliation Notice (never auto-calls model) */}
                        {res.billing_status === "unknown" ? (
                          <div
                            role="status"
                            data-testid="qa-unknown-reconcile"
                            className="w-full space-y-2 rounded-xl border border-warning/40 bg-warning-bg p-3 text-xs text-warning"
                          >
                            <p className="font-semibold">
                              {vi
                                ? "Đang chờ đối soát kết quả"
                                : "Awaiting status reconciliation"}
                            </p>
                            <p className="leading-relaxed text-ink">
                              {vi
                                ? "Hệ thống đang kiểm tra lại lượt trả lời này và không tự gửi lại yêu cầu mới. Bấm Làm mới trạng thái để cập nhật."
                                : "This turn is awaiting server reconciliation and will not re-invoke the AI. Click Refresh status to check."}
                            </p>
                            <Button
                              type="button"
                              variant="secondary"
                              disabled={isRefreshing}
                              data-testid="qa-refresh-status-btn"
                              onClick={() => onRefreshQaAnswer(turn.answer_id)}
                              className="!min-h-7 !px-2.5 !text-[11px]"
                            >
                              <RefreshCw
                                className={cn(
                                  "h-3 w-3",
                                  isRefreshing && "animate-spin",
                                )}
                                aria-hidden="true"
                              />
                              <span>
                                {vi ? "Làm mới trạng thái" : "Refresh status"}
                              </span>
                            </Button>
                          </div>
                        ) : null}

                        {/* Pending Progress */}
                        {res.answer_status === "pending" ? (
                          <div
                            role="status"
                            data-testid="qa-pending-status"
                            className="flex items-center gap-2.5 text-xs text-ink-secondary"
                          >
                            <Loader2
                              className="h-3.5 w-3.5 animate-spin text-primary"
                              aria-hidden="true"
                            />
                            <span>
                              {vi
                                ? "Đang tìm câu trả lời…"
                                : "Finding an answer…"}
                            </span>
                            <button
                              type="button"
                              disabled={isRefreshing}
                              onClick={() => onRefreshQaAnswer(turn.answer_id)}
                              className="text-[11px] font-medium text-primary hover:underline disabled:opacity-50"
                            >
                              {vi ? "Làm mới" : "Refresh"}
                            </button>
                          </div>
                        ) : null}

                        {/* Insufficient Evidence */}
                        {res.answer_status === "insufficient_evidence" ? (
                          <div
                            role="status"
                            data-testid="qa-insufficient-evidence"
                            className="space-y-2"
                          >
                            <p className="whitespace-pre-wrap break-words text-[13px] leading-[1.65] text-ink-secondary">
                              {res.reason ||
                                (vi
                                  ? "Trong phạm vi đang chọn chưa có đủ thông tin để trả lời câu hỏi này."
                                  : "There is not enough information in the selected scope to answer this question.")}
                            </p>
                            {turn.scope !== "document" ? (
                              <div className="flex flex-wrap gap-1.5 pt-0.5">
                                <button
                                  type="button"
                                  onClick={() => onQaScopeChange("document")}
                                  className="rounded-lg border border-primary/35 bg-primary-soft/50 px-2.5 py-1 text-[11px] font-medium text-primary transition-colors hover:bg-primary-soft"
                                >
                                  {vi
                                    ? "Chuyển sang Toàn bộ PDF"
                                    : "Switch to Full PDF"}
                                </button>
                                {turn.scope === "selection" ? (
                                  <button
                                    type="button"
                                    onClick={() => onQaScopeChange("page")}
                                    className="rounded-lg border border-border bg-surface px-2.5 py-1 text-[11px] font-medium text-ink-secondary transition-colors hover:border-primary/40 hover:text-ink"
                                  >
                                    {vi
                                      ? `Chuyển sang Trang ${currentPage}`
                                      : `Switch to Page ${currentPage}`}
                                  </button>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        ) : null}

                        {/* Provider Error */}
                        {res.answer_status === "provider_error" ? (
                          <div
                            role="alert"
                            data-testid="qa-provider-error"
                            className="w-full space-y-1 rounded-xl border border-danger/35 bg-danger-bg p-3 text-xs"
                          >
                            <p className="font-semibold text-danger">
                              {vi
                                ? "Dịch vụ AI gặp sự cố tạm thời"
                                : "AI service temporarily unavailable"}
                            </p>
                            <p className="whitespace-pre-wrap break-words leading-relaxed text-ink">
                              {res.reason ||
                                (vi
                                  ? "Không thể hoàn tất câu trả lời lúc này. Vui lòng thử lại sau."
                                  : "Could not complete the answer right now. Please try again.")}
                            </p>
                          </div>
                        ) : null}

                        {/* Cancelled */}
                        {res.answer_status === "cancelled" ? (
                          <p
                            role="status"
                            className="text-xs italic text-ink-muted"
                          >
                            {res.reason ||
                              (vi
                                ? "Câu hỏi này đã được hủy."
                                : "This request was cancelled.")}
                          </p>
                        ) : null}

                        {/* Answer Content with Clickable Inline [1] Citations (plain text only) */}
                        {res.claims.length > 0 ? (
                          <div
                            data-testid="qa-claims-list"
                            className="w-full space-y-2.5"
                          >
                            {res.claims.map((claim, claimIdx) => {
                              const orderedCitationIds = [
                                ...new Set(claim.citation_ids ?? []),
                              ]
                                .filter((cid) => citationMap.has(cid))
                                .sort(
                                  (a, b) =>
                                    (citationMap.get(a)?.index ?? 999) -
                                    (citationMap.get(b)?.index ?? 999),
                                );
                              return (
                                <p
                                  key={`${turn.answer_id}-claim-${claimIdx}`}
                                  data-testid="qa-claim-item"
                                  className="whitespace-pre-wrap break-words leading-[1.65] text-ink"
                                >
                                  <span>{claim.text}</span>
                                  {orderedCitationIds.length > 0 ? (
                                    <span className="ml-1 inline-flex flex-wrap items-center gap-1 align-baseline">
                                      {orderedCitationIds.map((cid) => {
                                        const info = citationMap.get(cid)!;
                                        const resolveKey = `${turn.answer_id}:${cid}`;
                                        const isResolving =
                                          resolvingCitationKey === resolveKey;
                                        const isActive =
                                          verifiedQaCitation?.answer_id ===
                                            turn.answer_id &&
                                          verifiedQaCitation?.citation_id ===
                                            cid;
                                        return (
                                          <button
                                            key={cid}
                                            type="button"
                                            disabled={Boolean(
                                              resolvingCitationKey,
                                            )}
                                            data-testid="qa-claim-citation-btn"
                                            data-answer-id={turn.answer_id}
                                            data-citation-id={cid}
                                            data-citation-index={info.index}
                                            aria-label={
                                              vi
                                                ? `Mở nguồn [${info.index}]: ${info.label}`
                                                : `Open source [${info.index}]: ${info.label}`
                                            }
                                            title={info.label}
                                            onClick={() =>
                                              onOpenQaCitation(
                                                turn.answer_id,
                                                cid,
                                              )
                                            }
                                            className={cn(
                                              "inline-flex h-[18px] min-w-[18px] items-center justify-center rounded px-1 font-mono text-[10.5px] font-semibold leading-none transition-colors focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60",
                                              isActive
                                                ? "bg-primary text-on-primary"
                                                : "bg-primary-soft text-primary hover:bg-primary hover:text-on-primary",
                                            )}
                                          >
                                            {isResolving ? (
                                              <Loader2
                                                className="h-2.5 w-2.5 animate-spin"
                                                aria-hidden="true"
                                              />
                                            ) : (
                                              `[${info.index}]`
                                            )}
                                          </button>
                                        );
                                      })}
                                    </span>
                                  ) : null}
                                </p>
                              );
                            })}
                          </div>
                        ) : res.answer_status === "answered" && res.reason ? (
                          <p className="whitespace-pre-wrap break-words leading-[1.65] text-ink">
                            {res.reason}
                          </p>
                        ) : null}
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="my-auto flex flex-col gap-4 py-4">
                <div className="space-y-1.5 text-center">
                  <div className="mx-auto inline-flex h-10 w-10 items-center justify-center rounded-2xl bg-primary-soft text-primary">
                    <Sparkles className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <h3 className="text-sm font-semibold text-ink">
                    {vi
                      ? "Hỏi bất cứ điều gì về tài liệu này"
                      : "Ask anything about this document"}
                  </h3>
                  <p className="mx-auto max-w-[260px] text-xs leading-relaxed text-ink-muted">
                    {vi
                      ? "Bấm vào số [1] trong câu trả lời để mở đúng trang nguồn trên PDF."
                      : "Click [1] in any reply to jump straight to the source page on the PDF."}
                  </p>
                </div>

                <div className="space-y-2">
                  {quickPrompts.map(({ Icon, label, prompt }) => (
                    <button
                      key={label}
                      type="button"
                      disabled={
                        qaSubmitting || selectionLostNotice || selectionMissing
                      }
                      data-testid="qa-quick-prompt-btn"
                      onClick={() => submitPrompt(prompt)}
                      className="flex w-full items-center gap-2.5 rounded-xl border border-border bg-canvas/50 px-3.5 py-2.5 text-left text-xs font-medium text-ink transition-colors hover:border-primary/45 hover:bg-primary-soft/50 focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50"
                    >
                      <Icon
                        className="h-3.5 w-3.5 shrink-0 text-primary"
                        aria-hidden="true"
                      />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* In-flight Submitting Indicator */}
            {qaSubmitting ? (
              <div
                role="status"
                aria-live="polite"
                className="flex items-center gap-2 text-xs text-ink-muted"
              >
                <Loader2
                  className="h-3.5 w-3.5 animate-spin text-primary"
                  aria-hidden="true"
                />
                <span>{vi ? "Đang trả lời…" : "Thinking…"}</span>
              </div>
            ) : null}

            {/* Structured QA Error Alert (limit, network, retry, OCR, index, source changed) */}
            {qaError ? (
              <div
                role="alert"
                data-testid="qa-error-alert"
                data-error-kind={qaError.kind}
                className={cn(
                  "space-y-2 rounded-xl border p-3 text-xs",
                  qaError.kind === "index_not_ready" ||
                    qaError.kind === "needs_ocr" ||
                    qaError.kind === "quota" ||
                    qaError.kind === "source_changed" ||
                    qaError.kind === "idempotency_conflict"
                    ? "border-warning/35 bg-warning-bg text-warning"
                    : "border-danger/35 bg-danger-bg text-danger",
                )}
              >
                <div className="flex items-start gap-2">
                  {qaError.kind === "index_not_ready" ||
                  qaError.kind === "needs_ocr" ||
                  qaError.kind === "quota" ||
                  qaError.kind === "source_changed" ||
                  qaError.kind === "idempotency_conflict" ? (
                    <AlertTriangle
                      className="mt-0.5 h-4 w-4 shrink-0"
                      aria-hidden="true"
                    />
                  ) : qaError.kind === "denied" ? (
                    <ShieldAlert
                      className="mt-0.5 h-4 w-4 shrink-0"
                      aria-hidden="true"
                    />
                  ) : (
                    <AlertCircle
                      className="mt-0.5 h-4 w-4 shrink-0"
                      aria-hidden="true"
                    />
                  )}
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-semibold">
                      {qaErrorTitle(qaError.kind, vi)}
                    </p>
                    <p className="leading-relaxed text-ink">
                      {qaError.message}
                    </p>
                  </div>
                </div>

                {pendingRetry ||
                (qaError.kind === "needs_ocr" &&
                  hasVisionRegions &&
                  onOpenVisionPanel) ? (
                  <div className="flex flex-wrap gap-1.5">
                    {pendingRetry ? (
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={qaSubmitting}
                        data-testid="qa-safe-retry-btn"
                        onClick={onRetryQa}
                        className="!min-h-8 !px-2.5 !text-[11px]"
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden="true" />
                        <span>
                          {pendingRetry.answer_id
                            ? vi
                              ? "Kiểm tra lại câu trả lời trước"
                              : "Check prior answer status"
                            : vi
                              ? "Thử lại an toàn"
                              : "Safe retry"}
                        </span>
                      </Button>
                    ) : null}

                    {qaError.kind === "needs_ocr" &&
                    hasVisionRegions &&
                    onOpenVisionPanel ? (
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={onOpenVisionPanel}
                        className="!min-h-8 !px-2.5 !text-[11px]"
                      >
                        <Eye className="h-3 w-3" aria-hidden="true" />
                        <span>
                          {vi ? "Xem vùng cần Vision" : "Review Vision regions"}
                        </span>
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        )}
      </div>

      {/* Bottom Composer Area (Compact Scope Selector + Selection Drawer + Clean Input) */}
      <div className="shrink-0 space-y-2 border-t border-border bg-canvas/35 px-3 pb-3 pt-2.5">
        {/* Explicit confirmation when previous selection was invalidated on document/version switch */}
        {activeTab === "assistant" && selectionLostNotice ? (
          <div
            role="alert"
            data-testid="qa-selection-lost-notice"
            className="space-y-2 rounded-xl border border-warning/40 bg-warning-bg p-2.5 text-[11.5px] text-warning"
          >
            <p className="font-semibold">
              {vi
                ? "Đoạn đã chọn trước đó không còn hiệu lực trên tài liệu này."
                : "Your previous selection is no longer valid for this document."}
            </p>
            <p className="leading-relaxed text-ink">
              {vi
                ? "Chọn lại phạm vi hỏi trước khi gửi tiếp:"
                : "Choose a new scope before sending:"}
            </p>
            <div className="flex flex-wrap gap-1.5">
              <Button
                type="button"
                variant="secondary"
                data-testid="qa-confirm-scope-selection"
                onClick={() => onAcknowledgeSelectionLost("selection")}
                className="!min-h-7 !px-2 !text-[11px]"
              >
                {vi ? "Chọn đoạn mới" : "Pick new selection"}
              </Button>
              <Button
                type="button"
                variant="secondary"
                data-testid="qa-confirm-scope-page"
                onClick={() => onAcknowledgeSelectionLost("page")}
                className="!min-h-7 !px-2 !text-[11px]"
              >
                {vi ? `Dùng Trang ${currentPage}` : `Use Page ${currentPage}`}
              </Button>
              <Button
                type="button"
                variant="secondary"
                data-testid="qa-confirm-scope-document"
                onClick={() => onAcknowledgeSelectionLost("document")}
                className="!min-h-7 !px-2 !text-[11px]"
              >
                {vi ? "Dùng Toàn bộ PDF" : "Use Full PDF"}
              </Button>
            </div>
          </div>
        ) : null}

        {/* Compact Selection Manager & Block/Row Picker when scope === "selection" */}
        {activeTab === "assistant" &&
        qaScope === "selection" &&
        !selectionLostNotice ? (
          <div
            data-testid="qa-selection-panel"
            className="space-y-2 rounded-xl border border-border bg-surface p-2.5 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-ink-secondary">
                {vi
                  ? `Đã chọn ${qaSelection.length}/${QA_MAX_SELECTION_ITEMS} đoạn`
                  : `Selected ${qaSelection.length}/${QA_MAX_SELECTION_ITEMS} passages`}
              </span>
              <div className="flex items-center gap-2">
                {qaSelection.length > 0 ? (
                  <button
                    type="button"
                    data-testid="qa-selection-clear"
                    onClick={onClearSelection}
                    className="text-[11px] font-medium text-danger hover:underline"
                  >
                    {vi ? "Bỏ tất cả" : "Clear all"}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setPickerExpanded((v) => !v)}
                  className="inline-flex items-center gap-0.5 text-[11px] font-medium text-primary hover:underline"
                >
                  {pickerExpanded ? (
                    <ChevronDown className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <ChevronUp className="h-3 w-3" aria-hidden="true" />
                  )}
                  <span>
                    {pickerExpanded
                      ? vi
                        ? "Thu gọn"
                        : "Hide"
                      : vi
                        ? "Chọn đoạn"
                        : "Pick"}
                  </span>
                </button>
              </div>
            </div>

            {qaSelection.length > 0 ? (
              <div
                data-testid="qa-selection-list"
                className="flex max-h-20 flex-wrap gap-1.5 overflow-y-auto"
              >
                {qaSelection.map((entry) => {
                  const key = qaSelectionKey(entry);
                  return (
                    <span
                      key={key}
                      data-testid="qa-selection-chip"
                      className="inline-flex max-w-full items-center gap-1 rounded-lg border border-primary/35 bg-primary-soft/50 px-2 py-0.5 text-[10.5px] text-ink"
                    >
                      <span className="shrink-0 font-mono text-[10px] font-semibold text-primary">
                        {vi ? `Tr.${entry.page_number}` : `p.${entry.page_number}`}
                      </span>
                      <span className="max-w-[130px] truncate">
                        {entry.preview}
                      </span>
                      <button
                        type="button"
                        aria-label={
                          vi
                            ? `Bỏ chọn đoạn: ${entry.preview}`
                            : `Remove selection: ${entry.preview}`
                        }
                        onClick={() => onToggleSelectionEntry(entry)}
                        className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-ink-muted hover:bg-surface hover:text-danger"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </span>
                  );
                })}
              </div>
            ) : (
              <p className="text-[11px] text-ink-muted">
                {vi
                  ? "Chọn 1–20 đoạn hoặc ô bảng bên dưới (hoặc ở cột Bản dịch) trước khi gửi."
                  : "Pick 1–20 passages or table cells below (or from Translation) before sending."}
              </p>
            )}

            {pickerExpanded ? (
              <div
                data-testid="qa-selection-picker"
                className="max-h-36 space-y-1.5 overflow-y-auto rounded-lg border border-border bg-canvas/40 p-2"
              >
                <p className="text-[10.5px] text-ink-muted">
                  {vi
                    ? `Trang ${currentPage} — chọn từng đoạn, ô hoặc cả hàng bảng:`
                    : `Page ${currentPage} — pick passages, cells, or a full row:`}
                </p>
                {currentPageRows.length === 0 ? (
                  <p className="py-2 text-center text-[11px] text-ink-muted">
                    {vi
                      ? "Trang này chưa có đoạn chữ trích xuất."
                      : "No extracted text blocks on this page."}
                  </p>
                ) : (
                  currentPageRows.map((row) => {
                    if (row.isTableRow) {
                      const rowEntries: QaSelectionEntry[] = row.blocks.map(
                        (b) => ({
                          block_id: b.id,
                          source_sentence_id: null,
                          page_number: currentPage,
                          preview: b.text.slice(0, 60),
                          kind: "cell",
                        }),
                      );
                      const allRowSelected = rowEntries.every((e) =>
                        selectedKeys.has(qaSelectionKey(e)),
                      );
                      return (
                        <div
                          key={row.rowKey}
                          className="space-y-1 rounded-lg border border-border/80 bg-surface p-1.5"
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-ink-secondary">
                              <Table2
                                className="h-3 w-3 text-primary"
                                aria-hidden="true"
                              />
                              <span>
                                {vi
                                  ? `Hàng bảng (${row.blocks.length} ô)`
                                  : `Table row (${row.blocks.length} cells)`}
                              </span>
                            </span>
                            <button
                              type="button"
                              data-testid="qa-select-row-btn"
                              onClick={() => onSelectRowEntries(rowEntries)}
                              className="rounded-md border border-primary/35 bg-primary-soft/50 px-1.5 py-0.5 text-[10px] font-semibold text-primary hover:bg-primary-soft"
                            >
                              {allRowSelected
                                ? vi
                                  ? "Bỏ cả hàng"
                                  : "Unselect row"
                                : vi
                                  ? `Chọn cả hàng (${row.blocks.length})`
                                  : `Select row (${row.blocks.length})`}
                            </button>
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {rowEntries.map((entry) => {
                              const checked = selectedKeys.has(
                                qaSelectionKey(entry),
                              );
                              return (
                                <button
                                  key={entry.block_id}
                                  type="button"
                                  aria-pressed={checked}
                                  onClick={() => onToggleSelectionEntry(entry)}
                                  className={cn(
                                    "inline-flex max-w-[140px] items-center gap-1 rounded border px-1.5 py-0.5 text-[10.5px] transition-colors",
                                    checked
                                      ? "border-primary bg-primary-soft font-medium text-primary"
                                      : "border-border bg-canvas/50 text-ink-secondary hover:border-primary/40",
                                  )}
                                >
                                  {checked ? (
                                    <CheckSquare
                                      className="h-3 w-3 shrink-0"
                                      aria-hidden="true"
                                    />
                                  ) : (
                                    <Square
                                      className="h-3 w-3 shrink-0"
                                      aria-hidden="true"
                                    />
                                  )}
                                  <span className="truncate">
                                    {entry.preview}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    }

                    const b = row.blocks[0];
                    const entry: QaSelectionEntry = {
                      block_id: b.id,
                      source_sentence_id: null,
                      page_number: currentPage,
                      preview: b.text.slice(0, 72),
                      kind: "block",
                    };
                    const checked = selectedKeys.has(qaSelectionKey(entry));
                    return (
                      <button
                        key={b.id}
                        type="button"
                        aria-pressed={checked}
                        onClick={() => onToggleSelectionEntry(entry)}
                        className={cn(
                          "flex w-full items-start gap-1.5 rounded-md border px-2 py-1 text-left text-[11px] transition-colors",
                          checked
                            ? "border-primary bg-primary-soft/50 text-ink"
                            : "border-transparent text-ink-secondary hover:bg-surface",
                        )}
                      >
                        {checked ? (
                          <CheckSquare
                            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary"
                            aria-hidden="true"
                          />
                        ) : (
                          <Square
                            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-muted"
                            aria-hidden="true"
                          />
                        )}
                        <span className="line-clamp-2 break-words">
                          {b.text}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Lightweight Inline Scope Pills */}
        <div
          role="radiogroup"
          aria-label={vi ? "Phạm vi câu hỏi" : "Question scope"}
          className="flex flex-wrap items-center gap-1"
        >
          {(
            [
              {
                id: "document" as const,
                label: vi ? "Toàn bộ PDF" : "Full PDF",
              },
              {
                id: "page" as const,
                label: vi ? `Trang ${currentPage}` : `Page ${currentPage}`,
              },
              {
                id: "selection" as const,
                label:
                  qaSelection.length > 0
                    ? vi
                      ? `Đã chọn (${qaSelection.length})`
                      : `Selected (${qaSelection.length})`
                    : vi
                      ? "Chọn đoạn"
                      : "Selection",
              },
            ] as const
          ).map((opt) => {
            const active = qaScope === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={qaSubmitting}
                data-testid={`qa-scope-${opt.id}`}
                onClick={() => {
                  onQaScopeChange(opt.id);
                  if (opt.id === "selection") {
                    onActiveTabChange("assistant");
                  }
                }}
                className={cn(
                  "rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50",
                  active
                    ? "border-primary/40 bg-primary-soft text-primary"
                    : "border-transparent bg-surface text-ink-muted hover:border-border hover:text-ink",
                )}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        {/* Clean Chat Input Box */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitPrompt(draftPrompt);
          }}
        >
          <div className="rounded-2xl border border-border bg-surface p-2.5 shadow-2xs transition-colors focus-within:border-primary">
            <input
              type="text"
              maxLength={QA_MAX_PROMPT_LENGTH}
              data-testid="qa-prompt-input"
              aria-label={
                vi ? "Đặt câu hỏi về tài liệu" : "Ask about this document"
              }
              placeholder={inputPlaceholder}
              value={draftPrompt}
              disabled={qaSubmitting}
              onChange={(e) => onDraftPromptChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && e.repeat) {
                  e.preventDefault();
                }
              }}
              className="w-full bg-transparent px-1.5 py-1 text-sm text-ink placeholder:text-ink-muted focus:outline-none md:text-[13px]"
            />
            <div className="mt-2 flex items-center justify-between gap-2">
              <select
                aria-label={vi ? "Mô hình AI" : "AI model"}
                value={selectedModel}
                disabled={qaSubmitting}
                onChange={(e) => onSelectModel(e.target.value)}
                className="h-7 max-w-[140px] rounded-lg border border-border bg-canvas px-2 text-[11px] font-medium text-ink-secondary focus:border-primary focus:outline-none"
              >
                {models.map((m) => (
                  <option key={m.name} value={m.name} disabled={!m.enabled}>
                    {m.name}
                    {!m.enabled ? (vi ? " (Khóa)" : " (Locked)") : ""}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-2">
                {showLengthCounter ? (
                  <span
                    data-testid="qa-prompt-length"
                    className={cn(
                      "font-mono text-[10.5px]",
                      promptTooLong
                        ? "text-danger"
                        : draftPrompt.length >= 480
                          ? "text-warning"
                          : "text-ink-muted",
                    )}
                  >
                    {draftPrompt.length}/{QA_MAX_PROMPT_LENGTH}
                  </span>
                ) : null}
                <Button
                  type="submit"
                  disabled={!canSubmit}
                  data-testid="qa-submit-btn"
                  aria-label={vi ? "Gửi câu hỏi" : "Send question"}
                  className="!min-h-8 !w-8 !rounded-full !p-0"
                >
                  {qaSubmitting ? (
                    <Loader2
                      className="h-3.5 w-3.5 animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </Button>
              </div>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
