"use client";

import Link from "next/link";
import {
  ArrowUpRight,
  BookOpen,
  ChevronsRight,
  Coins,
  FileText,
  Folder,
  HardDrive,
  ShieldCheck,
} from "lucide-react";
import { Badge, Button } from "@/components/ui";
import { DocumentItem, NotebookItem, UserQuotaResponse } from "@/lib/api";
import { useLocale } from "@/lib/i18n";
import { formatBytes, formatTimestamp } from "@/lib/utils";

export function DocumentInfoPanel({
  selectedNotebook,
  selectedDocument,
  totalNotebooks,
  totalDocuments,
  totalStorageBytes,
  quota,
  onCollapse,
  onOpenNotebook,
  onRenameNotebook,
}: {
  selectedNotebook: NotebookItem | null;
  selectedDocument: DocumentItem | null;
  totalNotebooks: number;
  totalDocuments: number;
  totalStorageBytes: number;
  quota?: UserQuotaResponse | null;
  onCollapse?: () => void;
  onOpenNotebook: (notebookId: string) => void;
  onRenameNotebook: (notebook: NotebookItem) => void;
}) {
  const { locale } = useLocale();
  const storageCapBytes = 50 * 1024 * 1024; // 50 MB reference visual scale
  const displayBytes = selectedDocument
    ? selectedDocument.file_size ?? 0
    : selectedNotebook
      ? selectedNotebook.total_file_size
      : totalStorageBytes;
  const barPercent = Math.min(100, Math.max(4, Math.round((displayBytes / storageCapBytes) * 100)));

  return (
    <div className="flex h-full flex-col bg-surface text-ink">
      <div className="flex h-14 items-center justify-between border-b border-border px-4">
        <h2 className="text-sm font-semibold text-ink">
          {locale === "vi" ? "Thông tin" : "Info"}
        </h2>
        {onCollapse ? (
          <button
            type="button"
            onClick={onCollapse}
            aria-label={locale === "vi" ? "Thu gọn bảng thông tin" : "Collapse info panel"}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-canvas hover:text-ink"
          >
            <ChevronsRight className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto p-4">
        {/* Compact Storage / Count Metrics */}
        <div className="grid grid-cols-1 gap-2.5">
          <div className="rounded-xl border border-border bg-surface-muted p-3.5">
            <div className="flex items-center justify-between text-xs text-ink-muted">
              <span>{locale === "vi" ? "Tài liệu lưu trữ" : "Stored documents"}</span>
              <HardDrive className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            </div>
            <p className="mt-1.5 font-mono text-lg font-semibold text-ink">
              {formatBytes(displayBytes)}
            </p>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-canvas-subtle">
              <div
                className="h-full rounded-full bg-primary transition-all duration-300"
                style={{ width: `${barPercent}%` }}
              />
            </div>
            <p className="mt-1.5 text-[11px] text-ink-muted">
              {quota && quota.upload_usage.upload_limit !== null
                ? locale === "vi"
                  ? `Lượt PDF kỳ ${quota.billing_period}: ${quota.upload_usage.used_uploads}/${quota.upload_usage.upload_limit} (tách biệt sổ token AI)`
                  : `PDF uploads (${quota.billing_period}): ${quota.upload_usage.used_uploads}/${quota.upload_usage.upload_limit} (separate from AI tokens)`
                : locale === "vi"
                  ? "Dung lượng PDF riêng tư (tách biệt hạn mức token AI)"
                  : "Private PDF storage (separate from AI token quota)"}
            </p>
          </div>

          {quota ? (
            <div className="rounded-xl border border-border bg-surface-muted p-3.5">
              <div className="flex items-center justify-between text-xs text-ink-muted">
                <span>
                  {locale === "vi"
                    ? `Sổ token (${quota.plan_code.toUpperCase()})`
                    : `Token Ledger (${quota.plan_code.toUpperCase()})`}
                </span>
                <Coins className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              </div>
              <p className="mt-1.5 font-mono text-sm font-semibold text-ink">
                {quota.available_tokens.toLocaleString("vi-VN")} /{" "}
                {quota.plan_tokens.toLocaleString("vi-VN")}
              </p>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-canvas-subtle">
                <div
                  className="h-full rounded-full bg-primary transition-all duration-300"
                  style={{
                    width: `${
                      quota.plan_tokens > 0
                        ? Math.min(
                            100,
                            Math.round(
                              ((quota.settled_tokens + quota.held_tokens) / quota.plan_tokens) * 100,
                            ),
                          )
                        : 0
                    }%`,
                  }}
                />
              </div>
              <p className="mt-1.5 text-[11px] leading-snug text-ink-secondary">
                {quota.status_summary_vi}
              </p>
              {quota.held_tokens > 0 ? (
                <p className="mt-1 font-mono text-[10.5px] text-warning">
                  {locale === "vi"
                    ? `Đang giữ chỗ: ${quota.held_tokens.toLocaleString("vi-VN")} token`
                    : `Held: ${quota.held_tokens.toLocaleString("vi-VN")} tokens`}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* Selected Document View */}
        {selectedDocument ? (
          <div className="space-y-4">
            <div className="flex items-start gap-3">
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary">
                <FileText className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink">{selectedDocument.title}</p>
                <p className="truncate font-mono text-[11px] text-ink-muted">
                  {selectedDocument.original_filename}
                </p>
              </div>
            </div>

            <div className="space-y-2 border-t border-border pt-3.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                {locale === "vi" ? "Thuộc tính tài liệu" : "Document properties"}
              </h3>
              <dl className="space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-muted">{locale === "vi" ? "Trạng thái" : "Status"}</dt>
                  <dd>
                    <Badge
                      tone={
                        selectedDocument.status === "failed"
                          ? "danger"
                          : selectedDocument.status === "processing"
                            ? "warning"
                            : selectedDocument.status === "pending"
                              ? "muted"
                              : "default"
                      }
                    >
                      {selectedDocument.status === "ready"
                        ? locale === "vi"
                          ? "Sẵn sàng"
                          : "Ready"
                        : selectedDocument.status === "processing"
                          ? locale === "vi"
                            ? `Đang trích xuất (${selectedDocument.progress_percent ?? 0}%)`
                            : `Extracting (${selectedDocument.progress_percent ?? 0}%)`
                          : selectedDocument.status === "pending"
                            ? locale === "vi"
                              ? "Đang chờ xử lý"
                              : "Queued"
                            : selectedDocument.status === "failed"
                              ? locale === "vi"
                                ? "Thất bại"
                                : "Failed"
                              : selectedDocument.status}
                    </Badge>
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-muted">{locale === "vi" ? "Phiên bản" : "Version"}</dt>
                  <dd className="font-mono font-medium text-ink">
                    v{selectedDocument.latest_version_number ?? 1}
                    {selectedDocument.version_count && selectedDocument.version_count > 1
                      ? ` (${selectedDocument.version_count})`
                      : ""}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-muted">{locale === "vi" ? "Số trang" : "Pages"}</dt>
                  <dd className="font-mono font-medium text-ink">
                    {selectedDocument.page_count ?? selectedDocument.pages ?? "—"}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-muted">{locale === "vi" ? "Kích thước" : "File size"}</dt>
                  <dd className="font-mono font-medium text-ink">
                    {formatBytes(selectedDocument.file_size)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-muted">{locale === "vi" ? "Cập nhật" : "Updated"}</dt>
                  <dd className="font-medium text-ink">
                    {formatTimestamp(selectedDocument.updated_at, locale)}
                  </dd>
                </div>
              </dl>
            </div>

            <Link
              href={`/app/notebooks/${encodeURIComponent(selectedDocument.notebook_id)}/documents/${encodeURIComponent(selectedDocument.id)}`}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-xs font-semibold text-on-primary no-underline transition-colors hover:bg-primary-hover"
            >
              <BookOpen className="h-4 w-4" aria-hidden="true" />
              <span>{locale === "vi" ? "Mở trình đọc PDF" : "Open PDF Reader"}</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        ) : selectedNotebook ? (
          <div className="space-y-4">
            <div className="flex items-start gap-3">
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary">
                <Folder className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink">{selectedNotebook.title}</p>
                <p className="mt-0.5 text-xs leading-relaxed text-ink-secondary">
                  {selectedNotebook.description ||
                    (locale === "vi" ? "Notebook riêng tư thuộc sở hữu của bạn." : "Your private notebook.")}
                </p>
              </div>
            </div>

            <div className="space-y-2 border-t border-border pt-3.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                {locale === "vi" ? "Thuộc tính notebook" : "Notebook properties"}
              </h3>
              <dl className="space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-muted">{locale === "vi" ? "Tài liệu" : "Documents"}</dt>
                  <dd className="font-mono font-medium text-ink">
                    {selectedNotebook.document_count}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-muted">{locale === "vi" ? "Dung lượng" : "Total size"}</dt>
                  <dd className="font-mono font-medium text-ink">
                    {formatBytes(selectedNotebook.total_file_size)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-muted">{locale === "vi" ? "Ngày tạo" : "Created"}</dt>
                  <dd className="font-medium text-ink">
                    {formatTimestamp(selectedNotebook.created_at, locale)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-muted">{locale === "vi" ? "Cập nhật cuối" : "Last modified"}</dt>
                  <dd className="font-medium text-ink">
                    {formatTimestamp(selectedNotebook.updated_at, locale)}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="flex flex-col gap-2">
              <Button onClick={() => onOpenNotebook(selectedNotebook.id)} className="w-full">
                {locale === "vi" ? "Mở notebook" : "Open notebook"}
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </Button>
              <Button
                variant="secondary"
                onClick={() => onRenameNotebook(selectedNotebook)}
                className="w-full"
              >
                {locale === "vi" ? "Đổi tên notebook" : "Rename notebook"}
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3 border-t border-border pt-3.5 text-xs text-ink-secondary">
            <h3 className="font-semibold uppercase tracking-wider text-ink-muted">
              {locale === "vi" ? "Tổng quan thư viện" : "Library summary"}
            </h3>
            <dl className="space-y-2">
              <div className="flex items-center justify-between">
                <dt className="text-ink-muted">Notebooks</dt>
                <dd className="font-mono font-semibold text-ink">{totalNotebooks}</dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-ink-muted">{locale === "vi" ? "Tài liệu PDF" : "PDF documents"}</dt>
                <dd className="font-mono font-semibold text-ink">{totalDocuments}</dd>
              </div>
            </dl>
            <p className="leading-relaxed text-ink-muted">
              {locale === "vi"
                ? "Chọn một notebook hoặc tài liệu PDF để xem chi tiết thuộc tính và mở nhanh."
                : "Select any notebook or PDF document to inspect properties and open quickly."}
            </p>
          </div>
        )}
      </div>

      {/* Isolation footer */}
      <div className="border-t border-border px-4 py-3 text-[11px] text-ink-muted">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
          <span>
            {locale === "vi"
              ? "Cô lập thư viện & xác thực quyền ở máy chủ"
              : "Server-enforced personal library isolation"}
          </span>
        </div>
      </div>
    </div>
  );
}
