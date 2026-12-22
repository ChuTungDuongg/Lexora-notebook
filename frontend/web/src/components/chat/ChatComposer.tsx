"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import {
  AlertCircle,
  ArrowUp,
  BarChart3,
  BookOpen,
  Calculator,
  Clock,
  Globe,
  ImagePlus,
  LayoutTemplate,
  Loader2,
  Paperclip,
  Quote,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Users,
  X,
} from "lucide-react";
import { Badge, Button, Dialog } from "@/components/ui";
import type {
  DocumentItem,
  NotebookItem,
  UserQuotaResponse,
} from "@/lib/api";
import {
  ANNOTATION_MAX_NOTE_LENGTH,
  DEFAULT_IMAGE_TURN_TOKEN_CAP,
  DEFAULT_RESEARCH_MAX_CALLS,
  DEFAULT_RESEARCH_TOKEN_CEILING,
  countCodePoints,
  isTerminalRunStatus,
  type ChatAnalysisPayload,
  type ChatCapabilitiesResponse,
  type ChatKnowledgeScope,
  type ChatRun,
  type ChatScope,
  type ChatVisualRequest,
} from "@/lib/chat-api";
import type {
  ChatDraftQuote,
  ChatPendingAttachment,
  ChatPendingTurnRetry,
} from "@/lib/chat-store";
import { useLocale } from "@/lib/i18n";
import { cn, formatBytes } from "@/lib/utils";
import { ChatAnalysisForm } from "./ChatAnalysisForm";
import { ChatScopePicker, type ReaderScopeContext } from "./ChatScopePicker";

