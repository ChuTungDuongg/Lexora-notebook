"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  BookmarkPlus,
  Check,
  CheckCircle2,
  Copy,
  Flag,
  Loader2,
  Pencil,
  Quote,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";
import { Badge, Button } from "@/components/ui";
import {
  countCodePoints,
  isMessageProposalEligible,
  isTerminalRunStatus,
  utf16OffsetToCodePointOffset,
  type ChatCapabilitiesResponse,
  type ChatConversation,
  type ChatMessage,
  type ChatMessageProposal,
  type ChatRun,
} from "@/lib/chat-api";
import {
  getVisibleActivitySteps,
  type ChatRunActivity,
} from "@/lib/chat-activity";
import {
  isLocalOutgoingMessage,
  type ChatDraftQuote,
  type ChatErrorBanner,
  type ChatPendingDecisionRetry,
  type ChatPracticeItemState,
} from "@/lib/chat-store";
import { useLocale } from "@/lib/i18n";
import { cn, formatTimestamp } from "@/lib/utils";
import { ChatAttachmentImage } from "./ChatAttachmentImage";
import { ChatBlockRenderer } from "./ChatBlockRenderer";
import { parseFlashcardBlock } from "./ChatFlashcard";
import { ChatMarkdown } from "./ChatMarkdown";
import { ChatProposalCard } from "./ChatProposalCard";
import { parseQuickCheckBlock } from "./ChatQuickCheck";
import {
  ChatCompletedActivitySummary,
  ChatLiveActivityCard,
} from "./ChatRunActivity";

function formatRunReason(reason: string, vi: boolean): string {
  if (reason === "OUTPUT_TRUNCATED") {
    return vi
      ? "Câu trả lời vượt quá giới hạn độ dài nên bị cắt ngắn. Hãy chia nhỏ câu hỏi hoặc yêu cầu tóm tắt ngắn gọn hơn."
      : "The response exceeded the output length limit and was truncated. Try breaking your request into smaller parts or asking for a shorter reply.";
  }
  return reason;
}

interface SelectionPopupState {
  messageId: string;
  revision: number;
  blockId: string;
  text: string;
  start?: number;
  end?: number;
}

