"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Eye,
  Image as ImageIcon,
  Loader2,
  MapPin,
  RefreshCw,
  RotateCcw,
  ScanSearch,
  ShieldAlert,
  Square,
  Table2,
  X,
} from "lucide-react";
import { Badge, Button } from "@/components/ui";
import {
  ApiError,
  VisionEstimateResponse,
  VisionInventoryResponse,
  VisionJobResponse,
  VisionRegionItem,
  cancelVisionJob,
  createDocumentVisionJob,
  estimateDocumentVision,
  fetchVisionJob,
} from "@/lib/api";
import { useLocale } from "@/lib/i18n";
import {
  PdfHighlightTarget,
  highlightFromVisionJob,
  highlightFromVisionRegion,
} from "@/lib/translation-context";
import { cn, formatTimestamp } from "@/lib/utils";
import {
  VISION_PURPOSES,
  formatEstimatedCost,
  visionPurposeLabel,
  visionStatusMeta,
} from "@/lib/vision";

function makeVisionIdempotencyKey(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return `vision_${crypto.randomUUID().replace(/-/g, "")}`;
  }
  return `vision_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

function PurposeIcon({ purpose }: { purpose: string }) {
  if (purpose === "table_extraction") {
    return <Table2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
  }
  if (purpose === "figure_understanding") {
    return <ImageIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
  }
  return <ScanSearch className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
}

export function VisionPanel({
  versionId,
  csrfToken,
  inventory,
  loadingInventory,
  onRefreshInventory,
  onHighlightTarget,
  onVisionContentUpdated,
  onQuotaChanged,
  onAccessError,
  onReadOnlyDismiss,
}: {
  versionId: string;
  csrfToken: string;
  inventory: VisionInventoryResponse | null;
  loadingInventory: boolean;
  onRefreshInventory: () => Promise<void>;
  onHighlightTarget: (target: PdfHighlightTarget) => void;
  onVisionContentUpdated: (job: VisionJobResponse) => void;
  onQuotaChanged: () => void;
  onAccessError: (err: ApiError) => void;
  onReadOnlyDismiss: () => void;
}) {
  const { locale } = useLocale();
  const vi = locale === "vi";

  const [selectedRegion, setSelectedRegion] = useState<VisionRegionItem | null>(
    null,
  );
  const [estimate, setEstimate] = useState<VisionEstimateResponse | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [activeJob, setActiveJob] = useState<VisionJobResponse | null>(null);
  const [loadingJob, setLoadingJob] = useState(false);
  const [errorState, setErrorState] = useState<{
    kind: "quota" | "reconfirm" | "network" | "denied" | "generic";
    code?: string;
    message: string;
  } | null>(null);
  const [pendingRetry, setPendingRetry] = useState<{
    regionId: string;
    estimateId: string;
    idempotencyKey: string;
  } | null>(null);

  const nonceRef = useRef(0);
  const idempotencyRef = useRef("");
  const submittingLockRef = useRef(false);
  const estimateAbortRef = useRef<AbortController | null>(null);
  const submitAbortRef = useRef<AbortController | null>(null);
  const jobAbortRef = useRef<AbortController | null>(null);
  const notifiedJobIdsRef = useRef<Set<string>>(new Set());

  const wipePanelState = useCallback(() => {
    estimateAbortRef.current?.abort();
    submitAbortRef.current?.abort();
    jobAbortRef.current?.abort();
    submittingLockRef.current = false;
    idempotencyRef.current = "";
    setSelectedRegion(null);
    setEstimate(null);
    setEstimating(false);
    setConfirmed(false);
    setSubmitting(false);
    setActiveJob(null);
    setLoadingJob(false);
    setPendingRetry(null);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      wipePanelState();
      setErrorState(null);
    }, 0);
    return () => {
      clearTimeout(timer);
      estimateAbortRef.current?.abort();
      submitAbortRef.current?.abort();
      jobAbortRef.current?.abort();
    };
  }, [versionId, wipePanelState]);

  const handlePossibleAuthError = useCallback(
    (err: ApiError): boolean => {
      if (err.status === 401 || err.status === 403 || err.status === 404) {
        wipePanelState();
        setErrorState({
          kind: "denied",
          code: err.code,
          message: err.message,
        });
        onAccessError(err);
        return true;
      }
      return false;
    },
    [wipePanelState, onAccessError],
  );

  const openJob = useCallback(
    async (jobId: string, highlightAfterLoad = true) => {
      jobAbortRef.current?.abort();
      const controller = new AbortController();
      jobAbortRef.current = controller;
      setLoadingJob(true);
      setErrorState(null);
      try {
        const job = await fetchVisionJob(jobId, controller.signal);
        if (controller.signal.aborted) return;
        setActiveJob(job);
        if (highlightAfterLoad) {
          nonceRef.current += 1;
          onHighlightTarget(highlightFromVisionJob(job, nonceRef.current));
        }
      } catch (err: unknown) {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError) {
          if (handlePossibleAuthError(err)) return;
          setErrorState({
            kind: "generic",
            code: err.code,
            message: err.message,
          });
        } else {
          setErrorState({
            kind: "network",
            message: vi
              ? "Không thể tải trạng thái xử lý Vision. Kiểm tra mạng và thử lại."
              : "Could not load Vision job status. Check your network and retry.",
          });
        }
      } finally {
        if (!controller.signal.aborted) setLoadingJob(false);
      }
    },
    [handlePossibleAuthError, onHighlightTarget, vi],
  );

  // Poll active Vision job while status is held or dispatched.
  const activeJobId = activeJob?.id ?? null;
  const activeJobStatus = activeJob?.status ?? null;
  useEffect(() => {
    if (!activeJobId) return;
    if (activeJobStatus !== "held" && activeJobStatus !== "dispatched") return;

    let disposed = false;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const latest = await fetchVisionJob(activeJobId, controller.signal);
        if (disposed || controller.signal.aborted) return;
        setActiveJob(latest);
        if (
          latest.status !== "held" &&
          latest.status !== "dispatched"
        ) {
          onQuotaChanged();
          void onRefreshInventory();
          if (
            !latest.cached &&
            (latest.status === "completed" || latest.status === "needs_review") &&
            !notifiedJobIdsRef.current.has(latest.id)
          ) {
            notifiedJobIdsRef.current.add(latest.id);
            onVisionContentUpdated(latest);
          }
        }
      } catch (err: unknown) {
        if (disposed || controller.signal.aborted) return;
        if (err instanceof ApiError) {
          handlePossibleAuthError(err);
        }
      }
    }, 2000);

    return () => {
      disposed = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    activeJobId,
    activeJobStatus,
    onQuotaChanged,
    onRefreshInventory,
    onVisionContentUpdated,
    handlePossibleAuthError,
  ]);

  const requestEstimate = useCallback(
    async (region: VisionRegionItem) => {
      estimateAbortRef.current?.abort();
      const controller = new AbortController();
      estimateAbortRef.current = controller;

      setSelectedRegion(region);
      setEstimate(null);
      setConfirmed(false);
      setPendingRetry(null);
      setErrorState(null);
      idempotencyRef.current = "";
      setEstimating(true);

      // Highlight the exact region/page on the PDF so user sees what will be sent.
      nonceRef.current += 1;
      onHighlightTarget(
        highlightFromVisionRegion(region, versionId, nonceRef.current),
      );

      try {
        const res = await estimateDocumentVision(versionId, region.region_id, {
          csrfToken,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setEstimate(res);
        idempotencyRef.current = makeVisionIdempotencyKey();
      } catch (err: unknown) {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError) {
          if (handlePossibleAuthError(err)) return;
          setErrorState({
            kind: "generic",
            code: err.code,
            message: err.message,
          });
        } else {
          setErrorState({
            kind: "network",
            message: vi
              ? "Mất kết nối khi lấy dự toán Vision. Bản gốc PDF vẫn đọc bình thường."
              : "Network error while fetching Vision estimate. The PDF stays readable.",
          });
        }
      } finally {
        if (!controller.signal.aborted) setEstimating(false);
      }
    },
    [versionId, csrfToken, onHighlightTarget, handlePossibleAuthError, vi],
  );

  const submitVisionJob = useCallback(
    async (retryOverride?: {
      regionId: string;
      estimateId: string;
      idempotencyKey: string;
    }) => {
      // Synchronous lock prevents rapid double-click duplicate requests.
      if (submittingLockRef.current) return;

      const regionId = retryOverride?.regionId ?? estimate?.region_id;
      const estimateId = retryOverride?.estimateId ?? estimate?.estimate_id;
      if (!regionId || !estimateId) return;
      if (!retryOverride && (!confirmed || !estimate?.available)) return;

      const nowSec = Math.floor(Date.now() / 1000);
      if (!retryOverride && estimate && estimate.expires_at <= nowSec) {
        setConfirmed(false);
        setErrorState({
          kind: "reconfirm",
          code: "ESTIMATE_EXPIRED",
          message: vi
            ? "Dự toán đã hết hiệu lực. Vui lòng lấy lại dự toán mới trước khi xác nhận."
            : "Estimate has expired. Please request a fresh estimate before confirming.",
        });
        if (selectedRegion) void requestEstimate(selectedRegion);
        return;
      }

      const key =
        retryOverride?.idempotencyKey ||
        idempotencyRef.current ||
        makeVisionIdempotencyKey();
      idempotencyRef.current = key;

      submittingLockRef.current = true;
      setSubmitting(true);
      setErrorState(null);

      submitAbortRef.current?.abort();
      const controller = new AbortController();
      submitAbortRef.current = controller;

      try {
        const job = await createDocumentVisionJob(
          versionId,
          {
            region_id: regionId,
            estimate_id: estimateId,
            confirmed: true,
          },
          {
            idempotencyKey: key,
            csrfToken,
            signal: controller.signal,
          },
        );
        if (controller.signal.aborted) return;
        setPendingRetry(null);
        setActiveJob(job);
        setSelectedRegion(null);
        setConfirmed(false);
        setEstimate(null);
        idempotencyRef.current = "";
        nonceRef.current += 1;
        onHighlightTarget(highlightFromVisionJob(job, nonceRef.current));
        onQuotaChanged();
        void onRefreshInventory();
        if (
          !job.cached &&
          (job.status === "completed" || job.status === "needs_review") &&
          !notifiedJobIdsRef.current.has(job.id)
        ) {
          notifiedJobIdsRef.current.add(job.id);
          onVisionContentUpdated(job);
        }
      } catch (err: unknown) {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError) {
          if (handlePossibleAuthError(err)) return;
          if (
            err.status === 409 &&
            (err.code === "ESTIMATE_RECONFIRMATION_REQUIRED" ||
              err.code === "IDEMPOTENCY_CONFLICT")
          ) {
            setConfirmed(false);
            setPendingRetry(null);
            idempotencyRef.current = "";
            setErrorState({
              kind: "reconfirm",
              code: err.code,
              message:
                err.message ||
                (vi
                  ? "Dự toán hoặc trạng thái vùng đã thay đổi. Đang tải dự toán mới để bạn xác nhận lại."
                  : "Estimate or region state changed. Fetching a new estimate for re-confirmation."),
            });
            if (selectedRegion) {
              void requestEstimate(selectedRegion);
            }
            return;
          }
          if (err.status === 429 || err.code === "TOKEN_QUOTA_EXCEEDED") {
            setPendingRetry(null);
            setErrorState({
              kind: "quota",
              code: err.code,
              message:
                err.message ||
                (vi
                  ? "Không đủ hạn mức token cho lượt xử lý Vision này. Bạn vẫn có thể chọn Chỉ đọc."
                  : "Insufficient token quota for this Vision request. You can keep reading the original PDF."),
            });
            onQuotaChanged();
            return;
          }
          if (err.status >= 500 || err.code === "request_failed") {
            setPendingRetry({
              regionId,
              estimateId,
              idempotencyKey: key,
            });
            setErrorState({
              kind: "network",
              code: err.code,
              message: err.message,
            });
            return;
          }
          setPendingRetry(null);
          setErrorState({
            kind: "generic",
            code: err.code,
            message: err.message,
          });
        } else {
          // Network failure: preserve exact same Idempotency-Key + body for safe retry.
          setPendingRetry({
            regionId,
            estimateId,
            idempotencyKey: key,
          });
          setErrorState({
            kind: "network",
            message: vi
              ? "Mất kết nối trong khi gửi yêu cầu Vision. Bấm “Thử lại an toàn” để dùng lại đúng khóa thao tác và không bị trừ lặp."
              : "Connection lost while sending Vision request. Click Safe Retry to reuse the exact Idempotency-Key without duplicate billing.",
          });
        }
      } finally {
        submittingLockRef.current = false;
        if (!controller.signal.aborted) setSubmitting(false);
      }
    },
    [
      estimate,
      confirmed,
      versionId,
      csrfToken,
      selectedRegion,
      requestEstimate,
      onHighlightTarget,
      onQuotaChanged,
      onRefreshInventory,
      onVisionContentUpdated,
      handlePossibleAuthError,
      vi,
    ],
  );

  const handleCancelJob = async (jobId: string) => {
    if (cancelling) return;
    setCancelling(true);
    setErrorState(null);
    try {
      const updated = await cancelVisionJob(jobId, { csrfToken });
      setActiveJob(updated);
      onQuotaChanged();
      void onRefreshInventory();
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        if (handlePossibleAuthError(err)) return;
        setErrorState({
          kind: "generic",
          code: err.code,
          message: err.message,
        });
      }
    } finally {
      setCancelling(false);
    }
  };

  const regions = useMemo(() => inventory?.regions ?? [], [inventory]);
  const cachedCount = useMemo(
    () => regions.filter((r) => r.cached).length,
    [regions],
  );
  const countsByPurpose = useMemo(() => {
    const map: Record<string, number> = {
      vision_ocr: 0,
      table_extraction: 0,
      figure_understanding: 0,
    };
    for (const r of regions) {
      map[r.purpose] = (map[r.purpose] ?? 0) + 1;
    }
    return map;
  }, [regions]);

  const inventorySimulated = Boolean(inventory?.is_simulated);

  return (
    <section
      aria-label={vi ? "Xử lý ảnh & OCR (Luna Vision)" : "Image & OCR Vision"}
      data-testid="vision-panel"
      className="flex h-full min-h-0 flex-col bg-surface text-ink"
    >
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <Eye className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <h2 className="truncate text-xs font-semibold text-ink">
            {vi ? "Luna Vision · Vùng cần xử lý" : "Luna Vision · Regions"}
          </h2>
          {inventorySimulated ? (
            <Badge tone="warning">{vi ? "Mô phỏng" : "Mock"}</Badge>
          ) : null}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={loadingInventory}
            onClick={() => void onRefreshInventory()}
            aria-label={vi ? "Làm mới danh sách vùng Vision" : "Refresh Vision regions"}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-ink-muted hover:bg-canvas hover:text-ink disabled:opacity-50"
          >
            <RefreshCw
              className={cn("h-3.5 w-3.5", loadingInventory && "animate-spin")}
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            onClick={onReadOnlyDismiss}
            aria-label={vi ? "Đóng bảng Vision" : "Close Vision panel"}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-ink-muted hover:bg-canvas hover:text-ink"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Summary & Read-First Policy Strip */}
      <div className="shrink-0 space-y-2 border-b border-border bg-canvas/40 px-3.5 py-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge>
              {regions.length}{" "}
              {vi ? "vùng cần Vision" : "regions"}
            </Badge>
            <Badge tone="muted">
              {cachedCount} {vi ? "đã có cache" : "cached"}
            </Badge>
          </div>
          <Button
            type="button"
            variant="secondary"
            data-testid="vision-read-only-btn"
            onClick={onReadOnlyDismiss}
            className="!min-h-7 !rounded-lg !px-2.5 !text-[11px]"
          >
            {vi ? "Chỉ đọc" : "Read only"}
          </Button>
        </div>

        <div className="flex flex-wrap gap-1.5 text-[11px] text-ink-secondary">
          {VISION_PURPOSES.map((p) => (
            <span
              key={p}
              className="inline-flex items-center gap-1 rounded-md border border-border bg-surface px-2 py-0.5"
            >
              <PurposeIcon purpose={p} />
              <span>{visionPurposeLabel(p, locale)}:</span>
              <strong className="font-mono text-ink">
                {countsByPurpose[p] ?? 0}
              </strong>
            </span>
          ))}
        </div>

        <p className="text-[11px] leading-relaxed text-ink-muted">
          {vi
            ? "PDF luôn đọc được ngay và không tự gửi ảnh. Phí Vision tính riêng với phí dịch; P0 xác nhận từng vùng một."
            : "PDFs stay readable immediately and never auto-send images. Vision fees are separate from translation; P0 confirms one region at a time."}
        </p>

        {inventory && !inventory.available ? (
          <p
            role="status"
            data-testid="vision-unavailable-banner"
            className="rounded-lg border border-warning/35 bg-warning-bg px-2.5 py-2 text-[11px] text-warning"
          >
            {inventory.unavailable_reason ||
              (vi
                ? "Dịch vụ Vision hiện chưa sẵn sàng. Bạn có thể chọn Chỉ đọc."
                : "Vision service is currently unavailable. Choose Read only to continue reading.")}
          </p>
        ) : null}
      </div>

      {/* Scrollable Body */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5 text-xs">
        {errorState ? (
          <div
            role="alert"
            data-testid="vision-error-alert"
            className={cn(
              "space-y-2 rounded-xl border p-3",
              errorState.kind === "quota" || errorState.kind === "reconfirm"
                ? "border-warning/35 bg-warning-bg text-warning"
                : "border-danger/35 bg-danger-bg text-danger",
            )}
          >
            <div className="flex items-start gap-2">
              {errorState.kind === "denied" ? (
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <div className="min-w-0 space-y-0.5">
                <p className="leading-relaxed text-ink">{errorState.message}</p>
                {errorState.code ? (
                  <p className="font-mono text-[10px] opacity-80">
                    {errorState.code}
                  </p>
                ) : null}
              </div>
            </div>
            {pendingRetry ? (
              <Button
                type="button"
                variant="secondary"
                disabled={submitting}
                data-testid="vision-safe-retry-btn"
                onClick={() => void submitVisionJob(pendingRetry)}
                className="!min-h-7 !px-2.5 !text-[11px]"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>
                  {vi ? "Thử lại an toàn (cùng khóa)" : "Safe retry (same key)"}
                </span>
              </Button>
            ) : null}
          </div>
        ) : null}

        {/* Single-Region Estimate & Explicit Confirmation Box */}
        {selectedRegion ? (
          <div
            data-testid="vision-estimate-card"
            className="space-y-2.5 rounded-xl border border-primary/35 bg-primary-soft/25 p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-primary">
                <PurposeIcon purpose={selectedRegion.purpose} />
                <span>
                  {visionPurposeLabel(selectedRegion.purpose, locale)} ·{" "}
                  {vi
                    ? `Trang ${selectedRegion.page_number}`
                    : `Page ${selectedRegion.page_number}`}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedRegion(null);
                  setEstimate(null);
                  setConfirmed(false);
                  setPendingRetry(null);
                }}
                aria-label={vi ? "Đóng dự toán vùng" : "Close region estimate"}
                className="text-ink-muted hover:text-ink"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <p className="text-[11px] text-ink-secondary">
              <strong>{vi ? "Lý do:" : "Reason:"}</strong>{" "}
              {selectedRegion.reason}
            </p>
            <p className="text-[11px] text-ink-muted">
              {selectedRegion.crop_rect?.length === 4
                ? vi
                  ? "Phạm vi gửi: 1 vùng cắt (region) đang được tô trên PDF."
                  : "Scope sent: 1 cropped region currently highlighted on the PDF."
                : vi
                  ? "Phạm vi gửi: toàn bộ 1 trang (page) đang được đánh dấu trên PDF."
                  : "Scope sent: 1 full page currently highlighted on the PDF."}
            </p>

            {estimating ? (
              <div role="status" className="flex items-center gap-2 text-ink-secondary">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" aria-hidden="true" />
                <span>
                  {vi
                    ? "Đang dự toán token cho vùng này (chưa gửi ảnh)…"
                    : "Estimating tokens for this region (no image sent yet)…"}
                </span>
              </div>
            ) : estimate ? (
              <div className="space-y-2">
                {estimate.cached ? (
                  <div className="space-y-2 rounded-lg border border-primary/30 bg-surface p-2.5">
                    <p className="font-medium text-primary">
                      {vi
                        ? "Vùng này đã có kết quả cache — mở lại không trừ thêm token."
                        : "Cached result available — reopening consumes no extra tokens."}
                    </p>
                    {(estimate.job_id || selectedRegion.job_id) ? (
                      <Button
                        type="button"
                        variant="secondary"
                        data-testid="vision-open-cached-estimate-btn"
                        onClick={() =>
                          void openJob(
                            (estimate.job_id || selectedRegion.job_id)!,
                          )
                        }
                        className="!min-h-8 !text-xs"
                      >
                        {vi ? "Mở kết quả cache" : "Open cached result"}
                      </Button>
                    ) : null}
                  </div>
                ) : (
                  <>
                    <div className="space-y-1 rounded-lg border border-border bg-surface p-2.5 text-[11.5px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-ink-muted">
                          {vi ? "Dự toán token Vision:" : "Estimated Vision tokens:"}
                        </span>
                        <strong className="font-mono text-ink">
                          {estimate.estimated_tokens.toLocaleString("vi-VN")} token
                        </strong>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-ink-muted">
                          {vi ? "Chi phí dự kiến:" : "Estimated cost:"}
                        </span>
                        <span
                          data-testid="vision-estimated-cost"
                          className="font-mono font-medium text-ink"
                        >
                          {formatEstimatedCost(
                            estimate.estimated_cost,
                            estimate.estimated_cost === null ? "unpriced" : undefined,
                            locale,
                          )}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-ink-muted">
                          {vi ? "Mô hình:" : "Model:"}
                        </span>
                        <span className="font-mono text-ink-secondary">
                          {estimate.model}
                          {Boolean(estimate.is_simulated)
                            ? vi
                              ? " · Mô phỏng"
                              : " · Mock"
                            : ""}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-ink-muted">
                          {vi ? "Hiệu lực dự toán tới:" : "Estimate valid until:"}
                        </span>
                        <span className="font-mono text-[10.5px] text-ink-muted">
                          {formatTimestamp(estimate.expires_at, locale)}
                        </span>
                      </div>
                    </div>

                    <p className="text-[11px] leading-relaxed text-ink-secondary">
                      {vi
                        ? "Thời điểm tính phí: chỉ tạm giữ token khi bạn bấm «Xác nhận xử lý», chốt theo lượng thực tế sau khi xong và hoàn phần dư. Tách biệt với phí dịch PDF."
                        : "Billing timing: tokens are held only when you click Confirm, settled on actual usage, and unused tokens are released. Separate from PDF translation fees."}
                    </p>

                    <p className="text-[11px] text-ink-muted">
                      {estimate.external_processing
                        ? vi
                          ? "Ảnh vùng cắt này sẽ được gửi tới nhà cung cấp Vision đã cấu hình phía máy chủ."
                          : "This cropped region image will be sent to the configured server Vision provider."
                        : vi
                          ? "Chế độ mô phỏng cục bộ: không gọi API ngoài và không sinh chữ OCR thật."
                          : "Local mock mode: makes no external API calls and produces no real OCR text."}
                    </p>

                    {!estimate.available ? (
                      <p
                        role="alert"
                        className="rounded-lg border border-warning/35 bg-warning-bg px-2.5 py-2 text-[11px] text-warning"
                      >
                        {estimate.unavailable_reason ||
                          (vi
                            ? "Vision chưa sẵn sàng. Hãy giữ chế độ Chỉ đọc."
                            : "Vision is unavailable. Stay in Read-only mode.")}
                      </p>
                    ) : (
                      <label className="flex items-start gap-2 text-[11.5px]">
                        <input
                          type="checkbox"
                          data-testid="vision-confirm-checkbox"
                          checked={confirmed}
                          disabled={submitting}
                          onChange={(e) => setConfirmed(e.target.checked)}
                          className="mt-0.5 accent-primary"
                        />
                        <span>
                          {vi
                            ? "Tôi xác nhận gửi đúng 1 vùng này và đồng ý dự toán token Vision ở trên."
                            : "I confirm sending this single region and accept the Vision token estimate above."}
                        </span>
                      </label>
                    )}

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={submitting}
                        onClick={onReadOnlyDismiss}
                        className="!min-h-8 !rounded-lg !px-2.5 !text-xs"
                      >
                        {vi ? "Chỉ đọc" : "Read only"}
                      </Button>
                      <Button
                        type="button"
                        data-testid="vision-confirm-submit-btn"
                        disabled={
                          submitting ||
                          estimating ||
                          !confirmed ||
                          !estimate.available
                        }
                        onClick={() => void submitVisionJob()}
                        className="!min-h-8 !rounded-lg !px-3 !text-xs"
                      >
                        {submitting ? (
                          <>
                            <Loader2
                              className="h-3.5 w-3.5 animate-spin"
                              aria-hidden="true"
                            />
                            <span>{vi ? "Đang gửi…" : "Sending…"}</span>
                          </>
                        ) : (
                          <span>
                            {vi ? "Xác nhận xử lý" : "Confirm processing"}
                          </span>
                        )}
                      </Button>
                    </div>
                  </>
                )}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Active / Completed Vision Job Details */}
        {loadingJob ? (
          <div role="status" className="flex items-center gap-2 rounded-xl border border-border bg-canvas/50 p-3 text-ink-muted">
            <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
            <span>{vi ? "Đang tải kết quả Vision…" : "Loading Vision result…"}</span>
          </div>
        ) : activeJob ? (
          <div
            data-testid="vision-job-card"
            data-job-status={activeJob.status}
            className="space-y-2.5 rounded-xl border border-border bg-canvas/60 p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge tone={visionStatusMeta(activeJob.status, locale).tone}>
                  {visionStatusMeta(activeJob.status, locale).label}
                </Badge>
                {Boolean(activeJob.is_simulated) ? (
                  <Badge tone="warning">{vi ? "Mô phỏng" : "Mock"}</Badge>
                ) : null}
                {activeJob.cached ? (
                  <Badge tone="muted">{vi ? "Từ cache" : "Cached"}</Badge>
                ) : null}
              </div>
              <span className="font-mono text-[10.5px] text-ink-muted">
                {vi ? `Trang ${activeJob.page_number}` : `Page ${activeJob.page_number}`} ·{" "}
                {activeJob.precision === "region"
                  ? vi
                    ? "Mức vùng"
                    : "Region"
                  : vi
                    ? "Mức trang"
                    : "Page"}
              </span>
            </div>

            {activeJob.status === "unknown" ? (
              <p
                role="alert"
                className="rounded-lg border border-warning/35 bg-warning-bg px-2.5 py-2 text-[11px] leading-relaxed text-warning"
              >
                {vi
                  ? "Mất kết nối sau khi gửi — hệ thống giữ nguyên phần token đang tạm giữ để chờ đối soát máy chủ. Không gửi lại tự động."
                  : "Dispatch status unknown — held tokens are preserved pending server reconciliation. Do not auto-retry."}
              </p>
            ) : null}

            {activeJob.status === "needs_review" ? (
              <div
                role="alert"
                data-testid="vision-needs-review-warning"
                className="flex items-start gap-2 rounded-lg border border-warning/35 bg-warning-bg px-2.5 py-2 text-[11px] leading-relaxed text-warning"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {vi
                    ? "Kết quả nhận dạng một phần / cần kiểm tra thủ công. Không dùng nội dung này làm bằng chứng dẫn chứng."
                    : "Partial recognition / needs manual review. Do not use this output as verified citation evidence."}
                </span>
              </div>
            ) : null}

            {Boolean(activeJob.is_simulated) ? (
              <p className="text-[11px] text-ink-muted">
                {vi
                  ? "Chế độ mô phỏng: không gọi nhà cung cấp Vision thật và không sinh văn bản OCR."
                  : "Mock mode: no real Vision provider call and no OCR text generated."}
              </p>
            ) : null}

            {activeJob.text ? (
              <div className="space-y-1">
                <p className="text-[11px] font-semibold text-ink-secondary">
                  {activeJob.status === "needs_review"
                    ? vi
                      ? "Nội dung sơ bộ (chưa kiểm duyệt — không dùng làm bằng chứng)"
                      : "Draft output (unverified — not evidence)"
                    : vi
                      ? "Nội dung trích xuất từ Vision"
                      : "Extracted Vision text"}
                </p>
                <p
                  data-testid="vision-job-text"
                  className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-surface p-2.5 text-xs leading-relaxed text-ink"
                >
                  {activeJob.text}
                </p>
              </div>
            ) : activeJob.status === "completed" ? (
              <p className="rounded-lg border border-dashed border-border bg-surface px-2.5 py-2 text-[11px] text-ink-muted">
                {Boolean(activeJob.is_simulated)
                  ? vi
                    ? "Hoàn tất ở chế độ mô phỏng (không có văn bản OCR)."
                    : "Completed in mock mode (no OCR text)."
                  : vi
                    ? "Không trích xuất được văn bản từ vùng này."
                    : "No text was extracted from this region."}
              </p>
            ) : null}

            {/* Honest Token Accounting: Provider vs Plan-Charged */}
            <dl className="grid grid-cols-2 gap-1.5 rounded-lg border border-border bg-surface p-2 text-[10.5px]">
              <div>
                <dt className="text-ink-muted">{vi ? "Token provider" : "Provider tokens"}</dt>
                <dd className="font-mono font-semibold text-ink">
                  {activeJob.provider_tokens.toLocaleString("vi-VN")}
                </dd>
              </div>
              <div>
                <dt className="text-ink-muted">{vi ? "Trừ gói" : "Plan charged"}</dt>
                <dd className="font-mono font-semibold text-ink">
                  {activeJob.plan_charged_tokens.toLocaleString("vi-VN")}
                </dd>
              </div>
              <div>
                <dt className="text-ink-muted">{vi ? "Đang tạm giữ" : "Held"}</dt>
                <dd className="font-mono text-ink-secondary">
                  {activeJob.held_tokens.toLocaleString("vi-VN")}
                </dd>
              </div>
              <div>
                <dt className="text-ink-muted">{vi ? "Đã hoàn" : "Released"}</dt>
                <dd className="font-mono text-ink-secondary">
                  {activeJob.released_tokens.toLocaleString("vi-VN")}
                </dd>
              </div>
            </dl>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                type="button"
                variant="secondary"
                data-testid="vision-open-source-btn"
                onClick={() => {
                  nonceRef.current += 1;
                  onHighlightTarget(
                    highlightFromVisionJob(activeJob, nonceRef.current),
                  );
                }}
                className="!min-h-7 !rounded-lg !px-2.5 !text-[11px]"
              >
                <MapPin className="h-3 w-3" aria-hidden="true" />
                <span>
                  {activeJob.precision === "region"
                    ? vi
                      ? "Mở đúng vùng trên PDF"
                      : "Highlight region on PDF"
                    : vi
                      ? "Mở trang trên PDF"
                      : "Open page on PDF"}
                </span>
              </Button>

              {activeJob.status === "held" ||
              activeJob.status === "dispatched" ? (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={cancelling}
                  onClick={() => void handleCancelJob(activeJob.id)}
                  className="!min-h-7 !rounded-lg !px-2.5 !text-[11px]"
                >
                  <Square className="h-3 w-3" aria-hidden="true" />
                  <span>{vi ? "Hủy xử lý" : "Cancel"}</span>
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* Region Inventory List */}
        {loadingInventory && !regions.length ? (
          <div className="flex items-center justify-center gap-2 py-8 text-ink-muted">
            <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
            <span>{vi ? "Đang kiểm tra các trang cần Vision…" : "Checking pages needing Vision…"}</span>
          </div>
        ) : regions.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-canvas/40 p-4 text-center text-ink-muted">
            <CheckCircle2 className="mx-auto h-5 w-5 text-primary" aria-hidden="true" />
            <p className="mt-2 font-medium text-ink">
              {vi
                ? "Tài liệu đã có đủ lớp chữ — không cần xử lý Vision online."
                : "Document already has a text layer — no online Vision processing needed."}
            </p>
          </div>
        ) : (
          <ul data-testid="vision-regions-list" className="space-y-2.5">
            {regions.map((region) => {
              const stMeta = region.status
                ? visionStatusMeta(region.status, locale)
                : null;
              const isSelected = selectedRegion?.region_id === region.region_id;
              return (
                <li
                  key={region.region_id}
                  data-testid="vision-region-item"
                  data-region-id={region.region_id}
                  data-purpose={region.purpose}
                  data-page-number={region.page_number}
                  className={cn(
                    "space-y-2 rounded-xl border p-3 transition-colors",
                    isSelected
                      ? "border-primary bg-primary-soft/35"
                      : "border-border bg-canvas/50 hover:border-primary/40",
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                      <PurposeIcon purpose={region.purpose} />
                      <span>{visionPurposeLabel(region.purpose, locale)}</span>
                    </span>
                    <div className="flex flex-wrap items-center gap-1">
                      <Badge>
                        {vi
                          ? `Trang ${region.page_number}`
                          : `Page ${region.page_number}`}
                      </Badge>
                      {region.cached ? (
                        <Badge tone="muted">{vi ? "Cache" : "Cached"}</Badge>
                      ) : null}
                      {stMeta ? (
                        <Badge tone={stMeta.tone}>{stMeta.label}</Badge>
                      ) : null}
                    </div>
                  </div>

                  <p className="text-[11px] leading-relaxed text-ink-secondary">
                    {region.reason}
                  </p>

                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <button
                      type="button"
                      data-testid="vision-preview-region-btn"
                      onClick={() => {
                        nonceRef.current += 1;
                        onHighlightTarget(
                          highlightFromVisionRegion(
                            region,
                            versionId,
                            nonceRef.current,
                          ),
                        );
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
                    >
                      <MapPin className="h-3 w-3" aria-hidden="true" />
                      <span>
                        {region.crop_rect?.length === 4
                          ? vi
                            ? "Xem vùng trên PDF"
                            : "Preview region"
                          : vi
                            ? "Xem trang trên PDF"
                            : "Preview page"}
                      </span>
                    </button>

                    <div className="flex items-center gap-1.5">
                      {region.cached && region.job_id ? (
                        <Button
                          type="button"
                          variant="secondary"
                          data-testid="vision-open-cached-btn"
                          onClick={() => void openJob(region.job_id!)}
                          className="!min-h-7 !rounded-lg !px-2.5 !text-[11px]"
                        >
                          {vi ? "Mở cache" : "Open cached"}
                        </Button>
                      ) : region.job_id &&
                        (region.status === "held" ||
                          region.status === "dispatched" ||
                          region.status === "unknown") ? (
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => void openJob(region.job_id!)}
                          className="!min-h-7 !rounded-lg !px-2.5 !text-[11px]"
                        >
                          {vi ? "Xem trạng thái" : "View status"}
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={estimating && isSelected}
                          data-testid="vision-estimate-region-btn"
                          onClick={() => void requestEstimate(region)}
                          className="!min-h-7 !rounded-lg !px-2.5 !text-[11px]"
                        >
                          {vi ? "Xem dự toán" : "Estimate"}
                        </Button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
