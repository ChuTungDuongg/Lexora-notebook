"use client";

import Link from "next/link";
import { AlertTriangle, ArrowUpRight, BookOpen, CheckCircle2, Loader2 } from "lucide-react";
import { Badge, BadgeTone, EmptyState } from "@/components/ui";
import { DocumentItem } from "@/lib/api";
import { useLocale } from "@/lib/i18n";
import { cn, formatBytes, formatDateShort } from "@/lib/utils";
import { TranslationProgress } from "./TranslationProgress";

const COVER_GRADIENTS = [
  "from-blue-600 via-indigo-600 to-slate-900",
  "from-orange-500 via-rose-500 to-slate-900",
  "from-indigo-600 via-violet-600 to-slate-900",
  "from-emerald-600 via-teal-600 to-slate-900",
  "from-sky-500 via-blue-600 to-indigo-900",
];

function coverForDoc(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash * 31 + id.charCodeAt(i)) % 997;
  }
  return COVER_GRADIENTS[hash % COVER_GRADIENTS.length];
}

function PdfCoverThumb({
  doc,
  isWorking,
}: {
  doc: DocumentItem;
  isWorking: boolean;
}) {
  return (
    <div
      className={cn(
        "relative flex h-12 w-9 shrink-0 flex-col justify-between overflow-hidden rounded-lg bg-gradient-to-br p-1.5 text-white shadow-sm",
        coverForDoc(doc.id),
      )}
      aria-hidden="true"
    >
      <span className="line-clamp-2 text-[6.5px] leading-[1.15] font-semibold tracking-tight text-white/95">
        {doc.title}
      </span>
      <span className="font-mono text-[6px] font-medium text-white/75">PDF</span>
      {isWorking ? (
        <span className="absolute inset-0 flex items-center justify-center bg-slate-950/45">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-white" />
        </span>
      ) : doc.status === "failed" ? (
        <span className="absolute inset-0 flex items-center justify-center bg-rose-950/65">
          <AlertTriangle className="h-3.5 w-3.5 text-rose-200" />
        </span>
      ) : null}
    </div>
  );
}

function statusMeta(
  doc: DocumentItem,
  locale: "vi" | "en",
): { label: string; tone: BadgeTone; isWorking: boolean; detail?: string } {
  const totalPages = doc.page_count ?? doc.pages ?? 0;
  const processed = doc.pages_processed ?? 0;
  const pStatus = doc.progress_status;

  if (doc.status === "failed" || pStatus === "failed") {
    return {
      label: locale === "vi" ? "Xử lý thất bại" : "Failed",
      tone: "danger",
      isWorking: false,
    };
  }
  if (pStatus === "retry_wait") {
    return {
      label: locale === "vi" ? "Đang thử lại" : "Retrying",
      tone: "warning",
      isWorking: true,
      detail: totalPages ? `${processed}/${totalPages} ${locale === "vi" ? "trang" : "pages"}` : undefined,
    };
  }
  if (doc.status === "processing" || pStatus === "running") {
    return {
      label:
        totalPages > 0
          ? locale === "vi"
            ? `Đang trích xuất · ${processed}/${totalPages}`
            : `Extracting · ${processed}/${totalPages}`
          : locale === "vi"
            ? "Đang trích xuất"
            : "Extracting",
      tone: "warning",
      isWorking: true,
      detail: `${doc.progress_percent ?? 0}%`,
    };
  }
  if (doc.status === "pending" || pStatus === "queued") {
    return {
      label: locale === "vi" ? "Đang chờ xử lý" : "Queued",
      tone: "muted",
      isWorking: true,
    };
  }
  return {
    label: locale === "vi" ? "Sẵn sàng" : "Ready",
    tone: "default",
    isWorking: false,
  };
}

