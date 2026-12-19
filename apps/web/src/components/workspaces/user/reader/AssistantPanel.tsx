"use client";

import { useState } from "react";
import {
  AlertTriangle,
  ArrowUp,
  CheckCircle2,
  Download,
  FileCheck2,
  Layers,
  Loader2,
  Quote,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { Badge, Button } from "@/components/ui";
import {
  CitationItem,
  DocumentVersionItem,
  ExtractedPageItem,
  ProcessingProgressItem,
  documentVersionContentUrl,
} from "@/lib/api";
import { useLocale } from "@/lib/i18n";
import { cn, formatBytes, formatTimestamp } from "@/lib/utils";

export function AssistantPanel({
  versions,
  activeVersion,
  progress,
  citations,
  extractedPages,
  verifiedCitation,
  models,
  selectedModel,
  onSelectModel,
  onSelectVersion,
  onInspectCitation,
  onRefreshProgress,
}: {
  versions: DocumentVersionItem[];
  activeVersion: DocumentVersionItem;
  progress: ProcessingProgressItem | null;
  citations: CitationItem[];
  extractedPages: ExtractedPageItem[];
  verifiedCitation: CitationItem | null;
  models: { name: string; enabled: boolean }[];
  selectedModel: string;
  onSelectModel: (name: string) => void;
  onSelectVersion: (version: DocumentVersionItem) => void;
  onInspectCitation: (citation: CitationItem) => void;
  onRefreshProgress: () => void;
}) {
  const { locale } = useLocale();
  const [activeTab, setActiveTab] = useState<"citations" | "extracted" | "assistant">(
    citations.length > 0 ? "citations" : "extracted",
  );
  const [question, setQuestion] = useState("");
  const [previewNote, setPreviewNote] = useState("");

  const isRunning =
    progress?.status === "queued" ||
    progress?.status === "running" ||
    progress?.status === "retry_wait";
  const isFailed = progress?.status === "failed" || activeVersion.status === "failed";
  const needsOcr = progress?.stage === "completed_needs_ocr";

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 bg-canvas p-3">
      {/* Top Status & Version Card (inspired by Ref 03 top right card — Lexora Emerald) */}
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
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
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

        {/* Authorized Processing Progress */}
        {progress ? (
          <div className="mt-3 rounded-xl border border-border/80 bg-surface-muted p-2.5 text-xs">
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
              <span>{locale === "vi" ? "Trợ lý AI" : "AI"}</span>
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
            <div className="flex h-full flex-col justify-between gap-4">
              <div className="flex flex-1 flex-col items-center justify-center px-3 py-6 text-center">
                <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-primary-soft text-primary">
                  <ShieldCheck className="h-6 w-6" aria-hidden="true" />
                </span>
                <p className="mt-3 text-xs font-semibold text-ink">
                  {locale === "vi"
                    ? "Không gian hỏi đáp tài liệu (Bản xem trước Day 03)"
                    : "Document Q&A Workspace (Day 03 Preview)"}
                </p>
                <p className="mt-1.5 max-w-[240px] text-[11.5px] leading-relaxed text-ink-muted">
                  {locale === "vi"
                    ? "Pipeline RAG & AI Gateway sẽ kết nối ở Sprint 02. Hiện chưa gửi nội dung tài liệu ra mô hình AI ngoài."
                    : "RAG & AI Gateway connect in Sprint 02. No document text is sent to external AI APIs yet."}
                </p>
                {previewNote ? (
                  <div
                    role="status"
                    className="mt-4 w-full rounded-xl border border-border bg-surface-muted p-3 text-left text-xs text-ink-secondary"
                  >
                    {previewNote}
                  </div>
                ) : null}
              </div>
            </div>
          )}
        </div>

        {/* Bottom Composer Bar (Ref 03 structure, Lexora Emerald accent) */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!question.trim()) return;
            setActiveTab("assistant");
            setPreviewNote(
              locale === "vi"
                ? `Mô phỏng P0 (${selectedModel}): Chưa kết nối LLM ở Day 03. Vui lòng mở tab Trích dẫn nguồn để đối chiếu đoạn trích đã xác thực từ tài liệu gốc.`
                : `P0 Preview (${selectedModel}): Live LLM Q&A is scheduled for Sprint 02. Use the Citations tab to verify authorized excerpts.`,
            );
            setQuestion("");
          }}
          className="border-t border-border bg-surface-muted/70 p-2.5"
        >
          <div className="rounded-xl border border-border bg-surface p-2 focus-within:border-primary">
            <input
              type="text"
              aria-label={locale === "vi" ? "Đặt câu hỏi về tài liệu" : "Ask about this document"}
              placeholder={
                locale === "vi" ? "Hỏi về tài liệu này (P0 preview)…" : "Ask about this document…"
              }
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              className="w-full bg-transparent px-1.5 py-1 text-xs text-ink placeholder:text-ink-muted focus:outline-none"
            />
            <div className="mt-2 flex items-center justify-between gap-2">
              <select
                aria-label="Mô hình AI"
                value={selectedModel}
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
                disabled={!question.trim()}
                aria-label={locale === "vi" ? "Gửi câu hỏi mô phỏng" : "Send preview question"}
                className="!min-h-7 !w-7 !rounded-full !p-0"
              >
                <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
          </div>
        </form>
      </section>
    </div>
  );
}
