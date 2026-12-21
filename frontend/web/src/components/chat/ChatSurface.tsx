"use client";

import { useMemo, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  BookOpen,
  Clock,
  Maximize2,
  MessageSquarePlus,
  PanelLeftOpen,
  PanelRight,
  Sparkles,
} from "lucide-react";
import { Badge } from "@/components/ui";
import type {
  DocumentItem,
  NotebookItem,
  QaResolvedCitationHit,
  UserQuotaResponse,
} from "@/lib/api";
import type { ChatAnalysisPayload, ChatMessage } from "@/lib/chat-api";
import { isLocalOutgoingMessage } from "@/lib/chat-store";
import { useLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { ChatClarificationCard } from "./ChatClarificationCard";
import { ChatComposer } from "./ChatComposer";
import { ChatFeedbackDialog } from "./ChatFeedbackDialog";
import { ChatMessageList } from "./ChatMessageList";
import { useChatStore } from "./ChatProvider";
import type { ReaderScopeContext } from "./ChatScopePicker";

export function ChatSurface({
  mode,
  notebooks,
  documents,
  quota,
  readerContext,
  onExpandToFullTab,
  onReturnToReader,
  onOpenCitationHit,
  onOpenRightDrawer,
  rightDrawerOpen = false,
  sidebarCollapsed = false,
  onOpenSidebar,
  onConversationCreated,
  onOpenAccountQuota,
  panelControls,
}: {
  mode: "full" | "compact";
  notebooks: NotebookItem[];
  documents: DocumentItem[];
  quota?: UserQuotaResponse | null;
  readerContext?: ReaderScopeContext | null;
  onExpandToFullTab?: () => void;
  onReturnToReader?: () => void;
  onOpenCitationHit?: (
    messageId: string,
    citationId: string,
    hit: QaResolvedCitationHit,
  ) => void;
  onOpenRightDrawer?: (tab: "sources" | "evidence" | "memory") => void;
  rightDrawerOpen?: boolean;
  sidebarCollapsed?: boolean;
  onOpenSidebar?: () => void;
  onConversationCreated?: (conversationId: string) => void;
  onOpenAccountQuota?: () => void;
  panelControls?: ReactNode;
}) {
  const { locale } = useLocale();
  const vi = locale === "vi";
  const compact = mode === "compact";

  const { store, state } = useChatStore();
  const capabilities = state.capabilities;

  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackExcerpt, setFeedbackExcerpt] = useState<string | undefined>(
    undefined,
  );

  const quickPrompts = useMemo(() => {
    if (readerContext) {
      return [
        {
          label: vi ? "Tóm tắt nội dung chính" : "Summarize key points",
          prompt: vi
            ? "Tóm tắt các ý chính trong tài liệu này kèm trích dẫn."
            : "Summarize the main points of this document with citations.",
        },
        {
          label: vi ? "Trích xuất số liệu chính" : "Extract key figures",
          prompt: vi
            ? "Liệt kê các số liệu và bảng quan trọng trong tài liệu."
            : "List the key figures and tables in this document.",
        },
        {
          label: vi ? "So sánh các khái niệm" : "Compare concepts",
          prompt: vi
            ? "So sánh các khái niệm chính được nêu trong tài liệu."
            : "Compare the key concepts in this document.",
        },
        {
          label: vi ? "Kiểm tra điều chưa nêu" : "Check missing details",
          prompt: vi
            ? "Tài liệu có nêu chi phí hoặc giả định giới hạn nào không?"
            : "Does the document state any costs or limiting assumptions?",
        },
      ];
    }
    return [
      {
        label: vi ? "Tóm tắt các tài liệu đã chọn" : "Summarize selected documents",
        prompt: vi
          ? "Tóm tắt những điểm chính và đối chiếu nguồn giữa các tài liệu tôi chọn."
          : "Summarize key findings and compare sources across my selected documents.",
      },
      {
        label: vi ? "Tìm số liệu & bảng biểu" : "Find figures & tables",
        prompt: vi
          ? "Tìm các số liệu quan trọng và chỉ rõ trang nguồn tương ứng."
          : "Extract key metrics with exact source pages.",
      },
      {
        label: vi ? "Giải thích thuật ngữ chuyên ngành" : "Explain technical terms",
        prompt: vi
          ? "Giải thích ngắn gọn các thuật ngữ chuyên ngành xuất hiện nhiều nhất."
          : "Briefly explain the most important technical terms.",
      },
      {
        label: vi ? "Đặt câu hỏi ôn tập" : "Create study questions",
        prompt: vi
          ? "Gợi ý 3 câu hỏi ôn tập dựa trên nội dung chính kèm giải thích."
          : "Suggest 3 review questions based on the core material with explanations.",
      },
    ];
  }, [readerContext, vi]);

  if (!capabilities) return null;

  const isSimulated = Boolean(
    capabilities.is_simulated || state.activeRun?.is_simulated,
  );

  const contextUsage = state.activeRun?.usage;
  const hasContextMeter = Boolean(
    contextUsage &&
      typeof contextUsage.context_used_tokens === "number" &&
      typeof contextUsage.context_limit_tokens === "number" &&
      contextUsage.context_limit_tokens > 0,
  );
  const contextPct = hasContextMeter
    ? Math.min(
        100,
        Math.round(
          ((contextUsage!.context_used_tokens ?? 0) /
            (contextUsage!.context_limit_tokens ?? 1)) *
            100,
        ),
      )
    : null;

  const handleSend = async (
    overrideText?: string,
    options: { confirmImages?: boolean } = {},
  ) => {
    const prevId = state.activeConversationId;
    const conv = await store.sendTurn({
      ...(overrideText !== undefined ? { text: overrideText } : {}),
      ...(options.confirmImages ? { confirmImages: true } : {}),
    });
    if (conv && !conv.temporary && conv.id !== prevId) {
      onConversationCreated?.(conv.id);
    }
  };

  const handleSendAnalysis = async (
    analysis: ChatAnalysisPayload,
    text: string,
  ) => {
    const prevId = state.activeConversationId;
    const conv = await store.sendTurn({
      text,
      analysis,
      preserveDraft: true,
    });
    if (conv && !conv.temporary && conv.id !== prevId) {
      onConversationCreated?.(conv.id);
    }
  };

  const handleRegenerate = async (assistantMessage: ChatMessage) => {
    // Find the preceding user message to re-run intentionally with a NEW Idempotency-Key.
    const idx = state.messages.findIndex((m) => m.id === assistantMessage.id);
    let userMsg: ChatMessage | undefined;
    if (assistantMessage.parent_message_id) {
      userMsg = state.messages.find(
        (m) => m.id === assistantMessage.parent_message_id,
      );
    }
    if (!userMsg && idx > 0) {
      for (let i = idx - 1; i >= 0; i -= 1) {
        if (
          state.messages[i].role === "user" &&
          !isLocalOutgoingMessage(state.messages[i])
        ) {
          userMsg = state.messages[i];
          break;
        }
      }
    }
    if (!userMsg) return;
    await store.sendTurn({
      text: userMsg.text,
      parentMessageId: userMsg.parent_message_id,
      overrideScope: userMsg.scope,
      preserveDraft: true,
    });
  };

  const handleEditBranch = async (
    userMessage: ChatMessage,
    nextText: string,
  ) => {
    if (isLocalOutgoingMessage(userMessage)) return;
    await store.sendTurn({
      text: nextText,
      parentMessageId: userMessage.parent_message_id,
      overrideScope: userMessage.scope,
      preserveDraft: true,
    });
  };

  const handleOpenCitation = async (messageId: string, citationId: string) => {
    const hit = await store.resolveCitation(messageId, citationId);
    if (!hit) return;
    if (onOpenCitationHit) {
      onOpenCitationHit(messageId, citationId, hit);
    } else if (onOpenRightDrawer) {
      onOpenRightDrawer("sources");
    }
  };

  const headerTitle =
    state.activeConversation?.title ||
    (state.temporaryMode
      ? vi
        ? "Chat tạm"
        : "Temporary chat"
      : vi
        ? "Chat AI"
        : "AI Chat");

  const isCurrentDocScope = Boolean(
    readerContext &&
      state.scope.type === "document" &&
      state.scope.document_version_id === readerContext.documentVersionId,
  );
  const isCurrentPageScope = Boolean(
    readerContext &&
      state.scope.type === "page" &&
      state.scope.document_version_id === readerContext.documentVersionId &&
      state.scope.page_number === readerContext.currentPage,
  );
  const isCurrentSelectionScope = Boolean(
    readerContext &&
      state.scope.type === "selection" &&
      state.scope.document_version_id === readerContext.documentVersionId,
  );

  return (
    <div
      data-testid={compact ? "chat-surface-compact" : "chat-surface-full"}
      className="flex h-full min-h-0 flex-col bg-transparent text-ink"
    >
      {/* Top Context / Action Bar */}
      <div
        className={cn(
          "flex shrink-0 items-center justify-between border-b border-border bg-surface/90 backdrop-blur-xs",
          compact ? "gap-1.5 px-2.5 py-2" : "gap-2 px-4 py-2.5 sm:px-6",
        )}
      >
        <div
          className={cn(
            "flex min-w-0 flex-1 items-center",
            compact ? "gap-1.5" : "gap-2",
          )}
        >
          {!compact && sidebarCollapsed && onOpenSidebar ? (
            <button
              type="button"
              onClick={onOpenSidebar}
              aria-label={vi ? "Mở lịch sử hội thoại" : "Open conversation history"}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-canvas text-ink-secondary hover:text-ink"
            >
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}

          {!compact && state.readerReturn && onReturnToReader ? (
            <button
              type="button"
              data-testid="chat-return-to-reader-btn"
              onClick={onReturnToReader}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-primary/35 bg-primary-soft/60 px-2.5 py-1 text-xs font-semibold text-primary transition-colors hover:bg-primary-soft"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="max-w-[160px] truncate">
                {vi
                  ? `Về PDF · Tr.${state.readerReturn.pageNumber}`
                  : `Back to PDF · p.${state.readerReturn.pageNumber}`}
              </span>
            </button>
          ) : null}

          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {compact ? (
              <Sparkles
                className="h-3.5 w-3.5 shrink-0 text-primary"
                aria-hidden="true"
              />
            ) : null}
            <h1
              title={headerTitle}
              data-testid="chat-header-title"
              className={cn(
                "min-w-0 truncate font-semibold text-ink",
                compact ? "text-xs" : "text-xs sm:text-sm",
              )}
            >
              {headerTitle}
            </h1>
          </div>

          {state.temporaryMode || state.activeConversation?.temporary ? (
            <Badge
              tone="warning"
              className="shrink-0 whitespace-nowrap"
              style={{
                whiteSpace: "nowrap",
                overflowWrap: "normal",
                flexShrink: 0,
                ...(compact ? { padding: "2px 7px", fontSize: "10px" } : {}),
              }}
            >
              <Clock className="mr-1 inline h-3 w-3 shrink-0" aria-hidden="true" />
              {vi ? "Tạm" : "Temp"}
            </Badge>
          ) : null}

          {isSimulated ? (
            <Badge
              tone="warning"
              data-testid="chat-simulated-badge"
              className="shrink-0 whitespace-nowrap"
              style={{
                whiteSpace: "nowrap",
                overflowWrap: "normal",
                flexShrink: 0,
                ...(compact ? { padding: "2px 7px", fontSize: "10px" } : {}),
              }}
            >
              {vi ? "Mô phỏng" : "Mock"}
            </Badge>
          ) : null}
        </div>

        <div
          className={cn(
            "flex shrink-0 items-center",
            compact ? "gap-1" : "gap-1.5",
          )}
        >
          {/* Context meter ONLY when server provides real usage fields */}
          {contextPct !== null ? (
            <span
              title={
                vi
                  ? `Ngữ cảnh đã dùng: ${contextUsage?.context_used_tokens}/${contextUsage?.context_limit_tokens} token`
                  : `Context used: ${contextUsage?.context_used_tokens}/${contextUsage?.context_limit_tokens} tokens`
              }
              className="hidden rounded-lg border border-border bg-canvas px-2 py-1 font-mono text-[10.5px] text-ink-secondary sm:inline-flex"
            >
              {contextPct}% ctx
            </span>
          ) : null}

          {/* Compact Quota Balance Pill (detailed costs stay in Account page) */}
          {!compact && quota && onOpenAccountQuota ? (
            <button
              type="button"
              onClick={onOpenAccountQuota}
              title={
                vi
                  ? "Xem chi tiết hạn mức & chi phí trong trang Tài khoản"
                  : "View detailed quota & costs in Account"
              }
              className="hidden rounded-lg border border-border bg-canvas px-2.5 py-1 font-mono text-[11px] text-ink-secondary transition-colors hover:border-primary/40 hover:text-ink md:inline-flex"
            >
              {quota.available_tokens.toLocaleString(vi ? "vi-VN" : "en-US")} tok
            </button>
          ) : null}

          {compact ? (
            <>
              <button
                type="button"
                title={vi ? "Hội thoại mới" : "New chat"}
                aria-label={vi ? "Hội thoại mới" : "New chat"}
                onClick={() =>
                  store.startNewConversation({ preserveScope: true })
                }
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-border bg-canvas text-ink-secondary hover:border-primary/40 hover:text-ink"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              {onExpandToFullTab ? (
                <button
                  type="button"
                  data-testid="reader-chat-expand-btn"
                  title={vi ? "Mở rộng thành tab lớn" : "Expand to full tab"}
                  aria-label={vi ? "Mở rộng thành tab lớn" : "Expand to full tab"}
                  onClick={onExpandToFullTab}
                  className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-primary/35 bg-primary-soft/60 px-2 text-[11px] font-semibold text-primary transition-colors hover:bg-primary-soft"
                >
                  <Maximize2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>{vi ? "Mở rộng" : "Expand"}</span>
                </button>
              ) : null}
              {panelControls}
            </>
          ) : onOpenRightDrawer ? (
            <button
              type="button"
              data-testid="chat-toggle-sources-btn"
              aria-pressed={rightDrawerOpen}
              onClick={() => onOpenRightDrawer("sources")}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors",
                rightDrawerOpen
                  ? "border-primary/40 bg-primary-soft text-primary"
                  : "border-border bg-canvas text-ink-secondary hover:border-primary/40 hover:text-ink",
              )}
            >
              <PanelRight className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">
                {vi ? "Nguồn" : "Sources"}
              </span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Capability Permission Change Notice */}
      {state.capabilityNotice ? (
        <div
          role="status"
          data-testid="chat-capability-notice"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-warning/35 bg-warning-bg px-4 py-2 text-xs text-warning"
        >
          <span>{state.capabilityNotice}</span>
          <button
            type="button"
            onClick={() => store.loadCapabilities({ silent: true })}
            className="shrink-0 font-semibold underline"
          >
            {vi ? "Kiểm tra lại" : "Recheck"}
          </button>
        </div>
      ) : null}

      {/* Reader compact scope shortcut strip */}
      {compact && readerContext ? (
        <div
          role="group"
          aria-label={vi ? "Phạm vi tài liệu đang đọc" : "Active document scope"}
          data-testid="reader-chat-scope-strip"
          className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border bg-canvas/40 px-2.5 py-1.5 text-[11px]"
        >
          <BookOpen className="h-3 w-3 shrink-0 text-primary" aria-hidden="true" />
          <button
            type="button"
            data-testid="reader-scope-document"
            aria-pressed={isCurrentDocScope}
            title={readerContext.documentTitle}
            onClick={() =>
              store.setScope(
                {
                  type: "document",
                  document_version_id: readerContext.documentVersionId,
                },
                readerContext.documentTitle,
              )
            }
            className={cn(
              "shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 font-medium transition-colors",
              isCurrentDocScope
                ? "bg-primary-soft text-primary"
                : "text-ink-muted hover:text-ink",
            )}
          >
            {vi ? "Toàn bộ PDF" : "Full PDF"}
          </button>
          <button
            type="button"
            data-testid="reader-scope-page"
            aria-pressed={isCurrentPageScope}
            onClick={() =>
              store.setScope(
                {
                  type: "page",
                  document_version_id: readerContext.documentVersionId,
                  page_number: readerContext.currentPage,
                },
                vi
                  ? `Trang ${readerContext.currentPage}`
                  : `Page ${readerContext.currentPage}`,
              )
            }
            className={cn(
              "shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 font-medium transition-colors",
              isCurrentPageScope
                ? "bg-primary-soft text-primary"
                : "text-ink-muted hover:text-ink",
            )}
          >
            {vi
              ? `Trang ${readerContext.currentPage}`
              : `Page ${readerContext.currentPage}`}
          </button>
          {readerContext.onRequestSelectionPicker ? (
            <button
              type="button"
              data-testid="reader-scope-selection"
              aria-pressed={isCurrentSelectionScope}
              onClick={readerContext.onRequestSelectionPicker}
              className={cn(
                "shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 font-medium transition-colors",
                isCurrentSelectionScope
                  ? "bg-primary-soft text-primary"
                  : "text-ink-muted hover:text-ink",
              )}
            >
              {readerContext.selectionCount > 0
                ? vi
                  ? `Đã chọn (${readerContext.selectionCount})`
                  : `Selected (${readerContext.selectionCount})`
                : vi
                  ? "Chọn đoạn"
                  : "Selection"}
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Conversation Messages */}
      <ChatMessageList
        capabilities={capabilities}
        conversation={state.activeConversation}
        messages={state.messages}
        messagesLoading={state.messagesLoading}
        hasOlderMessages={Boolean(state.messagesNextCursor)}
        loadingOlderMessages={state.loadingOlderMessages}
        onLoadOlder={() => void store.loadOlderMessages()}
        activeRun={state.activeRun}
        runsById={state.runsById}
        runActivity={state.runActivity}
        runActivityByRunId={state.runActivityByRunId}
        practiceStateByKey={state.practiceStateByKey}
        onPracticeItemStateChange={(key, patch) =>
          store.setPracticeItemState(key, patch)
        }
        onResetPracticeItems={(keys) => store.resetPracticeItems(keys)}
        submitting={state.submitting}
        decidingActionId={state.decidingActionId}
        pendingDecisionRetry={state.pendingDecisionRetry}
        hasPendingRetry={Boolean(
          state.pendingTurnRetry || state.pendingDecisionRetry,
        )}
        error={state.error}
        resolvingCitationKey={state.resolvingCitationKey}
        activeCitationId={state.verifiedCitation?.citationId ?? null}
        onOpenCitation={(mid, cid) => void handleOpenCitation(mid, cid)}
        onAddQuote={(q) => store.addQuote(q)}
        onRegenerate={(msg) => void handleRegenerate(msg)}
        onEditBranch={(msg, txt) => void handleEditBranch(msg, txt)}
        onSaveEvidence={(mid, cid) => {
          void store.addEvidence(mid, cid).then((ok) => {
            if (ok && onOpenRightDrawer) onOpenRightDrawer("evidence");
          });
        }}
        onOpenFeedback={(excerpt) => {
          setFeedbackExcerpt(excerpt);
          setFeedbackOpen(true);
        }}
        onReviseQuery={(runId, actionId, revision, query) =>
          void store.reviseResearchQuery(runId, actionId, revision, query)
        }
        onDecideApproval={(runId, actionId, revision, decision) =>
          void store.submitApprovalDecision(runId, actionId, revision, decision)
        }
        onTriggerProposal={(msg, proposal) =>
          void store.submitProposal(msg, proposal, locale)
        }
        onRefreshRun={() => void store.refreshActiveRun()}
        onQuickPrompt={(prompt) => void handleSend(prompt)}
        compact={compact}
        quickPrompts={quickPrompts}
      />

      {/* Interactive Clarification Card (paused awaiting_approval with clarification, distinct from consent approval) */}
      {state.activeRun?.status === "awaiting_approval" &&
      !state.activeRun.approval &&
      state.activeRun.clarification ? (
        <ChatClarificationCard
          runId={state.activeRun.run_id}
          clarification={state.activeRun.clarification}
          busy={
            state.submittingClarificationId ===
            state.activeRun.clarification.id
          }
          compact={compact}
          onSubmit={(kind, value) => {
            if (!state.activeRun?.clarification) return;
            void store.submitClarification(
              state.activeRun.run_id,
              state.activeRun.clarification.id,
              kind,
              value,
            );
          }}
        />
      ) : null}

      {/* Bottom Composer */}
      <ChatComposer
        capabilities={capabilities}
        draftText={state.draftText}
        onDraftChange={(t) => store.setDraftText(t)}
        selectedModel={state.selectedModel}
        onSelectModel={(m) => store.setSelectedModel(m)}
        selectedReasoning={state.selectedReasoning}
        onSelectReasoning={(r) => store.setSelectedReasoning(r)}
        selectedMode={state.selectedMode}
        onSelectMode={(m) => store.setSelectedMode(m)}
        externalSearch={state.externalSearch}
        onExternalSearchChange={(v) => store.setExternalSearch(v)}
        researchQuery={state.researchQuery}
        onResearchQueryChange={(q) => store.setResearchQuery(q)}
        knowledgeScope={state.knowledgeScope}
        onKnowledgeScopeChange={(ks) => store.setKnowledgeScope(ks)}
        temporaryMode={state.temporaryMode}
        onTemporaryModeChange={(v) => store.setTemporaryMode(v)}
        requestedVisual={state.requestedVisual}
        onRequestedVisualChange={(v) => store.setRequestedVisual(v)}
        scope={state.scope}
        scopeLabel={state.scopeLabel}
        onSelectScope={(s, label) => store.setScope(s, label)}
        quotes={state.quotes}
        onUpdateQuoteNote={(id, note) => store.updateQuoteNote(id, note)}
        onRemoveQuote={(id) => store.removeQuote(id)}
        attachments={state.attachments}
        onAddFiles={(files) => void store.addImageFiles(files)}
        onRemoveAttachment={(localId) => void store.removeAttachment(localId)}
        notebooks={notebooks}
        documents={documents}
        readerContext={readerContext}
        activeRun={state.activeRun}
        submitting={state.submitting}
        cancelling={state.cancelling}
        pendingRetry={state.pendingTurnRetry}
        onSend={(opts) => void handleSend(undefined, opts)}
        onSendAnalysis={(analysis, text) => void handleSendAnalysis(analysis, text)}
        onRetry={() => {
          if (state.pendingTurnRetry) {
            void store.sendTurn({ retryOverride: state.pendingTurnRetry });
          }
        }}
        onCancelRun={() => void store.cancelActiveRun()}
        compact={compact}
      />

      {/* Feedback Preview Dialog */}
      <ChatFeedbackDialog
        open={feedbackOpen}
        defaultMessageExcerpt={feedbackExcerpt}
        busy={state.submitting}
        onClose={() => setFeedbackOpen(false)}
        onConfirm={(feedbackPayload) => {
          void store.sendTurn({
            text: feedbackPayload.text,
            feedback: feedbackPayload,
            preserveDraft: true,
          });
        }}
      />
    </div>
  );
}
