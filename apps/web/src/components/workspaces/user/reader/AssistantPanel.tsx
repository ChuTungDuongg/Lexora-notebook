"use client";

import { useState } from "react";
import {
  AlertTriangle,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  FileCheck2,
  Languages,
  Layers,
  Loader2,
  Quote,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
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
  documentVersionContentUrl,
} from "@/lib/api";
import { useLocale } from "@/lib/i18n";
import { cn, formatBytes, formatTimestamp } from "@/lib/utils";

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

export function AssistantPanel({
  versions,
  activeVersion,
  progress,
  citations,
  extractedPages,
  verifiedCitation,
  models,
  selectedModel,
  quota,
  operations,
  aiSubmitting,
  aiError,
  retryHint,
  onSelectModel,
  onSelectVersion,
  onInspectCitation,
  onRefreshProgress,
  onRunTranslate,
  onRunQa,
  onRetryPending,
  onCancelOperation,
  onRefreshQuota,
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
  const [activeTab, setActiveTab] = useState<"citations" | "extracted" | "assistant">(
    operations.length > 0 ? "assistant" : citations.length > 0 ? "citations" : "assistant",
  );
  const [question, setQuestion] = useState("");
  const [expandedOpId, setExpandedOpId] = useState<string | null>(null);

  const isRunning =
    progress?.status === "queued" ||
    progress?.status === "running" ||
    progress?.status === "retry_wait";
  const isFailed = progress?.status === "failed" || activeVersion.status === "failed";
  const needsOcr = progress?.stage === "completed_needs_ocr";

  const isTokenExhausted = quota != null && quota.available_tokens <= 0;
  const hasHeldTokens = quota != null && quota.held_tokens > 0;
  const resetDateText = quota ? formatTimestamp(quota.reset_at, locale) : "";

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 bg-canvas p-3">
      {/* Top Status & Version Card */}
      <section className="shrink-0 rounded-2xl border border-border bg-surface p-3.5 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-block h-2 w-2 rounded-full bg-primary" aria-hidden="true" />
            <h2 className="text-xs font-semibold text-ink">
              {locale === "vi" ? "Phiên bản & Tiến độ" : "Version & Progress"}
            </h2>
          </div>
          <a
            href={documentVersionContentUrl(activeVersion.id, true)}
            download
            className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1 text-[11px] font-semibold text-on-primary no-underline transition-colors hover:bg-primary-hover"
          >
            <Download className="h-3 w-3" aria-hidden="true" />
            <span>{locale === "vi" ? "Tải PDF" : "Download"}</span>
          </a>
        </div>

        {/* Version Switcher */}
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {versions.map((v) => {
            const active = v.id === activeVersion.id;
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => onSelectVersion(v)}
                className={cn(
                  "rounded-lg border px-2.5 py-1 font-mono text-[11px] font-medium transition-colors",
                  active
                    ? "border-primary bg-primary-soft text-primary"
                    : "border-border bg-surface-muted text-ink-secondary hover:border-border-strong",
                )}
              >
                v{v.version_number}
              </button>
            );
          })}
          <span className="ml-auto font-mono text-[10.5px] text-ink-muted">
            {formatBytes(activeVersion.file_size)}
          </span>
        </div>

        {/* Live Token Ledger Mini-Strip (strictly server-sourced) */}
        {quota ? (
          <div className="mt-2.5 rounded-xl border border-border/80 bg-surface-muted p-2.5 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-ink">
                {locale === "vi"
                  ? `Sổ token (${quota.plan_code.toUpperCase()} · ${quota.billing_period})`
                  : `Token Ledger (${quota.plan_code.toUpperCase()} · ${quota.billing_period})`}
              </span>
              <button
                type="button"
                onClick={onRefreshQuota}
                aria-label={locale === "vi" ? "Đồng bộ số dư token" : "Sync token balance"}
                title={locale === "vi" ? "Đồng bộ số dư từ máy chủ" : "Sync balance from server"}
                className="inline-flex h-5 w-5 items-center justify-center rounded text-ink-muted hover:bg-canvas hover:text-primary"
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
            <p className="mt-1 leading-snug text-ink-secondary" data-testid="reader-quota-summary">
              {locale === "vi" ? quota.status_summary_vi :
                `Used ${quota.settled_tokens.toLocaleString("en-US")}/${quota.plan_tokens.toLocaleString("en-US")} tokens. ${quota.subsidized_tokens > 0 ? `Lexora subsidized ${quota.subsidized_tokens.toLocaleString("en-US")} tokens. ` : ""}${quota.available_tokens.toLocaleString("en-US")} tokens remaining this period.`}
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 font-mono text-[10px] text-ink-muted">
              {hasHeldTokens ? (
                <span className="text-warning">
                  {locale === "vi"
                    ? `Đang giữ: ${formatViTokens(quota.held_tokens)}`
                    : `Held: ${formatViTokens(quota.held_tokens)}`}
                </span>
              ) : null}
              {quota.upload_usage.upload_limit !== null ? (
                <span>
                  PDF: {quota.upload_usage.used_uploads}/{quota.upload_usage.upload_limit}
                </span>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* Authorized Processing Progress */}
        {progress ? (
          <div className="mt-2.5 rounded-xl border border-border/80 bg-surface-muted p-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-medium text-ink">
                {isRunning ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" aria-hidden="true" />
                ) : isFailed ? (
                  <AlertTriangle className="h-3.5 w-3.5 text-danger" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                )}
                <span>
                  {isFailed
                    ? locale === "vi"
                      ? "Xử lý thất bại"
                      : "Processing failed"
                    : needsOcr
                      ? locale === "vi"
                        ? "Hoàn tất (Cần OCR)"
                        : "Done (Needs OCR)"
                      : isRunning
                        ? locale === "vi"
                          ? `Đang trích xuất: ${progress.progress}%`
                          : `Extracting: ${progress.progress}%`
                        : `${locale === "vi" ? "Tiến độ xử lý" : "Processing"}: ${progress.progress}%`}
                </span>
              </span>
              <button
                type="button"
                onClick={onRefreshProgress}
                aria-label={locale === "vi" ? "Kiểm tra lại tiến độ" : "Refresh progress"}
                title={locale === "vi" ? "Kiểm tra lại quyền & tiến độ" : "Refresh progress"}
                className="inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-muted hover:bg-canvas hover:text-primary"
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-canvas-subtle">
              <div
                className={cn(
                  "h-full rounded-full transition-all",
                  isFailed ? "bg-danger" : "bg-primary",
                )}
                style={{ width: `${Math.max(isRunning ? 6 : 0, progress.progress)}%` }}
              />
            </div>
            <div className="mt-1.5 flex items-center justify-between font-mono text-[10.5px] text-ink-muted">
              <span>
                {progress.pages_processed}/{progress.total_pages}{" "}
                {locale === "vi" ? "trang" : "pages"}
              </span>
              <span>SHA {activeVersion.content_hash.slice(0, 10)}</span>
            </div>
            {progress.error_message ? (
              <p className="mt-1.5 text-[11px] text-danger">{progress.error_message}</p>
            ) : null}
          </div>
        ) : null}
      </section>

      {/* Bottom Discussion / Extracted / Citations Panel */}
      <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
        <div className="flex items-center justify-between border-b border-border px-3 py-2">
          <div role="tablist" aria-label="Công cụ nghiên cứu" className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "assistant"}
              onClick={() => setActiveTab("assistant")}
              className={cn(
                "inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11.5px] font-semibold transition-colors",
                activeTab === "assistant"
                  ? "bg-primary-soft text-primary"
                  : "text-ink-secondary hover:bg-canvas",
              )}
            >
              <Sparkles className="h-3 w-3" aria-hidden="true" />
              <span>
                {locale === "vi" ? "AI Gateway" : "AI Gateway"} ({operations.length})
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "citations"}
              onClick={() => setActiveTab("citations")}
              className={cn(
                "inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11.5px] font-semibold transition-colors",
                activeTab === "citations"
                  ? "bg-primary-soft text-primary"
                  : "text-ink-secondary hover:bg-canvas",
              )}
            >
              <Quote className="h-3 w-3" aria-hidden="true" />
              <span>
                {locale === "vi" ? "Trích dẫn" : "Citations"} ({citations.length})
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "extracted"}
              onClick={() => setActiveTab("extracted")}
              className={cn(
                "inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11.5px] font-semibold transition-colors",
                activeTab === "extracted"
                  ? "bg-primary-soft text-primary"
                  : "text-ink-secondary hover:bg-canvas",
              )}
            >
              <Layers className="h-3 w-3" aria-hidden="true" />
              <span>
                {locale === "vi" ? "Khối chữ" : "Extracted"} ({extractedPages.length})
              </span>
            </button>
          </div>
        </div>

        {/* Tab Body */}
        <div className="flex-1 overflow-y-auto p-3.5">
          {activeTab === "extracted" ? (
            <div className="space-y-3">
              <p className="text-[11px] leading-relaxed text-ink-muted">
                {locale === "vi"
                  ? "Kết quả tách chữ và tọa độ lưu checkpoint theo từng trang từ bộ trích xuất SongNgu/Lexora."
                  : "Per-page extracted text and bounding-box checkpoints from the Lexora PDF engine."}
              </p>
              {extractedPages.map((pg) => (
                <div
                  key={pg.id}
                  className="rounded-xl border border-border bg-surface-muted p-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-ink">
                      {locale === "vi" ? `Trang ${pg.page_number}` : `Page ${pg.page_number}`}
                    </span>
                    <Badge tone={pg.extraction_status === "needs_ocr" ? "warning" : "default"}>
                      {pg.extraction_status === "needs_ocr"
                        ? locale === "vi"
                          ? "Cần OCR"
                          : "Needs OCR"
                        : pg.extraction_status === "empty"
                          ? locale === "vi"
                            ? "Trang trống"
                            : "Empty"
                          : `${pg.block_count} blocks`}
                    </Badge>
                  </div>
                  {pg.blocks.slice(0, 3).map((blk) => (
                    <p
                      key={blk.id}
                      className="mt-1.5 line-clamp-2 border-l-2 border-primary/40 pl-2 text-[11.5px] text-ink-secondary"
                    >
                      {blk.text}
                    </p>
                  ))}
                  {pg.blocks.length > 3 ? (
                    <p className="mt-1 font-mono text-[10px] text-ink-muted">
                      +{pg.blocks.length - 3} {locale === "vi" ? "khối khác" : "more blocks"}
                    </p>
                  ) : null}
                </div>
              ))}
              {!extractedPages.length ? (
                <p className="py-6 text-center text-xs text-ink-muted">
                  {isRunning
                    ? locale === "vi"
                      ? "Worker nền đang trích xuất từng trang…"
                      : "Background worker is extracting pages…"
                    : locale === "vi"
                      ? "Chưa có checkpoint trang được trích xuất cho phiên bản này."
                      : "No extracted page checkpoints for this version yet."}
                </p>
              ) : null}
            </div>
          ) : activeTab === "citations" ? (
            <div className="space-y-3">
              <p className="text-[11px] leading-relaxed text-ink-muted">
                {locale === "vi"
                  ? "Mỗi trích dẫn được gắn chặt với phiên bản tài liệu và kiểm tra quyền tại máy chủ khi mở."
                  : "Every citation is bound to a document version and authorized server-side on access."}
              </p>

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
                        : "border-border bg-surface-muted hover:border-border-strong",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Badge>
                        {locale === "vi" ? `Trang ${cit.page_number}` : `Page ${cit.page_number}`}
                      </Badge>
                      <span className="font-mono text-[10px] text-ink-muted">{cit.id}</span>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-ink">“{cit.excerpt}”</p>
                    <p className="mt-1.5 text-[11px] font-medium text-primary">
                      {cit.source_reference}
                    </p>
                  </button>
                );
              })}

              {!citations.length ? (
                <p className="py-6 text-center text-xs text-ink-muted">
                  {locale === "vi"
                    ? "Chưa có đoạn trích nguồn cho phiên bản này."
                    : "No source citations for this version yet."}
                </p>
              ) : null}

              {verifiedCitation ? (
                <div className="rounded-xl border border-primary/35 bg-primary-soft/35 p-3 text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-primary">
                    <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {locale === "vi"
                        ? "Đã xác minh nguồn từ API"
                        : "Citation verified via API"}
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
              {/* Honest Simulated Gateway Banner + Translate Action */}
              <div className="rounded-xl border border-border bg-surface-muted p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                    <ShieldCheck className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                    <span>
                      {locale === "vi"
                        ? "AI Gateway mô phỏng (Sổ token thật)"
                        : "Simulated AI Gateway (Real Ledger)"}
                    </span>
                  </span>
                  <Badge tone="muted">P0 Mock</Badge>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-ink-muted">
                  {locale === "vi"
                    ? "Mọi giao dịch giữ chỗ, chốt tiêu dùng, hỗ trợ gói Free và đối soát chạy thật trên SQLite. Phản hồi nội dung là mô phỏng, chưa gọi LLM trả phí."
                    : "All holds, settlements, Free subsidies, and reconciliation run on real SQLite transactions. Output text is simulated; no paid LLM API is called."}
                </p>
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    disabled={aiSubmitting}
                    onClick={onRunTranslate}
                    className="!min-h-8 !px-3 !text-[11.5px]"
                  >
                    {aiSubmitting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Languages className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>
                      {locale === "vi"
                        ? "Dịch thử PDF (Mô phỏng)"
                        : "Simulated Translate"}
                    </span>
                  </Button>
                </div>
              </div>

              {/* Exhausted Quota Clear Guidance (no fake checkout!) */}
              {isTokenExhausted ? (
                <div
                  role="status"
                  className="rounded-xl border border-warning/35 bg-warning-bg p-3 text-[11.5px] text-warning"
                >
                  <p className="font-semibold">
                    {locale === "vi" ? "Đã hết token khả dụng trong kỳ này" : "Token allowance exhausted"}
                  </p>
                  <p className="mt-1 leading-relaxed text-ink">
                    {locale === "vi"
                      ? `Bạn vẫn có thể đọc toàn bộ PDF cũ trong thư viện. Hạn mức sẽ tự động cấp lại vào ${resetDateText} hoặc bạn có thể xem các gói Plus / Pro / Ultra (chưa bật thanh toán ở P0).`
                      : `Existing PDFs remain readable. Allowance resets on ${resetDateText}, or review Plus/Pro/Ultra plans (billing not enabled in P0).`}
                  </p>
                </div>
              ) : null}

              {/* Error & Safe Idempotent Retry Banner */}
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
                      disabled={aiSubmitting}
                      onClick={onRetryPending}
                      className="!min-h-8 !px-2.5 !text-[11px]"
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      <span>
                        {locale === "vi"
                          ? `Thử lại an toàn (${retryHint.idempotencyKey.slice(0, 10)})`
                          : `Retry safely (${retryHint.idempotencyKey.slice(0, 10)})`}
                      </span>
                    </Button>
                  ) : null}
                </div>
              ) : null}

              {/* Server-Persisted Operations History for this Document */}
              {operations.length > 0 ? (
                <div className="space-y-2.5">
                  {operations.map((op) => {
                    const meta = opStatusMeta(op.status, locale);
                    const expanded = expandedOpId === op.id;
                    const canCancel =
                      op.status === "held" || op.status === "dispatched" || op.status === "unknown";
                    return (
                      <div
                        key={op.id}
                        className="rounded-xl border border-border bg-surface-muted p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="font-semibold text-ink">
                            {op.operation_type === "translate"
                              ? locale === "vi"
                                ? "Dịch thử (Mô phỏng)"
                                : "Simulated Translate"
                              : locale === "vi"
                                ? "Hỏi đáp (Mô phỏng)"
                                : "Simulated Q&A"}
                          </span>
                          <Badge tone={meta.tone}>{meta.label}</Badge>
                        </div>

                        <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[10px] text-ink-muted">
                          <span>{op.model_label || op.model_id}</span>
                          <span>
                            {locale === "vi" ? "Thực dùng" : "Actual"}:{" "}
                            {formatViTokens(op.actual_tokens)}
                          </span>
                          {op.plan_charged_tokens > 0 ? (
                            <span>
                              {locale === "vi" ? "Trừ gói" : "Plan"}:{" "}
                              {formatViTokens(op.plan_charged_tokens)}
                            </span>
                          ) : null}
                          {op.subsidized_tokens > 0 ? (
                            <span className="text-primary">
                              {locale === "vi" ? "Lexora hỗ trợ" : "Subsidy"}:{" "}
                              {formatViTokens(op.subsidized_tokens)}
                            </span>
                          ) : null}
                          {op.status === "held" || op.status === "dispatched" || op.status === "unknown" ? (
                            <span className="text-warning">
                              {locale === "vi" ? "Đang giữ" : "Held"}:{" "}
                              {formatViTokens(op.held_total_tokens)}
                            </span>
                          ) : null}
                        </div>

                        {op.result_text ? (
                          <p className="mt-2 rounded-lg border border-border/70 bg-surface p-2 text-[11.5px] leading-relaxed text-ink-secondary">
                            {op.result_text}
                          </p>
                        ) : null}

                        {op.status === "unknown" ? (
                          <p className="mt-2 flex items-start gap-1.5 rounded-lg border border-warning/35 bg-warning-bg p-2 text-[11px] text-warning">
                            <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>
                              {op.error_message ||
                                (locale === "vi"
                                  ? "Đang chờ đối soát sau mất kết nối. Phần token đang giữ không bị tự hủy để tránh ghi thiếu hoặc tính lặp."
                                  : "Awaiting reconciliation after disconnect. Held tokens remain protected.")}
                            </span>
                          </p>
                        ) : null}

                        <div className="mt-2 flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setExpandedOpId(expanded ? null : op.id)}
                            className="inline-flex items-center gap-1 text-[10.5px] font-medium text-ink-muted hover:text-primary"
                          >
                            {expanded ? (
                              <ChevronUp className="h-3 w-3" aria-hidden="true" />
                            ) : (
                              <ChevronDown className="h-3 w-3" aria-hidden="true" />
                            )}
                            <span>
                              {locale === "vi"
                                ? `Chi tiết (${op.attempts.length} attempt)`
                                : `Details (${op.attempts.length} attempts)`}
                            </span>
                          </button>

                          {canCancel ? (
                            <button
                              type="button"
                              onClick={() => onCancelOperation(op.id)}
                              className="inline-flex items-center gap-1 text-[10.5px] font-medium text-danger hover:underline"
                            >
                              <XCircle className="h-3 w-3" aria-hidden="true" />
                              <span>{locale === "vi" ? "Hủy thao tác" : "Cancel"}</span>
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
                                #{att.attempt_number} {att.id} · {att.status} · verified{" "}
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
                <p className="py-4 text-center text-[11.5px] text-ink-muted">
                  {locale === "vi"
                    ? "Chưa có lượt gọi AI mô phỏng nào cho phiên bản tài liệu này."
                    : "No simulated AI operations recorded for this version yet."}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Bottom Composer Bar (Real authenticated POST /api/ai/operations) */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!question.trim() || aiSubmitting) return;
            setActiveTab("assistant");
            onRunQa(question.trim());
            setQuestion("");
          }}
          className="border-t border-border bg-surface-muted/70 p-2.5"
        >
          <div className="rounded-xl border border-border bg-surface p-2 focus-within:border-primary">
            <input
              type="text"
              aria-label={locale === "vi" ? "Đặt câu hỏi về tài liệu" : "Ask about this document"}
              placeholder={
                locale === "vi"
                  ? "Hỏi đáp thử qua AI Gateway mô phỏng…"
                  : "Ask via simulated AI Gateway…"
              }
              value={question}
              disabled={aiSubmitting}
              onChange={(e) => setQuestion(e.target.value)}
              className="w-full bg-transparent px-1.5 py-1 text-xs text-ink placeholder:text-ink-muted focus:outline-none"
            />
            <div className="mt-2 flex items-center justify-between gap-2">
              <select
                aria-label="Mô hình AI"
                value={selectedModel}
                disabled={aiSubmitting}
                onChange={(e) => onSelectModel(e.target.value)}
                className="max-w-[175px] rounded-lg border border-border bg-surface-muted px-2 py-1 text-[11px] font-medium text-ink-secondary focus:border-primary focus:outline-none"
              >
                {models.map((m) => (
                  <option key={m.name} value={m.name} disabled={!m.enabled}>
                    {m.name}
                    {!m.enabled ? " (Nâng gói)" : ""}
                  </option>
                ))}
              </select>
              <Button
                type="submit"
                disabled={!question.trim() || aiSubmitting}
                aria-label={locale === "vi" ? "Gửi câu hỏi mô phỏng" : "Send simulated question"}
                className="!min-h-7 !w-7 !rounded-full !p-0"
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
      </section>
    </div>
  );
}
