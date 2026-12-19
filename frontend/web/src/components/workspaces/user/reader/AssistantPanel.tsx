"use client";

import { useState } from "react";
import {
  ArrowUp,
  Brain,
  ChevronDown,
  ChevronUp,
  FileCheck2,
  FileText,
  HelpCircle,
  Layers,
  Loader2,
  Quote,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  XCircle,
} from "lucide-react";
import { Badge, Button } from "@/components/ui";
import {
  AiOperationItem,
  CitationItem,
  DocumentVersionItem,
  ExtractedPageItem,
  ProcessingProgressItem,
  UserQuotaResponse,
} from "@/lib/api";
import { useLocale } from "@/lib/i18n";
import { cn, formatTimestamp } from "@/lib/utils";

function formatViTokens(value: number): string {
  return Math.max(0, Math.trunc(value)).toLocaleString("vi-VN");
}

function opStatusMeta(
  status: AiOperationItem["status"],
  locale: "vi" | "en",
): { label: string; tone: "default" | "warning" | "danger" | "muted" } {
  switch (status) {
    case "held":
      return { label: locale === "vi" ? "Đang giữ chỗ" : "Held", tone: "warning" };
    case "dispatched":
      return { label: locale === "vi" ? "Đang xử lý" : "Dispatched", tone: "warning" };
    case "unknown":
      return {
        label: locale === "vi" ? "Chờ đối soát (UNKNOWN)" : "Pending reconcile",
        tone: "warning",
      };
    case "settled":
      return { label: locale === "vi" ? "Hoàn tất" : "Settled", tone: "default" };
    case "released":
      return { label: locale === "vi" ? "Đã hoàn giữ chỗ" : "Released", tone: "muted" };
  }
}

function MiniQuotaPie({
  quota,
  locale,
}: {
  quota: UserQuotaResponse | null;
  locale: "vi" | "en";
}) {
  if (!quota) return null;
  const pctLeft =
    quota.plan_tokens > 0
      ? Math.max(0, Math.min(100, Math.round((quota.available_tokens / quota.plan_tokens) * 100)))
      : 0;
  const r = 8;
  const circ = 2 * Math.PI * r;
  const dash = (pctLeft / 100) * circ;
  const tooltipText =
    locale === "vi"
      ? `${pctLeft}% còn lại tháng này`
      : `${pctLeft}% left this month`;

  return (
    <div
      className="group relative inline-flex items-center justify-center"
      data-testid="reader-quota-pie"
      title={`${tooltipText} (${formatViTokens(quota.available_tokens)} / ${formatViTokens(quota.plan_tokens)} token)`}
    >
      <svg
        viewBox="0 0 22 22"
        className="h-6 w-6 -rotate-90 cursor-help"
        role="img"
        aria-label={tooltipText}
      >
        <circle
          cx="11"
          cy="11"
          r={r}
          fill="none"
          stroke="var(--color-border)"
          strokeWidth="3.2"
        />
        <circle
          cx="11"
          cy="11"
          r={r}
          fill="none"
          stroke={pctLeft <= 15 ? "#EF4444" : "#2563EB"}
          strokeWidth="3.2"
          strokeDasharray={`${dash} ${circ}`}
          strokeLinecap="round"
        />
      </svg>
      <div className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-2 -translate-x-1/2 whitespace-nowrap rounded-lg border border-border bg-surface px-2.5 py-1 text-[11px] font-medium text-ink opacity-0 shadow-md transition-opacity group-hover:opacity-100">
        {tooltipText}
      </div>
    </div>
  );
}