export function DocumentList({
  documents,
  viewMode,
  selectedDocumentId,
  onSelectDocument,
}: {
  documents: DocumentItem[];
  viewMode: "grid" | "list";
  selectedDocumentId: string | null;
  onSelectDocument: (doc: DocumentItem) => void;
}) {
  const { locale } = useLocale();

  if (!documents.length) {
    return (
      <EmptyState
        message={
          locale === "vi"
            ? "Chưa có tài liệu phù hợp. Hãy thử từ khóa khác."
            : "No matching documents found. Try a different search term."
        }
      />
    );
  }

  if (viewMode === "list") {
    return (
      <div className="lx-document-table overflow-x-auto rounded-2xl border border-border bg-surface">
        <table className="w-full border-collapse text-left text-xs">
          <caption className="sr-only">
            {locale === "vi" ? "Danh sách tài liệu PDF" : "PDF documents list"}
          </caption>
          <thead>
            <tr className="border-b border-border bg-surface-muted text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
              <th scope="col" className="px-4 py-3">{locale === "vi" ? "Tên tài liệu" : "Document"}</th>
              <th scope="col" className="px-4 py-3">{locale === "vi" ? "Phiên bản" : "Version"}</th>
              <th scope="col" className="px-4 py-3">{locale === "vi" ? "Trang" : "Pages"}</th>
              <th scope="col" className="px-4 py-3">{locale === "vi" ? "Dung lượng" : "Size"}</th>
              <th scope="col" className="px-4 py-3">{locale === "vi" ? "Trạng thái" : "Status"}</th>
              <th scope="col" className="px-4 py-3">{locale === "vi" ? "Cập nhật" : "Updated"}</th>
              <th scope="col" className="px-4 py-3 text-right">{locale === "vi" ? "Mở" : "Open"}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {documents.map((doc) => {
              const selected = selectedDocumentId === doc.id;
              const st = statusMeta(doc, locale);
              return (
                <tr
                  key={doc.id}
                  onClick={() => onSelectDocument(doc)}
                  className={cn(
                    "cursor-pointer transition-colors",
                    selected ? "bg-primary-soft/65" : "hover:bg-canvas/70",
                  )}
                >
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <PdfCoverThumb doc={doc} isWorking={st.isWorking} />
                      <div className="min-w-0 max-w-[260px]">
                        <p className="truncate font-semibold text-ink" title={doc.title}>
                          {doc.title}
                        </p>
                        <p className="truncate font-mono text-[10.5px] text-ink-muted" title={doc.original_filename}>
                          {doc.original_filename}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 font-mono text-ink-secondary">
                    v{doc.latest_version_number ?? 1}
                  </td>
                  <td className="px-4 py-3 font-mono text-ink-secondary">
                    {doc.page_count ?? doc.pages ?? "—"}
                  </td>
                  <td className="px-4 py-3 font-mono text-ink-secondary">
                    {formatBytes(doc.file_size)}
                  </td>
                  <td className="px-4 py-3">
                    <div className="space-y-1">
                      <Badge tone={st.tone}>{st.label}</Badge>
                      <TranslationProgress versionId={doc.latest_version_id} />
                      {st.isWorking ? (
                        <div className="h-1.5 w-28 overflow-hidden rounded-full bg-canvas-subtle">
                          <div
                            className="h-full rounded-full bg-primary transition-all duration-300"
                            style={{ width: `${Math.max(6, doc.progress_percent ?? 0)}%` }}
                          />
                        </div>
                      ) : null}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-ink-muted">
                    {formatDateShort(doc.updated_at, locale)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`/app/notebooks/${encodeURIComponent(doc.notebook_id)}/documents/${encodeURIComponent(doc.id)}`}
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-[11.5px] font-semibold text-on-primary no-underline transition-colors hover:bg-primary-hover"
                    >
                      <span>{locale === "vi" ? "Đọc PDF" : "Read PDF"}</span>
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {documents.map((doc) => {
        const selected = selectedDocumentId === doc.id;
        const st = statusMeta(doc, locale);
        return (
          <article
            key={doc.id}
            onClick={() => onSelectDocument(doc)}
            className={cn(
              "group flex cursor-pointer flex-col justify-between rounded-2xl border p-4 transition-all duration-150",
              selected
                ? "border-primary bg-primary-soft/45 shadow-sm"
                : "border-border bg-surface hover:border-border-strong hover:shadow-xs",
            )}
          >
            <div>
              <div className="flex items-start justify-between gap-2">
                <PdfCoverThumb doc={doc} isWorking={st.isWorking} />
                <div className="flex flex-wrap items-center justify-end gap-1.5">
                  <Badge tone="muted">v{doc.latest_version_number ?? 1}</Badge>
                  <Badge tone={st.tone}>{st.label}</Badge>
                </div>
              </div>

              <h3 className="mt-3.5 truncate text-[15px] font-semibold text-ink" title={doc.title}>
                {doc.title}
              </h3>
              <p className="mt-0.5 truncate font-mono text-[11px] text-ink-muted" title={doc.original_filename}>
                {doc.original_filename}
              </p>
              <TranslationProgress versionId={doc.latest_version_id} />

              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-secondary">
                <span>
                  {doc.page_count ?? doc.pages ?? "—"} {locale === "vi" ? "trang" : "pages"}
                </span>
                <span>·</span>
                <span className="font-mono">{formatBytes(doc.file_size)}</span>
                {doc.progress_percent !== undefined && doc.progress_percent !== null ? (
                  <>
                    <span>·</span>
                    <span className="inline-flex items-center gap-1 text-primary">
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      {doc.progress_percent}%
                    </span>
                  </>
                ) : null}
              </div>

              {st.isWorking ? (
                <div className="mt-3 space-y-1">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-canvas-subtle">
                    <div
                      className="h-full rounded-full bg-primary transition-all duration-300"
                      style={{ width: `${Math.max(6, doc.progress_percent ?? 0)}%` }}
                    />
                  </div>
                </div>
              ) : null}
            </div>

            <div className="mt-4 flex items-center justify-between border-t border-border/70 pt-3">
              <span className="text-[11px] text-ink-muted">
                {formatDateShort(doc.updated_at, locale)}
              </span>
              <Link
                href={`/app/notebooks/${encodeURIComponent(doc.notebook_id)}/documents/${encodeURIComponent(doc.id)}`}
                onClick={(e) => e.stopPropagation()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-on-primary no-underline transition-colors hover:bg-primary-hover"
              >
                <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{locale === "vi" ? "Mở tài liệu" : "Open document"}</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          </article>
        );
      })}
    </div>
  );
}
