"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Languages,
  Pause,
  Play,
  RotateCw,
  Square,
} from "lucide-react";
import { Badge, Button, Dialog, LoadingState } from "@/components/ui";
import {
  ApiError,
  DocumentTranslation,
  ExtractedPageItem,
  TranslationBlock,
  TranslationEstimate,
  TranslationSentence,
  apiFetch,
  createDocumentTranslation,
  estimateDocumentTranslation,
  fetchDocumentTranslation,
} from "@/lib/api";
import { useLocale } from "@/lib/i18n";
import {
  MAX_CUSTOM_CONTEXT_LENGTH,
  PdfHighlightTarget,
  ReadingAnchor,
  TRANSLATION_CONTEXT_PRESETS,
  TranslationContextPreset,
  formatContextLabel,
  formatFallbackNotice,
  formatTranslationWarning,
  highlightFromBlock,
  highlightFromSentence,
  validateContextInput,
} from "@/lib/translation-context";
import { useSmartRefresh } from "@/lib/useSmartRefresh";
import { workspaceText } from "@/lib/workspace-copy";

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

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function makeTranslationIdempotencyKey(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return `translation_${crypto.randomUUID()}`;
  }
  return `translation_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

export function TranslationPanel({
  visible = true,
  versionId,
  csrfToken,
  currentPage,
  pages,
  models,
  selectedModel,
  onSelectModel,
  activeHighlight,
  onSelectHighlight,
  onActiveChange,
  onAccessError,
  syncScroll = true,
  readingAnchor,
  onReadingAnchorChange,
  visionUpdateNonce = 0,
}: {
  visible?: boolean;
  versionId: string;
  csrfToken: string;
  currentPage: number;
  pages: ExtractedPageItem[];
  models?: { name: string; enabled: boolean }[];
  selectedModel?: string;
  onSelectModel?: (model: string) => void;
  activeHighlight?: PdfHighlightTarget | null;
  onSelectHighlight: (target: PdfHighlightTarget) => void;
  onActiveChange: (active: boolean) => void;
  onAccessError: (e: ApiError) => void;
  syncScroll?: boolean;
  readingAnchor?: ReadingAnchor | null;
  onReadingAnchorChange?: (anchor: ReadingAnchor) => void;
  visionUpdateNonce?: number;
}) {
  const { locale } = useLocale();
  const t = (text: string) => workspaceText(locale, text);

  const [data, setData] = useState<DocumentTranslation | null>(null);
  const [error, setError] = useState("");
  const [dialogError, setDialogError] = useState("");
  const [reconfirmNotice, setReconfirmNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [scope, setScope] = useState<"full_document" | "page" | "selection">(
    "full_document",
  );
  const [selectedBlocks, setSelectedBlocks] = useState<string[]>([]);
  const [contextPreset, setContextPreset] =
    useState<TranslationContextPreset>("general");
  const [customContext, setCustomContext] = useState("");

  const [estimate, setEstimate] = useState<TranslationEstimate | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [estimateRevision, setEstimateRevision] = useState(0);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [visionReestimate, setVisionReestimate] =
    useState<TranslationEstimate | null>(null);
  const [visionReestimateDismissed, setVisionReestimateDismissed] =
    useState(false);

  const idempotencyRef = useRef("");
  const highlightNonceRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pageGroupRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const blockWrapRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const programmaticUntilRef = useRef<number>(0);
  const localSeqRef = useRef<number>(0);
  const lastExternalSeqRef = useRef<number>(-1);
  const lastAnchorRef = useRef<{
    pageNumber: number;
    pageRatio: number;
    blockId: string | null;
  }>({ pageNumber: currentPage, pageRatio: 0, blockId: null });
  const previousVisibleRef = useRef<boolean>(visible);

  const customValidation =
    contextPreset === "custom"
      ? validateContextInput(customContext, locale)
      : { valid: true, value: contextPreset, error: "" };
  const resolvedContext =
    contextPreset === "custom" ? customValidation.value : contextPreset;
  const contextValid =
    contextPreset !== "custom" || customValidation.valid;

  const invalidateEstimate = useCallback(() => {
    setEstimate(null);
    setConfirmed(false);
    setDialogError("");
    setReconfirmNotice("");
    idempotencyRef.current = "";
  }, []);

  // Read-only load of latest saved translation for this version (never creates a job or bills).
  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const res = await fetchDocumentTranslation(versionId, {}, signal);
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
          } else {
            setError(
              e instanceof Error
                ? e.message
                : locale === "vi"
                  ? "Không thể tải bản dịch đã lưu."
                  : "Unable to load saved translation.",
            );
          }
        }
        return null;
      }
    },
    [versionId, onAccessError, onActiveChange, locale],
  );

  const refresh = useCallback(
    async (signal: AbortSignal) => {
      const result = await load(signal);
      if (!result && !signal.aborted)
        throw new Error("Translation refresh failed");
    },
    [load],
  );

  useSmartRefresh(
    refresh,
    !!data?.job && !TERMINAL.includes(data.job.status),
    `${versionId}:${revision}`,
    true,
  );

  // Estimate automatically while confirmation dialog is open whenever scope/context/page/selection changes.
  // Never triggers a translation job.
  const pageForScope = scope === "page" ? currentPage : undefined;

  useEffect(() => {
    if (!confirmOpen) return;
    if (!contextValid || (scope === "selection" && !selectedBlocks.length)) {
      const clearTimer = setTimeout(() => {
        setEstimate(null);
        setEstimating(false);
        setConfirmed(false);
      }, 0);
      return () => clearTimeout(clearTimer);
    }

    const controller = new AbortController();
    const delay = contextPreset === "custom" ? 300 : 0;

    const timer = setTimeout(() => {
      setEstimating(true);
      setEstimate(null);
      setConfirmed(false);
      setDialogError("");
      idempotencyRef.current = "";

      estimateDocumentTranslation(
        versionId,
        {
          scope,
          context: resolvedContext,
          page_number: pageForScope,
          block_ids: scope === "selection" ? selectedBlocks : undefined,
        },
        controller.signal,
      )
        .then((res) => {
          if (controller.signal.aborted) return;
          setEstimate(res);
          idempotencyRef.current = makeTranslationIdempotencyKey();
        })
        .catch((e) => {
          if (controller.signal.aborted) return;
          if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
            setConfirmOpen(false);
            onAccessError(e);
            return;
          }
          setDialogError(
            e instanceof Error
              ? e.message
              : locale === "vi"
                ? "Không thể dự toán bản dịch."
                : "Unable to estimate translation.",
          );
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
    confirmOpen,
    versionId,
    scope,
    pageForScope,
    selectedBlocks,
    contextPreset,
    resolvedContext,
    contextValid,
    estimateRevision,
    onAccessError,
    locale,
  ]);

  // When Vision/OCR updates document text, refresh read-only translation estimate and ask user
  // to re-confirm before translating — NEVER auto-create a translation job.
  useEffect(() => {
    if (!visionUpdateNonce || !contextValid) return;
    if (scope === "selection" && !selectedBlocks.length) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setVisionReestimateDismissed(false);
      invalidateEstimate();
      estimateDocumentTranslation(
        versionId,
        {
          scope,
          context: resolvedContext,
          page_number: scope === "page" ? currentPage : undefined,
          block_ids: scope === "selection" ? selectedBlocks : undefined,
        },
        controller.signal,
      )
        .then((res) => {
          if (!controller.signal.aborted) {
            setVisionReestimate(res);
          }
        })
        .catch(() => {
          // Non-fatal: user can still manually click Translate/Retranslate to re-estimate.
        });
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    visionUpdateNonce,
    versionId,
    scope,
    currentPage,
    selectedBlocks,
    resolvedContext,
    contextValid,
    invalidateEstimate,
  ]);

  const openConfirmDialog = () => {
    setError("");
    setDialogError("");
    setReconfirmNotice("");
    setVisionReestimateDismissed(true);
    setConfirmed(false);
    setEstimate(null);
    setConfirmOpen(true);
    setEstimateRevision((v) => v + 1);
  };

  const translate = async () => {
    if (
      !confirmed ||
      !estimate?.available ||
      estimating ||
      !contextValid ||
      (scope === "selection" && !selectedBlocks.length)
    ) {
      return;
    }
    const key = idempotencyRef.current || makeTranslationIdempotencyKey();
    idempotencyRef.current = key;
    setBusy(true);
    setDialogError("");
    setReconfirmNotice("");
    try {
      await createDocumentTranslation(
        versionId,
        {
          model: "lexora",
          source_language: "en",
          target_language: "vi",
          context: resolvedContext,
          scope,
          page_number: scope === "page" ? currentPage : undefined,
          block_ids: scope === "selection" ? selectedBlocks : undefined,
          confirmed: true,
          estimate_id: estimate.estimate_id ?? undefined,
        },
        {
          idempotencyKey: key,
          csrfToken,
        },
      );
      setConfirmOpen(false);
      setEstimate(null);
      setConfirmed(false);
      idempotencyRef.current = "";
      setRevision((v) => v + 1);
    } catch (e) {
      if (e instanceof ApiError) {
        if ([401, 403, 404].includes(e.status)) {
          setConfirmOpen(false);
          onAccessError(e);
          return;
        }
        if (e.code === "ESTIMATE_RECONFIRMATION_REQUIRED") {
          setConfirmed(false);
          setEstimate(null);
          idempotencyRef.current = "";
          setReconfirmNotice(
            locale === "vi"
              ? "Dự toán đã thay đổi hoặc hết hiệu lực. Hệ thống đang tải lại dự toán mới — vui lòng kiểm tra và xác nhận lại trước khi dịch."
              : "The translation estimate changed or expired. Loading a fresh estimate — please review and confirm again.",
          );
          setEstimateRevision((v) => v + 1);
          return;
        }
        if (e.code === "IDEMPOTENCY_CONFLICT") {
          setConfirmed(false);
          setEstimate(null);
          idempotencyRef.current = "";
          setReconfirmNotice(
            locale === "vi"
              ? "Lựa chọn đã thay đổi so với yêu cầu trước. Hệ thống đang cập nhật dự toán mới để bạn xác nhận."
              : "Selection changed since the previous request. Refreshing estimate for a new confirmation.",
          );
          setEstimateRevision((v) => v + 1);
          return;
        }
        if (e.code === "TRANSLATION_CONSENT_REQUIRED") {
          setConfirmed(false);
          setDialogError(e.message);
          return;
        }
        setDialogError(e.message);
      } else {
        setDialogError(
          e instanceof Error
            ? e.message
            : locale === "vi"
              ? "Không thể bắt đầu dịch."
              : "Unable to start translation.",
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const control = async (action: "pause" | "resume" | "cancel") => {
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
      if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
        onAccessError(e);
        return;
      }
      setError(
        e instanceof Error
          ? e.message
          : locale === "vi"
            ? "Không thể đổi trạng thái dịch."
            : "Unable to update translation job status.",
      );
    } finally {
      setBusy(false);
    }
  };

  // Group blocks by page_number so two-way reading-anchor sync maps smoothly to each PDF page.
  const pageGroups = useMemo(() => {
    const groups: Array<{ pageNumber: number; blocks: TranslationBlock[] }> = [];
    for (const block of data?.blocks ?? []) {
      const last = groups[groups.length - 1];
      if (!last || last.pageNumber !== block.page_number) {
        groups.push({ pageNumber: block.page_number, blocks: [block] });
      } else {
        last.blocks.push(block);
      }
    }
    return groups;
  }, [data?.blocks]);

  const scrollToTranslationAnchor = useCallback(
    (pageNumber: number, pageRatio: number, blockId?: string | null) => {
      const scroller = scrollRef.current;
      if (!scroller || !scroller.clientHeight) return false;

      const viewport = scroller.getBoundingClientRect();
      const focalOffset = Math.min(scroller.clientHeight * 0.25, 140);

      if (blockId) {
        const blockEl = blockWrapRefs.current.get(blockId);
        if (blockEl) {
          const rect = blockEl.getBoundingClientRect();
          const raw =
            scroller.scrollTop + (rect.top - viewport.top) - focalOffset;
          const maxScroll = Math.max(
            0,
            scroller.scrollHeight - scroller.clientHeight,
          );
          programmaticUntilRef.current = performance.now() + 240;
          scroller.scrollTo({
            top: Math.max(0, Math.min(maxScroll, raw)),
            behavior: "instant",
          });
          lastAnchorRef.current = { pageNumber, pageRatio, blockId };
          return true;
        }
      }

      const groupEl = pageGroupRefs.current.get(pageNumber);
      if (!groupEl) return false;
      const rect = groupEl.getBoundingClientRect();
      if (rect.height <= 0) return false;
      const ratio = clamp01(pageRatio);
      const raw =
        scroller.scrollTop +
        (rect.top - viewport.top) +
        rect.height * ratio -
        focalOffset;
      const maxScroll = Math.max(
        0,
        scroller.scrollHeight - scroller.clientHeight,
      );
      programmaticUntilRef.current = performance.now() + 240;
      scroller.scrollTo({
        top: Math.max(0, Math.min(maxScroll, raw)),
        behavior: "instant",
      });
      lastAnchorRef.current = { pageNumber, pageRatio: ratio, blockId: blockId ?? null };
      return true;
    },
    [],
  );

  // Follow PDF reading anchor when syncScroll is enabled.
  useEffect(() => {
    if (!syncScroll || !visible || !pageGroups.length) return;
    if (!readingAnchor) return;
    if (readingAnchor.origin !== "pdf" && readingAnchor.origin !== "nav") return;
    if (readingAnchor.seq === lastExternalSeqRef.current) return;
    lastExternalSeqRef.current = readingAnchor.seq;
    scrollToTranslationAnchor(
      readingAnchor.pageNumber,
      readingAnchor.pageRatio,
      readingAnchor.blockId,
    );
  }, [syncScroll, visible, pageGroups, readingAnchor, scrollToTranslationAnchor]);

  // Preserve scroll position when resizing or switching back to Translation pane on mobile.
  useEffect(() => {
    const becameVisible = visible && !previousVisibleRef.current;
    previousVisibleRef.current = visible;
    if (!becameVisible || !pageGroups.length) return;
    const frame = requestAnimationFrame(() => {
      const anchor = lastAnchorRef.current;
      scrollToTranslationAnchor(
        anchor.pageNumber,
        anchor.pageRatio,
        anchor.blockId,
      );
    });
    return () => cancelAnimationFrame(frame);
  }, [visible, pageGroups, scrollToTranslationAnchor]);

  useEffect(() => {
    const root = scrollRef.current;
    if (!root || !pageGroups.length) return;
    let frame = 0;
    let prevWidth = root.clientWidth;
    const observer = new ResizeObserver(() => {
      const width = root.clientWidth;
      const resized = width > 0 && prevWidth > 0 && width !== prevWidth;
      prevWidth = width;
      if (!resized) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const anchor = lastAnchorRef.current;
        scrollToTranslationAnchor(
          anchor.pageNumber,
          anchor.pageRatio,
          anchor.blockId,
        );
      });
    });
    observer.observe(root);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [pageGroups, scrollToTranslationAnchor]);

  // Observe user scroll inside Translation pane and emit reading anchor to PDF pane.
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || !pageGroups.length) return;
    let frame = 0;

    const handleScroll = () => {
      if (performance.now() < programmaticUntilRef.current) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (performance.now() < programmaticUntilRef.current) return;
        const viewport = scroller.getBoundingClientRect();
        if (viewport.height <= 0) return;
        const focalY = viewport.top + Math.min(scroller.clientHeight * 0.25, 140);

        let chosenPage: { pageNumber: number; rect: DOMRect } | null = null;
        let maxVisible = -1;
        let fallbackPage: { pageNumber: number; rect: DOMRect } | null = null;

        for (const [pageNumber, el] of pageGroupRefs.current.entries()) {
          const rect = el.getBoundingClientRect();
          if (rect.height <= 0) continue;
          if (rect.top <= focalY && rect.bottom >= focalY) {
            chosenPage = { pageNumber, rect };
            break;
          }
          const visiblePx = Math.max(
            0,
            Math.min(rect.bottom, viewport.bottom) -
              Math.max(rect.top, viewport.top),
          );
          if (visiblePx > maxVisible) {
            maxVisible = visiblePx;
            fallbackPage = { pageNumber, rect };
          }
        }

        const activePage = chosenPage ?? fallbackPage;
        if (!activePage) return;

        const pageRatio = clamp01(
          (focalY - activePage.rect.top) / activePage.rect.height,
        );

        let matchedBlockId: string | null = null;
        const group = pageGroups.find(
          (g) => g.pageNumber === activePage.pageNumber,
        );
        if (group) {
          let bestDist = Number.POSITIVE_INFINITY;
          for (const b of group.blocks) {
            const el = blockWrapRefs.current.get(b.block_id);
            if (!el) continue;
            const r = el.getBoundingClientRect();
            if (r.top <= focalY && r.bottom >= focalY) {
              matchedBlockId = b.block_id;
              break;
            }
            const dist = Math.min(
              Math.abs(focalY - r.top),
              Math.abs(focalY - r.bottom),
            );
            if (dist < bestDist) {
              bestDist = dist;
              matchedBlockId = b.block_id;
            }
          }
        }

        lastAnchorRef.current = {
          pageNumber: activePage.pageNumber,
          pageRatio,
          blockId: matchedBlockId,
        };

        if (syncScroll && onReadingAnchorChange) {
          localSeqRef.current += 1;
          onReadingAnchorChange({
            pageNumber: activePage.pageNumber,
            pageRatio,
            blockId: matchedBlockId,
            origin: "translation",
            seq: localSeqRef.current,
          });
        }
      });
    };

    scroller.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", handleScroll);
      cancelAnimationFrame(frame);
    };
  }, [pageGroups, syncScroll, onReadingAnchorChange]);

  const job = data?.job;
  const isSimulated = Boolean(job?.is_simulated);
  const currentBlocks =
    pages.find((p) => p.page_number === currentPage)?.blocks ?? [];
  const jobFallbackNotice = job
    ? formatFallbackNotice(
        job.requested_context ?? job.context,
        job.effective_context,
        job.fallback_reason,
        job.glossary_version,
        locale,
      )
    : null;

  const handleSentenceClick = (
    sentence: TranslationSentence,
    block: TranslationBlock,
  ) => {
    highlightNonceRef.current += 1;
    onSelectHighlight(
      highlightFromSentence(sentence, block, highlightNonceRef.current),
    );
  };

  const handleBlockClick = (block: TranslationBlock) => {
    highlightNonceRef.current += 1;
    onSelectHighlight(
      highlightFromBlock(block, versionId, highlightNonceRef.current),
    );
  };

  return (
    <section
      aria-label={t("Bản dịch đã lưu")}
      className="flex h-full min-h-0 flex-col bg-surface"
      data-testid="persistent-translation-panel"
    >
      <div className="shrink-0 space-y-2.5 border-b border-border px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex h-6 items-center rounded-md bg-primary-soft px-2 font-mono text-[11px] font-bold text-primary">
              VI
            </span>
            <h2 className="text-sm font-semibold text-ink">
              {locale === "vi" ? "Tiếng Việt" : "Vietnamese"}
            </h2>
            <Badge tone={isSimulated ? "warning" : "default"}>
              {isSimulated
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
              aria-label={t("Ngữ cảnh dịch")}
              data-testid="reader-translation-context"
              value={contextPreset}
              onChange={(e) => {
                setContextPreset(e.target.value as TranslationContextPreset);
                invalidateEstimate();
              }}
              className="h-8 max-w-[150px] rounded-lg border border-border bg-canvas px-2 text-xs font-medium text-ink-secondary outline-none transition-colors focus:border-primary"
            >
              {TRANSLATION_CONTEXT_PRESETS.map((preset) => (
                <option key={preset.value} value={preset.value}>
                  {locale === "vi" ? preset.vi : preset.en}
                </option>
              ))}
              <option value="custom">{t("Ngành khác…")}</option>
            </select>

            <select
              aria-label={t("Phạm vi dịch")}
              data-testid="reader-translation-scope"
              value={scope}
              onChange={(e) => {
                setScope(
                  e.target.value as "full_document" | "page" | "selection",
                );
                invalidateEstimate();
              }}
              className="h-8 max-w-[135px] rounded-lg border border-border bg-canvas px-2 text-xs font-medium text-ink-secondary outline-none transition-colors focus:border-primary"
            >
              <option value="full_document">{t("Toàn bộ tài liệu")}</option>
              <option value="page">
                {locale === "vi" ? `Trang ${currentPage}` : `Page ${currentPage}`}
              </option>
              <option value="selection">
                {t("Đoạn đã chọn")} ({selectedBlocks.length})
              </option>
            </select>

            {models && models.length > 0 && onSelectModel ? (
              <select
                aria-label={
                  locale === "vi"
                    ? "Chọn mô hình dịch"
                    : "Select translation model"
                }
                value={selectedModel ?? models[0]?.name ?? ""}
                onChange={(e) => {
                  onSelectModel(e.target.value);
                  invalidateEstimate();
                }}
                className="h-8 max-w-[125px] rounded-lg border border-border bg-canvas px-2 text-xs font-medium text-ink outline-none transition-colors focus:border-primary"
              >
                {models.map((m) => (
                  <option key={m.name} value={m.name} disabled={!m.enabled}>
                    {m.name}
                    {!m.enabled
                      ? locale === "vi"
                        ? " (Khóa)"
                        : " (Locked)"
                      : ""}
                  </option>
                ))}
              </select>
            ) : null}

            <Button
              disabled={
                busy ||
                !contextValid ||
                (scope === "selection" && !selectedBlocks.length) ||
                (!!job && !TERMINAL.includes(job.status))
              }
              onClick={openConfirmDialog}
              variant={data?.blocks.length ? "secondary" : "primary"}
              data-testid="reader-open-translate-btn"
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

        {contextPreset === "custom" ? (
          <div className="space-y-1 rounded-xl border border-border bg-canvas/50 p-2.5 text-xs">
            <div className="flex items-center gap-2">
              <input
                type="text"
                maxLength={MAX_CUSTOM_CONTEXT_LENGTH}
                aria-label={t("Nhập tên ngành (tối đa 80 ký tự)")}
                data-testid="reader-custom-context-input"
                placeholder={
                  locale === "vi"
                    ? "Nhập tên ngành (ví dụ: Khảo cổ học, Y sinh…)"
                    : "Enter domain (e.g. Archaeology, Biomedical…)"
                }
                value={customContext}
                onChange={(e) => {
                  setCustomContext(e.target.value);
                  invalidateEstimate();
                }}
                className="h-8 flex-1 rounded-lg border border-border bg-surface px-2.5 text-xs text-ink placeholder:text-ink-muted focus:border-primary focus:outline-none"
              />
              <span className="shrink-0 font-mono text-[10.5px] text-ink-muted">
                {customContext.length}/{MAX_CUSTOM_CONTEXT_LENGTH}
              </span>
            </div>
            {!customValidation.valid ? (
              <p role="alert" className="text-[11px] text-danger">
                {customValidation.error}
              </p>
            ) : (
              <p className="text-[11px] text-ink-muted">
                {locale === "vi"
                  ? "Đổi ngành chỉ ảnh hưởng lượt dự toán tiếp theo, không tự gửi lệnh dịch."
                  : "Changing domain only updates the next estimate; no translation is dispatched automatically."}
              </p>
            )}
          </div>
        ) : null}

        {scope === "selection" ? (
          <div className="rounded-xl border border-border bg-canvas/50 p-3 text-xs">
            <p className="font-medium text-primary">
              {locale === "vi"
                ? "Chọn khối chữ trang"
                : "Select blocks on page"}{" "}
              {currentPage}
            </p>
            <div className="mt-2 max-h-32 space-y-1.5 overflow-y-auto">
              {currentBlocks.map((b) => (
                <label key={b.id} className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-0.5 accent-primary"
                    checked={selectedBlocks.includes(b.id)}
                    onChange={(e) => {
                      setSelectedBlocks(
                        e.target.checked
                          ? [...selectedBlocks, b.id]
                          : selectedBlocks.filter((id) => id !== b.id),
                      );
                      invalidateEstimate();
                    }}
                  />
                  <span className="line-clamp-2 text-ink-secondary">
                    {b.text}
                  </span>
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
                    ? `${t("Anh → Việt")} · ${formatContextLabel(job.requested_context ?? job.context, locale)}${job.glossary_version ? ` (${job.glossary_version})` : ""}`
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

            {jobFallbackNotice ? (
              <p
                data-testid="reader-job-fallback-notice"
                className="rounded-lg border border-warning/30 bg-warning-bg px-2.5 py-1.5 text-[11px] leading-relaxed text-warning"
              >
                {jobFallbackNotice}
              </p>
            ) : null}

            {isSimulated ? (
              <p className="text-[11px] text-ink-muted">
                {locale === "vi"
                  ? "Bản dịch ở chế độ mô phỏng — chưa hiệu đính và không phải bản dịch đã duyệt."
                  : "Simulated mock output — unreviewed and not an approved translation."}
              </p>
            ) : null}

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
                    ? "Kết nối tới máy chủ dịch tạm thời gián đoạn. Hệ thống đang đối soát tự động và giữ nguyên phần token đã giữ chỗ — bạn vẫn đọc được bản gốc bình thường."
                    : "Connection to the translation service was interrupted. Reservation is held pending server reconciliation while the original stays readable."
                  : job.error_message ||
                    (locale === "vi"
                      ? "Không thể hoàn tất lượt dịch này. Bạn có thể bấm Dịch lại sau ít phút."
                      : "Could not complete this translation. Please try again shortly.")}
              </p>
            ) : null}
          </div>
        ) : null}

        {visionReestimate && !visionReestimateDismissed ? (
          <div
            role="status"
            data-testid="vision-reestimate-banner"
            className="space-y-2 rounded-xl border border-primary/35 bg-primary-soft/35 px-3.5 py-2.5 text-xs"
          >
            <p className="font-medium text-ink">
              {locale === "vi"
                ? `Nội dung PDF vừa cập nhật sau xử lý Vision. Dự toán dịch mới: ${visionReestimate.estimated_tokens.toLocaleString("vi-VN")} token (tách biệt phí Vision).`
                : `PDF content updated after Vision processing. New translation estimate: ${visionReestimate.estimated_tokens.toLocaleString("en-US")} tokens (separate from Vision fees).`}
            </p>
            <p className="text-[11px] text-ink-secondary">
              {locale === "vi"
                ? "Hệ thống không tự động gửi lệnh dịch. Xem lại và xác nhận nếu bạn muốn dịch phần mới."
                : "Translation is never started automatically. Review and confirm if you want to translate the updated content."}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                data-testid="vision-reestimate-confirm-btn"
                onClick={openConfirmDialog}
                className="!min-h-7 !rounded-lg !px-2.5 !text-[11px]"
              >
                {locale === "vi" ? "Xem & xác nhận dịch" : "Review & confirm"}
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setVisionReestimateDismissed(true)}
                className="!min-h-7 !rounded-lg !px-2.5 !text-[11px]"
              >
                {t("Để sau")}
              </Button>
            </div>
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

      <div
        ref={scrollRef}
        data-testid="translation-scroll-container"
        className="min-h-0 flex-1 overflow-y-auto px-5 py-4 lg:px-7"
      >
        {loading ? (
          <LoadingState />
        ) : !pageGroups.length ? (
          <div className="rounded-xl border border-dashed border-border p-5 text-sm text-ink-secondary">
            <p className="font-medium text-ink">
              {job
                ? t("Đang chờ kết quả dịch được lưu")
                : t("Chưa có bản dịch đã lưu")}
            </p>
            <p className="mt-2 text-xs leading-relaxed">
              {t(
                "Bản gốc vẫn đọc được. Sau khi dịch xong, mở lại tài liệu sẽ dùng bản đã lưu và không tự tính phí lần nữa.",
              )}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {pageGroups.map((group) => (
              <div
                key={`page-${group.pageNumber}`}
                ref={(el) => {
                  if (el) pageGroupRefs.current.set(group.pageNumber, el);
                  else pageGroupRefs.current.delete(group.pageNumber);
                }}
                data-translation-page={group.pageNumber}
                className="space-y-2"
              >
                <h3 className="border-b border-border pb-2 text-xs font-medium text-ink-muted">
                  {t("Trang")} {group.pageNumber}
                </h3>

                {group.blocks.map((block) => {
                  const hasSentences =
                    Array.isArray(block.sentences) &&
                    block.sentences.length > 0 &&
                    block.edited_at == null;
                  const blockSelected =
                    activeHighlight?.document_version_id === versionId &&
                    activeHighlight?.block_id === block.block_id &&
                    activeHighlight?.source_sentence_id === null;

                  return (
                    <div
                      key={`${block.page_number}-${block.block_id}`}
                      ref={(el) => {
                        if (el) blockWrapRefs.current.set(block.block_id, el);
                        else blockWrapRefs.current.delete(block.block_id);
                      }}
                      data-translation-block={block.block_id}
                    >
                      {hasSentences ? (
                        <div className="space-y-1">
                          {block.sentences!.map((sentence) => {
                            const isSelected =
                              activeHighlight?.document_version_id ===
                                sentence.document_version_id &&
                              activeHighlight?.block_id === sentence.block_id &&
                              activeHighlight?.source_sentence_id ===
                                sentence.source_sentence_id;
                            const warnings = sentence.warnings ?? [];

                            return (
                              <div
                                key={`${sentence.document_version_id}-${sentence.block_id}-${sentence.source_sentence_id}-${sentence.sentence_index}`}
                                className="space-y-1"
                              >
                                <button
                                  type="button"
                                  data-testid="translated-sentence-btn"
                                  data-source-sentence-id={
                                    sentence.source_sentence_id
                                  }
                                  data-block-id={sentence.block_id}
                                  data-page-number={sentence.page_number}
                                  data-precision={sentence.precision}
                                  aria-pressed={isSelected}
                                  onClick={() =>
                                    handleSentenceClick(sentence, block)
                                  }
                                  className={`w-full rounded-lg border-l-2 px-3 py-1.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-primary ${
                                    isSelected
                                      ? "border-primary bg-primary-soft/60"
                                      : "border-transparent bg-transparent hover:bg-canvas"
                                  }`}
                                  aria-label={
                                    locale === "vi"
                                      ? `Đối chiếu câu ${sentence.sentence_index + 1}, trang ${sentence.page_number} (${sentence.precision === "block" ? "mức đoạn" : "mức câu"})`
                                      : `Compare sentence ${sentence.sentence_index + 1}, page ${sentence.page_number} (${sentence.precision} precision)`
                                  }
                                >
                                  <span className="block whitespace-pre-wrap text-[15px] font-normal leading-7 text-ink">
                                    {sentence.target_text}
                                  </span>
                                  {sentence.precision === "block" ||
                                  warnings.length > 0 ? (
                                    <span className="mt-1 flex flex-wrap items-center gap-1.5">
                                      {sentence.precision === "block" ? (
                                        <span className="inline-flex rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                                          {t("Mức đoạn")}
                                        </span>
                                      ) : null}
                                      {warnings.map((code) => (
                                        <span
                                          key={code}
                                          title={
                                            locale === "vi"
                                              ? `Gợi ý kiểm tra tự động (${code}): đối chiếu với câu gốc.`
                                              : `Rule-based review hint (${code}): compare with source sentence.`
                                          }
                                          className="inline-flex items-center gap-1 rounded bg-warning-bg px-1.5 py-0.5 text-[10.5px] font-medium text-warning"
                                        >
                                          <AlertTriangle
                                            className="h-3 w-3 shrink-0"
                                            aria-hidden="true"
                                          />
                                          <span>
                                            {formatTranslationWarning(
                                              code,
                                              locale,
                                            )}
                                          </span>
                                        </span>
                                      ))}
                                    </span>
                                  ) : null}
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <button
                          type="button"
                          data-testid="translated-block-btn"
                          data-block-id={block.block_id}
                          data-page-number={block.page_number}
                          data-precision="block"
                          aria-pressed={blockSelected}
                          onClick={() => handleBlockClick(block)}
                          className={`w-full rounded-lg border-l-2 px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-primary ${
                            blockSelected
                              ? "border-primary bg-primary-soft/60"
                              : "border-transparent bg-transparent hover:bg-canvas"
                          }`}
                          aria-label={
                            locale === "vi"
                              ? `Đối chiếu đoạn ${block.block_id}, trang ${block.page_number}`
                              : `Compare block ${block.block_id}, page ${block.page_number}`
                          }
                        >
                          <span className="block whitespace-pre-wrap text-[15px] font-normal leading-7 text-ink">
                            {block.target_text}
                          </span>
                          <span className="mt-1 flex flex-wrap items-center gap-1.5">
                            {block.edited_at != null ? (
                              <span className="inline-flex rounded bg-primary-soft px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                                {t("Đã hiệu đính")}
                              </span>
                            ) : null}
                            <span className="inline-flex rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                              {t("Mức đoạn")}
                            </span>
                          </span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        )}

        {data?.needs_ocr_pages.length ? (
          <p className="mt-4 rounded-xl border border-warning/30 bg-warning-bg p-3 text-xs text-warning">
            {locale === "vi" ? "Cần OCR ở trang" : "OCR required on pages"}{" "}
            {data.needs_ocr_pages.join(", ")}.{" "}
            {locale === "vi"
              ? "Các trang này chưa được dịch."
              : "These pages have not been translated."}
          </p>
        ) : null}
      </div>

      <Dialog
        open={confirmOpen}
        title={t("Xác nhận dịch tài liệu")}
        onClose={() => {
          if (!busy) setConfirmOpen(false);
        }}
      >
        <div className="space-y-4 py-2 text-sm">
          <div className="grid gap-2.5 sm:grid-cols-2">
            <label className="space-y-1 text-xs">
              <span className="font-semibold text-ink">
                {t("Ngữ cảnh dịch")}
              </span>
              <select
                aria-label={t("Ngữ cảnh dịch")}
                data-testid="confirm-translation-context"
                value={contextPreset}
                disabled={busy}
                onChange={(e) => {
                  setContextPreset(e.target.value as TranslationContextPreset);
                  invalidateEstimate();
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

            <label className="space-y-1 text-xs">
              <span className="font-semibold text-ink">
                {t("Phạm vi dịch")}
              </span>
              <select
                aria-label={t("Phạm vi dịch")}
                value={scope}
                disabled={busy}
                onChange={(e) => {
                  setScope(
                    e.target.value as "full_document" | "page" | "selection",
                  );
                  invalidateEstimate();
                }}
                className="h-9 w-full rounded-lg border border-border bg-surface px-2.5 text-xs text-ink focus:border-primary focus:outline-none"
              >
                <option value="full_document">{t("Toàn bộ tài liệu")}</option>
                <option value="page">
                  {locale === "vi"
                    ? `Trang ${currentPage}`
                    : `Page ${currentPage}`}
                </option>
                <option value="selection">
                  {t("Đoạn đã chọn")} ({selectedBlocks.length})
                </option>
              </select>
            </label>
          </div>

          {contextPreset === "custom" ? (
            <div className="space-y-1 text-xs">
              <input
                type="text"
                maxLength={MAX_CUSTOM_CONTEXT_LENGTH}
                disabled={busy}
                aria-label={t("Nhập tên ngành (tối đa 80 ký tự)")}
                data-testid="confirm-custom-context-input"
                placeholder={
                  locale === "vi"
                    ? "Ví dụ: Khảo cổ học, Y sinh…"
                    : "e.g. Archaeology, Biomedical…"
                }
                value={customContext}
                onChange={(e) => {
                  setCustomContext(e.target.value);
                  invalidateEstimate();
                }}
                className="h-9 w-full rounded-lg border border-border bg-surface px-2.5 text-xs text-ink placeholder:text-ink-muted focus:border-primary focus:outline-none"
              />
              {!customValidation.valid ? (
                <p role="alert" className="text-[11px] text-danger">
                  {customValidation.error}
                </p>
              ) : null}
            </div>
          ) : null}

          <p className="text-xs text-ink-secondary">
            {t("Anh → Việt")} ·{" "}
            {scope === "full_document"
              ? locale === "vi"
                ? "Toàn bộ PDF"
                : "Full PDF"
              : scope === "page"
                ? `${t("Trang")} ${currentPage}`
                : `${selectedBlocks.length} ${locale === "vi" ? "khối chữ đã chọn" : "selected blocks"}`}{" "}
            · {formatContextLabel(resolvedContext, locale)} · Lexora AI
          </p>

          {reconfirmNotice ? (
            <p
              role="alert"
              className="rounded-lg border border-warning/35 bg-warning-bg px-3 py-2 text-xs text-warning"
            >
              {reconfirmNotice}
            </p>
          ) : null}

          {!contextValid ? (
            <p role="alert" className="text-xs text-danger">
              {customValidation.error}
            </p>
          ) : scope === "selection" && !selectedBlocks.length ? (
            <p role="alert" className="text-xs text-danger">
              {locale === "vi"
                ? "Hãy chọn ít nhất một khối chữ ở trang hiện tại trước khi dự toán."
                : "Select at least one text block on the current page before estimating."}
            </p>
          ) : estimating ? (
            <p role="status" className="text-xs text-ink-secondary">
              {t("Đang dự toán theo nội dung…")}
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
                    data-testid="confirm-context-fallback"
                    className="rounded-lg border border-warning/35 bg-warning-bg px-3 py-2 text-xs leading-relaxed text-warning"
                  >
                    {fallbackNotice}
                  </p>
                ) : null;
              })()}

              <div className="space-y-1 rounded-xl border border-border bg-surface-muted p-3 text-xs">
                <p>
                  {locale === "vi" ? "Dự toán giữ:" : "Estimated reservation:"}{" "}
                  <strong>
                    {estimate.estimated_tokens.toLocaleString("vi-VN")} token
                  </strong>{" "}
                  · {estimate.provider_mode}
                </p>
                <p className="text-ink-muted">
                  {locale === "vi" ? "Ngữ cảnh hiệu lực:" : "Effective context:"}{" "}
                  <strong className="text-ink">
                    {formatContextLabel(
                      estimate.effective_context ?? resolvedContext,
                      locale,
                    )}
                  </strong>
                  {estimate.glossary_version
                    ? ` · ${estimate.glossary_version}`
                    : ""}
                  {estimate.prompt_version ? ` · ${estimate.prompt_version}` : ""}
                </p>
              </div>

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
                <label className="flex items-start gap-2 text-xs">
                  <input
                    type="checkbox"
                    data-testid="confirm-translation-checkbox"
                    className="mt-0.5 accent-primary"
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                  />
                  <span>
                    {t("Tôi đồng ý phạm vi, mô hình và ngân sách trên.")}
                  </span>
                </label>
              ) : (
                <p role="alert" className="text-xs text-danger">
                  {estimate.unavailable_reason ??
                    t(
                      "Provider chưa sẵn sàng. Kiểm tra credential và ngân sách ở máy chủ.",
                    )}
                </p>
              )}
            </>
          ) : null}

          {dialogError ? (
            <p role="alert" className="text-xs text-danger">
              {dialogError}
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
              data-testid="confirm-translation-submit"
              disabled={
                busy ||
                estimating ||
                !contextValid ||
                !confirmed ||
                !estimate?.available ||
                (scope === "selection" && !selectedBlocks.length)
              }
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
