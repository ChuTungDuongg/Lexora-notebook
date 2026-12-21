"use client";

import { useState } from "react";
import {
  AlertCircle,
  Columns2,
  Download,
  FileText,
  Languages,
  Loader2,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui";
import {
  ApiError,
  documentVersionContentUrl,
  fetchDocumentTranslationExportPdf,
  type TranslationExportFormat,
} from "@/lib/api";
import { cn } from "@/lib/utils";

export interface TranslationDownloadStatus {
  ready: boolean;
  status: string | null;
  jobId: string | null;
  isSimulated: boolean;
  hasBlocks: boolean;
}

function sanitizeFilenameStem(raw: string): string {
  const cleaned = raw
    .normalize("NFC")
    .replace(/\.pdf$/i, "")
    .replace(/[<>:"/\\|?*\u0000-\u001F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.slice(0, 120) || "document";
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function ReaderDownloadMenu({
  versionId,
  documentTitle,
  locale,
  translationStatus,
  /** True only when backend GET /api/document-versions/{version_id}/translation/export is deployed. */
  exportEndpointSupported = false,
  className,
}: {
  versionId: string;
  documentTitle: string;
  locale: "vi" | "en";
  translationStatus?: TranslationDownloadStatus | null;
  exportEndpointSupported?: boolean;
  className?: string;
}) {
  const vi = locale === "vi";
  const [open, setOpen] = useState(false);
  const [downloadingKey, setDownloadingKey] = useState<
    null | "original" | "vi" | "bilingual"
  >(null);
  const [errorMsg, setErrorMsg] = useState("");

  const stem = sanitizeFilenameStem(documentTitle);
  const originalName = `${stem}.pdf`;
  const viName = `${stem}-VI.pdf`;
  const bilingualName = `${stem}-EN-VI.pdf`;

  const translationReady = Boolean(
    translationStatus?.ready &&
      translationStatus.hasBlocks &&
      !translationStatus.isSimulated,
  );
  const canExportTranslated = translationReady && exportEndpointSupported;

  const unavailableReason = !translationReady
    ? translationStatus?.status &&
      ["queued", "running", "waiting_ingestion", "paused"].includes(
        translationStatus.status,
      )
      ? vi
        ? "Đang dịch — chờ hoàn tất"
        : "Translating — wait until finished"
      : vi
        ? "Chưa có bản dịch hoàn tất"
        : "Translation not completed yet"
    : !exportEndpointSupported
      ? vi
        ? "Chờ backend hỗ trợ xuất PDF"
        : "Pending backend PDF export API"
      : "";

  const handleDownloadOriginal = async () => {
    if (downloadingKey) return;
    setErrorMsg("");
    setDownloadingKey("original");
    try {
      const response = await fetch(documentVersionContentUrl(versionId, true), {
        method: "GET",
        credentials: "include",
        cache: "no-store",
      });
      if (!response.ok) {
        throw new Error(
          vi
            ? `Không thể tải PDF gốc (${response.status}).`
            : `Failed to download original PDF (${response.status}).`,
        );
      }
      const blob = await response.blob();
      triggerBlobDownload(blob, originalName);
      setOpen(false);
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : vi
            ? "Không thể tải PDF gốc."
            : "Unable to download original PDF.",
      );
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleDownloadExport = async (format: TranslationExportFormat) => {
    if (downloadingKey || !canExportTranslated) return;
    setErrorMsg("");
    setDownloadingKey(format);
    try {
      const blob = await fetchDocumentTranslationExportPdf(versionId, {
        format,
        jobId: translationStatus?.jobId,
      });
      triggerBlobDownload(blob, format === "vi" ? viName : bilingualName);
      setOpen(false);
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : vi
              ? "Không thể xuất tệp PDF."
              : "Unable to export PDF.",
        );
      }
    } finally {
      setDownloadingKey(null);
    }
  };

  const isBusy = downloadingKey !== null;

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-testid="reader-download-trigger"
          aria-label={vi ? "Tùy chọn tải xuống PDF" : "PDF download options"}
          title={vi ? "Tải xuống PDF" : "Download PDF"}
          className={cn(
            "inline-flex h-9 w-9 items-center justify-center rounded-xl text-ink-secondary transition-colors hover:bg-canvas hover:text-ink",
            open && "bg-primary-soft text-primary",
            className,
          )}
        >
          {isBusy ? (
            <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
          ) : (
            <Download className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="end"
        sideOffset={8}
        data-testid="reader-download-popover"
        className="!w-[268px] !rounded-[15px] !border !border-border !bg-surface !p-1.5 !shadow-md"
      >
        <div className="px-2.5 pt-1 pb-1.5">
          <p className="text-[11px] font-semibold tracking-tight text-ink-muted">
            {vi ? "Tải xuống PDF" : "Download PDF"}
          </p>
        </div>

        {/* 1. Original PDF */}
        <DropdownMenuItem
          disabled={isBusy}
          data-testid="reader-download-original"
          onSelect={(e) => {
            e.preventDefault();
            void handleDownloadOriginal();
          }}
          className="flex cursor-pointer items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors focus:bg-canvas"
        >
          <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary">
            {downloadingKey === "original" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-xs font-semibold text-ink">
              {vi ? "Bản gốc" : "Original"}
            </span>
            <span className="mt-0.5 block text-[11px] leading-snug text-ink-muted">
              {vi ? "Tải xuống PDF nguyên bản" : "Download original PDF"}
            </span>
          </span>
        </DropdownMenuItem>

        {/* 2. Translated PDF (VI) */}
        <DropdownMenuItem
          disabled={isBusy || !canExportTranslated}
          data-testid="reader-download-vi"
          onSelect={(e) => {
            e.preventDefault();
            void handleDownloadExport("vi");
          }}
          className={cn(
            "mt-0.5 flex items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors",
            canExportTranslated
              ? "cursor-pointer focus:bg-canvas"
              : "cursor-not-allowed opacity-60",
          )}
        >
          <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-canvas text-ink-secondary">
            {downloadingKey === "vi" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" aria-hidden="true" />
            ) : (
              <Languages className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-xs font-semibold text-ink">
              {vi ? "Bản dịch" : "Translation"}
            </span>
            <span className="mt-0.5 block text-[11px] leading-snug text-ink-muted">
              {canExportTranslated
                ? vi
                  ? "PDF đã dịch sang tiếng Việt"
                  : "Translated Vietnamese PDF"
                : unavailableReason}
            </span>
          </span>
        </DropdownMenuItem>

        {/* 3. Bilingual Side-by-Side PDF (EN - VI) */}
        <DropdownMenuItem
          disabled={isBusy || !canExportTranslated}
          data-testid="reader-download-bilingual"
          onSelect={(e) => {
            e.preventDefault();
            void handleDownloadExport("bilingual");
          }}
          className={cn(
            "mt-0.5 flex items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors",
            canExportTranslated
              ? "cursor-pointer focus:bg-canvas"
              : "cursor-not-allowed opacity-60",
          )}
        >
          <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-canvas text-ink-secondary">
            {downloadingKey === "bilingual" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" aria-hidden="true" />
            ) : (
              <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-xs font-semibold text-ink">
              {vi ? "Bản song ngữ" : "Bilingual"}
            </span>
            <span className="mt-0.5 block text-[11px] leading-snug text-ink-muted">
              {canExportTranslated
                ? vi
                  ? "PDF đối chiếu Anh – Việt đặt cạnh nhau"
                  : "Side-by-side EN – VI comparison PDF"
                : unavailableReason}
            </span>
          </span>
        </DropdownMenuItem>

        {errorMsg ? (
          <div
            role="alert"
            data-testid="reader-download-error"
            className="mt-1.5 flex items-start gap-1.5 rounded-xl border border-danger/30 bg-danger-bg px-2.5 py-2 text-[11px] leading-snug text-danger"
          >
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