export function AssistantPanel({
  citations,
  verifiedCitation,
  models,
  selectedModel,
  quota,
  operations,
  aiSubmitting,
  aiError,
  retryHint,
  onSelectModel,
  onInspectCitation,
  onRunQa,
  onRetryPending,
  onCancelOperation,
}: {
  versions: DocumentVersionItem[];
  activeVersion: DocumentVersionItem;
  progress: ProcessingProgressItem | null;
  citations: CitationItem[];
  extractedPages: ExtractedPageItem[];
  verifiedCitation: CitationItem | null;
  models: { name: string; enabled: boolean }[];
  selectedModel: string;
  quota: UserQuotaResponse | null;
  operations: AiOperationItem[];
  aiSubmitting: boolean;
  aiError: string;
  retryHint: { label: string; idempotencyKey: string } | null;
  onSelectModel: (name: string) => void;
  onSelectVersion: (version: DocumentVersionItem) => void;
  onInspectCitation: (citation: CitationItem) => void;
  onRefreshProgress: () => void;
  onRunTranslate: () => void;
  onRunQa: (prompt: string) => void;
  onRetryPending: () => void;
  onCancelOperation: (operationId: string) => void;
  onRefreshQuota: () => void;
}) {
  const { locale } = useLocale();
  const vi = locale === "vi";
  const [activeTab, setActiveTab] = useState<"assistant" | "citations">(
    "assistant",
  );
  const [question, setQuestion] = useState("");
  const [reasoning, setReasoning] = useState(false);
  const [expandedOpId, setExpandedOpId] = useState<string | null>(null);

  const isTokenExhausted = Boolean(quota && !quota.can_use_ai);
  const resetDateText = quota ? formatTimestamp(quota.reset_at, locale) : "";

  const submitPrompt = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || aiSubmitting) return;
    setActiveTab("assistant");
    const payload = reasoning ? `[Reasoning] ${trimmed}` : trimmed;
    onRunQa(payload);
    setQuestion("");
  };

  const quickPrompts = [
    {
      Icon: FileText,
      label: vi ? "Tóm tắt tài liệu" : "Summarize document",
      prompt: vi ? "Tóm tắt các ý chính của tài liệu này." : "Summarize the main ideas of this document.",
    },
    {
      Icon: Layers,
      label: vi ? "Tổng hợp ý chính" : "Key takeaways",
      prompt: vi ? "Liệt kê các luận điểm và số liệu quan trọng nhất." : "List the most important claims and figures.",
    },
    {
      Icon: Sparkles,
      label: vi ? "Tạo thẻ ghi nhớ" : "Create flashcards",
      prompt: vi ? "Tạo 5 thẻ ghi nhớ thuật ngữ quan trọng trong bài." : "Create 5 key terminology flashcards from this PDF.",
    },
    {
      Icon: HelpCircle,
      label: vi ? "Tạo câu hỏi" : "Quiz questions",
      prompt: vi ? "Đặt 3 câu hỏi kiểm tra mức độ hiểu tài liệu này." : "Generate 3 comprehension questions for this PDF.",
    },
  ];

  return (
    <div className="flex h-full flex-col bg-surface">
      {/* Clean 2-Tab Pill Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab("assistant")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors",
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
            onClick={() => setActiveTab("citations")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors",
              activeTab === "citations"
                ? "bg-primary-soft text-primary"
                : "text-ink-muted hover:bg-canvas hover:text-ink",
            )}
          >
            <Quote className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {vi ? "Trích dẫn" : "Citations"} ({citations.length})
            </span>
          </button>
        </div>
        <Badge tone="muted">P0 Mock</Badge>
      </div>

      {/* Scrollable Chat / Citations Body */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
        {activeTab === "citations" ? (
          <div className="space-y-2.5">
            {citations.map((cit) => {
              const isSelected = verifiedCitation?.id === cit.id;
              return (
                <button
                  key={cit.id}
                  type="button"
                  onClick={() => onInspectCitation(cit)}
                  className={cn(
                    "w-full rounded-xl border p-3 text-left transition-colors",
                    isSelected
                      ? "border-primary bg-primary-soft/50"
                      : "border-border bg-canvas/50 hover:border-primary/40",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <Badge>
                      {vi ? `Trang ${cit.page_number}` : `Page ${cit.page_number}`}
                    </Badge>
                    <span className="font-mono text-[10px] text-ink-muted">
                      {cit.id}
                    </span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-ink">
                    “{cit.excerpt}”
                  </p>
                  <p className="mt-1.5 text-[11px] font-medium text-primary">
                    {cit.source_reference}
                  </p>
                </button>
              );
            })}

            {!citations.length ? (
              <p className="py-8 text-center text-xs text-ink-muted">
                {vi
                  ? "Chưa có đoạn trích nguồn cho phiên bản này."
                  : "No source citations for this version yet."}
              </p>
            ) : null}

            {verifiedCitation ? (
              <div className="rounded-xl border border-primary/35 bg-primary-soft/35 p-3 text-xs">
                <div className="flex items-center gap-1.5 font-semibold text-primary">
                  <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {vi ? "Đã xác minh nguồn từ API" : "Citation verified via API"}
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
          </div>
        ) : (
          <div className="space-y-3">
            {isTokenExhausted ? (
              <div
                role="status"
                className="rounded-xl border border-warning/35 bg-warning-bg p-3 text-[11.5px] text-warning"
              >
                <p className="font-semibold">
                  {vi ? "Đã hết token khả dụng trong kỳ này" : "Token allowance exhausted"}
                </p>
                <p className="mt-1 leading-relaxed text-ink">
                  {vi
                    ? `Hạn mức sẽ tự động cấp lại vào ${resetDateText}.`
                    : `Allowance resets on ${resetDateText}.`}
                </p>
              </div>
            ) : null}

            {aiError ? (
              <div
                role="alert"
                className="space-y-2 rounded-xl border border-danger/35 bg-danger-bg p-3 text-xs text-danger"
              >
                <div className="flex items-start gap-2">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <p className="leading-relaxed text-ink">{aiError}</p>
                </div>
                {retryHint ? (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={onRetryPending}
                    className="!min-h-8 !px-2.5 !text-[11px]"
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    <span>{vi ? "Thử lại an toàn" : "Safe retry"}</span>
                  </Button>
                ) : null}
              </div>
            ) : null}

            {operations.length > 0 ? (
              <div className="space-y-2.5">
                {operations.map((op) => {
                  const meta = opStatusMeta(op.status, locale);
                  const expanded = expandedOpId === op.id;
                  const canCancel =
                    op.status === "held" || op.status === "dispatched";
                  return (
                    <div
                      key={op.id}
                      className="rounded-2xl border border-border bg-canvas/50 p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                          <Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                          <span>{op.model_label || op.model_id}</span>
                        </span>
                        <Badge tone={meta.tone}>{meta.label}</Badge>
                      </div>
                      {op.result_text ? (
                        <p className="mt-2 leading-relaxed text-ink">
                          {op.result_text}
                        </p>
                      ) : null}
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-ink-muted">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedOpId(expanded ? null : op.id)
                          }
                          className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                        >
                          {expanded ? (
                            <ChevronUp className="h-3 w-3" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="h-3 w-3" aria-hidden="true" />
                          )}
                          <span>
                            {expanded
                              ? vi
                                ? "Ẩn chi tiết"
                                : "Hide details"
                              : `${op.attempts.length} attempt · ${formatViTokens(op.plan_charged_tokens)} token`}
                          </span>
                        </button>
                        {canCancel ? (
                          <button
                            type="button"
                            onClick={() => onCancelOperation(op.id)}
                            className="inline-flex items-center gap-1 font-medium text-danger hover:underline"
                          >
                            <XCircle className="h-3 w-3" aria-hidden="true" />
                            <span>{vi ? "Hủy" : "Cancel"}</span>
                          </button>
                        ) : null}
                      </div>

                      {expanded ? (
                        <div className="mt-2 space-y-1 border-t border-border pt-2 font-mono text-[10px] text-ink-muted">
                          <p>ID: {op.id}</p>
                          <p>
                            Key: {op.idempotency_key} · Period: {op.billing_period}
                          </p>
                          {op.attempts.map((att) => (
                            <p key={att.id}>
                              #{att.attempt_number} {att.status} · verified{" "}
                              {formatViTokens(att.verified_tokens)}
                            </p>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="space-y-3 pt-2">
                <p className="text-xs font-semibold text-ink-secondary">
                  {vi ? "Gợi ý nhanh" : "Quick prompts"}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {quickPrompts.map(({ Icon, label, prompt }) => (
                    <button
                      key={label}
                      type="button"
                      disabled={aiSubmitting}
                      onClick={() => submitPrompt(prompt)}
                      className="flex items-center gap-2 rounded-xl border border-border bg-canvas/60 px-3 py-2.5 text-left text-xs font-medium text-ink transition-colors hover:border-primary/45 hover:bg-primary-soft/50 disabled:opacity-50"
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                      <span className="truncate">{label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Composer Bar: Input + Model + Mini Hoverable Quota Pie + Reasoning Toggle + Send */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submitPrompt(question);
        }}
        className="shrink-0 border-t border-border bg-canvas/40 p-3"
      >
        <div className="rounded-2xl border border-border bg-surface p-2.5 shadow-2xs focus-within:border-primary">
          <input
            type="text"
            aria-label={vi ? "Đặt câu hỏi về tài liệu" : "Ask about this document"}
            placeholder={
              vi ? "Hỏi về tài liệu này…" : "Ask about this document…"
            }
            value={question}
            disabled={aiSubmitting}
            onChange={(e) => setQuestion(e.target.value)}
            className="w-full bg-transparent px-1.5 py-1 text-xs text-ink placeholder:text-ink-muted focus:outline-none"
          />
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <select
                aria-label="Mô hình AI"
                value={selectedModel}
                disabled={aiSubmitting}
                onChange={(e) => onSelectModel(e.target.value)}
                className="h-7 max-w-[130px] rounded-lg border border-border bg-canvas px-2 text-[11px] font-medium text-ink-secondary focus:border-primary focus:outline-none"
              >
                {models.map((m) => (
                  <option key={m.name} value={m.name} disabled={!m.enabled}>
                    {m.name}
                    {!m.enabled ? " (Khóa)" : ""}
                  </option>
                ))}
              </select>

              <MiniQuotaPie quota={quota} locale={locale} />

              <button
                type="button"
                aria-pressed={reasoning}
                onClick={() => setReasoning((v) => !v)}
                title={
                  vi
                    ? "Bật/tắt chế độ suy luận sâu (Reasoning)"
                    : "Toggle deep reasoning mode"
                }
                className={cn(
                  "inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] font-medium transition-colors",
                  reasoning
                    ? "border-primary bg-primary-soft text-primary"
                    : "border-border bg-canvas text-ink-muted hover:text-ink",
                )}
              >
                <Brain className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{vi ? "Suy luận" : "Reasoning"}</span>
              </button>
            </div>

            <Button
              type="submit"
              disabled={!question.trim() || aiSubmitting}
              aria-label={vi ? "Gửi câu hỏi" : "Send question"}
              className="!min-h-8 !w-8 !rounded-full !p-0"
            >
              {aiSubmitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
}
