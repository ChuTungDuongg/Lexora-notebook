"use client";
import { workspaceText } from "@/lib/workspace-copy";

import { DragEvent, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  FileUp,
  Loader2,
  RotateCcw,
  ShieldCheck,
  X,
} from "lucide-react";
import { Badge, Button, Dialog, Input } from "@/components/ui";
import {
  ApiError,
  NotebookItem,
  UploadDocumentResponse,
  UploadUsageSummary,
  UserQuotaResponse,
  TranslationEstimate,
  estimateUploadTranslation,
  uploadNotebookPdf,
} from "@/lib/api";
import { useLocale } from "@/lib/i18n";
import {
  MAX_CUSTOM_CONTEXT_LENGTH,
  TRANSLATION_CONTEXT_PRESETS,
  TranslationContextPreset,
  formatContextLabel,
  formatFallbackNotice,
  validateContextInput,
} from "@/lib/translation-context";
import { cn, formatBytes } from "@/lib/utils";

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB client preview cap (re-checked server-side)

function generateOperationKey(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return `op_${crypto.randomUUID().replace(/-/g, "")}`;
  }
  return `op_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

export function UploadPdfDialog({
  open,
  notebooks,
  defaultNotebookId,
  csrfToken,
  userId,
  usage,
  quota,
  onClose,
  onUploaded,
}: {
  open: boolean;
  notebooks: NotebookItem[];
  defaultNotebookId: string | null;
  csrfToken: string;
  userId: string;
  usage: UploadUsageSummary | null;
  quota?: UserQuotaResponse | null;
  onClose: () => void;
  onUploaded: (result: UploadDocumentResponse) => void;
}) {
  const { locale } = useLocale();
  const t = (text: string) => workspaceText(locale, text);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const errorBoxRef = useRef<HTMLDivElement>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);

  const [targetNotebookId, setTargetNotebookId] = useState<string>(
    defaultNotebookId || notebooks[0]?.id || "",
  );
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [customTitle, setCustomTitle] = useState("");
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() =>
    generateOperationKey(),
  );
  const [errorMsg, setErrorMsg] = useState("");
  const [errorCode, setErrorCode] = useState("");
  const [canRetry, setCanRetry] = useState(false);
  const [abortedNotice, setAbortedNotice] = useState("");
  const [autoTranslate, setAutoTranslate] = useState(false);
  const [rememberChoice, setRememberChoice] = useState(false);
  const [contextPreset, setContextPreset] =
    useState<TranslationContextPreset>("general");
  const [customContext, setCustomContext] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [estimate, setEstimate] = useState<TranslationEstimate | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [estimateError, setEstimateError] = useState("");
  const [reconfirmNotice, setReconfirmNotice] = useState("");
  const [estimateRevision, setEstimateRevision] = useState(0);

  const customValidation =
    contextPreset === "custom"
      ? validateContextInput(customContext, locale)
      : { valid: true, value: contextPreset, error: "" };
  const resolvedContext =
    contextPreset === "custom" ? customValidation.value : contextPreset;
  const contextValid =
    contextPreset !== "custom" || customValidation.valid;

  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        const saved = localStorage.getItem(
          `lexora.upload.translation.${userId}`,
        );
        setAutoTranslate(saved === "auto");
        setRememberChoice(saved !== null);
      } catch {
        setAutoTranslate(false);
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [userId]);

  useEffect(() => {
    if (!open || !autoTranslate || !selectedFile || !contextValid) {
      const clearTimer = setTimeout(() => {
        setEstimate(null);
        setEstimating(false);
        setConfirmed(false);
        if (!open || !autoTranslate || !selectedFile) {
          setEstimateError("");
        }
      }, 0);
      return () => clearTimeout(clearTimer);
    }
    const controller = new AbortController();
    const delay = contextPreset === "custom" ? 300 : 0;

    const timer = setTimeout(() => {
      setEstimating(true);
      setEstimate(null);
      setEstimateError("");
      setConfirmed(false);
      estimateUploadTranslation(selectedFile, resolvedContext, {
        csrfToken,
        signal: controller.signal,
      })
        .then((res) => {
          if (!controller.signal.aborted) {
            setEstimate(res);
          }
        })
        .catch((err) => {
          if (!controller.signal.aborted) {
            setEstimateError(
              err instanceof Error
                ? err.message
                : locale === "vi"
                  ? "Không thể dự toán bản dịch."
                  : "Unable to estimate translation.",
            );
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setEstimating(false);
        });
    }, delay);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    open,
    autoTranslate,
    selectedFile,
    contextPreset,
    resolvedContext,
    contextValid,
    csrfToken,
    estimateRevision,
    locale,
  ]);

  useEffect(() => {
    if (!open) return;
    const preferred =
      defaultNotebookId && notebooks.some((n) => n.id === defaultNotebookId)
        ? defaultNotebookId
        : notebooks[0]?.id || "";
    const timer = setTimeout(() => {
      setTargetNotebookId(preferred);
    }, 0);
    return () => clearTimeout(timer);
  }, [open, defaultNotebookId, notebooks]);

  useEffect(() => {
    if (errorMsg) {
      errorBoxRef.current?.focus();
    }
  }, [errorMsg]);

  const resetForm = () => {
    uploadAbortRef.current?.abort();
    setSelectedFile(null);
    setConfirmed(false);
    setEstimate(null);
    setEstimateError("");
    setReconfirmNotice("");
    setContextPreset("general");
    setCustomContext("");
    setCustomTitle("");
    setErrorMsg("");
    setErrorCode("");
    setCanRetry(false);
    setAbortedNotice("");
    setDragging(false);
    setUploading(false);
    setIdempotencyKey(generateOperationKey());
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleClose = () => {
    if (uploading) {
      uploadAbortRef.current?.abort();
    }
    resetForm();
    onClose();
  };

  const acceptFile = (file: File | null | undefined) => {
    setErrorMsg("");
    setErrorCode("");
    setCanRetry(false);
    setAbortedNotice("");
    if (!file) return;

    const lowerName = file.name.toLowerCase();
    if (!lowerName.endsWith(".pdf") && file.type !== "application/pdf") {
      setSelectedFile(null);
      setErrorCode("UNSUPPORTED_FILE_TYPE");
      setErrorMsg(
        locale === "vi"
          ? "Tệp này không phải là PDF hợp lệ. Vui lòng chọn tệp có phần mở rộng .pdf."
          : "This file is not a valid PDF. Please select a .pdf file.",
      );
      return;
    }
    if (file.size === 0) {
      setSelectedFile(null);
      setErrorCode("EMPTY_FILE");
      setErrorMsg(
        locale === "vi"
          ? "Tệp tải lên đang trống (0 B). Vui lòng chọn tệp PDF hợp lệ."
          : "Selected file is empty (0 B). Please pick a valid PDF.",
      );
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setSelectedFile(null);
      setErrorCode("FILE_TOO_LARGE");
      setErrorMsg(
        locale === "vi"
          ? `Tài liệu vượt quá dung lượng cho phép (${formatBytes(MAX_UPLOAD_BYTES)}).`
          : `Document exceeds the maximum upload size (${formatBytes(MAX_UPLOAD_BYTES)}).`,
      );
      return;
    }

    setSelectedFile(file);
    setCustomTitle(file.name.replace(/\.pdf$/i, ""));
    setEstimate(null);
    setConfirmed(false);
    setReconfirmNotice("");
    setIdempotencyKey(generateOperationKey());
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    if (uploading) return;
    const file = e.dataTransfer.files?.[0];
    acceptFile(file);
  };

  const submitUpload = async (reuseExistingKey = false) => {
    if (
      !selectedFile ||
      !targetNotebookId ||
      (autoTranslate &&
        (!contextValid || !confirmed || !estimate?.available || estimating))
    )
      return;
    const opKey = reuseExistingKey ? idempotencyKey : idempotencyKey;
    const controller = new AbortController();
    uploadAbortRef.current = controller;

    setUploading(true);
    setErrorMsg("");
    setErrorCode("");
    setAbortedNotice("");
    setReconfirmNotice("");
    setCanRetry(false);

    try {
      const result = await uploadNotebookPdf(targetNotebookId, selectedFile, {
        title: customTitle.trim() || undefined,
        autoTranslate,
        translationContext: autoTranslate ? resolvedContext : undefined,
        translationEstimateId: autoTranslate ? (estimate?.estimate_id ?? null) : null,
        translationConfirmed: confirmed,
        idempotencyKey: opKey,
        csrfToken,
        signal: controller.signal,
      });
      if (rememberChoice)
        localStorage.setItem(
          `lexora.upload.translation.${userId}`,
          autoTranslate ? "auto" : "read",
        );
      else localStorage.removeItem(`lexora.upload.translation.${userId}`);
      resetForm();
      onUploaded(result);
      onClose();
    } catch (err: unknown) {
      if (controller.signal.aborted) {
        setAbortedNotice(
          locale === "vi"
            ? "Đã dừng chờ phản hồi từ trình duyệt. Nếu máy chủ đã tiếp nhận tệp, bấm Thử lại sẽ tái sử dụng cùng mã thao tác mà không tạo bản trùng."
            : "Client request cancelled. If the server already accepted the file, retrying reuses the same operation ID without creating duplicates.",
        );
        setCanRetry(true);
      } else if (err instanceof ApiError) {
        setErrorCode(err.code);
        if (err.code === "ESTIMATE_RECONFIRMATION_REQUIRED") {
          setConfirmed(false);
          setEstimate(null);
          setIdempotencyKey(generateOperationKey());
          setReconfirmNotice(
            locale === "vi"
              ? "Dự toán dịch đã thay đổi hoặc hết hiệu lực. Hệ thống đang tính lại dự toán mới — vui lòng kiểm tra và xác nhận lại trước khi tải lên."
              : "The translation estimate changed or expired. Fetching a fresh estimate — please review and confirm again before uploading.",
          );
          setEstimateRevision((v) => v + 1);
          setCanRetry(false);
        } else if (
          err.code === "IDEMPOTENCY_CONFLICT" ||
          err.code === "TRANSLATION_CONSENT_REQUIRED"
        ) {
          setConfirmed(false);
          setIdempotencyKey(generateOperationKey());
          setErrorMsg(err.message);
          setCanRetry(false);
        } else {
          setErrorMsg(err.message);
          // Allow retry with same Idempotency-Key for transient/network/5xx errors; not for corrupted/unsupported files.
          setCanRetry(err.status >= 500 || err.code === "request_failed");
        }
      } else {
        setErrorCode("NETWORK_ERROR");
        setErrorMsg(
          locale === "vi"
            ? "Kết nối bị gián đoạn trong khi gửi tài liệu. Bấm Thử lại để tiếp tục với cùng mã thao tác (không tạo bản trùng)."
            : "Connection interrupted while uploading. Click Retry to resume safely with the same operation ID.",
        );
        setCanRetry(true);
      }
    } finally {
      setUploading(false);
      uploadAbortRef.current = null;
    }
  };

  const quotaExhausted =
    usage !== null &&
    usage.upload_limit !== null &&
    (usage.remaining_uploads ?? 0) <= 0;
  const tokenExhausted =
    (usage !== null && !usage.token_allowance_available) ||
    (quota != null && quota.available_tokens <= 0);

  return (
    <Dialog
      open={open}
      title={locale === "vi" ? "Thêm tài liệu PDF" : "Add PDF document"}
      onClose={handleClose}
    >
      <div className="space-y-4 pt-1">
        {/* Upload Quota Summary Strip (PDF count strictly separated from Token Ledger) */}
        {usage ? (
          <div className="space-y-2 rounded-xl border border-border bg-surface-muted px-3.5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-medium text-ink-secondary">
                <ShieldCheck
                  className="h-3.5 w-3.5 text-primary"
                  aria-hidden="true"
                />
                {usage.upload_limit !== null ? (
                  <span>
                    {locale === "vi"
                      ? `Lượt tải PDF kỳ ${usage.billing_period}: ${usage.used_uploads}/${usage.upload_limit}`
                      : `PDF uploads (${usage.billing_period}): ${usage.used_uploads}/${usage.upload_limit}`}
                  </span>
                ) : (
                  <span>
                    {locale === "vi"
                      ? `Đã tải ${usage.used_uploads} PDF kỳ ${usage.billing_period} (Gói ${usage.plan_code.toUpperCase()})`
                      : `${usage.used_uploads} PDFs uploaded (${usage.plan_code.toUpperCase()})`}
                  </span>
                )}
              </span>
              <Badge
                tone={quotaExhausted || tokenExhausted ? "warning" : "default"}
              >
                {quotaExhausted
                  ? locale === "vi"
                    ? "Hết lượt PDF kỳ này"
                    : "PDF limit reached"
                  : tokenExhausted
                    ? locale === "vi"
                      ? "Hết token kỳ này"
                      : "Token quota reached"
                    : locale === "vi"
                      ? "PDF lỗi không trừ lượt"
                      : "Failed PDFs don't consume quota"}
              </Badge>
            </div>
            {quota ? (
              <p className="text-[11px] text-ink-muted">
                {locale === "vi" ? quota.status_summary_vi : `${quota.available_tokens.toLocaleString("en-US")} tokens available · ${quota.held_tokens.toLocaleString("en-US")} reserved`}
              </p>
            ) : null}
            <p className="text-[11px] text-ink-muted">
              {locale === "vi"
                ? "Chỉ lưu để đọc mở PDF ngay, không trừ token AI và không tự gửi ảnh lên Vision. Tự động dịch hoặc xử lý Vision (OCR ảnh, đọc bảng, phân tích hình) chỉ chạy sau khi bạn xem dự toán riêng và xác nhận."
                : "Save for reading opens the PDF immediately without consuming AI tokens or sending page images to Vision. Auto-translation and Vision (OCR, table, figure) only run after separate estimate review and confirmation."}
            </p>
            {quotaExhausted || tokenExhausted ? (
              <p className="rounded-lg border border-warning/35 bg-warning-bg px-2.5 py-2 text-[11px] text-warning">
                {tokenExhausted
                  ? locale === "vi"
                    ? "Tài khoản Free đã hết token khả dụng nên tạm chặn tải PDF mới. Bạn vẫn đọc được toàn bộ PDF cũ và chờ cấp lại vào đầu kỳ sau (hoặc tham khảo gói Plus/Pro/Ultra)."
                    : "No remaining tokens this period so new Free uploads are blocked. Existing PDFs remain readable until the next billing reset."
                  : locale === "vi"
                    ? "Đã dùng đủ 3 lượt PDF gói Free trong kỳ này. Bạn vẫn đọc được PDF cũ và tiếp tục hỏi đáp AI trên tài liệu cũ khi còn token."
                    : "All 3 Free PDF uploads used this period. You can still read existing PDFs and run AI Q&A while tokens remain."}
              </p>
            ) : null}
          </div>
        ) : null}

        <fieldset
          className="space-y-3 rounded-xl border border-border bg-surface-muted p-3.5 text-sm"
          disabled={uploading}
        >
          <legend className="px-1 font-semibold text-ink">
            {t("Sau khi tải lên")}
          </legend>
          <label className="flex items-start gap-2">
            <input
              type="radio"
              name="translation-mode"
              checked={!autoTranslate}
              onChange={() => {
                setAutoTranslate(false);
                setConfirmed(false);
                setIdempotencyKey(generateOperationKey());
              }}
              className="mt-1 accent-primary"
            />
            <span>{t("Chỉ lưu để đọc")}</span>
          </label>
          <label className="flex items-start gap-2">
            <input
              type="radio"
              name="translation-mode"
              checked={autoTranslate}
              onChange={() => {
                setAutoTranslate(true);
                setConfirmed(false);
                setIdempotencyKey(generateOperationKey());
              }}
              className="mt-1 accent-primary"
            />
            <span>{t("Tự động dịch sau khi tải lên")}</span>
          </label>
          <label className="flex items-start gap-2 text-xs text-ink-muted">
            <input
              type="checkbox"
              checked={rememberChoice}
              onChange={(e) => setRememberChoice(e.target.checked)}
              className="accent-primary"
            />
            <span>
              {t("Ghi nhớ lựa chọn cho tài khoản này trên trình duyệt này")}
            </span>
          </label>
          {autoTranslate ? (
            <div className="space-y-2.5 border-t border-border pt-3 text-xs">
              <div className="space-y-1.5">
                <label className="block space-y-1">
                  <span className="font-semibold text-ink">
                    {t("Ngữ cảnh dịch")}
                  </span>
                  <select
                    aria-label={t("Ngữ cảnh dịch")}
                    data-testid="upload-translation-context"
                    value={contextPreset}
                    onChange={(e) => {
                      setContextPreset(
                        e.target.value as TranslationContextPreset,
                      );
                      setConfirmed(false);
                      setEstimate(null);
                      setReconfirmNotice("");
                      setIdempotencyKey(generateOperationKey());
                    }}
                    className="h-9 w-full rounded-lg border border-border bg-surface px-2.5 text-xs text-ink focus:border-primary focus:outline-none"
                  >
                    {TRANSLATION_CONTEXT_PRESETS.map((preset) => (
                      <option key={preset.value} value={preset.value}>
                        {locale === "vi" ? preset.vi : preset.en}
                      </option>
                    ))}
                    <option value="custom">{t("Ngành khác…")}</option>
                  </select>
                </label>

                {contextPreset === "custom" ? (
                  <div className="space-y-1">
                    <input
                      type="text"
                      maxLength={MAX_CUSTOM_CONTEXT_LENGTH}
                      aria-label={t("Nhập tên ngành (tối đa 80 ký tự)")}
                      data-testid="upload-custom-context-input"
                      placeholder={
                        locale === "vi"
                          ? "Ví dụ: Khảo cổ học, Y sinh, Luật tài chính…"
                          : "e.g. Archaeology, Biomedical, Financial law…"
                      }
                      value={customContext}
                      onChange={(e) => {
                        setCustomContext(e.target.value);
                        setConfirmed(false);
                        setEstimate(null);
                        setReconfirmNotice("");
                        setIdempotencyKey(generateOperationKey());
                      }}
                      className="h-9 w-full rounded-lg border border-border bg-surface px-2.5 text-xs text-ink placeholder:text-ink-muted focus:border-primary focus:outline-none"
                    />
                    <div className="flex items-center justify-between text-[11px] text-ink-muted">
                      <span>
                        {!customValidation.valid
                          ? customValidation.error
                          : locale === "vi"
                            ? "Đổi ngành chỉ cập nhật dự toán, không tự động dịch."
                            : "Changing domain only updates the estimate."}
                      </span>
                      <span className="font-mono">
                        {customContext.length}/{MAX_CUSTOM_CONTEXT_LENGTH}
                      </span>
                    </div>
                  </div>
                ) : null}
              </div>

              <p className="text-ink-secondary">
                {locale === "vi"
                  ? `Anh → Việt · Toàn bộ PDF · Ngữ cảnh: ${formatContextLabel(resolvedContext, locale)} · Lexora AI`
                  : `English → Vietnamese · Full PDF · Context: ${formatContextLabel(resolvedContext, locale)} · Lexora AI`}
              </p>

              {reconfirmNotice ? (
                <p
                  role="alert"
                  className="rounded-lg border border-warning/35 bg-warning-bg px-2.5 py-2 text-[11.5px] text-warning"
                >
                  {reconfirmNotice}
                </p>
              ) : null}

              {!contextValid ? (
                <p role="alert" className="text-danger">
                  {customValidation.error}
                </p>
              ) : estimating ? (
                <p role="status">{t("Đang dự toán từ nội dung PDF…")}</p>
              ) : estimateError ? (
                <p role="alert" className="text-danger">
                  {estimateError}
                </p>
              ) : !selectedFile ? (
                <p className="text-ink-muted">
                  {t("Chọn PDF để xem dự toán trước khi xác nhận.")}
                </p>
              ) : estimate ? (
                <>
                  {(() => {
                    const fallbackNotice = formatFallbackNotice(
                      estimate.requested_context ?? resolvedContext,
                      estimate.effective_context,
                      estimate.fallback_reason,
                      estimate.glossary_version,
                      locale,
                    );
                    return fallbackNotice ? (
                      <p
                        role="status"
                        data-testid="upload-context-fallback"
                        className="rounded-lg border border-warning/35 bg-warning-bg px-2.5 py-2 text-[11.5px] leading-relaxed text-warning"
                      >
                        {fallbackNotice}
                      </p>
                    ) : null;
                  })()}
                  <p>
                    {t("Dự toán:")}{" "}
                    <strong>
                      {estimate.estimated_tokens.toLocaleString("vi-VN")} token
                    </strong>{" "}
                    · Provider: {estimate.provider_mode}
                    {estimate.glossary_version ? (
                      <span className="text-ink-muted">
                        {" "}
                        · {formatContextLabel(estimate.effective_context, locale)}{" "}
                        ({estimate.glossary_version})
                      </span>
                    ) : null}
                  </p>
                  <p className="text-ink-muted">
                    {estimate.external_processing
                      ? t(
                          "Các khối chữ cần dịch sẽ được gửi tới provider đã cấu hình phía máy chủ.",
                        )
                      : t(
                          "Chế độ mô phỏng cục bộ; không phải bản dịch thật và không gọi API trả phí.",
                        )}
                  </p>
                  {!estimate.available ? (
                    <p role="alert" className="text-danger">
                      {estimate.unavailable_reason ||
                        t(
                          "Provider chưa sẵn sàng. Bạn có thể chọn chỉ lưu để đọc.",
                        )}
                    </p>
                  ) : (
                    <label className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        checked={confirmed}
                        onChange={(e) => setConfirmed(e.target.checked)}
                        className="mt-0.5 accent-primary"
                      />
                      <span>
                        {t("Tôi xác nhận phạm vi, mô hình và ngân sách dự toán trên; bắt đầu dịch tự động sau khi lưu PDF.")}
                      </span>
                    </label>
                  )}
                </>
              ) : null}
            </div>
          ) : null}
        </fieldset>

        {/* Focusable Error Summary (UI UX Pro Max accessibility standard) */}
        {errorMsg ? (
          <div
            ref={errorBoxRef}
            role="alert"
            tabIndex={-1}
            className="flex items-start gap-2.5 rounded-xl border border-danger/35 bg-danger-bg p-3.5 text-xs text-danger focus:outline-none focus:ring-2 focus:ring-danger"
          >
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0"
              aria-hidden="true"
            />
            <div className="min-w-0 space-y-1">
              <p className="font-semibold">
                {locale === "vi"
                  ? "Không thể tiếp nhận tệp PDF"
                  : "Unable to accept PDF"}
                {errorCode ? (
                  <span className="ml-1.5 font-mono text-[10.5px]">
                    ({errorCode})
                  </span>
                ) : null}
              </p>
              <p className="leading-relaxed text-ink">{errorMsg}</p>
            </div>
          </div>
        ) : null}

        {abortedNotice ? (
          <div
            role="status"
            className="rounded-xl border border-warning/35 bg-warning-bg p-3 text-xs text-warning"
          >
            {abortedNotice}
          </div>
        ) : null}

        {/* Target Notebook Selector */}
        <label className="block space-y-1.5 text-xs">
          <span className="font-semibold text-ink">
            {locale === "vi" ? "Notebook đích" : "Destination notebook"}
          </span>
          <select
            aria-label={
              locale === "vi"
                ? "Chọn notebook đích"
                : "Select destination notebook"
            }
            value={targetNotebookId}
            disabled={uploading}
            onChange={(e) => {
              setTargetNotebookId(e.target.value);
              setIdempotencyKey(generateOperationKey());
            }}
            className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-xs text-ink focus:border-primary focus:outline-none"
          >
            {notebooks.map((nb) => (
              <option key={nb.id} value={nb.id}>
                {nb.title} ({nb.document_count} PDF)
              </option>
            ))}
          </select>
        </label>

        {/* Drag & Drop Zone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!uploading) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={cn(
            "relative flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-4 py-7 text-center transition-colors",
            dragging
              ? "border-primary bg-primary-soft/60"
              : "border-border-strong bg-surface-muted/70 hover:border-primary/60",
          )}
        >
          <input
            ref={fileInputRef}
            id="lexora-pdf-file-input"
            type="file"
            accept=".pdf,application/pdf"
            disabled={uploading}
            onChange={(e) => acceptFile(e.target.files?.[0])}
            className="sr-only"
          />
          <span className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-primary-soft text-primary">
            <FileUp className="h-5 w-5" aria-hidden="true" />
          </span>
          <p className="mt-3 text-xs font-semibold text-ink">
            {dragging
              ? locale === "vi"
                ? "Thả tệp PDF vào đây"
                : "Drop PDF file here"
              : locale === "vi"
                ? "Kéo thả tệp PDF vào đây hoặc chọn từ máy tính"
                : "Drag and drop a PDF here, or browse from device"}
          </p>
          <p className="mt-1 text-[11px] text-ink-muted">
            {locale === "vi"
              ? `Chỉ hỗ trợ .pdf · Tối đa ${formatBytes(MAX_UPLOAD_BYTES)} · Tối đa 200 trang (cấu hình phát triển)`
              : `PDF only · Up to ${formatBytes(MAX_UPLOAD_BYTES)} · Up to 200 pages`}
          </p>
          <Button
            variant="secondary"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="mt-3.5 !min-h-9 !px-3.5 !text-xs"
          >
            {locale === "vi" ? "Chọn tệp PDF" : "Choose PDF file"}
          </Button>
        </div>

        {/* Selected File Preview */}
        {selectedFile ? (
          <div className="space-y-3 rounded-xl border border-primary/35 bg-primary-soft/25 p-3.5">
            <div className="flex items-center justify-between gap-2.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-on-primary">
                  <FileText className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p
                    className="truncate text-xs font-semibold text-ink"
                    title={selectedFile.name}
                  >
                    {selectedFile.name}
                  </p>
                  <p className="font-mono text-[11px] text-ink-muted">
                    {formatBytes(selectedFile.size)} · Key{" "}
                    {idempotencyKey.slice(0, 12)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={uploading}
                onClick={() => {
                  setSelectedFile(null);
                  setCustomTitle("");
                  setEstimate(null);
                  setConfirmed(false);
                  setReconfirmNotice("");
                  setErrorMsg("");
                  setCanRetry(false);
                  if (fileInputRef.current) fileInputRef.current.value = "";
                }}
                aria-label={
                  locale === "vi" ? "Bỏ tệp đã chọn" : "Remove selected file"
                }
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-muted hover:bg-surface hover:text-danger disabled:opacity-40"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <Input
              label={
                locale === "vi"
                  ? "Tiêu đề hiển thị (tùy chọn)"
                  : "Document title (optional)"
              }
              value={customTitle}
              disabled={uploading}
              onChange={(e) => setCustomTitle(e.target.value)}
            />
          </div>
        ) : null}

        {/* Uploading Indeterminate Bar */}
        {uploading ? (
          <div
            role="status"
            className="space-y-2 rounded-xl border border-border bg-surface-muted p-3 text-xs"
          >
            <div className="flex items-center justify-between gap-2 text-primary">
              <span className="inline-flex items-center gap-2 font-semibold">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                {locale === "vi"
                  ? "Đang tải lên và kiểm tra định dạng PDF…"
                  : "Uploading and validating PDF…"}
              </span>
              <button
                type="button"
                onClick={() => uploadAbortRef.current?.abort()}
                className="text-[11px] font-medium text-ink-muted underline hover:text-danger"
              >
                {locale === "vi" ? "Dừng chờ" : "Cancel wait"}
              </button>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-canvas-subtle">
              <div className="h-full w-1/2 animate-pulse rounded-full bg-primary" />
            </div>
          </div>
        ) : null}

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="inline-flex items-center gap-1 text-[11px] text-ink-muted">
            <CheckCircle2
              className="h-3.5 w-3.5 text-primary"
              aria-hidden="true"
            />
            {locale === "vi"
              ? "Hỗ trợ gửi lại an toàn (Idempotent)"
              : "Idempotent retry safe"}
          </span>

          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={handleClose}>
              {locale === "vi" ? t("Hủy") : "Cancel"}
            </Button>
            {canRetry && selectedFile ? (
              <Button
                disabled={uploading}
                onClick={() => void submitUpload(true)}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{locale === "vi" ? "Thử lại" : "Retry"}</span>
              </Button>
            ) : (
              <Button
                disabled={
                  !selectedFile ||
                  !targetNotebookId ||
                  uploading ||
                  (autoTranslate &&
                    (!contextValid ||
                      !confirmed ||
                      !estimate?.available ||
                      estimating))
                }
                onClick={() => void submitUpload(false)}
              >
                {uploading ? (
                  <>
                    <Loader2
                      className="h-3.5 w-3.5 animate-spin"
                      aria-hidden="true"
                    />
                    <span>
                      {locale === "vi" ? "Đang tải lên…" : "Uploading…"}
                    </span>
                  </>
                ) : (
                  <>
                    <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{locale === "vi" ? "Tải lên" : "Upload"}</span>
                  </>
                )}
              </Button>
            )}
          </div>
        </div>
      </div>
    </Dialog>
  );
}
