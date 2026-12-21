"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  BookMarked,
  Check,
  CheckCircle2,
  Copy,
  FileImage,
  FileText,
  Info,
  Languages,
  Loader2,
  Pause,
  Pencil,
  Play,
  RotateCw,
  SlidersHorizontal,
  Sparkles,
  Square,
  X,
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
  fetchDocumentTranslationPageImage,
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
import { type QaSelectionEntry, qaSelectionKey } from "@/lib/qa";
import { useSmartRefresh } from "@/lib/useSmartRefresh";
import { workspaceText } from "@/lib/workspace-copy";
import {
  type LayoutPageImageState,
  TranslationLayoutPage,
} from "./TranslationLayoutPage";
import { TranslationEditDialog } from "./TranslationEditDialog";
import type { GlossaryDraftPrefill } from "./GlossarySheet";
import type { TranslationDownloadStatus } from "./ReaderDownloadMenu";

const LAYOUT_RENDER_WIDTH = 1600;
const IDLE_PAGE_IMAGE: LayoutPageImageState = { status: "idle" };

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
  pageCount,
  zoom = 100,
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
  qaSelectionActive = false,
  qaSelectedKeys,
  onToggleQaSelection,
  panelControls,
  onAskAiWithSelection,
  onAddToGlossary,
  onTranslationStatusChange,
}: {
  visible?: boolean;
  versionId: string;
  csrfToken: string;
  currentPage: number;
  pageCount?: number;
  zoom?: number;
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
  qaSelectionActive?: boolean;
  qaSelectedKeys?: Set<string>;
  onToggleQaSelection?: (entry: QaSelectionEntry) => void;
  panelControls?: ReactNode;
  onAskAiWithSelection?: (excerpt: string) => void;
  onAddToGlossary?: (prefill: GlossaryDraftPrefill) => void;
  onTranslationStatusChange?: (status: TranslationDownloadStatus) => void;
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
  const [viewModeOverride, setViewModeOverride] = useState<{
    jobId: string;
    mode: "layout" | "text";
  } | null>(null);
  const [layoutCache, setLayoutCache] = useState<{
    key: string;
    pages: Record<number, LayoutPageImageState>;
  }>({ key: "", pages: {} });
  const [editDialogBlockId, setEditDialogBlockId] = useState<string | null>(
    null,
  );
  const [selectionMenu, setSelectionMenu] = useState<{
    text: string;
    blockId: string | null;
    sourceTerm: string;
    context: string;
    alignmentReliable: boolean;
  } | null>(null);
  const [copiedSelection, setCopiedSelection] = useState(false);

  const idempotencyRef = useRef("");
  const highlightNonceRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pageGroupRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const blockWrapRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const layoutControllersRef = useRef<Map<string, AbortController>>(new Map());
  const layoutObjectUrlsRef = useRef<Map<string, string>>(new Map());
  const layoutRequestedRef = useRef<Set<string>>(new Set());
  const activeLayoutKeyRef = useRef<string>("");
  const programmaticUntilRef = useRef<number>(0);
  const localSeqRef = useRef<number>(0);
  const lastExternalSeqRef = useRef<number>(-1);
  const lastAnchorRef = useRef<{
    pageNumber: number;
    pageRatio: number;
    blockId: string | null;
  }>({ pageNumber: currentPage, pageRatio: 0, blockId: null });
  const previousVisibleRef = useRef<boolean>(visible);
  const previousViewModeRef = useRef<"layout" | "text" | null>(null);
  const previousZoomRef = useRef<number>(zoom);

  const releaseLayoutResources = useCallback(() => {
    for (const controller of layoutControllersRef.current.values()) {
      controller.abort();
    }
    layoutControllersRef.current.clear();
    for (const url of layoutObjectUrlsRef.current.values()) {
      URL.revokeObjectURL(url);
    }
    layoutObjectUrlsRef.current.clear();
    layoutRequestedRef.current.clear();
  }, []);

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
          onTranslationStatusChange?.({
            ready: Boolean(
              res.job &&
                !res.job.is_simulated &&
                (res.job.status === "completed" ||
                  res.job.status === "partial"),
            ),
            status: res.job?.status ?? null,
            jobId: res.job?.id ?? null,
            isSimulated: Boolean(res.job?.is_simulated),
            hasBlocks: (res.blocks?.length ?? 0) > 0,
          });
          setLoading(false);
        }
        return res;
      } catch (e) {
        if (!signal?.aborted) {
          setLoading(false);
          if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
            releaseLayoutResources();
            setLayoutCache({ key: "", pages: {} });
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
    [
      versionId,
      onAccessError,
      onActiveChange,
      onTranslationStatusChange,
      locale,
      releaseLayoutResources,
    ],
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
      isAlreadyTranslatedReady ||
      isNoTextToTranslate ||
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

  const pageMetaMap = useMemo(() => {
    const map = new Map<number, { width: number; height: number }>();
    for (const p of pages) {
      if (p.width > 0 && p.height > 0) {
        map.set(p.page_number, { width: p.width, height: p.height });
      }
    }
    return map;
  }, [pages]);

  const job = data?.job;
  const jobId = job?.id ?? null;
  const isSimulated = Boolean(job?.is_simulated);
  const isRealFinished = Boolean(
    job &&
      !isSimulated &&
      (job.status === "completed" || job.status === "partial"),
  );
  const proofreadingEnabled = Boolean(
    data?.proofreading_supported && jobId && isRealFinished,
  );
  const canUseLayout = Boolean(isRealFinished && pageGroups.length > 0);
  const effectiveViewMode: "layout" | "text" = !canUseLayout
    ? "text"
    : viewModeOverride && viewModeOverride.jobId === jobId
      ? viewModeOverride.mode
      : "layout";
  const activeLayoutKey =
    canUseLayout && jobId ? `${versionId}:${jobId}` : "";
  const currentLayoutPages = useMemo(
    () => (layoutCache.key === activeLayoutKey ? layoutCache.pages : {}),
    [layoutCache, activeLayoutKey],
  );
  const totalPageCount = useMemo(() => {
    const maxGroupPage = pageGroups.reduce(
      (max, g) => Math.max(max, g.pageNumber),
      0,
    );
    return Math.max(pageCount ?? 0, pages.length, maxGroupPage, 1);
  }, [pageCount, pages.length, pageGroups]);

  // Revoke object URLs and abort in-flight page fetches whenever version/job/mode validity changes or unmounts.
  useEffect(() => {
    activeLayoutKeyRef.current = activeLayoutKey;
    return () => {
      activeLayoutKeyRef.current = "";
      releaseLayoutResources();
    };
  }, [activeLayoutKey, releaseLayoutResources]);

  const requestLayoutPage = useCallback(
    (pageNumber: number, forceRetry = false) => {
      if (!activeLayoutKey || !jobId || isSimulated) return;
      if (effectiveViewMode !== "layout" || !visible) return;
      const entryKey = `${activeLayoutKey}:${pageNumber}`;
      if (!forceRetry && layoutRequestedRef.current.has(entryKey)) return;

      const prevController = layoutControllersRef.current.get(entryKey);
      if (prevController) {
        prevController.abort();
        layoutControllersRef.current.delete(entryKey);
      }
      const prevUrl = layoutObjectUrlsRef.current.get(entryKey);
      if (prevUrl) {
        URL.revokeObjectURL(prevUrl);
        layoutObjectUrlsRef.current.delete(entryKey);
      }

      layoutRequestedRef.current.add(entryKey);
      const controller = new AbortController();
      layoutControllersRef.current.set(entryKey, controller);
      const capturedKey = activeLayoutKey;

      setLayoutCache((prev) => ({
        key: capturedKey,
        pages: {
          ...(prev.key === capturedKey ? prev.pages : {}),
          [pageNumber]: { status: "loading" },
        },
      }));

      void fetchDocumentTranslationPageImage(
        versionId,
        pageNumber,
        { jobId, width: LAYOUT_RENDER_WIDTH },
        controller.signal,
      )
        .then((blob) => {
          if (
            controller.signal.aborted ||
            activeLayoutKeyRef.current !== capturedKey
          ) {
            return;
          }
          layoutControllersRef.current.delete(entryKey);
          const objectUrl = URL.createObjectURL(blob);
          const existingUrl = layoutObjectUrlsRef.current.get(entryKey);
          if (existingUrl) URL.revokeObjectURL(existingUrl);
          layoutObjectUrlsRef.current.set(entryKey, objectUrl);

          setLayoutCache((prev) => ({
            key: capturedKey,
            pages: {
              ...(prev.key === capturedKey ? prev.pages : {}),
              [pageNumber]: { status: "loaded", objectUrl },
            },
          }));
        })
        .catch((err: unknown) => {
          if (
            controller.signal.aborted ||
            activeLayoutKeyRef.current !== capturedKey
          ) {
            return;
          }
          layoutControllersRef.current.delete(entryKey);

          // Permission/auth errors must wipe sensitive content immediately.
          if (
            err instanceof ApiError &&
            (err.status === 401 ||
              err.status === 403 ||
              (err.status === 404 &&
                (err.code === "ACCESS_REVOKED" ||
                  err.code === "PERMISSION_DENIED")))
          ) {
            releaseLayoutResources();
            setLayoutCache({ key: "", pages: {} });
            setData(null);
            onAccessError(err);
            return;
          }

          const errorStatus = err instanceof ApiError ? err.status : undefined;
          const errorCode = err instanceof ApiError ? err.code : undefined;
          const errorMessage =
            err instanceof Error
              ? err.message
              : locale === "vi"
                ? `Không thể tải ảnh bố cục trang ${pageNumber}.`
                : `Unable to load layout page ${pageNumber}.`;

          setLayoutCache((prev) => ({
            key: capturedKey,
            pages: {
              ...(prev.key === capturedKey ? prev.pages : {}),
              [pageNumber]: {
                status: "error",
                errorStatus,
                errorCode,
                errorMessage,
              },
            },
          }));
        });
    },
    [
      activeLayoutKey,
      effectiveViewMode,
      isSimulated,
      jobId,
      locale,
      onAccessError,
      releaseLayoutResources,
      versionId,
      visible,
    ],
  );

  const handleLayoutDecodeError = useCallback(
    (pageNumber: number) => {
      if (!activeLayoutKey) return;
      const entryKey = `${activeLayoutKey}:${pageNumber}`;
      const existingUrl = layoutObjectUrlsRef.current.get(entryKey);
      if (existingUrl) {
        URL.revokeObjectURL(existingUrl);
        layoutObjectUrlsRef.current.delete(entryKey);
      }
      setLayoutCache((prev) => ({
        key: activeLayoutKey,
        pages: {
          ...(prev.key === activeLayoutKey ? prev.pages : {}),
          [pageNumber]: {
            status: "error",
            errorCode: "IMAGE_DECODE_ERROR",
            errorMessage:
              locale === "vi"
                ? `Không thể giải mã ảnh bố cục trang ${pageNumber}.`
                : `Unable to decode layout image for page ${pageNumber}.`,
          },
        },
      }));
    },
    [activeLayoutKey, locale],
  );

  const handleBlockProofreadUpdated = useCallback(
    (updatedBlock: TranslationBlock) => {
      setData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          blocks: prev.blocks.map((block) =>
            block.block_id === updatedBlock.block_id ? updatedBlock : block,
          ),
        };
      });

      if (!activeLayoutKey) return;
      const pageNumber = updatedBlock.page_number;
      const entryKey = `${activeLayoutKey}:${pageNumber}`;
      const prevController = layoutControllersRef.current.get(entryKey);
      if (prevController) {
        prevController.abort();
        layoutControllersRef.current.delete(entryKey);
      }
      const prevUrl = layoutObjectUrlsRef.current.get(entryKey);
      if (prevUrl) {
        URL.revokeObjectURL(prevUrl);
        layoutObjectUrlsRef.current.delete(entryKey);
      }
      layoutRequestedRef.current.delete(entryKey);

      if (effectiveViewMode === "layout" && visible) {
        requestLayoutPage(pageNumber, true);
      } else {
        setLayoutCache((prev) => {
          if (prev.key !== activeLayoutKey || !(pageNumber in prev.pages)) {
            return prev;
          }
          const nextPages = { ...prev.pages };
          delete nextPages[pageNumber];
          return { key: prev.key, pages: nextPages };
        });
      }
    },
    [activeLayoutKey, effectiveViewMode, requestLayoutPage, visible],
  );

  // Lazy-load translated PDF layout PNGs only for pages near the scroll viewport or currentPage.
  useEffect(() => {
    if (
      effectiveViewMode !== "layout" ||
      !visible ||
      !activeLayoutKey ||
      !pageGroups.length
    ) {
      return;
    }
    const root = scrollRef.current;
    if (!root) return;

    const frame = requestAnimationFrame(() => {
      for (const group of pageGroups) {
        if (Math.abs(group.pageNumber - currentPage) <= 1) {
          requestLayoutPage(group.pageNumber);
        }
      }
    });

    if (typeof IntersectionObserver === "undefined") {
      return () => cancelAnimationFrame(frame);
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const rawPage = entry.target.getAttribute("data-layout-observe-page");
          const pageNum = rawPage ? Number(rawPage) : Number.NaN;
          if (Number.isFinite(pageNum) && pageNum > 0) {
            requestLayoutPage(pageNum);
          }
        }
      },
      {
        root,
        rootMargin: "700px 0px 700px 0px",
        threshold: 0.01,
      },
    );

    for (const [pageNum, el] of pageGroupRefs.current.entries()) {
      el.setAttribute("data-layout-observe-page", String(pageNum));
      observer.observe(el);
    }

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [
    activeLayoutKey,
    currentPage,
    effectiveViewMode,
    pageGroups,
    requestLayoutPage,
    visible,
  ]);

  const scrollToTranslationAnchor = useCallback(
    (pageNumber: number, pageRatio: number, blockId?: string | null) => {
      const scroller = scrollRef.current;
      if (!scroller || !scroller.clientHeight) return false;

      const viewport = scroller.getBoundingClientRect();
      const focalOffset = Math.min(scroller.clientHeight * 0.25, 140);

      if (effectiveViewMode === "text" && blockId) {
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
      lastAnchorRef.current = {
        pageNumber,
        pageRatio: ratio,
        blockId: blockId ?? null,
      };
      return true;
    },
    [effectiveViewMode],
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

  // Preserve reading position when toggling between PDF layout and Text view.
  useEffect(() => {
    const prevMode = previousViewModeRef.current;
    previousViewModeRef.current = effectiveViewMode;
    if (prevMode === null || prevMode === effectiveViewMode) return;
    if (!visible || !pageGroups.length) return;
    const frame = requestAnimationFrame(() => {
      const anchor = lastAnchorRef.current;
      scrollToTranslationAnchor(
        anchor.pageNumber,
        anchor.pageRatio,
        effectiveViewMode === "text" ? anchor.blockId : null,
      );
    });
    return () => cancelAnimationFrame(frame);
  }, [effectiveViewMode, visible, pageGroups, scrollToTranslationAnchor]);

  // Preserve reading position across zoom changes in PDF layout mode.
  useEffect(() => {
    if (previousZoomRef.current === zoom) return;
    previousZoomRef.current = zoom;
    if (!visible || effectiveViewMode !== "layout" || !pageGroups.length) return;
    const frame = requestAnimationFrame(() => {
      const anchor = lastAnchorRef.current;
      scrollToTranslationAnchor(anchor.pageNumber, anchor.pageRatio, null);
    });
    return () => cancelAnimationFrame(frame);
  }, [zoom, effectiveViewMode, visible, pageGroups, scrollToTranslationAnchor]);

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
        if (effectiveViewMode === "text") {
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
  }, [effectiveViewMode, pageGroups, syncScroll, onReadingAnchorChange]);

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
  const compactCompletedHeader = Boolean(isRealFinished && data?.blocks.length);
  const hasRealSavedTranslation = compactCompletedHeader;
  const hasExtractedTextInScope =
    scope === "full_document"
      ? pages.some((p) => p.blocks.length > 0)
      : scope === "page"
        ? (pages.find((p) => p.page_number === currentPage)?.blocks.length ??
            0) > 0
        : selectedBlocks.length > 0;
  const hasTranslatedBlocksInScope =
    scope === "full_document"
      ? (data?.blocks.length ?? 0) > 0
      : scope === "page"
        ? (data?.blocks.some((b) => b.page_number === currentPage) ?? false)
        : selectedBlocks.length > 0 &&
          selectedBlocks.every((id) =>
            data?.blocks.some((b) => b.block_id === id),
          );
  const isAlreadyTranslatedReady = Boolean(
    estimate &&
      estimate.estimated_tokens === 0 &&
      hasRealSavedTranslation &&
      hasTranslatedBlocksInScope &&
      estimate.text_available !== true,
  );
  const isNoTextToTranslate = Boolean(
    estimate &&
      estimate.estimated_tokens === 0 &&
      !isAlreadyTranslatedReady &&
      (estimate.text_available === false || !hasExtractedTextInScope),
  );
  const isEstimateMock = Boolean(
    estimate &&
      !isAlreadyTranslatedReady &&
      !isNoTextToTranslate &&
      (!estimate.external_processing ||
        /mock|sim/i.test(estimate.provider_mode)),
  );
  const dialogFallbackNotice = estimate?.fallback_reason
    ? estimate.fallback_reason === "GLOSSARY_UNAVAILABLE"
      ? locale === "vi"
        ? `Chưa có bộ thuật ngữ riêng cho “${formatContextLabel(estimate.requested_context ?? resolvedContext, locale)}”, hệ thống sẽ dùng ngữ cảnh ${formatContextLabel(estimate.effective_context, locale)}.`
        : `No dedicated glossary for “${formatContextLabel(estimate.requested_context ?? resolvedContext, locale)}”; using ${formatContextLabel(estimate.effective_context, locale)} context.`
      : locale === "vi"
        ? `Ngữ cảnh sẽ áp dụng theo nhóm ${formatContextLabel(estimate.effective_context, locale)}.`
        : `Context will use ${formatContextLabel(estimate.effective_context, locale)}.`
    : null;
  const activeModelLabel = selectedModel ?? models?.[0]?.name ?? "Lexora AI";
  const showFullJobCard = Boolean(
    job && (isSimulated || !isRealFinished || job.error_message),
  );
  const hasLayoutPageErrors = useMemo(
    () =>
      effectiveViewMode === "layout" &&
      Object.values(currentLayoutPages).some((s) => s.status === "error"),
    [currentLayoutPages, effectiveViewMode],
  );

  const handleSetViewMode = useCallback(
    (mode: "layout" | "text") => {
      if (!jobId) return;
      setViewModeOverride({ jobId, mode });
    },
    [jobId],
  );

  const openSavedTranslation = () => {
    setConfirmOpen(false);
    if (canUseLayout) {
      handleSetViewMode("layout");
    }
  };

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

  const handleOpenEditCurrentPage = () => {
    const blocks = data?.blocks ?? [];
    if (!blocks.length) return;
    if (
      activeHighlight?.block_id &&
      blocks.some((b) => b.block_id === activeHighlight.block_id)
    ) {
      setEditDialogBlockId(activeHighlight.block_id);
      return;
    }
    const pageBlock =
      blocks.find((b) => b.page_number === currentPage) ?? blocks[0];
    setEditDialogBlockId(pageBlock.block_id);
  };

  const handleTranslationTextMouseUp = () => {
    if (effectiveViewMode !== "text") return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) {
      setSelectionMenu(null);
      return;
    }
    const selectedText = sel.toString().trim();
    if (!selectedText || selectedText.length < 2) {
      setSelectionMenu(null);
      return;
    }
    const anchorEl =
      sel.anchorNode instanceof Element
        ? sel.anchorNode
        : sel.anchorNode?.parentElement;
    const blockEl = anchorEl?.closest<HTMLElement>("[data-translation-block]");
    const blockId = blockEl?.dataset.translationBlock ?? null;
    const sentenceEl = anchorEl?.closest<HTMLElement>(
      "[data-source-sentence-id]",
    );
    const sentenceId = sentenceEl?.dataset.sourceSentenceId ?? null;
    const matchedBlock = blockId
      ? (data?.blocks.find((b) => b.block_id === blockId) ?? null)
      : null;

    let sourceTerm = "";
    let alignmentReliable = false;
    let context = "";
    if (matchedBlock) {
      context = matchedBlock.source_text.slice(0, 180);
      if (sentenceId && matchedBlock.edited_at == null) {
        const sent = matchedBlock.sentences?.find(
          (s) => s.source_sentence_id === sentenceId,
        );
        if (sent && sent.precision === "sentence" && sent.source_text.length <= 120) {
          sourceTerm = sent.source_text.trim();
          alignmentReliable = true;
        }
      } else if (
        matchedBlock.edited_at == null &&
        matchedBlock.source_text.length <= 100
      ) {
        sourceTerm = matchedBlock.source_text.trim();
        alignmentReliable = true;
      }
    }

    setSelectionMenu({
      text: selectedText,
      blockId,
      sourceTerm,
      context,
      alignmentReliable,
    });
  };

  const scopeCountSummary = useMemo(() => {
    if (scope === "selection") {
      return locale === "vi"
        ? `${selectedBlocks.length} đoạn đã chọn`
        : `${selectedBlocks.length} selected blocks`;
    }
    if (scope === "page") {
      return locale === "vi"
        ? `Trang ${currentPage} (${currentBlocks.length} đoạn)`
        : `Page ${currentPage} (${currentBlocks.length} blocks)`;
    }
    const totalBlocks = pages.reduce((acc, p) => acc + p.blocks.length, 0);
    return locale === "vi"
      ? `${totalPageCount} trang · ${totalBlocks} đoạn`
      : `${totalPageCount} pages · ${totalBlocks} blocks`;
  }, [currentBlocks.length, currentPage, locale, pages, scope, selectedBlocks.length, totalPageCount]);

  const editedBlockCount = useMemo(
    () => (data?.blocks ?? []).filter((b) => b.edited_at != null).length,
    [data?.blocks],
  );

  return (
    <section
      aria-label={t("Bản dịch đã lưu")}
      className="flex h-full min-h-0 flex-col bg-surface"
      data-testid="persistent-translation-panel"
    >
      <div
        className={`shrink-0 border-b border-border px-4 ${
          compactCompletedHeader ? "space-y-2 py-2.5" : "space-y-2.5 py-3"
        }`}
      >
        <div className="flex min-h-7 flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="inline-flex h-6 shrink-0 items-center whitespace-nowrap rounded-md bg-primary-soft px-2 font-mono text-[11px] font-bold text-primary">
              VI
            </span>
            <h2 className="whitespace-nowrap text-sm font-semibold text-ink">
              {locale === "vi" ? "Tiếng Việt" : "Vietnamese"}
            </h2>
            {isSimulated ? (
              <Badge
                tone="warning"
                className="shrink-0 whitespace-nowrap"
                style={{ whiteSpace: "nowrap", overflowWrap: "normal", flexShrink: 0 }}
              >
                {locale === "vi" ? "Mô phỏng" : "Mock"}
              </Badge>
            ) : !job ? (
              <Badge
                tone="default"
                className="shrink-0 whitespace-nowrap"
                style={{ whiteSpace: "nowrap", overflowWrap: "normal", flexShrink: 0 }}
              >
                {t("Chưa dịch")}
              </Badge>
            ) : job.status === "partial" ? (
              <Badge
                tone="warning"
                className="shrink-0 whitespace-nowrap"
                style={{ whiteSpace: "nowrap", overflowWrap: "normal", flexShrink: 0 }}
              >
                {locale === "vi" ? "Một phần" : "Partial"}
              </Badge>
            ) : !compactCompletedHeader ? (
              <Badge
                tone="default"
                className="shrink-0 whitespace-nowrap"
                style={{ whiteSpace: "nowrap", overflowWrap: "normal", flexShrink: 0 }}
              >
                {t("Provider thật")}
              </Badge>
            ) : null}
          </div>

          {panelControls}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
            {canUseLayout ? (
              <div
                role="group"
                aria-label={
                  locale === "vi"
                    ? "Chế độ xem bản dịch"
                    : "Translation view mode"
                }
                data-testid="translation-view-mode-switch"
                className="inline-flex h-7 items-center rounded-lg border border-border bg-canvas p-0.5 text-[11px] font-medium"
              >
                <button
                  type="button"
                  data-testid="translation-mode-layout"
                  aria-pressed={effectiveViewMode === "layout"}
                  onClick={() => handleSetViewMode("layout")}
                  className={`inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 transition-colors ${
                    effectiveViewMode === "layout"
                      ? "bg-surface font-semibold text-primary shadow-2xs"
                      : "text-ink-secondary hover:text-ink"
                  }`}
                >
                  <FileImage className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>{locale === "vi" ? "Bố cục PDF" : "PDF layout"}</span>
                </button>
                <button
                  type="button"
                  data-testid="translation-mode-text"
                  aria-pressed={effectiveViewMode === "text"}
                  onClick={() => handleSetViewMode("text")}
                  className={`inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 transition-colors ${
                    effectiveViewMode === "text"
                      ? "bg-surface font-semibold text-primary shadow-2xs"
                      : "text-ink-secondary hover:text-ink"
                  }`}
                >
                  <FileText className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>{locale === "vi" ? "Văn bản" : "Text"}</span>
                </button>
              </div>
            ) : null}

            {compactCompletedHeader ? (
              <>
                <button
                  type="button"
                  onClick={handleOpenEditCurrentPage}
                  aria-label={
                    locale === "vi"
                      ? "Hiệu đính bản dịch"
                      : "Edit translation"
                  }
                  title={
                    locale === "vi"
                      ? "Hiệu đính bản dịch"
                      : "Edit translation"
                  }
                  data-testid="reader-open-edit-btn"
                  className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg border border-border bg-surface px-2 text-xs font-medium text-ink-secondary transition-colors hover:border-primary/40 hover:bg-primary-soft/50 hover:text-primary"
                >
                  <Pencil className="h-3 w-3" aria-hidden="true" />
                  <span className="hidden sm:inline">
                    {locale === "vi" ? "Hiệu đính" : "Edit"}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={busy || (!!job && !TERMINAL.includes(job.status))}
                  onClick={openConfirmDialog}
                  aria-label={t("Tùy chọn dịch")}
                  title={t("Tùy chọn dịch")}
                  data-testid="reader-open-translate-btn"
                  className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-border bg-surface px-2 text-xs font-medium text-ink-secondary transition-colors hover:border-border-strong hover:bg-canvas hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">
                    {locale === "vi" ? "Tùy chọn" : "Options"}
                  </span>
                </button>
              </>
            ) : (
              <>
                <select
                  aria-label={t("Ngữ cảnh dịch")}
                  data-testid="reader-translation-context"
                  value={contextPreset}
                  onChange={(e) => {
                    setContextPreset(
                      e.target.value as TranslationContextPreset,
                    );
                    invalidateEstimate();
                  }}
                  className="h-7 max-w-[140px] rounded-lg border border-border bg-canvas px-2 text-xs font-medium text-ink-secondary outline-none transition-colors focus:border-primary"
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
                  className="h-7 max-w-[130px] rounded-lg border border-border bg-canvas px-2 text-xs font-medium text-ink-secondary outline-none transition-colors focus:border-primary"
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
                    className="h-7 max-w-[120px] rounded-lg border border-border bg-canvas px-2 text-xs font-medium text-ink outline-none transition-colors focus:border-primary"
                  >
                    {models.map((m) => (
                      <option
                        key={m.name}
                        value={m.name}
                        disabled={!m.enabled}
                      >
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
                  className="!min-h-7 !rounded-lg !px-2.5 !text-xs"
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
              </>
            )}
          </div>

        {!compactCompletedHeader && contextPreset === "custom" ? (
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

        {!compactCompletedHeader && scope === "selection" ? (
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

        {showFullJobCard && job ? (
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
        ) : jobFallbackNotice ? (
          <p
            data-testid="reader-job-fallback-notice"
            className="rounded-lg border border-warning/30 bg-warning-bg px-2.5 py-1.5 text-[11px] leading-relaxed text-warning"
          >
            {jobFallbackNotice}
          </p>
        ) : null}

        {qaSelectionActive && effectiveViewMode === "layout" ? (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-primary/25 bg-primary-soft/40 px-2.5 py-1.5 text-[11px] text-ink">
            <span>
              {locale === "vi"
                ? "Chuyển sang Văn bản để chọn từng câu/đoạn cho Hỏi đáp."
                : "Switch to Text view to pick sentences/blocks for Q&A."}
            </span>
            <button
              type="button"
              onClick={() => handleSetViewMode("text")}
              className="shrink-0 font-semibold text-primary hover:underline"
            >
              {locale === "vi" ? "Mở Văn bản" : "Open Text"}
            </button>
          </div>
        ) : null}

        {hasLayoutPageErrors ? (
          <div
            role="status"
            className="flex items-center justify-between gap-2 rounded-lg border border-warning/30 bg-warning-bg px-2.5 py-1.5 text-[11px] text-warning"
          >
            <span>
              {locale === "vi"
                ? "Một số trang không hiển thị được bố cục PDF."
                : "Some pages could not render in PDF layout."}
            </span>
            <button
              type="button"
              onClick={() => handleSetViewMode("text")}
              className="shrink-0 font-semibold underline"
            >
              {locale === "vi" ? "Xem Văn bản" : "View Text"}
            </button>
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
        onMouseUp={handleTranslationTextMouseUp}
        data-testid="translation-scroll-container"
        data-view-mode={effectiveViewMode}
        className={
          effectiveViewMode === "layout" && pageGroups.length > 0 && !loading
            ? "min-h-0 flex-1 overflow-auto bg-canvas-subtle/80 p-4 sm:p-6"
            : "min-h-0 flex-1 overflow-y-auto px-5 py-4 lg:px-7"
        }
      >
        {selectionMenu && effectiveViewMode === "text" ? (
          <div
            role="toolbar"
            aria-label={
              locale === "vi"
                ? "Thao tác với đoạn đã bôi đen"
                : "Actions for selected text"
            }
            data-testid="reader-selection-menu"
            className="sticky top-1 z-20 mb-3 flex flex-wrap items-center justify-between gap-1.5 rounded-xl border border-primary/35 bg-surface px-2.5 py-1.5 text-[11px] shadow-md"
          >
            <span className="min-w-0 max-w-[180px] truncate text-ink-muted">
              “{selectionMenu.text}”
            </span>
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                data-testid="reader-selection-copy-btn"
                onClick={async () => {
                  try {
                    await navigator.clipboard?.writeText(selectionMenu.text);
                    setCopiedSelection(true);
                    setTimeout(() => setCopiedSelection(false), 1400);
                  } catch {
                    // ignore
                  }
                }}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-border bg-canvas px-2 font-medium text-ink hover:border-primary/40 hover:text-primary"
              >
                {copiedSelection ? (
                  <Check className="h-3 w-3 text-primary" aria-hidden="true" />
                ) : (
                  <Copy className="h-3 w-3" aria-hidden="true" />
                )}
                <span>{locale === "vi" ? "Sao chép" : "Copy"}</span>
              </button>
              {onAskAiWithSelection ? (
                <button
                  type="button"
                  data-testid="reader-selection-ask-ai-btn"
                  onClick={() => {
                    onAskAiWithSelection(selectionMenu.text);
                    setSelectionMenu(null);
                    window.getSelection()?.removeAllRanges();
                  }}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-primary/35 bg-primary-soft px-2 font-semibold text-primary hover:bg-primary hover:text-on-primary"
                >
                  <Sparkles className="h-3 w-3" aria-hidden="true" />
                  <span>{locale === "vi" ? "Hỏi AI" : "Ask AI"}</span>
                </button>
              ) : null}
              {onAddToGlossary ? (
                <button
                  type="button"
                  data-testid="reader-selection-glossary-btn"
                  onClick={() => {
                    onAddToGlossary({
                      sourceTerm: selectionMenu.alignmentReliable
                        ? selectionMenu.sourceTerm
                        : "",
                      targetTerm: selectionMenu.text,
                      context: selectionMenu.context,
                      alignmentReliable: selectionMenu.alignmentReliable,
                    });
                    setSelectionMenu(null);
                  }}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-border bg-canvas px-2 font-medium text-ink hover:border-primary/40 hover:text-primary"
                >
                  <BookMarked className="h-3 w-3" aria-hidden="true" />
                  <span>
                    {locale === "vi" ? "Thêm vào từ điển" : "Add to glossary"}
                  </span>
                </button>
              ) : null}
              {selectionMenu.blockId ? (
                <button
                  type="button"
                  data-testid="reader-selection-edit-btn"
                  onClick={() => {
                    setEditDialogBlockId(selectionMenu.blockId);
                    setSelectionMenu(null);
                  }}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-border bg-canvas px-2 font-medium text-ink hover:border-primary/40 hover:text-primary"
                >
                  <Pencil className="h-3 w-3" aria-hidden="true" />
                  <span>{locale === "vi" ? "Hiệu đính" : "Edit"}</span>
                </button>
              ) : null}
              <button
                type="button"
                aria-label={locale === "vi" ? "Đóng menu chọn chữ" : "Dismiss selection menu"}
                onClick={() => setSelectionMenu(null)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-ink-muted hover:bg-canvas hover:text-ink"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        ) : null}
        {loading ? (
          <LoadingState />
        ) : !pageGroups.length ? (
          <div className="space-y-3">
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

            {qaSelectionActive && onToggleQaSelection && currentBlocks.length > 0 ? (
              <div
                data-translation-page={currentPage}
                data-testid="untranslated-qa-selection-list"
                className="space-y-2 rounded-xl border border-primary/30 bg-canvas/50 p-3.5"
              >
                <p className="text-xs font-semibold text-primary">
                  {locale === "vi"
                    ? `Chọn đoạn từ văn bản gốc · Trang ${currentPage}`
                    : `Select passages from source text · Page ${currentPage}`}
                </p>
                <div className="space-y-2">
                  {currentBlocks.map((b) => {
                    const entry: QaSelectionEntry = {
                      block_id: b.id,
                      source_sentence_id: null,
                      page_number: currentPage,
                      preview: b.text.slice(0, 72),
                      kind: "block",
                    };
                    const picked = Boolean(
                      qaSelectedKeys?.has(qaSelectionKey(entry)),
                    );
                    return (
                      <div
                        key={b.id}
                        data-translation-block={b.id}
                        className="space-y-1.5 rounded-lg border border-border bg-surface p-2.5"
                      >
                        <p className="whitespace-pre-wrap text-xs leading-relaxed text-ink">
                          {b.text}
                        </p>
                        <div className="flex justify-end">
                          <button
                            type="button"
                            aria-pressed={picked}
                            data-testid="translation-qa-select-btn"
                            data-block-id={b.id}
                            data-page-number={currentPage}
                            onClick={() => onToggleQaSelection(entry)}
                            className={`rounded-md border px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                              picked
                                ? "border-primary bg-primary-soft text-primary"
                                : "border-border bg-surface text-ink-muted hover:border-primary/40 hover:text-primary"
                            }`}
                          >
                            {picked
                              ? locale === "vi"
                                ? "Đã chọn hỏi đáp ✓"
                                : "Selected for Q&A ✓"
                              : locale === "vi"
                                ? "+ Chọn cho Hỏi đáp"
                                : "+ Select for Q&A"}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        ) : effectiveViewMode === "layout" ? (
          <div className="mx-auto flex flex-col items-center gap-6">
            {pageGroups.map((group) => {
              const pageMeta = pageMetaMap.get(group.pageNumber);
              return (
                <TranslationLayoutPage
                  key={`layout-page-${group.pageNumber}`}
                  pageNumber={group.pageNumber}
                  totalPageCount={totalPageCount}
                  blocks={group.blocks}
                  pageWidth={pageMeta?.width}
                  pageHeight={pageMeta?.height}
                  zoom={zoom}
                  versionId={versionId}
                  locale={locale}
                  imageState={
                    currentLayoutPages[group.pageNumber] ?? IDLE_PAGE_IMAGE
                  }
                  activeHighlight={activeHighlight}
                  onSelectSentence={handleSentenceClick}
                  onSelectBlock={handleBlockClick}
                  onSwitchToText={() => handleSetViewMode("text")}
                  onRetryPage={(p) => requestLayoutPage(p, true)}
                  onDecodeError={handleLayoutDecodeError}
                  setPageRef={(el) => {
                    if (el) pageGroupRefs.current.set(group.pageNumber, el);
                    else pageGroupRefs.current.delete(group.pageNumber);
                  }}
                />
              );
            })}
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
                                  <span className="block select-text whitespace-pre-wrap text-[15px] font-normal leading-7 text-ink">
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
                                {qaSelectionActive && onToggleQaSelection ? (
                                  <div className="flex justify-end px-2">
                                    {(() => {
                                      const entry: QaSelectionEntry = {
                                        block_id: sentence.block_id,
                                        source_sentence_id:
                                          sentence.source_sentence_id,
                                        page_number: sentence.page_number,
                                        preview: (
                                          sentence.source_text ||
                                          sentence.target_text
                                        ).slice(0, 72),
                                        kind: "sentence",
                                      };
                                      const picked = Boolean(
                                        qaSelectedKeys?.has(
                                          qaSelectionKey(entry),
                                        ),
                                      );
                                      return (
                                        <button
                                          type="button"
                                          aria-pressed={picked}
                                          data-testid="translation-qa-select-btn"
                                          data-block-id={sentence.block_id}
                                          data-source-sentence-id={
                                            sentence.source_sentence_id
                                          }
                                          data-page-number={sentence.page_number}
                                          onClick={() =>
                                            onToggleQaSelection(entry)
                                          }
                                          className={`rounded-md border px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                                            picked
                                              ? "border-primary bg-primary-soft text-primary"
                                              : "border-border bg-surface text-ink-muted hover:border-primary/40 hover:text-primary"
                                          }`}
                                        >
                                          {picked
                                            ? locale === "vi"
                                              ? "Đã chọn hỏi đáp ✓"
                                              : "Selected for Q&A ✓"
                                            : locale === "vi"
                                              ? "+ Chọn cho Hỏi đáp"
                                              : "+ Select for Q&A"}
                                        </button>
                                      );
                                    })()}
                                  </div>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="space-y-1">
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
                          <span className="block select-text whitespace-pre-wrap text-[15px] font-normal leading-7 text-ink">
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
                        {qaSelectionActive && onToggleQaSelection ? (
                          <div className="flex justify-end px-2">
                            {(() => {
                              const entry: QaSelectionEntry = {
                                block_id: block.block_id,
                                source_sentence_id: null,
                                page_number: block.page_number,
                                preview: (
                                  block.source_text || block.target_text
                                ).slice(0, 72),
                                kind: "block",
                              };
                              const picked = Boolean(
                                qaSelectedKeys?.has(qaSelectionKey(entry)),
                              );
                              return (
                                <button
                                  type="button"
                                  aria-pressed={picked}
                                  data-testid="translation-qa-select-btn"
                                  data-block-id={block.block_id}
                                  data-page-number={block.page_number}
                                  onClick={() => onToggleQaSelection(entry)}
                                  className={`rounded-md border px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                                    picked
                                      ? "border-primary bg-primary-soft text-primary"
                                      : "border-border bg-surface text-ink-muted hover:border-primary/40 hover:text-primary"
                                  }`}
                                >
                                  {picked
                                    ? locale === "vi"
                                      ? "Đã chọn hỏi đáp ✓"
                                      : "Selected for Q&A ✓"
                                    : locale === "vi"
                                      ? "+ Chọn cho Hỏi đáp"
                                      : "+ Select for Q&A"}
                                </button>
                              );
                            })()}
                          </div>
                        ) : null}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        )}

        {data?.needs_ocr_pages.length ? (
          <p
            className={`mt-4 rounded-xl border border-warning/30 bg-warning-bg p-3 text-xs text-warning ${
              effectiveViewMode === "layout" ? "mx-auto max-w-[743px]" : ""
            }`}
          >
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
        title={locale === "vi" ? "Dịch tài liệu" : "Translate document"}
        closeLabel={locale === "vi" ? "Đóng" : "Close"}
        className="!w-[min(460px,calc(100vw-24px))] !rounded-2xl !p-5 sm:!p-6"
        subtitle={
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>
              {locale === "vi"
                ? "Tiếng Anh → Tiếng Việt"
                : "English → Vietnamese"}
            </span>
            <span aria-hidden="true" className="text-border-strong">
              ·
            </span>
            {models && models.length > 1 && onSelectModel ? (
              <select
                aria-label={
                  locale === "vi"
                    ? "Chọn mô hình dịch"
                    : "Select translation model"
                }
                value={activeModelLabel}
                disabled={busy}
                onChange={(e) => {
                  onSelectModel(e.target.value);
                  invalidateEstimate();
                }}
                className="h-6 rounded-md border border-border bg-surface-muted px-1.5 text-xs font-medium text-ink outline-none focus:border-primary"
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
            ) : (
              <span className="font-medium text-ink-secondary">
                {activeModelLabel}
              </span>
            )}
            {isEstimateMock ? (
              <Badge tone="warning">
                {locale === "vi" ? "Mô phỏng" : "Mock"}
              </Badge>
            ) : null}
          </div>
        }
        onClose={() => {
          if (!busy) setConfirmOpen(false);
        }}
      >
        <div className="space-y-4 text-sm">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1.5 text-xs">
              <span className="block font-medium text-ink-secondary">
                {locale === "vi" ? "Ngữ cảnh" : "Domain"}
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
                className="h-9 w-full rounded-lg border border-border bg-surface-muted/60 px-2.5 text-xs font-medium text-ink transition-colors focus:border-primary focus:bg-surface focus:outline-none"
              >
                {TRANSLATION_CONTEXT_PRESETS.map((preset) => (
                  <option key={preset.value} value={preset.value}>
                    {locale === "vi" ? preset.vi : preset.en}
                  </option>
                ))}
                <option value="custom">{t("Ngành khác…")}</option>
              </select>
            </label>

            <label className="space-y-1.5 text-xs">
              <span className="block font-medium text-ink-secondary">
                {locale === "vi" ? "Phạm vi" : "Scope"}
              </span>
              <select
                aria-label={t("Phạm vi dịch")}
                data-testid="confirm-translation-scope"
                value={scope}
                disabled={busy}
                onChange={(e) => {
                  setScope(
                    e.target.value as "full_document" | "page" | "selection",
                  );
                  invalidateEstimate();
                }}
                className="h-9 w-full rounded-lg border border-border bg-surface-muted/60 px-2.5 text-xs font-medium text-ink transition-colors focus:border-primary focus:bg-surface focus:outline-none"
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
              <div className="flex items-center gap-2">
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
                  className="h-9 flex-1 rounded-lg border border-border bg-surface px-3 text-xs text-ink placeholder:text-ink-muted focus:border-primary focus:outline-none"
                />
                <span className="shrink-0 font-mono text-[10.5px] text-ink-muted">
                  {customContext.length}/{MAX_CUSTOM_CONTEXT_LENGTH}
                </span>
              </div>
              {!customValidation.valid ? (
                <p role="alert" className="text-[11px] text-danger">
                  {customValidation.error}
                </p>
              ) : null}
            </div>
          ) : null}

          {scope === "selection" ? (
            <div className="rounded-xl border border-border bg-surface-muted/60 p-3 text-xs">
              <p className="font-medium text-ink">
                {locale === "vi"
                  ? `Chọn đoạn cần dịch (Trang ${currentPage})`
                  : `Select blocks to translate (Page ${currentPage})`}
              </p>
              <div className="mt-2 max-h-32 space-y-1.5 overflow-y-auto pr-1">
                {currentBlocks.map((b) => (
                  <label
                    key={b.id}
                    className="flex cursor-pointer items-start gap-2 rounded-md px-1 py-0.5 hover:bg-canvas/70"
                  >
                    <input
                      type="checkbox"
                      disabled={busy}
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

          {reconfirmNotice ? (
            <p
              role="alert"
              className="rounded-xl border border-warning/35 bg-warning-bg px-3.5 py-2.5 text-xs leading-relaxed text-warning"
            >
              {reconfirmNotice}
            </p>
          ) : null}

          {/* Scope, Model, Glossary & Manual-Edit Preservation Summary */}
          <div
            data-testid="confirm-translation-summary"
            className="space-y-2 rounded-xl border border-border bg-canvas/60 px-3.5 py-2.5 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <span className="text-ink-muted">
                {locale === "vi" ? "Phạm vi áp dụng" : "Target scope"}
              </span>
              <span className="font-medium text-ink">{scopeCountSummary}</span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <span className="text-ink-muted">
                {locale === "vi" ? "Từ điển / ngữ cảnh" : "Glossary / context"}
              </span>
              <span className="font-medium text-ink">
                {formatContextLabel(
                  estimate?.effective_context ?? resolvedContext,
                  locale,
                )}
                {estimate?.glossary_version
                  ? ` · ${estimate.glossary_version}`
                  : ""}
              </span>
            </div>
            <div className="border-t border-border/70 pt-2">
              <label className="flex items-start gap-2 text-[11.5px] text-ink-muted">
                <input
                  type="checkbox"
                  data-testid="confirm-overwrite-manual-edits"
                  checked={false}
                  disabled
                  readOnly
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded accent-primary disabled:opacity-50"
                />
                <span className="leading-snug">
                  <strong className="font-medium text-ink-secondary">
                    {locale === "vi"
                      ? "Ghi đè các đoạn đã hiệu đính"
                      : "Overwrite manually edited blocks"}
                  </strong>{" "}
                  {locale === "vi"
                    ? `(Mặc định tắt — giữ nguyên ${editedBlockCount > 0 ? `${editedBlockCount} đoạn đã sửa tay` : "các đoạn sửa tay"}. Nếu bật sau này, bản dịch mới sẽ thay thế nội dung sửa tay trong phạm vi chọn. Tạm khóa chờ backend hỗ trợ tham số overwrite_manual_edits.)`
                    : `(Off by default — preserves ${editedBlockCount > 0 ? `${editedBlockCount} manual edits` : "manual edits"}. When enabled, new machine translations would replace manual edits in scope. Disabled until backend supports overwrite_manual_edits.)`}
                </span>
              </label>
            </div>
          </div>

          {!contextValid ? (
            <p role="alert" className="text-xs text-danger">
              {customValidation.error}
            </p>
          ) : scope === "selection" && !selectedBlocks.length ? (
            <p role="alert" className="text-xs text-ink-secondary">
              {locale === "vi"
                ? "Hãy chọn ít nhất một đoạn chữ ở trên để tính dự toán."
                : "Select at least one text block above to calculate an estimate."}
            </p>
          ) : estimating ? (
            <div
              role="status"
              className="flex items-center gap-2 rounded-xl border border-border bg-surface-muted/60 px-3.5 py-3 text-xs text-ink-secondary"
            >
              <Loader2
                className="h-4 w-4 shrink-0 animate-spin text-primary"
                aria-hidden="true"
              />
              <span>{t("Đang dự toán theo nội dung…")}</span>
            </div>
          ) : estimate ? (
            isAlreadyTranslatedReady ? (
              <div
                role="status"
                data-testid="confirm-translation-ready"
                className="flex items-start gap-2.5 rounded-xl border border-primary/25 bg-primary-soft/45 px-3.5 py-3 text-xs"
              >
                <CheckCircle2
                  className="mt-0.5 h-4 w-4 shrink-0 text-primary"
                  aria-hidden="true"
                />
                <div className="space-y-0.5">
                  <p className="font-semibold text-ink">
                    {locale === "vi"
                      ? "Bản dịch đã sẵn sàng"
                      : "Translation is ready"}
                  </p>
                  <p className="leading-relaxed text-ink-secondary">
                    {locale === "vi"
                      ? "Bản dịch tiếng Việt đã được lưu sẵn. Bạn có thể mở xem ngay mà không phát sinh thêm chi phí."
                      : "A saved Vietnamese translation is already available. Open it immediately with no extra charge."}
                  </p>
                </div>
              </div>
            ) : isNoTextToTranslate ? (
              <div
                role="status"
                data-testid="confirm-translation-no-text"
                className="flex items-start gap-2.5 rounded-xl border border-border bg-surface-muted/70 px-3.5 py-3 text-xs"
              >
                <Info
                  className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted"
                  aria-hidden="true"
                />
                <div className="space-y-0.5">
                  <p className="font-semibold text-ink">
                    {locale === "vi"
                      ? "Không có nội dung chữ để dịch"
                      : "No extractable text to translate"}
                  </p>
                  <p className="leading-relaxed text-ink-secondary">
                    {locale === "vi"
                      ? "Phạm vi đã chọn chưa có văn bản trích xuất (có thể là trang ảnh hoặc trang trống). Hãy chạy nhận diện văn bản hoặc chọn trang khác."
                      : "The selected scope has no extracted text (it may be an image or blank page). Run OCR/Vision or choose another page."}
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {dialogFallbackNotice ? (
                  <p
                    role="status"
                    data-testid="confirm-context-fallback"
                    className="rounded-xl border border-warning/30 bg-warning-bg px-3 py-2 text-xs leading-relaxed text-warning"
                  >
                    {dialogFallbackNotice}
                  </p>
                ) : null}

                <div className="space-y-1.5 rounded-xl border border-border bg-surface-muted/65 px-3.5 py-3 text-xs">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-ink-secondary">
                      {isEstimateMock
                        ? locale === "vi"
                          ? "Dự toán (mô phỏng)"
                          : "Estimate (mock)"
                        : locale === "vi"
                          ? "Dự toán chi phí"
                          : "Estimated cost"}
                    </span>
                    <strong className="font-mono text-sm font-semibold tabular-nums text-ink">
                      {estimate.estimated_tokens.toLocaleString(
                        locale === "vi" ? "vi-VN" : "en-US",
                      )}{" "}
                      token
                    </strong>
                  </div>
                  <p className="text-[11.5px] leading-relaxed text-ink-muted">
                    {isEstimateMock
                      ? locale === "vi"
                        ? "Chế độ mô phỏng cục bộ — không gọi API trả phí và kết quả không phải bản dịch thật."
                        : "Local mock mode — makes no paid API calls and output is not a real translation."
                      : locale === "vi"
                        ? "Nội dung trong phạm vi đã chọn sẽ gửi tới dịch vụ dịch bên ngoài. Bản gốc PDF luôn được giữ nguyên."
                        : "Selected content will be sent to an external translation service. Your original PDF is always preserved."}
                  </p>
                </div>

                {estimate.available ? (
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-lg px-0.5 py-0.5 text-xs text-ink-secondary">
                    <input
                      type="checkbox"
                      data-testid="confirm-translation-checkbox"
                      className="mt-0.5 h-4 w-4 shrink-0 rounded accent-primary"
                      checked={confirmed}
                      onChange={(e) => setConfirmed(e.target.checked)}
                    />
                    <span className="leading-relaxed">
                      {isEstimateMock
                        ? locale === "vi"
                          ? "Tôi hiểu đây là chế độ mô phỏng và đồng ý tiếp tục."
                          : "I understand this is mock mode and agree to continue."
                        : locale === "vi"
                          ? "Tôi đồng ý phạm vi và mức dự toán trên để bắt đầu dịch."
                          : "I agree to the scope and estimated cost above to start translating."}
                    </span>
                  </label>
                ) : (
                  <p
                    role="alert"
                    className="rounded-xl border border-danger/25 bg-danger-bg px-3 py-2 text-xs text-danger"
                  >
                    {estimate.unavailable_reason ??
                      t(
                        "Provider chưa sẵn sàng. Kiểm tra credential và ngân sách ở máy chủ.",
                      )}
                  </p>
                )}
              </div>
            )
          ) : null}

          {dialogError ? (
            <p
              role="alert"
              className="rounded-xl border border-danger/25 bg-danger-bg px-3 py-2 text-xs text-danger"
            >
              {dialogError}
            </p>
          ) : null}

          <div className="flex items-center justify-end gap-2 border-t border-border/80 pt-3.5">
            {isAlreadyTranslatedReady ? (
              <>
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setConfirmOpen(false)}
                  className="!min-h-9 !rounded-lg !px-3.5 !text-xs"
                >
                  {locale === "vi" ? "Đóng" : "Close"}
                </Button>
                <Button
                  data-testid="confirm-open-saved-translation"
                  onClick={openSavedTranslation}
                  className="!min-h-9 !rounded-lg !px-4 !text-xs"
                >
                  {locale === "vi" ? "Mở bản dịch" : "Open translation"}
                </Button>
              </>
            ) : isNoTextToTranslate ? (
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => setConfirmOpen(false)}
                className="!min-h-9 !rounded-lg !px-4 !text-xs"
              >
                {locale === "vi" ? "Đóng" : "Close"}
              </Button>
            ) : (
              <>
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setConfirmOpen(false)}
                  className="!min-h-9 !rounded-lg !px-3.5 !text-xs"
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
                  className="!min-h-9 !rounded-lg !px-4 !text-xs"
                >
                  {t("Bắt đầu dịch")}
                </Button>
              </>
            )}
          </div>
        </div>
      </Dialog>

      {editDialogBlockId && data?.blocks.length ? (
        <TranslationEditDialog
          key={editDialogBlockId}
          open={Boolean(editDialogBlockId)}
          blocks={data.blocks}
          initialBlockId={editDialogBlockId}
          locale={locale}
          versionId={versionId}
          jobId={jobId}
          csrfToken={csrfToken}
          backendPersistenceReady={proofreadingEnabled}
          onBlockUpdated={handleBlockProofreadUpdated}
          onClose={() => setEditDialogBlockId(null)}
        />
      ) : null}
    </section>
  );
}