export function ChatComposer({
  capabilities,
  draftText,
  onDraftChange,
  selectedModel,
  onSelectModel,
  selectedReasoning,
  onSelectReasoning,
  selectedMode,
  onSelectMode,
  externalSearch,
  onExternalSearchChange,
  researchQuery,
  onResearchQueryChange,
  knowledgeScope,
  onKnowledgeScopeChange,
  temporaryMode,
  onTemporaryModeChange,
  requestedVisual,
  onRequestedVisualChange,
  scope,
  scopeLabel,
  onSelectScope,
  quotes,
  onUpdateQuoteNote,
  onRemoveQuote,
  attachments,
  onAddFiles,
  onRemoveAttachment,
  notebooks,
  documents,
  readerContext,
  activeRun,
  submitting,
  cancelling,
  pendingRetry,
  onSend,
  onSendAnalysis,
  onRetry,
  onCancelRun,
  quota,
  onOpenAccountQuota,
  compact = false,
  autoFocus = false,
}: {
  capabilities: ChatCapabilitiesResponse;
  draftText: string;
  onDraftChange: (text: string) => void;
  selectedModel: string;
  onSelectModel: (id: string) => void;
  selectedReasoning: string | null;
  onSelectReasoning: (level: string | null) => void;
  selectedMode: "standard" | "multi_agent" | "analysis";
  onSelectMode: (mode: "standard" | "multi_agent" | "analysis") => void;
  externalSearch: boolean;
  onExternalSearchChange: (enabled: boolean) => void;
  researchQuery: string;
  onResearchQueryChange: (value: string) => void;
  knowledgeScope: ChatKnowledgeScope;
  onKnowledgeScopeChange: (scope: ChatKnowledgeScope) => void;
  temporaryMode: boolean;
  onTemporaryModeChange: (enabled: boolean) => void;
  requestedVisual: ChatVisualRequest | null;
  onRequestedVisualChange: (visual: ChatVisualRequest | null) => void;
  scope: ChatScope;
  scopeLabel: string | null;
  onSelectScope: (scope: ChatScope, label?: string | null) => void;
  quotes: ChatDraftQuote[];
  onUpdateQuoteNote: (id: string, note: string) => void;
  onRemoveQuote: (id: string) => void;
  attachments: ChatPendingAttachment[];
  onAddFiles: (files: File[]) => void;
  onRemoveAttachment: (localId: string) => void;
  notebooks: NotebookItem[];
  documents: DocumentItem[];
  readerContext?: ReaderScopeContext | null;
  activeRun: ChatRun | null;
  submitting: boolean;
  cancelling: boolean;
  pendingRetry: ChatPendingTurnRetry | null;
  onSend: (options?: { confirmImages?: boolean }) => void;
  onSendAnalysis: (payload: ChatAnalysisPayload, text: string) => void;
  onRetry: () => void;
  onCancelRun: () => void;
  quota?: UserQuotaResponse | null;
  onOpenAccountQuota?: () => void;
  compact?: boolean;
  autoFocus?: boolean;
}) {
  const { locale } = useLocale();
  const vi = locale === "vi";

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const composingRef = useRef(false);
  const compactOptionsTriggerRef = useRef<HTMLButtonElement>(null);
  const compactOptionsPanelRef = useRef<HTMLDivElement>(null);
  const quotaWrapperRef = useRef<HTMLDivElement>(null);

  const [expandedQuoteId, setExpandedQuoteId] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [paidImageConfirmOpen, setPaidImageConfirmOpen] = useState(false);
  const [compactOptionsOpen, setCompactOptionsOpen] = useState(false);
  const [quotaPopoverOpen, setQuotaPopoverOpen] = useState(false);
  const [quotaHovering, setQuotaHovering] = useState(false);
  const [quotaFocused, setQuotaFocused] = useState(false);

  const quotaInfo = useMemo(() => {
    if (!quota) return null;
    const available =
      typeof quota.available_tokens === "number" &&
      Number.isFinite(quota.available_tokens)
        ? quota.available_tokens
        : null;
    if (available === null) return null;
    const totalLimit =
      typeof quota.total?.granted === "number" &&
      Number.isFinite(quota.total.granted) &&
      quota.total.granted > 0
        ? quota.total.granted
        : typeof quota.plan_tokens === "number" &&
            Number.isFinite(quota.plan_tokens) &&
            quota.plan_tokens > 0
          ? quota.plan_tokens
          : null;
    const hasTotal = totalLimit !== null && totalLimit > 0;
    const drawRatio = hasTotal
      ? Math.max(0, Math.min(1, available / totalLimit))
      : null;
    const numLocale = vi ? "vi-VN" : "en-US";
    const availableFormatted = available.toLocaleString(numLocale);
    const totalFormatted = hasTotal
      ? totalLimit.toLocaleString(numLocale)
      : null;
    const label = hasTotal
      ? vi
        ? `Còn ${availableFormatted} / ${totalFormatted} token`
        : `${availableFormatted} / ${totalFormatted} tokens remaining`
      : vi
        ? `Còn ${availableFormatted} token`
        : `${availableFormatted} tokens remaining`;
    return {
      available,
      totalLimit,
      hasTotal,
      drawRatio,
      availableFormatted,
      totalFormatted,
      label,
    };
  }, [quota, vi]);

  const showQuotaTooltip = quotaPopoverOpen || quotaHovering || quotaFocused;

  useEffect(() => {
    if (!quotaPopoverOpen) return;
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (target && quotaWrapperRef.current?.contains(target)) return;
      setQuotaPopoverOpen(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        setQuotaPopoverOpen(false);
        setQuotaFocused(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [quotaPopoverOpen]);

  const activeModel = useMemo(
    () =>
      capabilities.models.find((m) => m.id === selectedModel) ??
      capabilities.models[0] ??
      null,
    [capabilities.models, selectedModel],
  );

  const reasoningLevels = activeModel?.reasoning ?? [];
  const canAttachImages = Boolean(
    capabilities.features.attachments && activeModel?.images,
  );
  const maxTextChars = capabilities.limits.text;
  const charCount = countCodePoints(draftText);
  const tooLong = charCount > maxTextChars;
  const showCharCounter =
    charCount >= Math.floor(maxTextChars * 0.85) || tooLong;
  const hasUploading = attachments.some((a) => a.status === "uploading");
  const hasErrorAttachment = attachments.some((a) => a.status === "error");
  const readyAttachments = attachments.filter(
    (a) => a.status === "ready" && Boolean(a.attachmentId),
  );
  const hasReadyAttachment = readyAttachments.length > 0;
  const imageTurnTokenCap =
    capabilities.limits.image_turn_tokens ?? DEFAULT_IMAGE_TURN_TOKEN_CAP;
  const needsPaidImageConfirmation =
    !capabilities.is_simulated && hasReadyAttachment;
  const isAnalysisMode = Boolean(
    capabilities.features.analysis && selectedMode === "analysis",
  );
  const isMultiAgentMode = Boolean(
    capabilities.features.multi_agent && selectedMode === "multi_agent",
  );
  const researchTokenCeiling =
    capabilities.limits.research_tokens ?? DEFAULT_RESEARCH_TOKEN_CEILING;
  const multiAgentMissingScope = isMultiAgentMode && scope.type === "none";
  const hasSelectedPdfScope = scope.type !== "none";
  const knowledgeScopeEnabled = Boolean(capabilities.features.knowledge_scope);
  const isDocumentsKnowledgeScope =
    knowledgeScopeEnabled &&
    knowledgeScope === "documents" &&
    hasSelectedPdfScope &&
    !isAnalysisMode &&
    !isMultiAgentMode;
  const hasCompactSecondaryOptions = Boolean(
    capabilities.features.analysis ||
      capabilities.features.temporary ||
      capabilities.features.external_search ||
      knowledgeScopeEnabled ||
      capabilities.features.multi_agent ||
      capabilities.features.interactive ||
      reasoningLevels.length > 0,
  );
  const compactActiveOptionCount =
    (isAnalysisMode ? 1 : 0) +
    (temporaryMode ? 1 : 0) +
    (externalSearch &&
    !isAnalysisMode &&
    !isMultiAgentMode &&
    !isDocumentsKnowledgeScope
      ? 1
      : 0) +
    (isDocumentsKnowledgeScope ? 1 : 0) +
    (isMultiAgentMode ? 1 : 0) +
    (requestedVisual ? 1 : 0) +
    (selectedReasoning ? 1 : 0);
  const multiAgentHasIncompatible =
    isMultiAgentMode && (attachments.length > 0 || quotes.length > 0);
  const missingResearchQuery =
    !isAnalysisMode &&
    !isMultiAgentMode &&
    !isDocumentsKnowledgeScope &&
    Boolean(capabilities.features.external_search && externalSearch) &&
    researchQuery.trim().length === 0;

  const isRunInFlight = Boolean(
    activeRun &&
      !isTerminalRunStatus(activeRun.status) &&
      activeRun.status !== "awaiting_approval",
  );
  const isAwaitingUserAction = activeRun?.status === "awaiting_approval";

  const canSend =
    !isAnalysisMode &&
    !submitting &&
    !isRunInFlight &&
    !isAwaitingUserAction &&
    !hasUploading &&
    !hasErrorAttachment &&
    !missingResearchQuery &&
    !multiAgentMissingScope &&
    !multiAgentHasIncompatible &&
    (isMultiAgentMode
      ? draftText.trim().length > 0
      : draftText.trim().length > 0 || hasReadyAttachment) &&
    !tooLong;

  // Auto-grow textarea height smoothly without layout jitter.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const maxHeight = compact ? 132 : 200;
    el.style.height = `${Math.min(maxHeight, Math.max(40, el.scrollHeight))}px`;
  }, [draftText, compact]);

  useEffect(() => {
    if (autoFocus) {
      textareaRef.current?.focus();
    }
  }, [autoFocus]);

  // Close compact options popover on outside click or Escape key.
  useEffect(() => {
    if (!compact || !compactOptionsOpen) return;
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (
        compactOptionsPanelRef.current?.contains(target) ||
        compactOptionsTriggerRef.current?.contains(target)
      ) {
        return;
      }
      setCompactOptionsOpen(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape") {
        event.preventDefault();
        setCompactOptionsOpen(false);
        compactOptionsTriggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [compact, compactOptionsOpen]);

  const requestSend = () => {
    if (!canSend) return;
    if (needsPaidImageConfirmation) {
      setPaidImageConfirmOpen(true);
      return;
    }
    onSend();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Strictly guard Vietnamese IME (Telex/VNI) composition so Enter never sends prematurely!
    if (
      composingRef.current ||
      e.nativeEvent.isComposing ||
      e.keyCode === 229
    ) {
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (e.repeat) return;
      requestSend();
    }
  };

  const deduplicateClipboardImages = async (rawFiles: File[]): Promise<File[]> => {
    if (rawFiles.length <= 1) return rawFiles;
    const unique: Array<{ file: File; bytes: Uint8Array }> = [];
    for (const file of rawFiles) {
      let bytes: Uint8Array;
      try {
        bytes = new Uint8Array(await file.arrayBuffer());
      } catch {
        unique.push({ file, bytes: new Uint8Array(0) });
        continue;
      }
      const isDup = unique.some((entry) => {
        if (entry.file.type !== file.type || entry.bytes.length !== bytes.length) {
          return false;
        }
        for (let i = 0; i < bytes.length; i += 1) {
          if (entry.bytes[i] !== bytes[i]) return false;
        }
        return true;
      });
      if (!isDup) {
        unique.push({ file, bytes });
      }
    }
    return unique.map((u) => u.file);
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (!canAttachImages || isAnalysisMode || isMultiAgentMode) return;
    const files: File[] = [];
    if (e.clipboardData?.items && e.clipboardData.items.length > 0) {
      for (const item of Array.from(e.clipboardData.items)) {
        if (item.kind === "file" && item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) files.push(file);
        }
      }
    } else if (e.clipboardData?.files?.length) {
      for (const file of Array.from(e.clipboardData.files)) {
        if (file.type.startsWith("image/")) files.push(file);
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      // Preserve any plain text present in the same clipboard payload alongside the image(s).
      const pastedText = e.clipboardData?.getData("text/plain") || "";
      if (pastedText) {
        const el = textareaRef.current;
        const start = el?.selectionStart ?? draftText.length;
        const end = el?.selectionEnd ?? draftText.length;
        const nextText =
          draftText.slice(0, start) + pastedText + draftText.slice(end);
        onDraftChange(nextText);
      }
      void deduplicateClipboardImages(files).then((deduped) => {
        if (deduped.length > 0) onAddFiles(deduped);
      });
    }
    // Plain text / URL pastes fall through natively into the textarea with ZERO network fetches.
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    if (!canAttachImages) return;
    const files = Array.from(e.dataTransfer.files).filter((f) =>
      f.type.startsWith("image/"),
    );
    if (files.length > 0) {
      onAddFiles(files);
    }
  };

  const placeholder = temporaryMode
    ? vi
      ? "Chat tạm (không lưu vào lịch sử)…"
      : "Temporary chat (not saved in history)…"
    : scope.type !== "none"
      ? vi
        ? "Hỏi về tài liệu đã chọn… (Enter gửi · Shift+Enter xuống dòng)"
        : "Ask about selected sources… (Enter to send · Shift+Enter newline)"
      : vi
        ? "Nhập câu hỏi cho Lexora AI… (Enter gửi · Shift+Enter xuống dòng)"
        : "Message Lexora AI… (Enter to send · Shift+Enter newline)";

  return (
    <div
      className={cn(
        "shrink-0 bg-canvas/70 backdrop-blur-xs",
        compact
          ? "border-t border-border px-2.5 pt-2 pb-[max(0.625rem,env(safe-area-inset-bottom))]"
          : "px-3 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6",
      )}
    >
      <div className={cn("mx-auto w-full space-y-2", !compact && "max-w-[800px]")}>
        {/* Pending Safe Retry Banner */}
        {pendingRetry ? (
          <div
            role="status"
            data-testid="chat-safe-retry-bar"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/40 bg-warning-bg px-3 py-2 text-xs text-warning"
          >
            <span className="text-ink">
              {vi
                ? "Lượt gửi trước bị gián đoạn. Thử lại sẽ dùng lại đúng khóa yêu cầu để không gửi trùng."
                : "Last turn was interrupted. Retrying reuses the exact Idempotency-Key safely."}
            </span>
            <Button
              type="button"
              variant="secondary"
              disabled={submitting}
              data-testid="chat-safe-retry-btn"
              onClick={onRetry}
              className="!min-h-7 !rounded-lg !px-2.5 !text-[11px]"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>{vi ? "Thử lại an toàn" : "Safe retry"}</span>
            </Button>
          </div>
        ) : null}

        {/* Numbered Quote Chips ("Hỏi về đoạn này") */}
        {quotes.length > 0 ? (
          <div
            data-testid="chat-quotes-bar"
            className="space-y-1.5 rounded-xl border border-border bg-surface p-2"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              {quotes.map((q, idx) => {
                const isExpanded = expandedQuoteId === q.id;
                return (
                  <div
                    key={q.id}
                    data-testid="chat-quote-chip"
                    data-annotation-block-id={q.annotation.block_id}
                    data-annotation-message-id={q.annotation.message_id}
                    data-annotation-revision={q.annotation.revision}
                    data-annotation-value={
                      q.annotation.value !== undefined
                        ? String(q.annotation.value)
                        : undefined
                    }
                    className={cn(
                      "inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px]",
                      isExpanded
                        ? "border-primary bg-primary-soft/60 text-ink"
                        : "border-border bg-canvas/70 text-ink-secondary",
                    )}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedQuoteId(isExpanded ? null : q.id)
                      }
                      className="inline-flex min-w-0 items-center gap-1 text-left hover:text-ink"
                    >
                      <span className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded bg-primary-soft px-1 font-mono text-[10px] font-bold text-primary">
                        #{idx + 1}
                      </span>
                      <Quote className="h-3 w-3 shrink-0 text-primary" aria-hidden="true" />
                      <span className="max-w-[160px] truncate">
                        {q.label || q.originalExcerpt}
                      </span>
                    </button>
                    <Badge tone="muted">
                      {q.sourceKind === "visual_element"
                        ? vi
                          ? "Đồ thị"
                          : "Visual"
                        : vi
                          ? "Trích AI"
                          : "AI quote"}
                    </Badge>
                    <button
                      type="button"
                      aria-label={vi ? `Bỏ trích đoạn #${idx + 1}` : `Remove quote #${idx + 1}`}
                      onClick={() => onRemoveQuote(q.id)}
                      className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-ink-muted hover:bg-surface hover:text-danger"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>

            {expandedQuoteId ? (() => {
              const target = quotes.find((q) => q.id === expandedQuoteId);
              if (!target) return null;
              return (
                <div className="space-y-1.5 rounded-lg border border-border bg-canvas/50 p-2.5 text-xs">
                  <p className="text-[11px] font-medium text-ink-muted">
                    {vi
                      ? "Nguyên văn đoạn đã trích (không phải chứng cứ PDF gốc):"
                      : "Quoted AI passage (distinct from original PDF evidence):"}
                  </p>
                  <p className="max-h-24 overflow-y-auto whitespace-pre-wrap break-words rounded bg-surface px-2 py-1.5 text-[11.5px] text-ink">
                    {target.originalExcerpt}
                  </p>
                  <input
                    type="text"
                    maxLength={ANNOTATION_MAX_NOTE_LENGTH}
                    data-testid="chat-quote-note-input"
                    value={target.note}
                    onChange={(e) => onUpdateQuoteNote(target.id, e.target.value)}
                    placeholder={
                      vi
                        ? "Ghi chú thêm cho đoạn này (tùy chọn, tối đa 500 ký tự)…"
                        : "Add optional note (max 500 chars)…"
                    }
                    className="h-8 w-full rounded-lg border border-border bg-surface px-2.5 text-xs text-ink outline-none focus:border-primary"
                  />
                  <p className="text-right font-mono text-[10px] text-ink-muted">
                    {countCodePoints(target.note)}/{ANNOTATION_MAX_NOTE_LENGTH}
                  </p>
                </div>
              );
            })() : null}
          </div>
        ) : null}

        {/* Pending Image Attachments Preview */}
        {attachments.length > 0 ? (
          <div
            data-testid="chat-attachments-bar"
            className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface p-2"
          >
            {attachments.map((att) => (
              <div
                key={att.localId}
                data-testid="chat-attachment-chip"
                data-status={att.status}
                className={cn(
                  "relative flex items-center gap-2 rounded-lg border p-1.5 pr-7 text-[11px]",
                  att.status === "error"
                    ? "border-danger/40 bg-danger-bg text-danger"
                    : "border-border bg-canvas/60 text-ink",
                )}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={att.previewUrl}
                  alt={att.filename}
                  className="h-10 w-10 shrink-0 rounded-md object-cover"
                />
                <div className="min-w-0 max-w-[130px]">
                  <p className="truncate font-medium">{att.filename}</p>
                  <p className="truncate font-mono text-[10px] text-ink-muted">
                    {att.status === "uploading"
                      ? vi
                        ? "Đang tải lên…"
                        : "Uploading…"
                      : att.status === "error"
                        ? att.error || (vi ? "Lỗi" : "Error")
                        : `${att.width}×${att.height} · ${formatBytes(att.size)}`}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label={vi ? `Xóa ảnh ${att.filename}` : `Remove ${att.filename}`}
                  onClick={() => onRemoveAttachment(att.localId)}
                  className="absolute top-1 right-1 inline-flex h-5 w-5 items-center justify-center rounded-md text-ink-muted hover:bg-surface hover:text-danger"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        ) : null}

        {/* Invalid Attachment Blocker (no silent dropping in normal mode) */}
        {!isAnalysisMode && hasErrorAttachment ? (
          <div
            role="alert"
            data-testid="chat-invalid-attachments-warning"
            className="flex items-center gap-2 rounded-xl border border-danger/40 bg-danger-bg px-3 py-2 text-xs text-danger"
          >
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              {vi
                ? "Có ảnh đính kèm bị lỗi hoặc không hợp lệ. Hãy xóa ảnh lỗi trước khi gửi (hệ thống không tự bỏ qua)."
                : "One or more attachments failed validation/upload. Remove invalid images before sending."}
            </span>
          </div>
        ) : null}

        {/* Main Composer Box */}
        <div
          onDragOver={(e) => {
            if (!canAttachImages || isAnalysisMode || isMultiAgentMode) return;
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            if (isAnalysisMode || isMultiAgentMode) {
              e.preventDefault();
              setDragging(false);
              return;
            }
            handleDrop(e);
          }}
          className={cn(
            "rounded-2xl border bg-surface shadow-xs transition-colors focus-within:border-primary",
            compact ? "p-2" : "p-2.5",
            dragging ? "border-primary bg-primary-soft/25" : "border-border",
          )}
        >
          {/* Top Scope & Feature Chips Row */}
          <div
            className={cn(
              "relative flex items-center gap-1.5",
              compact
                ? "mb-1.5 flex-nowrap justify-between"
                : "mb-2 flex-wrap",
            )}
          >
            <div className={cn(compact ? "min-w-0 flex-1" : "contents")}>
              <ChatScopePicker
                scope={scope}
                scopeLabel={scopeLabel}
                onSelectScope={onSelectScope}
                notebooks={notebooks}
                documents={documents}
                readerContext={readerContext}
                disabled={submitting || isRunInFlight || isAnalysisMode}
                compact={compact}
              />
            </div>

            {compact && isAnalysisMode ? (
              <button
                type="button"
                aria-label={
                  vi ? "Đang bật Phân tích — nhấn để tắt" : "Analysis active — click to turn off"
                }
                title={vi ? "Nhấn để tắt chế độ Phân tích" : "Click to turn off Analysis"}
                onClick={() => onSelectMode("standard")}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-primary/40 bg-primary-soft px-2 py-1 text-[11px] font-medium text-primary transition-colors hover:bg-primary-soft/80"
              >
                <Calculator className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>{vi ? "Phân tích" : "Analyze"}</span>
                <X className="h-3 w-3 shrink-0" aria-hidden="true" />
              </button>
            ) : null}

            {!compact && capabilities.features.analysis ? (
              <button
                type="button"
                aria-pressed={isAnalysisMode}
                disabled={isMultiAgentMode}
                data-testid="chat-analysis-toggle"
                title={vi ? "Phân tích dữ liệu" : "Data analysis"}
                aria-label={vi ? "Phân tích dữ liệu" : "Data analysis"}
                onClick={() =>
                  onSelectMode(isAnalysisMode ? "standard" : "analysis")
                }
                className={cn(
                  "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-45",
                  isAnalysisMode
                    ? "border-primary/40 bg-primary-soft text-primary"
                    : "border-transparent bg-canvas text-ink-muted hover:border-border hover:text-ink",
                )}
              >
                <Calculator className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>{vi ? "Phân tích dữ liệu" : "Data analysis"}</span>
              </button>
            ) : null}

            {compact && hasCompactSecondaryOptions ? (
              <button
                ref={compactOptionsTriggerRef}
                type="button"
                data-testid="chat-compact-options-toggle"
                aria-expanded={compactOptionsOpen}
                aria-haspopup="dialog"
                aria-controls="chat-compact-options-panel"
                onClick={() => setCompactOptionsOpen((v) => !v)}
                className={cn(
                  "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border px-2 py-1 text-[11px] font-medium transition-colors",
                  compactOptionsOpen || compactActiveOptionCount > 0
                    ? "border-primary/35 bg-primary-soft/60 text-primary"
                    : "border-transparent bg-canvas text-ink-muted hover:border-border hover:text-ink",
                )}
              >
                <SlidersHorizontal
                  className="h-3 w-3 shrink-0"
                  aria-hidden="true"
                />
                <span>{vi ? "Tùy chọn" : "Options"}</span>
                {compactActiveOptionCount > 0 ? (
                  <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 font-mono text-[10px] font-semibold text-on-primary">
                    {compactActiveOptionCount}
                  </span>
                ) : null}
              </button>
            ) : null}

            {/* Compact Anchored Options Popover */}
            {compact && compactOptionsOpen && hasCompactSecondaryOptions ? (
              <div
                ref={compactOptionsPanelRef}
                id="chat-compact-options-panel"
                role="dialog"
                aria-label={vi ? "Tùy chọn trò chuyện" : "Chat options"}
                className="absolute right-0 bottom-full z-30 mb-1.5 max-h-[min(65vh,360px)] w-[min(19.5rem,calc(100vw-2rem))] max-w-full overflow-y-auto rounded-2xl border border-border bg-surface p-3 shadow-lg"
              >
                <div className="mb-2.5 flex items-center justify-between gap-2 border-b border-border pb-2">
                  <span className="text-xs font-semibold text-ink">
                    {vi ? "Tùy chọn nâng cao" : "Advanced options"}
                  </span>
                  <button
                    type="button"
                    aria-label={vi ? "Đóng tùy chọn" : "Close options"}
                    onClick={() => {
                      setCompactOptionsOpen(false);
                      compactOptionsTriggerRef.current?.focus();
                    }}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-lg text-ink-muted hover:bg-canvas hover:text-ink"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>

                <div className="space-y-2.5">
                  {/* Quick toggle chips inside popover */}
                  <div className="flex flex-wrap gap-1.5">
                    {capabilities.features.analysis ? (
                      <button
                        type="button"
                        aria-pressed={isAnalysisMode}
                        disabled={isMultiAgentMode}
                        data-testid="chat-analysis-toggle"
                        title={vi ? "Phân tích dữ liệu" : "Data analysis"}
                        aria-label={vi ? "Phân tích dữ liệu" : "Data analysis"}
                        onClick={() => {
                          onSelectMode(isAnalysisMode ? "standard" : "analysis");
                          setCompactOptionsOpen(false);
                        }}
                        className={cn(
                          "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border px-2.5 py-1.5 text-[11px] font-medium transition-colors disabled:opacity-45",
                          isAnalysisMode
                            ? "border-primary/40 bg-primary-soft text-primary"
                            : "border-border bg-canvas text-ink-secondary hover:border-primary/40 hover:text-ink",
                        )}
                      >
                        <Calculator className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>{vi ? "Phân tích" : "Analyze"}</span>
                      </button>
                    ) : null}

                    {capabilities.features.temporary ? (
                      <button
                        type="button"
                        role="switch"
                        aria-checked={temporaryMode}
                        data-testid="chat-temporary-toggle"
                        onClick={() => onTemporaryModeChange(!temporaryMode)}
                        className={cn(
                          "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border px-2.5 py-1.5 text-[11px] font-medium transition-colors",
                          temporaryMode
                            ? "border-warning/40 bg-warning-bg text-warning"
                            : "border-border bg-canvas text-ink-secondary hover:border-primary/40 hover:text-ink",
                        )}
                      >
                        <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>{vi ? "Chat tạm" : "Temporary"}</span>
                      </button>
                    ) : null}

                    {capabilities.features.external_search ? (
                      <button
                        type="button"
                        role="switch"
                        aria-checked={externalSearch && !isDocumentsKnowledgeScope}
                        disabled={
                          isAnalysisMode ||
                          isMultiAgentMode ||
                          isDocumentsKnowledgeScope
                        }
                        data-testid="chat-external-search-toggle"
                        onClick={() => onExternalSearchChange(!externalSearch)}
                        className={cn(
                          "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border px-2.5 py-1.5 text-[11px] font-medium transition-colors disabled:opacity-45",
                          externalSearch &&
                            !isAnalysisMode &&
                            !isMultiAgentMode &&
                            !isDocumentsKnowledgeScope
                            ? "border-primary/40 bg-primary-soft text-primary"
                            : "border-border bg-canvas text-ink-secondary hover:border-primary/40 hover:text-ink",
                        )}
                      >
                        <Globe className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>{vi ? "Nguồn ngoài" : "Web search"}</span>
                      </button>
                    ) : null}

                    {capabilities.features.multi_agent ? (
                      <button
                        type="button"
                        aria-pressed={isMultiAgentMode}
                        disabled={isAnalysisMode}
                        data-testid="chat-multi-agent-toggle"
                        onClick={() =>
                          onSelectMode(
                            isMultiAgentMode ? "standard" : "multi_agent",
                          )
                        }
                        className={cn(
                          "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border px-2.5 py-1.5 text-[11px] font-medium transition-colors disabled:opacity-45",
                          isMultiAgentMode
                            ? "border-primary/40 bg-primary-soft text-primary"
                            : "border-border bg-canvas text-ink-secondary hover:border-primary/40 hover:text-ink",
                        )}
                      >
                        <Users className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>{vi ? "Nghiên cứu sâu" : "Research"}</span>
                      </button>
                    ) : null}
                  </div>

                  {/* Clearly labeled dropdown selectors */}
                  {knowledgeScopeEnabled ? (
                    <div className="space-y-1">
                      <label
                        htmlFor="chat-compact-knowledge-scope"
                        className="inline-flex items-center gap-1.5 text-[11px] font-medium text-ink-secondary"
                      >
                        <BookOpen className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>{vi ? "Nguồn" : "Source"}</span>
                      </label>
                      <select
                        id="chat-compact-knowledge-scope"
                        aria-label={
                          vi
                            ? "Phạm vi kiến thức: Tự động hoặc chỉ Tài liệu đã chọn"
                            : "Knowledge scope: Auto or selected Documents"
                        }
                        title={
                          !hasSelectedPdfScope
                            ? vi
                              ? "Chọn một PDF trước để dùng chế độ Tài liệu"
                              : "Select a PDF first to use Documents mode"
                            : vi
                              ? "Chọn Tự động hoặc chỉ dùng Tài liệu đã chọn"
                              : "Choose Auto or selected Documents only"
                        }
                        data-testid="chat-knowledge-scope-select"
                        value={isDocumentsKnowledgeScope ? "documents" : "auto"}
                        disabled={
                          submitting ||
                          isRunInFlight ||
                          isAnalysisMode ||
                          isMultiAgentMode
                        }
                        onChange={(e) =>
                          onKnowledgeScopeChange(
                            e.target.value === "documents" ? "documents" : "auto",
                          )
                        }
                        className={cn(
                          "lx-composer-select h-8 w-full rounded-xl border px-2.5 text-xs font-medium focus:border-primary focus:outline-none disabled:opacity-45",
                          isDocumentsKnowledgeScope
                            ? "border-primary/40 bg-primary-soft text-primary"
                            : "border-border bg-canvas text-ink-secondary",
                        )}
                      >
                        <option value="auto">
                          {vi ? "Nguồn · Tự động" : "Source · Auto"}
                        </option>
                        <option value="documents" disabled={!hasSelectedPdfScope}>
                          {vi ? "Nguồn · Tài liệu" : "Source · Documents"}
                        </option>
                      </select>
                    </div>
                  ) : null}

                  {capabilities.features.interactive ? (
                    <div className="space-y-1">
                      <label
                        htmlFor="chat-compact-visual-select"
                        className="inline-flex items-center gap-1.5 text-[11px] font-medium text-ink-secondary"
                      >
                        <LayoutTemplate
                          className="h-3 w-3 shrink-0"
                          aria-hidden="true"
                        />
                        <span>{vi ? "Dạng" : "Format"}</span>
                      </label>
                      <select
                        id="chat-compact-visual-select"
                        aria-label={
                          vi
                            ? "Định dạng trả lời: tự động chọn văn bản hoặc khối trực quan"
                            : "Response format: automatically choose text or visuals"
                        }
                        title={
                          vi
                            ? "Tự động chọn văn bản hoặc khối trực quan phù hợp, hoặc chọn một dạng cụ thể"
                            : "Automatically choose text or visuals, or pick a specific visual"
                        }
                        data-testid="chat-visual-select"
                        value={requestedVisual ?? ""}
                        disabled={
                          submitting ||
                          isRunInFlight ||
                          isAnalysisMode ||
                          isMultiAgentMode
                        }
                        onChange={(e) =>
                          onRequestedVisualChange(
                            (e.target.value || null) as ChatVisualRequest | null,
                          )
                        }
                        className="lx-composer-select h-8 w-full rounded-xl border border-border bg-canvas px-2.5 text-xs font-medium text-ink-secondary focus:border-primary focus:outline-none disabled:opacity-45"
                      >
                        <option value="">
                          {vi ? "Dạng · Tự động" : "Format · Auto"}
                        </option>
                        <option value="parameter_chart">
                          {vi ? "Dạng · Biểu đồ tham số" : "Format · Parameter chart"}
                        </option>
                        <option value="process">
                          {vi ? "Dạng · Sơ đồ quy trình" : "Format · Process flow"}
                        </option>
                        <option value="pyramid">
                          {vi ? "Dạng · Tháp phân tầng" : "Format · Pyramid"}
                        </option>
                      </select>
                    </div>
                  ) : null}

                  {reasoningLevels.length > 0 ? (
                    <div className="space-y-1">
                      <label
                        htmlFor="chat-compact-reasoning-select"
                        className="block text-[11px] font-medium text-ink-secondary"
                      >
                        {vi ? "Mức suy luận" : "Reasoning level"}
                      </label>
                      <select
                        id="chat-compact-reasoning-select"
                        aria-label={vi ? "Mức suy luận" : "Reasoning level"}
                        data-testid="chat-reasoning-select"
                        value={selectedReasoning ?? ""}
                        disabled={submitting || isRunInFlight}
                        onChange={(e) =>
                          onSelectReasoning(
                            e.target.value ? e.target.value : null,
                          )
                        }
                        className="lx-composer-select h-8 w-full rounded-xl border border-border bg-canvas px-2.5 text-xs font-medium text-ink-secondary focus:border-primary focus:outline-none"
                      >
                        <option value="">
                          {vi ? "Suy luận: Mặc định" : "Reasoning: Default"}
                        </option>
                        {reasoningLevels.map((lvl) => (
                          <option key={lvl} value={lvl}>
                            {lvl}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}

            {!compact ? (
              <>
                {capabilities.features.temporary ? (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={temporaryMode}
                    data-testid="chat-temporary-toggle"
                    onClick={() => onTemporaryModeChange(!temporaryMode)}
                    className={cn(
                      "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border px-2 py-1 text-[11px] font-medium transition-colors",
                      temporaryMode
                        ? "border-warning/40 bg-warning-bg text-warning"
                        : "border-transparent bg-canvas text-ink-muted hover:border-border hover:text-ink",
                    )}
                  >
                    <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>{vi ? "Chat tạm" : "Temporary"}</span>
                  </button>
                ) : null}

                {capabilities.features.external_search ? (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={externalSearch && !isDocumentsKnowledgeScope}
                    disabled={
                      isAnalysisMode ||
                      isMultiAgentMode ||
                      isDocumentsKnowledgeScope
                    }
                    data-testid="chat-external-search-toggle"
                    onClick={() => onExternalSearchChange(!externalSearch)}
                    className={cn(
                      "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-45",
                      externalSearch &&
                        !isAnalysisMode &&
                        !isMultiAgentMode &&
                        !isDocumentsKnowledgeScope
                        ? "border-primary/40 bg-primary-soft text-primary"
                        : "border-transparent bg-canvas text-ink-muted hover:border-border hover:text-ink",
                    )}
                  >
                    <Globe className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>{vi ? "Nguồn ngoài" : "Web search"}</span>
                  </button>
                ) : null}

                {knowledgeScopeEnabled ? (
                  <div
                    className={cn(
                      "lx-composer-select-pill inline-flex h-7 shrink-0 items-center gap-1 rounded-xl border px-2 text-[11px] font-medium transition-colors focus-within:border-primary",
                      isDocumentsKnowledgeScope
                        ? "border-primary/40 bg-primary-soft text-primary"
                        : "border-border bg-canvas text-ink-secondary",
                      (submitting ||
                        isRunInFlight ||
                        isAnalysisMode ||
                        isMultiAgentMode) &&
                        "opacity-45",
                    )}
                  >
                    <BookOpen className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <select
                      aria-label={
                        vi
                          ? "Phạm vi kiến thức: Tự động hoặc chỉ Tài liệu đã chọn"
                          : "Knowledge scope: Auto or selected Documents"
                      }
                      title={
                        !hasSelectedPdfScope
                          ? vi
                            ? "Chọn một PDF trước để dùng chế độ Tài liệu"
                            : "Select a PDF first to use Documents mode"
                          : vi
                            ? "Chọn Tự động hoặc chỉ dùng Tài liệu đã chọn"
                            : "Choose Auto or selected Documents only"
                      }
                      data-testid="chat-knowledge-scope-select"
                      value={isDocumentsKnowledgeScope ? "documents" : "auto"}
                      disabled={
                        submitting ||
                        isRunInFlight ||
                        isAnalysisMode ||
                        isMultiAgentMode
                      }
                      onChange={(e) =>
                        onKnowledgeScopeChange(
                          e.target.value === "documents" ? "documents" : "auto",
                        )
                      }
                      className="lx-composer-select h-full bg-transparent text-[11px] font-medium text-current focus:outline-none"
                    >
                      <option value="auto">
                        {vi ? "Nguồn · Tự động" : "Source · Auto"}
                      </option>
                      <option value="documents" disabled={!hasSelectedPdfScope}>
                        {vi ? "Nguồn · Tài liệu" : "Source · Documents"}
                      </option>
                    </select>
                  </div>
                ) : null}

                {capabilities.features.multi_agent ? (
                  <button
                    type="button"
                    aria-pressed={isMultiAgentMode}
                    disabled={isAnalysisMode}
                    data-testid="chat-multi-agent-toggle"
                    onClick={() =>
                      onSelectMode(isMultiAgentMode ? "standard" : "multi_agent")
                    }
                    className={cn(
                      "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-45",
                      isMultiAgentMode
                        ? "border-primary/40 bg-primary-soft text-primary"
                        : "border-transparent bg-canvas text-ink-muted hover:border-border hover:text-ink",
                    )}
                  >
                    <Users className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>{vi ? "Nghiên cứu sâu" : "Research"}</span>
                  </button>
                ) : null}

                {capabilities.features.interactive ? (
                  <div
                    className={cn(
                      "lx-composer-select-pill inline-flex h-7 shrink-0 items-center gap-1 rounded-xl border border-border bg-canvas px-2 text-[11px] font-medium text-ink-secondary transition-colors focus-within:border-primary",
                      (submitting ||
                        isRunInFlight ||
                        isAnalysisMode ||
                        isMultiAgentMode) &&
                        "opacity-45",
                    )}
                  >
                    <LayoutTemplate
                      className="h-3 w-3 shrink-0"
                      aria-hidden="true"
                    />
                    <select
                      aria-label={
                        vi
                          ? "Định dạng trả lời: tự động chọn văn bản hoặc khối trực quan"
                          : "Response format: automatically choose text or visuals"
                      }
                      title={
                        vi
                          ? "Tự động chọn văn bản hoặc khối trực quan phù hợp, hoặc chọn một dạng cụ thể"
                          : "Automatically choose text or visuals, or pick a specific visual"
                      }
                      data-testid="chat-visual-select"
                      value={requestedVisual ?? ""}
                      disabled={
                        submitting ||
                        isRunInFlight ||
                        isAnalysisMode ||
                        isMultiAgentMode
                      }
                      onChange={(e) =>
                        onRequestedVisualChange(
                          (e.target.value || null) as ChatVisualRequest | null,
                        )
                      }
                      className="lx-composer-select h-full bg-transparent text-[11px] font-medium text-current focus:outline-none"
                    >
                      <option value="">
                        {vi ? "Dạng · Tự động" : "Format · Auto"}
                      </option>
                      <option value="parameter_chart">
                        {vi ? "Dạng · Biểu đồ tham số" : "Format · Parameter chart"}
                      </option>
                      <option value="process">
                        {vi ? "Dạng · Sơ đồ quy trình" : "Format · Process flow"}
                      </option>
                      <option value="pyramid">
                        {vi ? "Dạng · Tháp phân tầng" : "Format · Pyramid"}
                      </option>
                    </select>
                  </div>
                ) : null}
              </>
            ) : null}
          </div>

          {isAnalysisMode ? (
            <ChatAnalysisForm
              submitting={submitting}
              isRunInFlight={isRunInFlight}
              cancelling={cancelling}
              compact={compact}
              onSubmit={onSendAnalysis}
              onCancelRun={onCancelRun}
              onClose={() => onSelectMode("standard")}
            />
          ) : (
            <>
              {/* Multi-agent research opt-in banner (1 turn only, max 3 calls & token ceiling) */}
              {isMultiAgentMode ? (
                <div
                  role="status"
                  data-testid="chat-research-banner"
                  className="mb-2 space-y-1.5 rounded-xl border border-primary/35 bg-primary-soft/35 px-3 py-2 text-[11.5px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-primary">
                      <Users className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {vi
                          ? "Nghiên cứu nhiều bước · Chỉ bật cho 1 lượt này"
                          : "Multi-step research · Opt-in for this turn only"}
                      </span>
                    </span>
                    <div className="flex items-center gap-1">
                      {capabilities.is_simulated ? (
                        <Badge tone="warning">
                          {vi ? "Mô phỏng" : "Simulated"}
                        </Badge>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => onSelectMode("standard")}
                        className="text-[11px] font-medium text-ink-muted hover:text-ink"
                      >
                        {vi ? "Tắt" : "Off"}
                      </button>
                    </div>
                  </div>
                  <p className="text-[11px] leading-snug text-ink-secondary">
                    {vi
                      ? `Tối đa ${DEFAULT_RESEARCH_MAX_CALLS} lượt gọi AI · Trần ước tính tối đa ${researchTokenCeiling.toLocaleString("vi-VN")} token. Chỉ dùng nguồn PDF đã chọn (không kèm ảnh, đoạn trích, nguồn ngoài hay biểu đồ). Tự tắt sau khi gửi.`
                      : `Up to ${DEFAULT_RESEARCH_MAX_CALLS} AI calls · Estimated ceiling ${researchTokenCeiling.toLocaleString("en-US")} tokens. Uses selected PDF scope only (no images, quotes, external search, or visuals). Resets after submit.`}
                  </p>
                  {multiAgentMissingScope ? (
                    <p
                      role="alert"
                      data-testid="chat-research-scope-required"
                      className="font-medium text-danger"
                    >
                      {vi
                        ? "Vui lòng chọn ít nhất một nguồn PDF, notebook hoặc thư viện ở trên trước khi gửi."
                        : "Select a PDF, notebook, or library scope above before sending."}
                    </p>
                  ) : null}
                  {multiAgentHasIncompatible ? (
                    <p
                      role="alert"
                      data-testid="chat-research-incompat-warning"
                      className="font-medium text-danger"
                    >
                      {vi
                        ? "Hãy gỡ ảnh đính kèm và đoạn trích trước khi gửi lượt Nghiên cứu sâu."
                        : "Remove attached images and quotes before sending a Research turn."}
                    </p>
                  ) : null}
                </div>
              ) : null}

              {/* Separate user-authored keywords required when external_search is enabled */}
              {!isMultiAgentMode &&
              !isDocumentsKnowledgeScope &&
              capabilities.features.external_search &&
              externalSearch ? (
                <div className="mb-2 rounded-xl border border-primary/30 bg-primary-soft/30 px-2.5 py-2">
                  <label
                    htmlFor="chat-research-query"
                    className="block text-[11px] font-semibold text-primary"
                  >
                    {vi
                      ? "Từ khóa gửi ra nguồn ngoài (bạn tự nhập — không tự gửi nội dung PDF riêng tư)"
                      : "External search keywords (user-authored — private PDF text is never sent)"}
                  </label>
                  <input
                    id="chat-research-query"
                    type="text"
                    data-testid="chat-research-query-input"
                    value={researchQuery}
                    disabled={submitting || isRunInFlight}
                    onChange={(e) => onResearchQueryChange(e.target.value)}
                    placeholder={
                      vi
                        ? "Nhập từ khóa tìm kiếm công khai…"
                        : "Enter public search keywords…"
                    }
                    className="mt-1 h-8 w-full rounded-lg border border-border bg-surface px-2.5 text-xs text-ink outline-none focus:border-primary"
                  />
                </div>
              ) : null}

              {/* Textarea */}
              <textarea
                ref={textareaRef}
                rows={1}
                data-testid="chat-composer-input"
                aria-label={vi ? "Nhập tin nhắn cho Chat AI" : "Chat message input"}
                placeholder={placeholder}
                value={draftText}
                disabled={submitting}
                onChange={(e) => onDraftChange(e.target.value)}
                onCompositionStart={() => {
                  composingRef.current = true;
                }}
                onCompositionEnd={() => {
                  composingRef.current = false;
                }}
                onKeyDown={handleKeyDown}
                onPaste={handlePaste}
                className="w-full resize-none bg-transparent px-1.5 py-1 text-sm leading-relaxed text-ink placeholder:text-ink-muted focus:outline-none"
              />

              {/* Bottom Controls Row: Attach, Model, Quota Donut, Reasoning, Counter, Send/Stop */}
              <div
                className={cn(
                  "flex flex-wrap items-center justify-between gap-1.5",
                  compact ? "mt-1.5" : "mt-2 gap-2",
                )}
              >
                <div
                  className={cn(
                    "flex min-w-0 flex-wrap items-center gap-1.5",
                    compact && "flex-1",
                  )}
                >
                  {canAttachImages ? (
                    <>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        className="hidden"
                        onChange={(e) => {
                          const files = Array.from(e.target.files ?? []);
                          if (files.length) onAddFiles(files);
                          e.target.value = "";
                        }}
                      />
                      <button
                        type="button"
                        data-testid="chat-attach-image-btn"
                        disabled={submitting || isRunInFlight || isMultiAgentMode}
                        onClick={() => fileInputRef.current?.click()}
                        aria-label={vi ? "Đính kèm ảnh" : "Attach image"}
                        title={
                          vi
                            ? `Đính kèm tối đa ${capabilities.limits.images} ảnh (có thể dán Ctrl+V)`
                            : `Attach up to ${capabilities.limits.images} images (paste supported)`
                        }
                        className={cn(
                          "inline-flex shrink-0 items-center gap-1 rounded-xl border border-border bg-canvas text-xs font-medium text-ink-secondary transition-colors hover:border-primary/40 hover:text-ink disabled:opacity-50",
                          compact ? "h-7 w-7 justify-center px-0" : "h-8 px-2",
                        )}
                      >
                        {compact ? (
                          <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <>
                            <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{vi ? "Ảnh" : "Image"}</span>
                          </>
                        )}
                      </button>
                    </>
                  ) : null}

                  {/* Model selector strictly from capabilities.models */}
                  {capabilities.models.length > 0 ? (
                    <select
                      aria-label={vi ? "Chọn mô hình chat" : "Select chat model"}
                      data-testid="chat-model-select"
                      value={selectedModel}
                      disabled={submitting || isRunInFlight}
                      onChange={(e) => onSelectModel(e.target.value)}
                      className={cn(
                        "lx-composer-select rounded-xl border border-border bg-canvas px-2 font-medium text-ink-secondary focus:border-primary focus:outline-none",
                        compact
                          ? "h-7 min-w-0 max-w-[155px] truncate text-[11px]"
                          : "h-8 max-w-[160px] text-xs",
                      )}
                    >
                      {capabilities.models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  ) : null}

                  {/* Compact Quota Donut next to model selector */}
                  {quotaInfo ? (() => {
                    const radius = 7;
                    const circumference = 2 * Math.PI * radius;
                    const isDepleted = quotaInfo.available <= 0;
                    const isLow =
                      quotaInfo.hasTotal &&
                      quotaInfo.drawRatio !== null &&
                      quotaInfo.drawRatio <= 0.15;
                    const strokeColorClass = isDepleted
                      ? "text-danger"
                      : isLow
                        ? "text-warning"
                        : "text-primary";
                    return (
                      <div
                        ref={quotaWrapperRef}
                        className="relative inline-flex shrink-0 items-center"
                        onMouseEnter={() => setQuotaHovering(true)}
                        onMouseLeave={() => setQuotaHovering(false)}
                        onFocus={() => setQuotaFocused(true)}
                        onBlur={(e) => {
                          if (
                            !quotaWrapperRef.current?.contains(
                              e.relatedTarget as Node | null,
                            )
                          ) {
                            setQuotaFocused(false);
                          }
                        }}
                      >
                        <button
                          type="button"
                          data-testid="chat-quota-donut"
                          aria-label={quotaInfo.label}
                          aria-expanded={showQuotaTooltip}
                          title={quotaInfo.label}
                          onClick={() => setQuotaPopoverOpen((v) => !v)}
                          className={cn(
                            "inline-flex shrink-0 items-center justify-center rounded-xl border border-border bg-canvas transition-colors hover:border-primary/40 focus:border-primary focus:outline-none",
                            compact ? "h-7 w-7" : "h-8 w-8",
                          )}
                        >
                          <svg
                            viewBox="0 0 20 20"
                            className="h-4 w-4"
                            aria-hidden="true"
                          >
                            <circle
                              cx="10"
                              cy="10"
                              r={radius}
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2.5"
                              strokeDasharray={
                                !quotaInfo.hasTotal ? "2.5 2.5" : undefined
                              }
                              className={
                                isDepleted
                                  ? "text-danger/30"
                                  : "text-border"
                              }
                            />
                            {quotaInfo.hasTotal &&
                            quotaInfo.drawRatio !== null &&
                            quotaInfo.drawRatio > 0 ? (
                              <circle
                                cx="10"
                                cy="10"
                                r={radius}
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2.5"
                                strokeLinecap="round"
                                strokeDasharray={circumference}
                                strokeDashoffset={
                                  circumference * (1 - quotaInfo.drawRatio)
                                }
                                transform="rotate(-90 10 10)"
                                className={strokeColorClass}
                              />
                            ) : null}
                            {isDepleted ? (
                              <circle
                                cx="10"
                                cy="10"
                                r="2"
                                fill="currentColor"
                                className="text-danger"
                              />
                            ) : null}
                          </svg>
                        </button>

                        {showQuotaTooltip ? (
                          <div className="absolute bottom-full left-0 z-30 pb-1.5">
                            <div
                              role="tooltip"
                              data-testid="chat-quota-tooltip"
                              className="w-max max-w-[230px] rounded-xl border border-border bg-surface px-2.5 py-2 text-[11px] text-ink shadow-lg"
                            >
                              <p className="font-mono font-medium text-ink">
                                {quotaInfo.label}
                              </p>
                              {onOpenAccountQuota ? (
                                <button
                                  type="button"
                                  data-testid="chat-quota-account-link"
                                  onClick={() => {
                                    setQuotaPopoverOpen(false);
                                    setQuotaHovering(false);
                                    setQuotaFocused(false);
                                    onOpenAccountQuota();
                                  }}
                                  className="mt-1 block text-left text-[11px] font-medium text-primary hover:underline"
                                >
                                  {vi
                                    ? "Xem chi tiết hạn mức"
                                    : "View quota details"}
                                </button>
                              ) : null}
                            </div>
                          </div>
                        ) : null}
                      </div>
                    );
                  })() : null}

                  {/* Reasoning selector ONLY when supported by active model (shown in collapsible options when compact) */}
                  {!compact && reasoningLevels.length > 0 ? (
                    <select
                      aria-label={vi ? "Mức suy luận" : "Reasoning level"}
                      data-testid="chat-reasoning-select"
                      value={selectedReasoning ?? ""}
                      disabled={submitting || isRunInFlight}
                      onChange={(e) =>
                        onSelectReasoning(e.target.value ? e.target.value : null)
                      }
                      className="lx-composer-select h-8 rounded-xl border border-border bg-canvas px-2 text-xs font-medium text-ink-secondary focus:border-primary focus:outline-none"
                    >
                      <option value="">
                        {vi ? "Suy luận: Mặc định" : "Reasoning: Default"}
                      </option>
                      {reasoningLevels.map((lvl) => (
                        <option key={lvl} value={lvl}>
                          {lvl}
                        </option>
                      ))}
                    </select>
                  ) : null}

                  {!compact && requestedVisual ? (
                    <span className="inline-flex items-center gap-1 rounded-lg bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-primary">
                      <BarChart3 className="h-3 w-3" aria-hidden="true" />
                      <span>{requestedVisual}</span>
                    </span>
                  ) : null}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {showCharCounter ? (
                    <span
                      data-testid="chat-char-count"
                      className={cn(
                        "font-mono text-[11px]",
                        tooLong ? "font-semibold text-danger" : "text-ink-muted",
                      )}
                    >
                      {charCount.toLocaleString("vi-VN")}/
                      {maxTextChars.toLocaleString("vi-VN")}
                    </span>
                  ) : null}

                  {isRunInFlight ? (
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={cancelling}
                      data-testid="chat-stop-btn"
                      aria-label={vi ? "Dừng tạo câu trả lời" : "Stop generating"}
                      onClick={onCancelRun}
                      className={cn(
                        "!rounded-full !border-danger/40 !text-xs !text-danger hover:!bg-danger-bg",
                        compact ? "!min-h-7 !px-2.5" : "!min-h-8 !px-3",
                      )}
                    >
                      {cancelling ? (
                        <Loader2
                          className="h-3.5 w-3.5 animate-spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <Square
                          className="h-3 w-3 fill-current"
                          aria-hidden="true"
                        />
                      )}
                      <span>{vi ? "Dừng" : "Stop"}</span>
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      disabled={!canSend}
                      data-testid="chat-send-btn"
                      aria-label={vi ? "Gửi tin nhắn" : "Send message"}
                      onClick={requestSend}
                      className={cn(
                        "!rounded-full !p-0",
                        compact ? "!min-h-7 !w-7" : "!min-h-8 !w-8",
                      )}
                    >
                      {submitting ? (
                        <Loader2
                          className="h-4 w-4 animate-spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <ArrowUp className="h-4 w-4" aria-hidden="true" />
                      )}
                    </Button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
      {/* Gated Paid Image Confirmation Dialog (only when !capabilities.is_simulated and attachments present) */}
      <Dialog
        open={paidImageConfirmOpen}
        title={
          vi
            ? "Xác nhận gửi ảnh tới mô hình AI"
            : "Confirm sending images to AI"
        }
        onClose={() => setPaidImageConfirmOpen(false)}
      >
        <div
          data-testid="chat-paid-image-confirm-dialog"
          className="space-y-4 pt-1 text-xs"
        >
          <div className="space-y-2 rounded-xl border border-warning/35 bg-warning-bg/70 p-3.5 text-ink">
            <p className="font-semibold">
              {vi
                ? `Bạn sắp gửi ${readyAttachments.length} ảnh tới nhà cung cấp AI cho lượt hỏi này.`
                : `You are about to send ${readyAttachments.length} image(s) to the AI provider for this turn.`}
            </p>
            <p className="leading-relaxed text-ink-secondary">
              {vi
                ? `Trần dự toán tối đa cho lượt gửi kèm ảnh: ${imageTurnTokenCap.toLocaleString("vi-VN")} token.`
                : `Per-turn estimated token cap for image turns: ${imageTurnTokenCap.toLocaleString("en-US")} tokens.`}
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              data-testid="chat-paid-image-cancel-btn"
              onClick={() => setPaidImageConfirmOpen(false)}
            >
              {vi ? "Hủy" : "Cancel"}
            </Button>
            <Button
              type="button"
              data-testid="chat-paid-image-confirm-btn"
              onClick={() => {
                setPaidImageConfirmOpen(false);
                onSend({ confirmImages: true });
              }}
            >
              {vi ? "Xác nhận gửi" : "Confirm & send"}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