export function ChatMessageList({
  capabilities,
  conversation,
  messages,
  messagesLoading,
  hasOlderMessages,
  loadingOlderMessages,
  onLoadOlder,
  activeRun,
  runActivity,
  runActivityByRunId,
  practiceStateByKey,
  onPracticeItemStateChange,
  onResetPracticeItems,
  submitting,
  decidingActionId,
  pendingDecisionRetry,
  hasPendingRetry = false,
  error,
  resolvingCitationKey,
  activeCitationId,
  onOpenCitation,
  onAddQuote,
  onRegenerate,
  onEditBranch,
  onSaveEvidence,
  onOpenFeedback,
  onReviseQuery,
  onDecideApproval,
  onTriggerProposal,
  onRefreshRun,
  onQuickPrompt,
  compact = false,
  quickPrompts,
}: {
  capabilities: ChatCapabilitiesResponse;
  conversation?: ChatConversation | null;
  messages: ChatMessage[];
  messagesLoading: boolean;
  hasOlderMessages: boolean;
  loadingOlderMessages: boolean;
  onLoadOlder: () => void;
  activeRun: ChatRun | null;
  runsById?: Record<string, ChatRun>;
  runActivity?: ChatRunActivity | null;
  runActivityByRunId?: Record<string, ChatRunActivity>;
  practiceStateByKey?: Record<string, ChatPracticeItemState>;
  onPracticeItemStateChange?: (
    key: string,
    patch: Partial<ChatPracticeItemState>,
  ) => void;
  onResetPracticeItems?: (keys: string[]) => void;
  submitting: boolean;
  decidingActionId: string | null;
  pendingDecisionRetry: ChatPendingDecisionRetry | null;
  hasPendingRetry?: boolean;
  error: ChatErrorBanner | null;
  resolvingCitationKey: string | null;
  activeCitationId: string | null;
  onOpenCitation: (messageId: string, citationId: string) => void;
  onAddQuote: (quote: Omit<ChatDraftQuote, "id">) => void;
  onRegenerate: (assistantMessage: ChatMessage) => void;
  onEditBranch: (userMessage: ChatMessage, nextText: string) => void;
  onSaveEvidence: (messageId: string, citationId: string) => void;
  onOpenFeedback: (excerpt?: string) => void;
  onReviseQuery: (runId: string, actionId: string, revision: number, query: string) => void;
  onDecideApproval: (
    runId: string,
    actionId: string,
    revision: number,
    decision: "approve" | "reject",
  ) => void;
  onTriggerProposal?: (
    message: ChatMessage,
    proposal: ChatMessageProposal,
  ) => void;
  onRefreshRun: () => void;
  onQuickPrompt: (prompt: string) => void;
  compact?: boolean;
  quickPrompts: Array<{ label: string; prompt: string }>;
}) {
  const { locale } = useLocale();
  const vi = locale === "vi";

  const scrollRef = useRef<HTMLDivElement>(null);
  const pinnedToBottomRef = useRef(true);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [selectionPopup, setSelectionPopup] =
    useState<SelectionPopupState | null>(null);
  const [queryEdit, setQueryEdit] = useState<{ key: string; text: string } | null>(null);
  const approval = activeRun?.approval;
  const queryKey = `${approval?.action_id}:${approval?.revision}`;
  const savedQuery = approval?.query ?? approval?.research_query;
  const queryDraft = queryEdit?.key === queryKey ? queryEdit.text : savedQuery ?? "";
  const queryChanged = savedQuery != null && queryDraft !== savedQuery;
  const [nowSeconds, setNowSeconds] = useState(() =>
    Math.floor(Date.now() / 1000),
  );

  const latestMessage =
    messages.length > 0 ? messages[messages.length - 1] : null;
  const latestProposalExpiresAt =
    latestMessage?.role === "assistant" && latestMessage.proposal
      ? latestMessage.proposal.expires_at
      : null;

  useEffect(() => {
    if (latestProposalExpiresAt === null) return;
    const readNow = () => Math.floor(Date.now() / 1000);
    const immediateTimer = setTimeout(() => {
      setNowSeconds(readNow());
    }, 0);
    const remainingMs = (latestProposalExpiresAt - readNow()) * 1000 + 250;
    let expiryTimer: ReturnType<typeof setTimeout> | null = null;
    if (remainingMs > 0 && remainingMs < 2_147_483_000) {
      expiryTimer = setTimeout(() => {
        setNowSeconds(readNow());
      }, remainingMs);
    }
    return () => {
      clearTimeout(immediateTimer);
      if (expiryTimer) clearTimeout(expiryTimer);
    };
  }, [latestMessage?.id, latestMessage?.revision, latestProposalExpiresAt]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const isNearBottom = distanceFromBottom < 84;
    pinnedToBottomRef.current = isNearBottom;
    setShowScrollBottom(!isNearBottom && el.scrollHeight > el.clientHeight + 140);
  }, []);

  const scrollToBottom = useCallback((instant = false) => {
    const el = scrollRef.current;
    if (!el) return;
    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: instant || reducedMotion ? "auto" : "smooth",
    });
    pinnedToBottomRef.current = true;
    setShowScrollBottom(false);
  }, []);

  // Only auto-scroll on new messages if the user was ALREADY at the bottom (never scroll on activity events!).
  useEffect(() => {
    if (pinnedToBottomRef.current) {
      scrollToBottom(true);
    }
  }, [messages.length, scrollToBottom]);

  const handleCopyMessage = async (msg: ChatMessage) => {
    const text =
      msg.text ||
      msg.blocks.map((b) => b.text || b.fallback || "").join("\n\n");
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopiedId(msg.id);
        setTimeout(() => setCopiedId((cur) => (cur === msg.id ? null : cur)), 1800);
      }
    } catch {
      // Clipboard permission denied: no-op gracefully
    }
  };

  // Detect highlighted text inside an assistant message block for "Hỏi về đoạn này".
  const handleMouseUpOnMessage = (msg: ChatMessage) => {
    if (msg.role !== "assistant") return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) {
      setSelectionPopup(null);
      return;
    }
    const selectedText = sel.toString().trim();
    if (!selectedText || selectedText.length < 2) {
      setSelectionPopup(null);
      return;
    }
    const anchorEl =
      sel.anchorNode instanceof Element
        ? sel.anchorNode
        : sel.anchorNode?.parentElement;
    const blockEl = anchorEl?.closest<HTMLElement>("[data-block-id]");
    const blockId = blockEl?.dataset.blockId || msg.blocks[0]?.block_id || "b1";
    const blockObj = msg.blocks.find((b) => b.block_id === blockId);
    const fullText = (blockObj?.text ?? blockObj?.fallback ?? msg.text).normalize(
      "NFC",
    );
    const normSel = selectedText.normalize("NFC");

    // Try to locate exact start/end code-point offset (preserving occurrence position if duplicated!).
    let startCp: number | undefined;
    let endCp: number | undefined;
    if (blockEl && sel.rangeCount > 0) {
      try {
        const range = sel.getRangeAt(0);
        const preRange = document.createRange();
        preRange.selectNodeContents(blockEl);
        preRange.setEnd(range.startContainer, range.startOffset);
        const approxUtf16 = preRange.toString().normalize("NFC").length;
        // Search near approxUtf16 first for exact match on duplicate sentences
        const searchFrom = Math.max(0, approxUtf16 - 16);
        let idx = fullText.indexOf(normSel, searchFrom);
        if (idx === -1) idx = fullText.indexOf(normSel);
        if (idx >= 0) {
          startCp = utf16OffsetToCodePointOffset(fullText, idx);
          endCp = utf16OffsetToCodePointOffset(fullText, idx + normSel.length);
        }
      } catch {
        const idx = fullText.indexOf(normSel);
        if (idx >= 0) {
          startCp = utf16OffsetToCodePointOffset(fullText, idx);
          endCp = utf16OffsetToCodePointOffset(fullText, idx + normSel.length);
        }
      }
    }

    setSelectionPopup({
      messageId: msg.id,
      revision: msg.revision || 1,
      blockId,
      text: selectedText,
      start: startCp,
      end: endCp,
    });
  };

  const commitSelectionQuote = () => {
    if (!selectionPopup) return;
    onAddQuote({
      sourceKind: "ai_quote",
      originalExcerpt: selectionPopup.text,
      note: "",
      annotation: {
        kind: "message_block",
        message_id: selectionPopup.messageId,
        revision: selectionPopup.revision,
        block_id: selectionPopup.blockId,
        ...(selectionPopup.start !== undefined
          ? { start: selectionPopup.start }
          : {}),
        ...(selectionPopup.end !== undefined ? { end: selectionPopup.end } : {}),
      },
    });
    setSelectionPopup(null);
    window.getSelection()?.removeAllRanges();
  };

  const isRunActive = Boolean(
    activeRun &&
      !isTerminalRunStatus(activeRun.status) &&
      activeRun.status !== "awaiting_approval",
  );

  const renderResearchCallsCard = (run: ChatRun) => {
    const calls = run.usage?.calls;
    if (!Array.isArray(calls) || calls.length === 0) return null;
    const isMultiStep = calls.length > 1;
    const hasPartialFailure =
      run.status === "failed" ||
      run.status === "insufficient_evidence" ||
      calls.some(
        (c) =>
          c.billing_status === "released" ||
          c.billing_status === "unknown" ||
          c.billing_status === "failed" ||
          c.billing_status === "cancelled",
      );
    return (
      <div
        data-testid="chat-research-usage-panel"
        className={cn(
          "space-y-1.5 rounded-xl border p-2.5 text-[11px]",
          hasPartialFailure
            ? "border-warning/40 bg-warning-bg/60"
            : "border-border bg-canvas/55",
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          {isMultiStep ? (
            <span className="font-semibold text-ink">
              {vi
                ? `Nghiên cứu nhiều bước · ${calls.length} lượt gọi`
                : `Multi-step research · ${calls.length} calls`}
            </span>
          ) : (
            <span className="font-medium text-ink-secondary">
              {vi ? "1 lượt gọi" : "1 call"}
            </span>
          )}
          <div className="flex flex-wrap items-center gap-1">
            {run.is_simulated ? (
              <Badge tone="warning">{vi ? "Mô phỏng" : "Simulated"}</Badge>
            ) : null}
            {hasPartialFailure ? (
              <Badge tone="warning">
                {vi ? "Hoàn tất một phần / có bước lỗi" : "Partial / step issue"}
              </Badge>
            ) : null}
            {typeof run.usage?.provider_tokens === "number" ? (
              <span className="font-mono text-[10.5px] text-ink-muted">
                {run.usage.provider_tokens.toLocaleString(
                  vi ? "vi-VN" : "en-US",
                )}{" "}
                tok
              </span>
            ) : null}
          </div>
        </div>
        <ul className="list-none space-y-1">
          {calls.map((call, cIdx) => {
            const isStepIssue =
              call.billing_status === "released" ||
              call.billing_status === "unknown" ||
              call.billing_status === "failed" ||
              call.billing_status === "cancelled";
            const cleanStep = call.step.replace(/^\d+\.\s*/, "");
            return (
              <li
                key={`${run.run_id}-call-${cIdx}`}
                data-testid="chat-research-call-item"
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-surface px-2 py-1"
              >
                <span className="min-w-0 truncate font-medium text-ink">
                  {isMultiStep ? `${cIdx + 1}. ${cleanStep}` : cleanStep}
                </span>
                <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10px]">
                  <span
                    className={cn(
                      "rounded px-1.5 py-0.5",
                      isStepIssue
                        ? "bg-warning-bg text-warning"
                        : "bg-canvas text-ink-secondary",
                    )}
                  >
                    {call.billing_status}
                  </span>
                  <span className="text-ink-muted">
                    {typeof call.provider_tokens === "number"
                      ? `${call.provider_tokens.toLocaleString(vi ? "vi-VN" : "en-US")} tok`
                      : "—"}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    );
  };

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        data-testid="chat-message-scroll"
        className={cn(
          "h-full overflow-y-auto",
          compact ? "px-3 py-3" : "px-4 py-6 sm:px-6",
        )}
      >
        <div
          className={cn(
            "mx-auto flex min-h-full w-full flex-col",
            !compact && "max-w-[780px]",
          )}
        >
          {/* Load older messages pagination */}
          {hasOlderMessages ? (
            <div className="mb-4 flex justify-center">
              <Button
                type="button"
                variant="secondary"
                disabled={loadingOlderMessages}
                onClick={onLoadOlder}
                className="!min-h-8 !rounded-full !px-3.5 !text-xs"
              >
                {loadingOlderMessages ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : null}
                <span>
                  {vi ? "Tải tin nhắn cũ hơn" : "Load older messages"}
                </span>
              </Button>
            </div>
          ) : null}

          {/* Floating "Hỏi về đoạn này" bar when user highlights assistant text */}
          {selectionPopup ? (
            <div
              role="region"
              aria-label={vi ? "Hỏi về đoạn đã bôi đen" : "Ask about selection"}
              data-testid="chat-ask-selection-bar"
              className="sticky top-2 z-20 mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/40 bg-surface px-3 py-2 text-xs shadow-sm"
            >
              <span className="min-w-0 flex-1 truncate text-ink-secondary">
                “{selectionPopup.text}”
              </span>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  type="button"
                  data-testid="chat-ask-selection-btn"
                  onClick={commitSelectionQuote}
                  className="!min-h-7 !rounded-lg !px-2.5 !text-[11px]"
                >
                  <Quote className="h-3 w-3" aria-hidden="true" />
                  <span>{vi ? "Hỏi về đoạn này" : "Ask about this"}</span>
                </Button>
                <button
                  type="button"
                  onClick={() => setSelectionPopup(null)}
                  className="rounded-lg px-2 py-1 text-[11px] text-ink-muted hover:bg-canvas hover:text-ink"
                >
                  {vi ? "Đóng" : "Dismiss"}
                </button>
              </div>
            </div>
          ) : null}

          {/* Loading Conversation Skeleton */}
          {messagesLoading && messages.length === 0 ? (
            <div className="my-auto flex items-center justify-center gap-2 py-12 text-xs text-ink-muted">
              <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
              <span>{vi ? "Đang tải hội thoại…" : "Loading conversation…"}</span>
            </div>
          ) : messages.length === 0 && !isRunActive && !submitting ? (
            /* Clean, Calm Empty State */
            <div
              data-testid="chat-empty-state"
              className={cn(
                "my-auto flex flex-col items-center justify-center text-center",
                compact ? "gap-3 py-4" : "gap-5 py-8",
              )}
            >
              <div className={compact ? "space-y-1.5" : "space-y-2"}>
                <div
                  className={cn(
                    "mx-auto inline-flex items-center justify-center rounded-2xl bg-primary-soft text-primary",
                    compact ? "h-9 w-9" : "h-11 w-11",
                  )}
                >
                  <Sparkles
                    className={compact ? "h-4 w-4" : "h-5 w-5"}
                    aria-hidden="true"
                  />
                </div>
                <h2
                  className={cn(
                    "font-semibold tracking-tight text-ink",
                    compact ? "text-sm" : "text-lg sm:text-xl",
                  )}
                >
                  {vi
                    ? "Bạn muốn tìm hiểu điều gì hôm nay?"
                    : "What would you like to explore today?"}
                </h2>
                <p
                  className={cn(
                    "mx-auto max-w-md leading-relaxed text-ink-muted",
                    compact ? "text-[11.5px]" : "text-xs sm:text-sm",
                  )}
                >
                  {vi
                    ? "Đặt câu hỏi trực tiếp hoặc chọn nguồn PDF bên dưới để nhận câu trả lời kèm dẫn chứng xác minh."
                    : "Ask directly or select PDF sources below for answers grounded in verified citations."}
                </p>
              </div>

              <div
                className={cn(
                  "grid w-full gap-1.5",
                  compact ? "grid-cols-1" : "max-w-xl gap-2 sm:grid-cols-2",
                )}
              >
                {quickPrompts.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    data-testid="chat-quick-prompt"
                    onClick={() => onQuickPrompt(item.prompt)}
                    className={cn(
                      "rounded-xl border border-border bg-surface text-left text-xs font-medium text-ink transition-colors hover:border-primary/45 hover:bg-primary-soft/35 focus-visible:outline-2 focus-visible:outline-primary",
                      compact ? "px-3 py-2" : "px-3.5 py-2.5",
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            /* Message Thread */
            <div className="space-y-6 pb-4" aria-live="polite">
              {messages.map((msg) => {
                const isUser = msg.role === "user";
                const isLocalOutgoing = isUser && isLocalOutgoingMessage(msg);
                const isEditing = !isLocalOutgoing && editingMsgId === msg.id;

                if (isUser) {
                  return (
                    <article
                      key={msg.id}
                      data-testid="chat-message-user"
                      data-message-id={msg.id}
                      data-local-outgoing={isLocalOutgoing ? "true" : undefined}
                      data-run-id={msg.run_id ?? undefined}
                      className="group flex flex-col items-end gap-1.5"
                    >
                      {msg.attachment_ids.length > 0 ? (
                        <div className="flex flex-wrap justify-end gap-2">
                          {msg.attachment_ids.map((attId) => (
                            <ChatAttachmentImage
                              key={attId}
                              attachmentId={attId}
                            />
                          ))}
                        </div>
                      ) : null}

                      {isEditing ? (
                        <div className="w-full max-w-[88%] space-y-2 rounded-2xl border border-primary bg-surface p-3 shadow-xs">
                          <textarea
                            rows={3}
                            value={editingText}
                            onChange={(e) => setEditingText(e.target.value)}
                            className="w-full resize-none rounded-lg border border-border bg-canvas p-2 text-sm text-ink outline-none focus:border-primary"
                          />
                          <div className="flex justify-end gap-2">
                            <Button
                              type="button"
                              variant="secondary"
                              onClick={() => setEditingMsgId(null)}
                              className="!min-h-7 !px-2.5 !text-xs"
                            >
                              {vi ? "Hủy" : "Cancel"}
                            </Button>
                            <Button
                              type="button"
                              disabled={!editingText.trim() || submitting}
                              onClick={() => {
                                onEditBranch(msg, editingText.trim());
                                setEditingMsgId(null);
                              }}
                              className="!min-h-7 !px-3 !text-xs"
                            >
                              {vi ? "Gửi thành nhánh mới" : "Send as branch"}
                            </Button>
                          </div>
                        </div>
                      ) : msg.text.trim() ? (
                        <div className="max-w-[85%] rounded-2xl rounded-br-md bg-primary-soft px-4 py-2.5 text-[14px] leading-relaxed text-ink">
                          <p className="whitespace-pre-wrap break-words">
                            {msg.text}
                          </p>
                        </div>
                      ) : null}

                      {!isEditing ? (
                        <div className="flex items-center gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                          {msg.text.trim() ? (
                            <button
                              type="button"
                              aria-label={vi ? "Sao chép tin nhắn" : "Copy message"}
                              onClick={() => void handleCopyMessage(msg)}
                              className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] text-ink-muted hover:bg-surface hover:text-ink"
                            >
                              {copiedId === msg.id ? (
                                <Check className="h-3 w-3 text-primary" aria-hidden="true" />
                              ) : (
                                <Copy className="h-3 w-3" aria-hidden="true" />
                              )}
                              <span>{vi ? "Chép" : "Copy"}</span>
                            </button>
                          ) : null}
                          {!isLocalOutgoing &&
                          capabilities.features.branching === true ? (
                            <button
                              type="button"
                              data-testid="chat-edit-branch-btn"
                              aria-label={
                                vi
                                  ? "Chỉnh sửa để tạo nhánh mới"
                                  : "Edit to create new branch"
                              }
                              onClick={() => {
                                setEditingMsgId(msg.id);
                                setEditingText(msg.text);
                              }}
                              className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] text-ink-muted hover:bg-surface hover:text-ink"
                            >
                              <Pencil className="h-3 w-3" aria-hidden="true" />
                              <span>{vi ? "Sửa nhánh" : "Edit branch"}</span>
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </article>
                  );
                }

                // Assistant Message
                const hasBlocks = Array.isArray(msg.blocks) && msg.blocks.length > 0;
                const firstCitation = msg.citations[0] ?? null;
                const candidateActivity =
                  msg.run_id && runActivityByRunId?.[msg.run_id]
                    ? runActivityByRunId[msg.run_id]
                    : null;
                const completedActivity =
                  candidateActivity &&
                  candidateActivity.runId === msg.run_id &&
                  (!conversation?.id ||
                    candidateActivity.conversationId === conversation.id)
                    ? candidateActivity
                    : null;

                const msgRev = msg.revision || 1;
                const practiceKeyFor = (blockId: string) =>
                  `${msg.id}:${msgRev}:${blockId}`;

                // Message-scoped active learning progress (only shown when >= 2 valid items)
                const quickCheckSummary = (() => {
                  if (!hasBlocks) return null;
                  const items = msg.blocks
                    .filter((b) => b.kind === "quick_check")
                    .map((b) => ({ block: b, parsed: parseQuickCheckBlock(b) }))
                    .filter((x) => x.parsed !== null);
                  if (items.length < 2) return null;
                  let attempted = 0;
                  let correct = 0;
                  const wrongKeys: string[] = [];
                  for (const { block, parsed } of items) {
                    const key = practiceKeyFor(block.block_id);
                    const st = practiceStateByKey?.[key];
                    const choice = st?.selectedChoice;
                    if (
                      typeof choice === "number" &&
                      choice >= 0 &&
                      choice < parsed!.answers.length
                    ) {
                      attempted += 1;
                      if (choice === parsed!.correct) correct += 1;
                      else wrongKeys.push(key);
                    }
                  }
                  return {
                    total: items.length,
                    attempted,
                    correct,
                    wrongKeys,
                  };
                })();

                const flashcardSummary = (() => {
                  if (!hasBlocks) return null;
                  const items = msg.blocks
                    .filter((b) => b.kind === "flashcard")
                    .map((b) => ({ block: b, parsed: parseFlashcardBlock(b) }))
                    .filter((x) => x.parsed !== null);
                  if (items.length < 2) return null;
                  let revealed = 0;
                  let known = 0;
                  const againKeys: string[] = [];
                  for (const { block } of items) {
                    const key = practiceKeyFor(block.block_id);
                    const st = practiceStateByKey?.[key];
                    if (st?.revealed) revealed += 1;
                    if (st?.selfGrade === "known") known += 1;
                    else if (st?.selfGrade === "again") againKeys.push(key);
                  }
                  return {
                    total: items.length,
                    revealed,
                    known,
                    againKeys,
                  };
                })();

                const showCompletedActivity = Boolean(
                  completedActivity &&
                    isTerminalRunStatus(completedActivity.status) &&
                    getVisibleActivitySteps(completedActivity).length > 0,
                );
                const formattedTimestamp = formatTimestamp(
                  msg.created_at,
                  locale,
                );

                return (
                  <article
                    key={msg.id}
                    data-testid="chat-message-assistant"
                    data-message-id={msg.id}
                    className="group flex w-full flex-col gap-1.5"
                  >
                    {showCompletedActivity && completedActivity ? (
                      <ChatCompletedActivitySummary
                        activity={completedActivity}
                        vi={vi}
                      />
                    ) : (
                      <div className="mb-1 flex justify-start">
                        <span
                          data-testid="chat-message-time"
                          title={formattedTimestamp}
                          className="font-mono text-[10px] leading-none text-ink-muted/75"
                        >
                          {formattedTimestamp}
                        </span>
                      </div>
                    )}

                    <div
                      onMouseUp={() => handleMouseUpOnMessage(msg)}
                      className={cn(
                        "w-full space-y-2.5 rounded-2xl rounded-bl-md border border-border/75 bg-surface shadow-2xs",
                        compact ? "px-3.5 py-3" : "px-4 py-3.5 sm:px-5 sm:py-4",
                      )}
                    >

                    {quickCheckSummary ? (
                      <div
                        data-testid="practice-progress-bar"
                        data-practice-kind="quick_check"
                        data-attempted={quickCheckSummary.attempted}
                        data-correct={quickCheckSummary.correct}
                        data-total={quickCheckSummary.total}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-canvas/70 px-3 py-2 text-xs"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                          <span className="font-semibold text-ink">
                            {vi
                              ? `Tiến độ: ${quickCheckSummary.attempted}/${quickCheckSummary.total} đã thử · ${quickCheckSummary.correct}/${quickCheckSummary.total} đúng`
                              : `Progress: ${quickCheckSummary.attempted}/${quickCheckSummary.total} attempted · ${quickCheckSummary.correct}/${quickCheckSummary.total} correct`}
                          </span>
                          <div
                            aria-hidden="true"
                            className="hidden h-1.5 w-20 overflow-hidden rounded-full bg-border sm:block"
                          >
                            <div
                              className="h-full rounded-full bg-primary transition-all"
                              style={{
                                width: `${Math.round((quickCheckSummary.correct / quickCheckSummary.total) * 100)}%`,
                              }}
                            />
                          </div>
                        </div>
                        {quickCheckSummary.wrongKeys.length > 0 && onResetPracticeItems ? (
                          <button
                            type="button"
                            data-testid="practice-retry-wrong-btn"
                            onClick={() =>
                              onResetPracticeItems(quickCheckSummary.wrongKeys)
                            }
                            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-warning/45 bg-warning-bg px-2.5 py-1 text-[11px] font-semibold text-warning transition-colors hover:border-warning"
                          >
                            <RotateCcw className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span>
                              {vi
                                ? `Thử lại câu sai (${quickCheckSummary.wrongKeys.length})`
                                : `Retry wrong (${quickCheckSummary.wrongKeys.length})`}
                            </span>
                          </button>
                        ) : null}
                      </div>
                    ) : null}

                    {flashcardSummary ? (
                      <div
                        data-testid="practice-progress-bar"
                        data-practice-kind="flashcard"
                        data-revealed={flashcardSummary.revealed}
                        data-known={flashcardSummary.known}
                        data-total={flashcardSummary.total}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-canvas/70 px-3 py-2 text-xs"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                          <span className="font-semibold text-ink">
                            {vi
                              ? `Thẻ ghi nhớ: ${flashcardSummary.revealed}/${flashcardSummary.total} đã lật · ${flashcardSummary.known}/${flashcardSummary.total} đã nhớ`
                              : `Flashcards: ${flashcardSummary.revealed}/${flashcardSummary.total} revealed · ${flashcardSummary.known}/${flashcardSummary.total} known`}
                          </span>
                          <div
                            aria-hidden="true"
                            className="hidden h-1.5 w-20 overflow-hidden rounded-full bg-border sm:block"
                          >
                            <div
                              className="h-full rounded-full bg-primary transition-all"
                              style={{
                                width: `${Math.round((flashcardSummary.known / flashcardSummary.total) * 100)}%`,
                              }}
                            />
                          </div>
                        </div>
                        {flashcardSummary.againKeys.length > 0 && onResetPracticeItems ? (
                          <button
                            type="button"
                            data-testid="practice-retry-wrong-btn"
                            onClick={() =>
                              onResetPracticeItems(flashcardSummary.againKeys)
                            }
                            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-warning/45 bg-warning-bg px-2.5 py-1 text-[11px] font-semibold text-warning transition-colors hover:border-warning"
                          >
                            <RotateCcw className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span>
                              {vi
                                ? `Ôn lại thẻ chưa nhớ (${flashcardSummary.againKeys.length})`
                                : `Review missed (${flashcardSummary.againKeys.length})`}
                            </span>
                          </button>
                        ) : null}
                      </div>
                    ) : null}

                    <div className="space-y-3">
                      {hasBlocks ? (
                        msg.blocks.map((block) => {
                          const pKey = practiceKeyFor(block.block_id);
                          return (
                          <ChatBlockRenderer
                            key={block.block_id}
                            messageId={msg.id}
                            messageRevision={msgRev}
                            block={block}
                            citations={msg.citations}
                            resolvingCitationKey={resolvingCitationKey}
                            activeCitationId={activeCitationId}
                            onOpenCitation={(cid) => onOpenCitation(msg.id, cid)}
                            compact={compact}
                            practiceItemState={
                              block.kind === "quick_check" ||
                              block.kind === "flashcard"
                                ? (practiceStateByKey?.[pKey] ?? null)
                                : undefined
                            }
                            onPracticeItemStateChange={
                              (block.kind === "quick_check" ||
                                block.kind === "flashcard") &&
                              onPracticeItemStateChange
                                ? (patch) => onPracticeItemStateChange(pKey, patch)
                                : undefined
                            }
                            onAskAboutVisual={(
                              blockId,
                              messageRev,
                              annotationValue,
                              displayLabel,
                              displayExcerpt,
                            ) => {
                              onAddQuote({
                                sourceKind: "visual_element",
                                label: displayLabel,
                                originalExcerpt: displayExcerpt,
                                note: "",
                                annotation: {
                                  kind: "message_block",
                                  message_id: msg.id,
                                  revision: messageRev,
                                  block_id: blockId,
                                  value: annotationValue,
                                },
                              });
                            }}
                          />
                          );
                        })
                      ) : (
                        <ChatMarkdown
                          content={msg.text}
                          messageId={msg.id}
                          citations={msg.citations}
                          resolvingCitationKey={resolvingCitationKey}
                          activeCitationId={activeCitationId}
                          onOpenCitation={(cid) => onOpenCitation(msg.id, cid)}
                        />
                      )}
                    </div>

                    {/* Assistant Tool Proposal Preview (explicit click only; never auto-executes) */}
                    {onTriggerProposal &&
                    msg.proposal &&
                    isMessageProposalEligible({
                      message: msg,
                      messages,
                      conversation: conversation ?? null,
                      capabilities,
                      activeRun,
                      submitting,
                      hasPendingRetry: Boolean(
                        hasPendingRetry || pendingDecisionRetry,
                      ),
                      nowSeconds,
                    }) ? (
                      <ChatProposalCard
                        proposal={msg.proposal}
                        busy={submitting}
                        onTrigger={() => onTriggerProposal(msg, msg.proposal!)}
                      />
                    ) : null}
                    </div>

                    {/* Compact Action Bar (immediately below, outside the card) */}
                    <div className="flex flex-wrap items-center gap-1 px-1 text-[11px] text-ink-muted">
                      {capabilities.features.evidence && firstCitation ? (
                        <button
                          type="button"
                          data-testid="chat-save-evidence-btn"
                          aria-label={vi ? "Lưu nguồn" : "Save evidence"}
                          onClick={() =>
                            onSaveEvidence(msg.id, firstCitation.id)
                          }
                          className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 transition-colors hover:bg-surface hover:text-ink"
                        >
                          <BookmarkPlus className="h-3 w-3" aria-hidden="true" />
                          <span>{vi ? "Lưu nguồn" : "Save evidence"}</span>
                        </button>
                      ) : null}

                      <button
                        type="button"
                        aria-label={
                          copiedId === msg.id
                            ? vi
                              ? "Đã chép"
                              : "Copied"
                            : vi
                              ? "Sao chép"
                              : "Copy"
                        }
                        onClick={() => void handleCopyMessage(msg)}
                        className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 transition-colors hover:bg-surface hover:text-ink"
                      >
                        {copiedId === msg.id ? (
                          <>
                            <Check className="h-3 w-3 text-primary" aria-hidden="true" />
                            <span>{vi ? "Đã chép" : "Copied"}</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" aria-hidden="true" />
                            <span>{vi ? "Sao chép" : "Copy"}</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        data-testid="chat-quote-msg-btn"
                        aria-label={vi ? "Hỏi tiếp" : "Follow up"}
                        onClick={() => {
                          const firstTextBlock =
                            msg.blocks.find((b) => b.kind === "text") ??
                            msg.blocks[0];
                          const fullBlockText = (
                            firstTextBlock?.text ||
                            firstTextBlock?.fallback ||
                            msg.text
                          ).normalize("NFC");
                          const excerpt = Array.from(fullBlockText)
                            .slice(0, 220)
                            .join("");
                          const endCp = countCodePoints(excerpt);
                          onAddQuote({
                            sourceKind: "ai_quote",
                            originalExcerpt: excerpt,
                            note: "",
                            annotation: {
                              kind: "message_block",
                              message_id: msg.id,
                              revision: msg.revision || 1,
                              block_id: firstTextBlock?.block_id || "b1",
                              start: 0,
                              end: endCp,
                            },
                          });
                        }}
                        className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 transition-colors hover:bg-surface hover:text-ink"
                      >
                        <Quote className="h-3 w-3" aria-hidden="true" />
                        <span>{vi ? "Hỏi tiếp" : "Follow up"}</span>
                      </button>

                      {capabilities.features.regenerate === true ? (
                        <button
                          type="button"
                          disabled={submitting || isRunActive}
                          data-testid="chat-regenerate-btn"
                          aria-label={vi ? "Tạo lại" : "Regenerate"}
                          onClick={() => onRegenerate(msg)}
                          className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 transition-colors hover:bg-surface hover:text-ink disabled:opacity-50"
                        >
                          <RotateCcw className="h-3 w-3" aria-hidden="true" />
                          <span>{vi ? "Tạo lại" : "Regenerate"}</span>
                        </button>
                      ) : null}

                      {capabilities.features.feedback ? (
                        <button
                          type="button"
                          data-testid="chat-feedback-btn"
                          aria-label={vi ? "Góp ý" : "Feedback"}
                          onClick={() => onOpenFeedback(msg.text.slice(0, 220))}
                          className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 transition-colors hover:bg-surface hover:text-ink"
                        >
                          <Flag className="h-3 w-3" aria-hidden="true" />
                          <span>{vi ? "Góp ý" : "Feedback"}</span>
                        </button>
                      ) : null}
                    </div>
                  </article>
                );
              })}

              {/* Active Live SSE Activity (only renders once at least one allowlisted server event arrives) */}
              {isRunActive &&
              !submitting &&
              activeRun &&
              (!conversation?.id ||
                activeRun.conversation_id === conversation.id) &&
              runActivity?.runId === activeRun.run_id &&
              runActivity.conversationId === activeRun.conversation_id &&
              getVisibleActivitySteps(runActivity).length > 0 ? (
                <ChatLiveActivityCard
                  key={activeRun.run_id}
                  activity={runActivity}
                  status={activeRun.status}
                  isSimulated={activeRun.is_simulated}
                  vi={vi}
                  compact={compact}
                />
              ) : null}

              {/* Approval Card (awaiting_approval) */}
              {activeRun?.status === "awaiting_approval" && activeRun.approval ? (
                <div
                  role="region"
                  aria-label={vi ? "Hộp xác nhận thao tác" : "Action approval"}
                  data-testid="chat-approval-card"
                  className="space-y-3 rounded-2xl border border-primary/40 bg-surface p-4 text-xs shadow-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-primary">
                      <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                      <span>
                        {activeRun.approval.title ||
                          (vi
                            ? "Chờ bạn xác nhận thao tác"
                            : "Action requires your confirmation")}
                      </span>
                    </span>
                    {activeRun.approval.category ? (
                      <Badge tone="muted">{activeRun.approval.category}</Badge>
                    ) : null}
                  </div>

                  {(activeRun.approval.query ?? activeRun.approval.research_query) !== undefined ? (
                    <label className="block space-y-1">
                      <span className="font-medium text-ink-secondary">
                        {vi
                          ? "Từ khóa sẽ gửi ra nguồn ngoài (bạn có thể kiểm tra trước khi duyệt):"
                          : "External query to send (review before approving):"}
                      </span>
                      <input
                        type="text"
                        data-testid="chat-approval-query"
                        value={queryDraft}
                        disabled={Boolean(decidingActionId)}
                        maxLength={120}
                        onChange={(e) => setQueryEdit({ key: queryKey, text: e.target.value })}
                        className="h-9 w-full rounded-xl border border-border bg-canvas px-3 text-xs text-ink outline-none focus:border-primary"
                      />
                    </label>
                  ) : null}

                  {activeRun.approval.text ? (
                    <p className="whitespace-pre-wrap break-words rounded-xl border border-border bg-canvas/60 p-3 leading-relaxed text-ink">
                      {activeRun.approval.text}
                    </p>
                  ) : null}

                  {activeRun.approval.expires_at ? (
                    <p className="font-mono text-[10.5px] text-ink-muted">
                      {vi ? "Hết hạn xác nhận:" : "Expires:"}{" "}
                      {formatTimestamp(activeRun.approval.expires_at, locale)}
                    </p>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      disabled={Boolean(decidingActionId) || (queryChanged && !queryDraft.trim())}
                      data-testid={queryChanged ? "chat-save-query-btn" : "chat-approve-btn"}
                      onClick={() => {
                        const { action_id, revision } = activeRun.approval!;
                        if (queryChanged) {
                          onReviseQuery(activeRun.run_id, action_id, revision, queryDraft);
                          return;
                        }
                        onDecideApproval(activeRun.run_id, action_id, revision, "approve");
                      }}
                      className="!min-h-8 !rounded-xl !px-3.5 !text-xs"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {queryChanged
                          ? vi ? "Lưu để duyệt lại" : "Save for review"
                          : vi ? "Xác nhận thực hiện" : "Approve"}
                      </span>
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={Boolean(decidingActionId)}
                      data-testid="chat-reject-btn"
                      onClick={() =>
                        onDecideApproval(
                          activeRun.run_id,
                          activeRun.approval!.action_id,
                          activeRun.approval!.revision,
                          "reject",
                        )
                      }
                      className="!min-h-8 !rounded-xl !px-3.5 !text-xs"
                    >
                      <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{vi ? "Từ chối" : "Reject"}</span>
                    </Button>
                    {pendingDecisionRetry ? (
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={onRefreshRun}
                        className="!min-h-8 !rounded-xl !px-3 !text-xs"
                      >
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {vi ? "Đọc lại lượt chạy cũ" : "Reload existing run"}
                        </span>
                      </Button>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {/* Billing UNKNOWN Reconciliation Banner */}
              {activeRun?.billing_status === "unknown" ? (
                <div
                  role="status"
                  data-testid="chat-unknown-reconcile"
                  className="space-y-2 rounded-xl border border-warning/40 bg-warning-bg p-3 text-xs text-warning"
                >
                  <p className="font-semibold">
                    {vi
                      ? "Đang đối soát kết quả lượt chạy"
                      : "Reconciling run status"}
                  </p>
                  <p className="text-ink">
                    {vi
                      ? "Hệ thống không tự gửi lại yêu cầu mới. Bấm làm mới để kiểm tra kết quả từ máy chủ."
                      : "No duplicate request will be sent. Click refresh to check server status."}
                  </p>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={onRefreshRun}
                    className="!min-h-7 !px-2.5 !text-[11px]"
                  >
                    <RefreshCw className="h-3 w-3" aria-hidden="true" />
                    <span>{vi ? "Làm mới trạng thái" : "Refresh status"}</span>
                  </Button>
                </div>
              ) : null}

              {/* Terminal Run Notice (insufficient_evidence / failed / cancelled) */}
              {activeRun?.status === "insufficient_evidence" && activeRun.reason ? (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-xl border border-warning/35 bg-warning-bg p-3 text-xs text-warning"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <p className="text-ink">{formatRunReason(activeRun.reason, vi)}</p>
                </div>
              ) : null}

              {activeRun?.status === "failed" && activeRun.reason ? (
                <div
                  role="alert"
                  className="space-y-2 rounded-xl border border-danger/35 bg-danger-bg p-3 text-xs text-danger"
                >
                  <div className="flex items-start gap-2">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <p className="text-ink">{formatRunReason(activeRun.reason, vi)}</p>
                  </div>
                  {!messages.some((m) => m.run_id === activeRun.run_id)
                    ? renderResearchCallsCard(activeRun)
                    : null}
                </div>
              ) : null}
            </div>
          )}

          {/* Structured Store Error Alert (always visible even when thread is empty, e.g. 403/404) */}
          {error ? (
            <div
              role="alert"
              data-testid="chat-error-alert"
              className="mt-3 flex items-start gap-2 rounded-xl border border-danger/35 bg-danger-bg p-3 text-xs text-danger"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div className="min-w-0 space-y-0.5">
                <p className="leading-relaxed text-ink">{error.message}</p>
                {error.code ? (
                  <p className="font-mono text-[10px] opacity-80">
                    {error.code}
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {/* Floating Scroll-to-Bottom Button (when user scrolled up) */}
      {showScrollBottom ? (
        <button
          type="button"
          data-testid="chat-scroll-bottom-btn"
          aria-label={vi ? "Cuộn xuống tin nhắn mới nhất" : "Scroll to bottom"}
          onClick={() => scrollToBottom(false)}
          className="absolute right-4 bottom-3 z-20 inline-flex h-9 w-9 items-center justify-center rounded-full border border-border bg-surface text-ink shadow-md transition-colors hover:border-primary hover:text-primary"
        >
          <ArrowDown className="h-4 w-4" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
