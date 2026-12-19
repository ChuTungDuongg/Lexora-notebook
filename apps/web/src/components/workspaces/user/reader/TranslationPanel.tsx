"use client";
import { useSmartRefresh } from "@/lib/useSmartRefresh";
import { workspaceText } from "@/lib/workspace-copy";
import { useLocale } from "@/lib/i18n";

import { useCallback, useEffect, useRef, useState } from "react";
import { Languages, Pause, Play, RotateCw, Square } from "lucide-react";
import { Badge, Button, Dialog, LoadingState } from "@/components/ui";
import {
  ApiError,
  DocumentTranslation,
  ExtractedPageItem,
  TranslationBlock,
  TranslationEstimate,
  apiFetch,
} from "@/lib/api";

const STATUS: Record<string, string> = {
  waiting_ingestion: "Đang chờ trích xuất",
  queued: "Đang chờ dịch",
  running: "Đang dịch",
  completed: "Đã lưu bản dịch",
  partial: "Đã lưu một phần · còn trang cần OCR",
  paused: "Đã tạm dừng",
  cancelled: "Đã hủy",
  cancel_requested: "Đang hủy có kiểm soát",
  failed: "Dịch thất bại",
  unknown: "Đang xác minh kết quả",
  needs_confirmation: "Cần xác nhận lại ngân sách",
  blocked: "Cần xử lý trước khi tiếp tục",
};
const TERMINAL = [
  "completed",
  "partial",
  "cancelled",
  "failed",
  "paused",
  "unknown",
  "needs_confirmation",
  "blocked",
];
export function TranslationPanel({
  versionId,
  csrfToken,
  currentPage,
  pages,
  models,
  selectedModel,
  onSelectModel,
  onBlock,
  onActiveChange,
  onAccessError,
}: {
  versionId: string;
  csrfToken: string;
  currentPage: number;
  pages: ExtractedPageItem[];
  models?: { name: string; enabled: boolean }[];
  selectedModel?: string;
  onSelectModel?: (model: string) => void;
  onBlock: (block: TranslationBlock) => void;
  onActiveChange: (active:boolean)=>void;
  onAccessError: (e: ApiError) => void;
}) {
  const { locale } = useLocale();
  const t = (text: string) => workspaceText(locale, text);
  const [data, setData] = useState<DocumentTranslation | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [scope, setScope] = useState("full_document");
  const [selected, setSelected] = useState<string[]>([]);
  const [estimate, setEstimate] = useState<TranslationEstimate | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [focusedBlock, setFocusedBlock] = useState<string | null>(null);
  const idempotency = useRef("");
  const blockRefs = useRef(new Map<string, HTMLButtonElement>());
  const endpoint = `/api/document-versions/${encodeURIComponent(versionId)}/translation`;
  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const res = await apiFetch<DocumentTranslation>(endpoint, { signal });
        if (!signal?.aborted) {
          setData(res);
          onActiveChange(!!res.job && !TERMINAL.includes(res.job.status));
          setLoading(false);
        }
        return res;
      } catch (e) {
        if (!signal?.aborted) {
          setLoading(false);
          if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
            setData(null);
            onAccessError(e);
          } else
            setError(
              e instanceof Error ? e.message : "Không thể tải bản dịch đã lưu.",
            );
        }
        return null;
      }
    },
    [endpoint, onAccessError, onActiveChange],
  );
  const refresh = useCallback(async (signal:AbortSignal) => { const result = await load(signal); if (!result && !signal.aborted) throw new Error("Translation refresh failed"); }, [load]);
  useSmartRefresh(refresh, !!data?.job && !TERMINAL.includes(data.job.status), `${versionId}:${revision}`, true);
  useEffect(() => {
    const block = data?.blocks.find((b) => b.page_number === currentPage);
    if (block)
      blockRefs.current
        .get(block.block_id)
        ?.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }, [currentPage, data?.blocks]);
  const prepare = async () => {
    setBusy(true);
    setError("");
    setConfirmed(false);
    setEstimate(null);
    setConfirmOpen(true);
    try {
      const query = new URLSearchParams({ scope });
      if (scope === "page") query.set("page_number", String(currentPage));
      if (scope === "selection") query.set("block_ids", selected.join(","));
      const res = await apiFetch<TranslationEstimate>(
        `${endpoint}-estimate?${query}`,
      );
      setEstimate(res);
      idempotency.current = `translation_${crypto.randomUUID()}`;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Không thể dự toán.");
    } finally {
      setBusy(false);
    }
  };
  const translate = async () => {
    if (!confirmed || !estimate?.available) return;
    setBusy(true);
    setError("");
    try {
      await apiFetch(endpoint, {
        method: "POST",
        headers: { "Idempotency-Key": idempotency.current },
        csrfToken,
        body: JSON.stringify({
          model: "lexora",
          source_language: "en",
          target_language: "vi",
          context: "general",
          scope,
          page_number: scope === "page" ? currentPage : undefined,
          block_ids: scope === "selection" ? selected : undefined,
          confirmed: true,
        }),
      });
      setConfirmOpen(false);
      setRevision((v) => v + 1);
    } catch (e) {
      if (e instanceof ApiError && [401, 403, 404].includes(e.status))
        onAccessError(e);
      setError(e instanceof Error ? e.message : "Không thể bắt đầu dịch.");
    } finally {
      setBusy(false);
    }
  };
  const control = async (action: string) => {
    if (!data?.job) return;
    setBusy(true);
    setError("");
    try {
      await apiFetch(
        `/api/translation-jobs/${encodeURIComponent(data.job.id)}/${action}`,
        { method: "POST", csrfToken },
      );
      setRevision((v) => v + 1);
    } catch (e) {
      if (e instanceof ApiError && [401, 403, 404].includes(e.status))
        onAccessError(e);
      setError(
        e instanceof Error ? e.message : "Không thể đổi trạng thái dịch.",
      );
    } finally {
      setBusy(false);
    }
  };
  const job = data?.job;
  const currentBlocks =
    pages.find((p) => p.page_number === currentPage)?.blocks ?? [];
  return (
    <section
      aria-label={t("Bản dịch đã lưu")}
      className="flex h-full min-h-0 flex-col bg-surface"
      data-testid="persistent-translation-panel"
    >
      <div className="shrink-0 space-y-2.5 border-b border-border px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-6 items-center rounded-md bg-primary-soft px-2 font-mono text-[11px] font-bold text-primary">
              VI
            </span>
            <h2 className="text-sm font-semibold text-ink">
              {locale === "vi" ? "Tiếng Việt" : "Vietnamese"}
            </h2>
            <Badge>
              {job?.is_simulated
                ? locale === "vi"
                  ? "Mô phỏng"
                  : "Mock"
                : job
                  ? t("Provider thật")
                  : t("Chưa dịch")}
            </Badge>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <select
              aria-label={t("Phạm vi dịch")}
              value={scope}
              onChange={(e) => setScope(e.target.value)}
              className="h-8 max-w-[135px] rounded-lg border border-border bg-canvas px-2 text-xs font-medium text-ink-secondary outline-none transition-colors focus:border-primary"
            >
              <option value="full_document">{t("Toàn bộ tài liệu")}</option>
              <option value="page">
                {locale === "vi" ? `Trang ${currentPage}` : `Page ${currentPage}`}
              </option>
              <option value="selection">
                {t("Đoạn chọn")} ({selected.length})
              </option>
            </select>
            {models && models.length > 0 && onSelectModel ? (
              <select
                aria-label={locale === "vi" ? "Chọn mô hình dịch" : "Select translation model"}
                value={selectedModel ?? models[0]?.name ?? ""}
                onChange={(e) => onSelectModel(e.target.value)}
                className="h-8 max-w-[135px] rounded-lg border border-border bg-canvas px-2 text-xs font-medium text-ink outline-none transition-colors focus:border-primary"
              >
                {models.map((m) => (
                  <option key={m.name} value={m.name} disabled={!m.enabled}>
                    {m.name}
                    {!m.enabled ? (locale === "vi" ? " (Khóa)" : " (Locked)") : ""}
                  </option>
                ))}
              </select>
            ) : null}
            <Button
              disabled={
                busy ||
                (scope === "selection" && !selected.length) ||
                (!!job && !TERMINAL.includes(job.status))
              }
              onClick={() => void prepare()}
              variant={data?.blocks.length ? "secondary" : "primary"}
              className="!min-h-8 !rounded-lg !px-3 !text-xs"
            >
              {data?.blocks.length ? (
                <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Languages className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {data?.blocks.length
                  ? locale === "vi"
                    ? "Dịch lại"
                    : "Retranslate"
                  : locale === "vi"
                    ? "Dịch PDF"
                    : "Translate"}
              </span>
            </Button>
          </div>
        </div>

        {scope === "selection" ? (
          <div className="rounded-xl border border-border bg-canvas/50 p-3 text-xs">
            <p className="font-medium text-primary">
              {locale === "vi" ? "Chọn khối chữ trang" : "Select blocks on page"} {currentPage}
            </p>
            <div className="mt-2 max-h-32 space-y-1.5 overflow-y-auto">
              {currentBlocks.map((b) => (
                <label key={b.id} className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-0.5 accent-primary"
                    checked={selected.includes(b.id)}
                    onChange={(e) =>
                      setSelected(
                        e.target.checked
                          ? [...selected, b.id]
                          : selected.filter((id) => id !== b.id),
                      )
                    }
                  />
                  <span className="line-clamp-2 text-ink-secondary">{b.text}</span>
                </label>
              ))}
              {!currentBlocks.length ? (
                <p className="text-ink-muted">
                  {t("Trang này chưa có khối chữ để dịch.")}
                </p>
              ) : null}
            </div>
          </div>
        ) : null}

        {job ? (
          <div
            className="space-y-2 rounded-xl border border-border bg-canvas/60 px-3.5 py-2.5 text-xs"
            role="status"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  tone={
                    job.status === "completed"
                      ? "default"
                      : job.status === "unknown" || job.status === "failed"
                        ? "warning"
                        : "muted"
                  }
                >
                  {t(STATUS[job.status] ?? job.status)}
                </Badge>
                <span className="font-mono text-[11px] text-ink-muted">
                  {job.status === "completed"
                    ? `${t("Anh → Việt")} · ${job.model}`
                    : locale === "vi"
                      ? `Đã xử lý ${job.completed_batches}/${job.total_batches} phần (${job.total_batches > 0 ? Math.round((job.completed_batches / job.total_batches) * 100) : 0}%)`
                      : `${job.completed_batches}/${job.total_batches} parts (${job.total_batches > 0 ? Math.round((job.completed_batches / job.total_batches) * 100) : 0}%)`}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                {!TERMINAL.includes(job.status) ? (
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void control("pause")}
                    className="!min-h-7 !rounded-lg !px-2.5 !text-[11px]"
                  >
                    <Pause size={11} aria-hidden />
                    {t("Tạm dừng")}
                  </Button>
                ) : null}
                {job.status === "paused" ? (
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void control("resume")}
                    className="!min-h-7 !rounded-lg !px-2.5 !text-[11px]"
                  >
                    <Play size={11} aria-hidden />
                    {t("Tiếp tục")}
                  </Button>
                ) : null}
                {!["completed", "cancelled", "failed"].includes(job.status) ? (
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void control("cancel")}
                    className="!min-h-7 !rounded-lg !px-2.5 !text-[11px]"
                  >
                    <Square size={11} aria-hidden />
                    {t("Hủy dịch")}
                  </Button>
                ) : null}
              </div>
            </div>

            {job.total_batches > 0 && !TERMINAL.includes(job.status) ? (
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-border">
                <div
                  className="h-full rounded-full bg-primary transition-all"
                  style={{
                    width: `${Math.min(100, Math.round((job.completed_batches / job.total_batches) * 100))}%`,
                  }}
                />
              </div>
            ) : null}

            {job.error_message || job.status === "unknown" ? (
              <p
                role="alert"
                className="rounded-lg border border-warning/30 bg-warning-bg px-3 py-2 text-[11.5px] leading-5 text-ink"
              >
                {job.status === "unknown"
                  ? locale === "vi"
                    ? "Kết nối tới máy chủ dịch tạm thời gián đoạn. Hệ thống đang đối soát tự động và đảm bảo không tính phí lặp — bạn vẫn đọc được bản gốc bình thường."
                    : "Connection to the translation service was interrupted. Your balance is protected against duplicate charges while we reconcile."
                  : locale === "vi"
                    ? "Không thể hoàn tất lượt dịch này. Bạn có thể bấm Dịch lại sau ít phút."
                    : "Could not complete this translation. Please try again shortly."}
              </p>
            ) : null}
          </div>
        ) : null}
        {error ? (
          <p
            role="alert"
            className="rounded-lg border border-danger/25 bg-danger-bg px-3 py-2 text-xs text-danger"
          >
            {error}
          </p>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 lg:px-7">
        {loading ? (
          <LoadingState />
        ) : !data?.blocks.length ? (
          <div className="rounded-xl border border-dashed border-border p-5 text-sm text-ink-secondary">
            <p className="font-medium text-ink">
              {job
                ? t("Đang chờ kết quả dịch được lưu")
                : t("Chưa có bản dịch đã lưu")}
            </p>
            <p className="mt-2 text-xs leading-relaxed">
              {t("Bản gốc vẫn đọc được. Sau khi dịch xong, mở lại tài liệu sẽ dùng bản đã lưu và không tự tính phí lần nữa.")}
            </p>
          </div>
        ) : (
          <div className="space-y-1">
            {data.blocks.map((block, index) => (
              <div key={`${block.page_number}-${block.block_id}`}>
                {index === 0 ||
                data.blocks[index - 1].page_number !== block.page_number ? (
                  <h3 className="mb-2 mt-5 border-b border-border pb-2 text-xs font-medium text-ink-muted first:mt-0">
                    {t("Trang")} {block.page_number}
                  </h3>
                ) : null}
                <button
                  type="button"
                  ref={(el) => {
                    if (el) blockRefs.current.set(block.block_id, el);
                    else blockRefs.current.delete(block.block_id);
                  }}
                  onClick={() => {
                    setFocusedBlock(block.block_id);
                    onBlock(block);
                  }}
                  className={`w-full border-l-2 px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-primary ${focusedBlock === block.block_id ? "border-primary bg-primary-soft/50" : "border-transparent bg-transparent hover:bg-canvas"}`}
                  aria-label={locale === "vi" ? `Đối chiếu đoạn ${block.block_id}, trang ${block.page_number}` : `Compare block ${block.block_id}, page ${block.page_number}`}
                >
                  <span className="block whitespace-pre-wrap text-[15px] font-normal leading-7 text-ink">
                    {block.is_simulated ? block.target_text.replace(/^\[Mô phỏng[^\]]*\]\s*/u, "") : block.target_text}
                  </span>
                </button>
              </div>
            ))}
          </div>
        )}
        {data?.needs_ocr_pages.length ? (
          <p className="mt-4 rounded-xl border border-warning/30 bg-warning-bg p-3 text-xs text-warning">
            {locale === "vi" ? "Cần OCR ở trang" : "OCR required on pages"} {data.needs_ocr_pages.join(", ")}. {locale === "vi" ? "Các trang này chưa được dịch." : "These pages have not been translated."}
          </p>
        ) : null}
      </div>
      <Dialog
        open={confirmOpen}
        title={t("Xác nhận dịch tài liệu")}
        onClose={() => setConfirmOpen(false)}
      >
        <div className="space-y-4 py-2 text-sm">
          <p>
            {t("Anh → Việt")} ·{" "}
            {scope === "full_document"
              ? (locale === "vi" ? "Toàn bộ PDF" : "Full PDF")
              : scope === "page"
                ? `${t("Trang")} ${currentPage}`
                : `${selected.length} ${locale === "vi" ? "khối chữ đã chọn" : "selected blocks"}`}{" "}
            · {locale === "vi" ? "Ngữ cảnh tổng quát" : "General context"} · Lexora AI
          </p>
          {busy && !estimate ? (
            <p role="status">{t("Đang dự toán theo nội dung…")}</p>
          ) : estimate ? (
            <>
              <p>
                {locale === "vi" ? "Dự toán giữ:" : "Estimated reservation:"}{" "}
                <strong>
                  {estimate.estimated_tokens.toLocaleString("vi-VN")} token
                </strong>{" "}
                · {estimate.provider_mode}
              </p>
              <p className="text-xs text-ink-secondary">
                {estimate.external_processing
                  ? t(
                      "Khối chữ trong phạm vi này được gửi tới provider phía máy chủ. Bản gốc được giữ lại nếu dịch thất bại.",
                    )
                  : t(
                      "Chế độ mô phỏng cục bộ; kết quả không phải bản dịch thật, không gọi API trả phí.",
                    )}
              </p>
              {estimate.available ? (
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-1 accent-primary"
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                  />
                  <span>
                    {t("Tôi đồng ý phạm vi, mô hình và ngân sách trên.")}
                  </span>
                </label>
              ) : (
                <p role="alert" className="text-danger">
                  {estimate.unavailable_reason ??
                    t(
                      "Provider chưa sẵn sàng. Kiểm tra credential và ngân sách ở máy chủ.",
                    )}
                </p>
              )}
            </>
          ) : null}
          {error ? (
            <p role="alert" className="text-danger">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => setConfirmOpen(false)}
            >
              {t("Để sau")}
            </Button>
            <Button
              disabled={busy || !confirmed || !estimate?.available}
              onClick={() => void translate()}
            >
              {t("Bắt đầu dịch")}
            </Button>
          </div>
        </div>
      </Dialog>
    </section>
  );
}
