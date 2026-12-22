"use client";
import { useSmartRefresh } from "@/lib/useSmartRefresh";
import { workspaceText } from "@/lib/workspace-copy";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Eye,
  LogOut,
  Maximize2,
  Minimize2,
  ShieldAlert,
  X,
} from "lucide-react";
import {
  Badge,
  Button,
  LoadingState,
  Sheet,
  Toast,
} from "@/components/ui";
import {
  ApiError,
  AuthMeResponse,
  CitationItem,
  DocumentDetailResponse,
  DocumentItem,
  DocumentVersionItem,
  ExtractedPageItem,
  NotebookItem,
  ProcessingProgressItem,
  QaResolvedCitationHit,
  QaScope,
  RetrievalHit,
  UserQuotaResponse,
  UserWorkspaceResponse,
  VisionInventoryResponse,
  apiFetch,
  createQaAnswer,
  fetchCitation,
  fetchDocumentDetail,
  fetchDocumentTranslation,
  fetchDocumentVision,
  fetchNotebooks,
  fetchQaAnswer,
  fetchUserQuota,
  fetchVersionCitations,
  fetchVersionPages,
  fetchVersionProgress,
  resolveQaCitation,
} from "@/lib/api";
import { useChatStore } from "@/components/chat/ChatProvider";
import { ChatSurface } from "@/components/chat/ChatSurface";
import {
  clearPendingRetrievalTarget,
  consumePendingRetrievalTarget,
  setPendingRetrievalTarget,
} from "@/lib/retrieval-handoff";
import {
  PdfHighlightTarget,
  ReadingAnchor,
  highlightFromQaCitation,
  highlightFromRetrievalHit,
} from "@/lib/translation-context";
import {
  QA_DEFAULT_CONTEXT,
  QA_DEFAULT_MODEL,
  QA_MAX_PROMPT_LENGTH,
  QA_MAX_SELECTION_ITEMS,
  QaErrorState,
  QaPendingRetry,
  QaReadingReturnAnchor,
  QaSelectionEntry,
  QaTurn,
  QaVerifiedCitationState,
  buildQaRequestFingerprint,
  classifyQaApiError,
  generateQaIdempotencyKey,
  qaSelectionKey,
} from "@/lib/qa";
import { useLocale } from "@/lib/i18n";
import {
  DEFAULT_READER_PANELS,
  DEFAULT_READER_RATIOS,
  arePanelsEqual,
  clampSplit2,
  clampSplit3,
  countOpenPanels,
  layoutIdFromPanels,
  loadPersistedReaderLayout,
  normalizePanels,
  panelsFromLayoutId,
  savePersistedReaderLayout,
  togglePanelSafe,
  type ReaderLayoutPresetId,
  type ReaderLayoutRatios,
  type ReaderPanelKey,
  type ReaderPanelsState,
} from "@/lib/reader-layout";
import { ReaderToolbar } from "./ReaderToolbar";
import { TranslationPanel } from "./TranslationPanel";
import { AssistantPanel } from "./AssistantPanel";
import { PdfCanvasViewer } from "./PdfCanvasViewer";
import { RetrievalSearchPanel } from "./RetrievalSearchPanel";
import { VisionPanel } from "./VisionPanel";
import { GlossarySheet, type GlossaryDraftPrefill } from "./GlossarySheet";
import type { TranslationDownloadStatus } from "./ReaderDownloadMenu";

export function ReaderWorkspace({
  session,
  logout,
  notebookId,
  documentId,
}: {
  session: AuthMeResponse;
  logout: () => Promise<void>;
  notebookId: string;
  documentId: string;
}) {
  const { locale } = useLocale();
  const t = (text: string) => workspaceText(locale, text);
  const router = useRouter();
  const { store: chatStore, state: chatState } = useChatStore();

  const [libraryNotebooks, setLibraryNotebooks] = useState<NotebookItem[]>([]);
  const [libraryDocuments, setLibraryDocuments] = useState<DocumentItem[]>([]);
  const [detail, setDetail] = useState<DocumentDetailResponse | null>(null);
  const [activeVersion, setActiveVersion] =
    useState<DocumentVersionItem | null>(null);
  const [progress, setProgress] = useState<ProcessingProgressItem | null>(null);
  const [citations, setCitations] = useState<CitationItem[]>([]);
  const [extractedPages, setExtractedPages] = useState<ExtractedPageItem[]>([]);
  const [verifiedCitation, setVerifiedCitation] = useState<CitationItem | null>(
    null,
  );
  const [models, setModels] = useState<{ name: string; enabled: boolean }[]>([
    { name: "Lexora AI", enabled: true },
  ]);
  const [selectedModel, setSelectedModel] = useState("Lexora AI");
  const [quota, setQuota] = useState<UserQuotaResponse | null>(null);

  // Day 09 Grounded Q&A state (lifted here to survive panel toggles, resizes, and mobile tab switches;
  // strictly wiped on document/user switch, logout, BFCache, or 401/403/404 revocation).
  const [qaActiveTab, setQaActiveTab] = useState<"assistant" | "citations">(
    "assistant",
  );
  const [qaDraftPrompt, setQaDraftPrompt] = useState("");
  const [qaScope, setQaScope] = useState<QaScope>("document");
  const [qaSelection, setQaSelection] = useState<QaSelectionEntry[]>([]);
  const [qaSelectionLostNotice, setQaSelectionLostNotice] = useState(false);
  const [qaTurns, setQaTurns] = useState<QaTurn[]>([]);
  const [qaSubmitting, setQaSubmitting] = useState(false);
  const [qaRefreshingAnswerId, setQaRefreshingAnswerId] = useState<
    string | null
  >(null);
  const [resolvingCitationKey, setResolvingCitationKey] = useState<
    string | null
  >(null);
  const [qaError, setQaError] = useState<QaErrorState | null>(null);
  const [qaPendingRetry, setQaPendingRetry] = useState<QaPendingRetry | null>(
    null,
  );
  const [verifiedQaCitation, setVerifiedQaCitation] =
    useState<QaVerifiedCitationState | null>(null);
  const [previousReadingLocation, setPreviousReadingLocation] =
    useState<QaReadingReturnAnchor | null>(null);

  const [loading, setLoading] = useState(true);
  const [accessDenied, setAccessDenied] = useState<{
    status: number;
    code: string;
    message: string;
  } | null>(null);

  const [pageCount, setPageCount] = useState(1);
  const [currentPage, setCurrentPage] = useState(1);
  const [zoom, setZoom] = useState(100);
  const [showThumbnails, setShowThumbnails] = useState(false);
  const [panels, setPanels] = useState<ReaderPanelsState>(DEFAULT_READER_PANELS);
  const [ratios, setRatios] = useState<ReaderLayoutRatios>(DEFAULT_READER_RATIOS);
  const [previousPanels, setPreviousPanels] = useState<ReaderPanelsState | null>(
    null,
  );
  const [layoutHydrated, setLayoutHydrated] = useState(false);
  const [utilityPanel, setUtilityPanel] = useState<
    "closed" | "search" | "vision"
  >("closed");
  const [glossaryOpen, setGlossaryOpen] = useState(false);
  const [glossaryPrefill, setGlossaryPrefill] =
    useState<GlossaryDraftPrefill | null>(null);
  const [glossaryOpenNonce, setGlossaryOpenNonce] = useState(0);
  const [translationDownloadStatus, setTranslationDownloadStatus] =
    useState<TranslationDownloadStatus | null>(null);
  const [exportSupportProbe, setExportSupportProbe] = useState<{
    key: string;
    supported: boolean;
  } | null>(null);
  const [draggingDivider, setDraggingDivider] = useState<
    null | "split2" | "split3-left" | "split3-right"
  >(null);
  const workspaceRowRef = useRef<HTMLDivElement>(null);
  const [visionInventory, setVisionInventory] =
    useState<VisionInventoryResponse | null>(null);
  const [visionLoading, setVisionLoading] = useState(false);
  const [visionPromptDismissed, setVisionPromptDismissed] = useState(false);
  const [visionUpdateNonce, setVisionUpdateNonce] = useState(0);
  const [syncScroll, setSyncScroll] = useState(true);
  const [readingAnchor, setReadingAnchor] = useState<ReadingAnchor | null>(
    null,
  );
  const navSeqRef = useRef(0);
  const highlightNonceRef = useRef(0);

  // Hydrate persisted per-user reader layout & split ratios without SSR mismatch.
  useEffect(() => {
    const timer = setTimeout(() => {
      const saved = loadPersistedReaderLayout(session.user.id);
      if (saved) {
        setPanels(saved.panels);
        setRatios(saved.ratios);
      } else {
        setPanels(DEFAULT_READER_PANELS);
        setRatios(DEFAULT_READER_RATIOS);
      }
      setPreviousPanels(null);
      setLayoutHydrated(true);
    }, 0);
    return () => clearTimeout(timer);
  }, [session.user.id]);

  useEffect(() => {
    if (!layoutHydrated) return;
    savePersistedReaderLayout(session.user.id, { panels, ratios });
  }, [layoutHydrated, panels, ratios, session.user.id]);

  // Ctrl/Cmd + Wheel (or trackpad pinch) over the PDF document zooms ONLY the PDF, not the page UI.
  useEffect(() => {
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target?.closest("#reader-original-pane")) return;
      event.preventDefault();
      const step = event.deltaY < 0 ? 10 : -10;
      setZoom((prev) => Math.max(50, Math.min(220, prev + step)));
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => window.removeEventListener("wheel", onWheel);
  }, []);
  const [mobileTab, setMobileTab] = useState("original");
  const [isDesktopSplit, setIsDesktopSplit] = useState(true);
  const [isLgViewport, setIsLgViewport] = useState(true);
  const [isXlViewport, setIsXlViewport] = useState(true);
  const [translationActive, setTranslationActive] = useState(false);

  useEffect(() => {
    const mdQuery = window.matchMedia("(min-width: 768px)");
    const lgQuery = window.matchMedia("(min-width: 1024px)");
    const xlQuery = window.matchMedia("(min-width: 1280px)");
    const sync = () => {
      setIsDesktopSplit(mdQuery.matches);
      setIsLgViewport(lgQuery.matches);
      setIsXlViewport(xlQuery.matches);
    };
    const timer = setTimeout(sync, 0);
    mdQuery.addEventListener("change", sync);
    lgQuery.addEventListener("change", sync);
    xlQuery.addEventListener("change", sync);
    return () => {
      clearTimeout(timer);
      mdQuery.removeEventListener("change", sync);
      lgQuery.removeEventListener("change", sync);
      xlQuery.removeEventListener("change", sync);
    };
  }, []);

  // Drag-to-resize handler for 2-pane and 3-pane vertical dividers.
  useEffect(() => {
    if (!draggingDivider) return;
    const onPointerMove = (event: PointerEvent) => {
      const container = workspaceRowRef.current;
      if (!container) return;
      const box = container.getBoundingClientRect();
      if (box.width <= 0) return;
      const rel = (event.clientX - box.left) / box.width;
      if (draggingDivider === "split2") {
        setRatios((prev) => ({ ...prev, split2: clampSplit2(rel) }));
      } else if (draggingDivider === "split3-left") {
        setRatios((prev) => {
          const [, , c] = prev.split3;
          const nextA = Math.max(0.2, Math.min(1 - c - 0.2, rel));
          const nextB = Math.max(0.2, 1 - c - nextA);
          return { ...prev, split3: clampSplit3([nextA, nextB, c]) };
        });
      } else if (draggingDivider === "split3-right") {
        setRatios((prev) => {
          const [a] = prev.split3;
          const nextC = Math.max(0.2, Math.min(1 - a - 0.2, 1 - rel));
          const nextB = Math.max(0.2, 1 - a - nextC);
          return { ...prev, split3: clampSplit3([a, nextB, nextC]) };
        });
      }
    };
    const onPointerUp = () => setDraggingDivider(null);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, [draggingDivider]);

  const applyPanelsTransition = useCallback(
    (next: ReaderPanelsState, recordPrevious = true) => {
      const normalized = normalizePanels(next);
      setPanels((current) => {
        if (arePanelsEqual(current, normalized)) return current;
        if (recordPrevious) setPreviousPanels(current);
        return normalized;
      });
    },
    [],
  );

  const handleSelectLayoutPreset = useCallback(
    (id: ReaderLayoutPresetId) => {
      applyPanelsTransition(panelsFromLayoutId(id), true);
      setUtilityPanel("closed");
    },
    [applyPanelsTransition],
  );

  const handleTogglePanel = useCallback(
    (key: ReaderPanelKey) => {
      setPanels((current) => {
        const next = togglePanelSafe(current, key);
        if (!next) return current;
        setPreviousPanels(current);
        return next;
      });
      if (key === "ai") setUtilityPanel("closed");
    },
    [],
  );

  const handleMaximizeOrRestorePanel = useCallback(
    (key: ReaderPanelKey) => {
      setPanels((current) => {
        const isOnlyThis = countOpenPanels(current) === 1 && current[key];
        if (isOnlyThis) {
          const target =
            previousPanels && !arePanelsEqual(previousPanels, current)
              ? previousPanels
              : DEFAULT_READER_PANELS;
          setPreviousPanels(null);
          return normalizePanels(target);
        }
        setPreviousPanels(current);
        return { en: key === "en", vi: key === "vi", ai: key === "ai" };
      });
      setUtilityPanel("closed");
    },
    [previousPanels],
  );

  const handleRestorePreviousLayout = useCallback(() => {
    if (!previousPanels) return;
    const target = normalizePanels(previousPanels);
    setPreviousPanels(null);
    setPanels(target);
  }, [previousPanels]);

  const handleResetDefaultLayout = useCallback(() => {
    setPanels((current) => {
      if (!arePanelsEqual(current, DEFAULT_READER_PANELS)) {
        setPreviousPanels(current);
      }
      return { ...DEFAULT_READER_PANELS };
    });
    setRatios({ ...DEFAULT_READER_RATIOS });
    setUtilityPanel("closed");
  }, []);

  const ensureOriginalPdfVisible = useCallback(() => {
    setMobileTab("original");
    setPanels((current) => {
      if (current.en) return current;
      setPreviousPanels(current);
      // From AI-only -> open EN + AI; from VI-only -> EN + VI; from VI+AI -> EN+VI+AI on desktop or EN+AI on tablet.
      if (!current.vi && current.ai) {
        return { en: true, vi: false, ai: true };
      }
      if (current.vi && current.ai && !isLgViewport) {
        return { en: true, vi: false, ai: true };
      }
      return { ...current, en: true };
    });
  }, [isLgViewport]);
  const [highlight, setHighlight] = useState<PdfHighlightTarget | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [toast, setToast] = useState("");

  const abortRef = useRef<AbortController | null>(null);
  const quotaRequestRef = useRef<AbortController | null>(null);
  const qaSubmitAbortRef = useRef<AbortController | null>(null);
  const qaPollAbortRef = useRef<AbortController | null>(null);
  const qaCitationAbortRef = useRef<AbortController | null>(null);
  const qaSubmittingLockRef = useRef(false);
  const qaEpochRef = useRef(0);
  const containerRef = useRef<HTMLDivElement>(null);

  const wipeSensitiveState = useCallback(() => {
    qaEpochRef.current += 1;
    abortRef.current?.abort();
    quotaRequestRef.current?.abort();
    qaSubmitAbortRef.current?.abort();
    qaPollAbortRef.current?.abort();
    qaCitationAbortRef.current?.abort();
    qaSubmittingLockRef.current = false;
    clearPendingRetrievalTarget();
    setUtilityPanel("closed");
    setGlossaryOpen(false);
    setGlossaryPrefill(null);
    setTranslationDownloadStatus(null);
    setExportSupportProbe(null);
    setVisionInventory(null);
    setVisionLoading(false);
    setVisionPromptDismissed(false);
    setVisionUpdateNonce(0);
    setHighlight(null);
    setReadingAnchor(null);
    setTranslationActive(false);
    setDetail(null);
    setActiveVersion(null);
    setProgress(null);
    setCitations([]);
    setExtractedPages([]);
    setVerifiedCitation(null);
    setQuota(null);
    setQaActiveTab("assistant");
    setQaDraftPrompt("");
    setQaScope("document");
    setQaSelection([]);
    setQaSelectionLostNotice(false);
    setQaTurns([]);
    setQaSubmitting(false);
    setQaRefreshingAnswerId(null);
    setResolvingCitationKey(null);
    setQaError(null);
    setQaPendingRetry(null);
    setVerifiedQaCitation(null);
    setPreviousReadingLocation(null);
  }, []);

  const handleApiAccessError = useCallback(
    (err: ApiError) => {
      if (err.status === 401) {
        wipeSensitiveState();
        chatStore.wipeAll();
        router.replace(
          `/login?reason=${encodeURIComponent(err.code || "session_revoked")}`,
        );
        return;
      }
      if (err.status === 403 || err.status === 404) {
        wipeSensitiveState();
        chatStore.clearVerifiedCitation();
        if (chatStore.getSnapshot().readerReturn?.documentId === documentId) {
          chatStore.setReaderReturn(null);
        }
        setAccessDenied({
          status: err.status,
          code: err.code,
          message: err.message,
        });
        return;
      }
      setToast(err.message);
    },
    [chatStore, documentId, router, wipeSensitiveState],
  );

  // Bind shared ChatStoreController to current user session.
  useEffect(() => {
    chatStore.setHandlers({
      onUnauthorized: () => {
        wipeSensitiveState();
        router.replace("/login?reason=session_revoked");
      },
      onQuotaChanged: () => {
        void fetchUserQuota()
          .then((q) => setQuota(q))
          .catch(() => {});
      },
    });
    chatStore.bindSession(session.user.id, session.csrf_token);
  }, [chatStore, router, session.csrf_token, session.user.id, wipeSensitiveState]);

  // Load document metadata, versions, progress, and citations on mount or account/doc switch.
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      // Read any ephemeral in-memory Day 08 resolved target before wiping state.
      const pendingRetrievalHit = consumePendingRetrievalTarget(
        session.user.id,
        documentId,
      );
      wipeSensitiveState();
      setAccessDenied(null);
      setLoading(true);
      abortRef.current = controller;

      Promise.all([
        fetchDocumentDetail(documentId, controller.signal),
        apiFetch<UserWorkspaceResponse>("/api/user/workspace", {
          signal: controller.signal,
        }).catch(() => null),
        fetchUserQuota(controller.signal).catch(() => null),
        fetchNotebooks({ limit: 100 }, controller.signal).catch(() => null),
      ])
        .then(([docRes, wsRes, quotaRes, nbRes]) => {
          if (controller.signal.aborted) return;
          if (notebookId && docRes.document.notebook_id !== notebookId) {
            setAccessDenied({
              status: 404,
              code: "RESOURCE_NOT_FOUND",
              message:
                locale === "vi"
                  ? "Không tìm thấy tài liệu trong notebook yêu cầu."
                  : "Document not found in the requested notebook.",
            });
            setLoading(false);
            return;
          }
          setDetail(docRes);
          if (wsRes?.documents) setLibraryDocuments(wsRes.documents);
          if (nbRes?.notebooks) setLibraryNotebooks(nbRes.notebooks);

          // Check if returning from Full Chat (/app/chat) to this exact document.
          const pendingReturn =
            chatStore.getSnapshot().readerReturn?.documentId === documentId
              ? chatStore.getSnapshot().readerReturn
              : null;
          if (pendingReturn) {
            chatStore.setReaderReturn(null);
          }

          // Preserve prior READY version if latest version failed (Day 04 safety rule).
          const defaultVersion =
            docRes.latest_version?.status === "failed" &&
            docRes.latest_ready_version
              ? docRes.latest_ready_version
              : (docRes.latest_version ?? docRes.versions[0] ?? null);
          const matchedPendingVersion = pendingRetrievalHit
            ? docRes.versions.find(
                (v) => v.id === pendingRetrievalHit.document_version_id,
              ) ?? null
            : pendingReturn
              ? docRes.versions.find(
                  (v) => v.id === pendingReturn.documentVersionId,
                ) ?? null
              : null;
          const preferredVersion = matchedPendingVersion ?? defaultVersion;
          setActiveVersion(preferredVersion);
          setProgress(docRes.latest_progress);
          setCitations(docRes.citations);
          if (pendingRetrievalHit && preferredVersion) {
            highlightNonceRef.current += 1;
            const target = highlightFromRetrievalHit(
              pendingRetrievalHit,
              highlightNonceRef.current,
            );
            setCurrentPage(target.page_number);
            setHighlight(target);
            setMobileTab("original");
          } else if (pendingReturn && preferredVersion) {
            setCurrentPage(pendingReturn.pageNumber);
            setZoom(pendingReturn.zoom);
            if (pendingReturn.highlight) setHighlight(pendingReturn.highlight);
            setMobileTab("original");
          } else {
            setCurrentPage(1);
          }
          // Default shared chat scope to current PDF if chat currently has no PDF scope.
          if (
            preferredVersion &&
            chatStore.getSnapshot().scope.type === "none"
          ) {
            chatStore.setScope(
              {
                type: "document",
                document_version_id: preferredVersion.id,
              },
              docRes.document.title,
            );
          }
          if (quotaRes) {
            setQuota(quotaRes);
          }
          if (preferredVersion) {
            fetchVersionPages(preferredVersion.id, controller.signal)
              .then((res) => {
                if (!controller.signal.aborted) setExtractedPages(res.pages);
              })
              .catch(() => {});
          }
          if (wsRes?.models?.length) {
            setModels(wsRes.models);
          }
          setLoading(false);
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return;
          setLoading(false);
          if (err instanceof ApiError) {
            handleApiAccessError(err);
            return;
          }
          setAccessDenied({
            status: 500,
            code: "load_failed",
            message:
              err instanceof Error
                ? err.message
                : "Không thể tải tài liệu được bảo vệ.",
          });
        });
    }, 0);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    chatStore,
    documentId,
    notebookId,
    session.user.id,
    locale,
    wipeSensitiveState,
    handleApiAccessError,
  ]);

  // Guard against browser back/forward cache (BFCache) restoring revoked document content.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        wipeSensitiveState();
        window.location.reload();
      }
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, [wipeSensitiveState]);

  const activeVersionId = activeVersion?.id ?? null;
  const ingestionActive = ["queued", "running", "retry_wait"].includes(progress?.status ?? "");

  // Read-only Vision region discovery for the active version (never sends images automatically).
  const refreshVisionInventory = useCallback(
    async (signal?: AbortSignal) => {
      if (!activeVersionId) return;
      setVisionLoading(true);
      try {
        const res = await fetchDocumentVision(activeVersionId, signal);
        if (!signal?.aborted) {
          setVisionInventory(res);
        }
      } catch (err: unknown) {
        if (signal?.aborted) return;
        if (err instanceof ApiError) {
          if (err.status === 401 || err.status === 403) {
            handleApiAccessError(err);
            return;
          }
          // 404/405/501 when backend does not enable Vision route yet: stay quiet & read-only.
          setVisionInventory(null);
        }
      } finally {
        if (!signal?.aborted) setVisionLoading(false);
      }
    },
    [activeVersionId, handleApiAccessError],
  );

  useEffect(() => {
    if (!activeVersionId) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setVisionPromptDismissed(false);
      void refreshVisionInventory(controller.signal);
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [activeVersionId, refreshVisionInventory]);

  const exportSupportProbeKey =
    activeVersionId &&
    translationDownloadStatus?.ready &&
    !translationDownloadStatus.isSimulated &&
    translationDownloadStatus.jobId
      ? `${activeVersionId}:${translationDownloadStatus.jobId}:${translationDownloadStatus.status ?? ""}`
      : null;

  const exportEndpointSupported =
    exportSupportProbeKey !== null &&
    exportSupportProbe?.key === exportSupportProbeKey &&
    exportSupportProbe.supported;

  useEffect(() => {
    if (
      !exportSupportProbeKey ||
      !activeVersionId ||
      !translationDownloadStatus?.jobId
    ) {
      return;
    }
    const controller = new AbortController();
    void fetchDocumentTranslation(
      activeVersionId,
      { job_id: translationDownloadStatus.jobId },
      controller.signal,
    )
      .then((res) => {
        if (controller.signal.aborted) return;
        const job = res.job;
        const isSavedRealCompletedFullDocument =
          res.export_supported === true &&
          Boolean(job?.id) &&
          !Boolean(job?.is_simulated) &&
          job?.status === "completed" &&
          job?.scope === "full_document";
        setExportSupportProbe({
          key: exportSupportProbeKey,
          supported: isSavedRealCompletedFullDocument,
        });
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setExportSupportProbe({
            key: exportSupportProbeKey,
            supported: false,
          });
        }
      });
    return () => {
      controller.abort();
    };
  }, [
    activeVersionId,
    exportSupportProbeKey,
    translationDownloadStatus?.jobId,
  ]);
  const refreshProgress = useCallback(async (signal: AbortSignal) => {
    if (!activeVersionId) return;
    try {
      const [latest, pages] = await Promise.all([fetchVersionProgress(activeVersionId, signal), fetchVersionPages(activeVersionId, signal)]);
      if (signal.aborted) return;
      setProgress(latest); setExtractedPages(pages.pages);
    } catch (error) { if (!signal.aborted && error instanceof ApiError) handleApiAccessError(error); throw error; }
  }, [activeVersionId, handleApiAccessError]);
  useSmartRefresh(refreshProgress, ingestionActive, `${documentId}:${activeVersionId}`);

  const handleSelectVersion = useCallback(
    async (
      version: DocumentVersionItem,
      options: {
        preserveHighlight?: PdfHighlightTarget | null;
        targetPage?: number;
        preserveQaState?: boolean;
      } = {},
    ) => {
      setActiveVersion(version);
      setVerifiedCitation(null);
      setHighlight(options.preserveHighlight ?? null);
      setTranslationActive(false);
      setCurrentPage(options.targetPage ?? 1);
      if (!options.preserveQaState) {
        qaSubmitAbortRef.current?.abort();
        qaSubmittingLockRef.current = false;
        setQaSubmitting(false);
        setQaPendingRetry(null);
        // If user had an active selection on the prior version, clear it and require explicit
        // scope confirmation instead of silently falling back to sending the whole PDF.
        if (qaScope === "selection" && qaSelection.length > 0) {
          setQaSelection([]);
          setQaSelectionLostNotice(true);
        } else {
          setQaSelection([]);
        }
      }
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        const [progRes, citRes, pagesRes] = await Promise.all([
          fetchVersionProgress(version.id, controller.signal),
          fetchVersionCitations(version.id, controller.signal),
          fetchVersionPages(version.id, controller.signal).catch(() => ({
            document_version_id: version.id,
            page_count: 0,
            pages: [],
          })),
        ]);
        if (controller.signal.aborted) return;
        setProgress(progRes);
        setCitations(citRes.citations);
        setExtractedPages(pagesRes.pages);
      } catch (err: unknown) {
        if (err instanceof ApiError) handleApiAccessError(err);
      }
    },
    [handleApiAccessError, qaScope, qaSelection.length],
  );

  const emitHighlightReadingAnchor = useCallback(
    (target: PdfHighlightTarget) => {
      if (!syncScroll) return;
      const matchingSpans = target.spans.filter(
        (span) =>
          span.page_number === target.page_number && span.rects.length > 0,
      );
      let pageRatio = 0;
      if (matchingSpans.length > 0) {
        let minY = 1;
        let maxY = 0;
        for (const span of matchingSpans) {
          for (const rect of span.rects) {
            minY = Math.min(minY, rect[1]);
            maxY = Math.max(maxY, rect[3]);
          }
        }
        pageRatio = Math.max(0, Math.min(1, (minY + maxY) / 2));
      }
      navSeqRef.current += 1;
      setReadingAnchor({
        pageNumber: target.page_number,
        pageRatio,
        blockId: target.block_id ?? null,
        origin: "nav",
        seq: navSeqRef.current,
      });
    },
    [syncScroll],
  );

  const handleNavigatePage = useCallback(
    (nextPage: number) => {
      setCurrentPage(nextPage);
      if (syncScroll) {
        navSeqRef.current += 1;
        setReadingAnchor({
          pageNumber: nextPage,
          pageRatio: 0,
          blockId: null,
          origin: "nav",
          seq: navSeqRef.current,
        });
      }
    },
    [syncScroll],
  );

  const handleReadingAnchorChange = useCallback((anchor: ReadingAnchor) => {
    setReadingAnchor(anchor);
    if (anchor.origin === "translation") {
      setCurrentPage((prev) =>
        prev === anchor.pageNumber ? prev : anchor.pageNumber,
      );
    }
  }, []);

  const handleOpenResolvedHit = useCallback(
    async (resolved: RetrievalHit) => {
      if (!detail || !activeVersion) return;

      highlightNonceRef.current += 1;
      const target = highlightFromRetrievalHit(
        resolved,
        highlightNonceRef.current,
      );

      if (resolved.document_id === detail.document.id) {
        if (resolved.document_version_id !== activeVersion.id) {
          const matchedVersion = detail.versions.find(
            (v) => v.id === resolved.document_version_id,
          );
          if (matchedVersion) {
            await handleSelectVersion(matchedVersion, {
              preserveHighlight: target,
              targetPage: target.page_number,
            });
          } else {
            setCurrentPage(target.page_number);
            setHighlight(target);
          }
        } else {
          setCurrentPage(target.page_number);
          setHighlight(target);
        }
        emitHighlightReadingAnchor(target);
        ensureOriginalPdfVisible();
        if (typeof window !== "undefined" && window.innerWidth < 1280) {
          setUtilityPanel("closed");
        }
        return;
      }

      // Cross-document resolved hit (when user explicitly searched notebook or library).
      try {
        let targetNotebookId = resolved.notebook_id;
        if (!targetNotebookId) {
          const targetDoc = await fetchDocumentDetail(resolved.document_id);
          targetNotebookId = targetDoc.document.notebook_id;
        }
        setPendingRetrievalTarget(
          session.user.id,
          resolved.document_id,
          resolved,
        );
        router.push(
          `/app/notebooks/${encodeURIComponent(targetNotebookId)}/documents/${encodeURIComponent(resolved.document_id)}`,
        );
      } catch (err: unknown) {
        if (err instanceof ApiError) {
          handleApiAccessError(err);
        } else {
          setToast(
            locale === "vi"
              ? "Không thể mở tài liệu nguồn."
              : "Unable to open source document.",
          );
        }
      }
    },
    [
      detail,
      activeVersion,
      emitHighlightReadingAnchor,
      ensureOriginalPdfVisible,
      handleSelectVersion,
      session.user.id,
      router,
      handleApiAccessError,
      locale,
    ],
  );

  const handleInspectCitation = useCallback(
    async (citation: CitationItem) => {
      try {
        const signal = abortRef.current?.signal;
        const verified = await fetchCitation(citation.id, signal);
        if (signal?.aborted) return;
        if (activeVersion) {
          setPreviousReadingLocation({
            documentVersionId: activeVersion.id,
            pageNumber: currentPage,
            highlight,
          });
        }
        setVerifiedCitation(verified);
        setCurrentPage(verified.page_number);
        ensureOriginalPdfVisible();
      } catch (err: unknown) {
        if (err instanceof ApiError) handleApiAccessError(err);
      }
    },
    [
      activeVersion,
      currentPage,
      ensureOriginalPdfVisible,
      handleApiAccessError,
      highlight,
    ],
  );

  const toggleFullscreen = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      void el
        .requestFullscreen?.()
        .then(() => setIsFullscreen(true))
        .catch(() => {});
    } else {
      void document
        .exitFullscreen?.()
        .then(() => setIsFullscreen(false))
        .catch(() => {});
    }
  }, []);

  const syncQuota = useCallback(
    async (signal?: AbortSignal) => {
      if (!detail || quotaRequestRef.current) return;
      const controller = new AbortController();
      quotaRequestRef.current = controller;
      const abort = () => controller.abort();
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) controller.abort();
      try {
        const quotaRes = await fetchUserQuota(controller.signal);
        if (controller.signal.aborted) return;
        setQuota(quotaRes);
      } catch (err: unknown) {
        if (err instanceof ApiError && err.status === 401) {
          handleApiAccessError(err);
        }
        if (signal && !signal.aborted) throw err;
      } finally {
        signal?.removeEventListener("abort", abort);
        if (quotaRequestRef.current === controller)
          quotaRequestRef.current = null;
      }
    },
    [detail, handleApiAccessError],
  );

  useEffect(() => () => { quotaRequestRef.current?.abort(); }, [documentId, activeVersionId]);
  useEffect(() => () => {
    qaSubmitAbortRef.current?.abort();
    qaPollAbortRef.current?.abort();
    qaCitationAbortRef.current?.abort();
    abortRef.current?.abort();
  }, [documentId]);

  const hasPendingQaTurn = qaTurns.some(
    (turn) => turn.response.answer_status === "pending",
  );
  useSmartRefresh(
    syncQuota,
    ingestionActive || translationActive || hasPendingQaTurn,
    `${session.user.id}:${documentId}:${activeVersionId}`,
  );

  // Poll pending QA answers via GET /api/qa/answers/{answer_id} (never re-dispatches POST).
  const pendingQaAnswerIdsKey = useMemo(
    () =>
      qaTurns
        .filter((turn) => turn.response.answer_status === "pending")
        .map((turn) => turn.answer_id)
        .join(","),
    [qaTurns],
  );

  useEffect(() => {
    if (!pendingQaAnswerIdsKey) return;
    const answerIds = pendingQaAnswerIdsKey.split(",").filter(Boolean);
    if (!answerIds.length) return;

    const epoch = qaEpochRef.current;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const controller = new AbortController();
    qaPollAbortRef.current?.abort();
    qaPollAbortRef.current = controller;

    const pollOnce = async () => {
      if (disposed || epoch !== qaEpochRef.current) return;
      if (typeof document !== "undefined" && document.hidden) {
        timer = setTimeout(() => void pollOnce(), 3500);
        return;
      }
      let anyResolved = false;
      for (const answerId of answerIds) {
        if (disposed || controller.signal.aborted || epoch !== qaEpochRef.current)
          return;
        try {
          const latest = await fetchQaAnswer(answerId, controller.signal);
          if (disposed || controller.signal.aborted || epoch !== qaEpochRef.current)
            return;
          setQaTurns((prev) =>
            prev.map((turn) =>
              turn.answer_id === answerId ? { ...turn, response: latest } : turn,
            ),
          );
          if (latest.answer_status !== "pending") {
            anyResolved = true;
          }
        } catch (err: unknown) {
          if (disposed || controller.signal.aborted || epoch !== qaEpochRef.current)
            return;
          if (
            err instanceof ApiError &&
            (err.status === 401 || err.status === 403 || err.status === 404)
          ) {
            handleApiAccessError(err);
            return;
          }
        }
      }
      if (anyResolved && !disposed && epoch === qaEpochRef.current) {
        void syncQuota();
        return;
      }
      if (!disposed && epoch === qaEpochRef.current) {
        timer = setTimeout(() => void pollOnce(), 1500);
      }
    };

    timer = setTimeout(() => void pollOnce(), 1200);
    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      controller.abort();
    };
  }, [pendingQaAnswerIdsKey, handleApiAccessError, syncQuota]);

  const qaSelectedKeys = useMemo(
    () => new Set(qaSelection.map((entry) => qaSelectionKey(entry))),
    [qaSelection],
  );

  const handleToggleQaSelection = useCallback(
    (entry: QaSelectionEntry) => {
      setQaSelectionLostNotice(false);
      setQaSelection((prev) => {
        const key = qaSelectionKey(entry);
        const exists = prev.some((item) => qaSelectionKey(item) === key);
        if (exists) {
          return prev.filter((item) => qaSelectionKey(item) !== key);
        }
        if (prev.length >= QA_MAX_SELECTION_ITEMS) {
          setToast(
            locale === "vi"
              ? `Tối đa ${QA_MAX_SELECTION_ITEMS} đoạn/ô cho một lượt hỏi đáp.`
              : `Maximum ${QA_MAX_SELECTION_ITEMS} spans/cells per Q&A turn.`,
          );
          return prev;
        }
        return [...prev, entry];
      });
    },
    [locale],
  );

  const handleSelectRowEntries = useCallback(
    (entries: QaSelectionEntry[]) => {
      setQaSelectionLostNotice(false);
      setQaSelection((prev) => {
        const prevKeys = new Set(prev.map((item) => qaSelectionKey(item)));
        const allSelected = entries.every((e) =>
          prevKeys.has(qaSelectionKey(e)),
        );
        if (allSelected) {
          const removeKeys = new Set(entries.map((e) => qaSelectionKey(e)));
          return prev.filter((item) => !removeKeys.has(qaSelectionKey(item)));
        }
        const next = [...prev];
        for (const entry of entries) {
          const key = qaSelectionKey(entry);
          if (prevKeys.has(key)) continue;
          if (next.length >= QA_MAX_SELECTION_ITEMS) {
            setToast(
              locale === "vi"
                ? `Đã đạt giới hạn ${QA_MAX_SELECTION_ITEMS} đoạn/ô cho một lượt hỏi đáp.`
                : `Reached the ${QA_MAX_SELECTION_ITEMS} span limit for one Q&A turn.`,
            );
            break;
          }
          next.push(entry);
          prevKeys.add(key);
        }
        return next;
      });
    },
    [locale],
  );

  const handleQaScopeChange = useCallback((nextScope: QaScope) => {
    setQaScope(nextScope);
    setQaSelectionLostNotice(false);
    setQaError(null);
  }, []);

  const handleAcknowledgeSelectionLost = useCallback((nextScope?: QaScope) => {
    if (nextScope) setQaScope(nextScope);
    setQaSelectionLostNotice(false);
    setQaError(null);
  }, []);

  const handleRefreshQaAnswer = useCallback(
    async (answerId: string) => {
      const epoch = qaEpochRef.current;
      setQaRefreshingAnswerId(answerId);
      setQaError(null);
      try {
        const latest = await fetchQaAnswer(answerId);
        if (epoch !== qaEpochRef.current) return;
        setQaTurns((prev) =>
          prev.map((turn) =>
            turn.answer_id === answerId ? { ...turn, response: latest } : turn,
          ),
        );
        if (qaPendingRetry?.answer_id === answerId) {
          setQaPendingRetry(null);
        }
        void syncQuota();
      } catch (err: unknown) {
        if (epoch !== qaEpochRef.current) return;
        if (err instanceof ApiError) {
          if (err.status === 401 || err.status === 403 || err.status === 404) {
            handleApiAccessError(err);
            return;
          }
          setQaError(classifyQaApiError(err, locale));
        } else {
          setQaError({
            kind: "network",
            message:
              locale === "vi"
                ? "Không thể làm mới trạng thái câu trả lời. Kiểm tra mạng và thử lại."
                : "Could not refresh answer status. Check your network and retry.",
            retryable: true,
          });
        }
      } finally {
        if (epoch === qaEpochRef.current) {
          setQaRefreshingAnswerId((cur) => (cur === answerId ? null : cur));
        }
      }
    },
    [handleApiAccessError, locale, qaPendingRetry, syncQuota],
  );

  const executeQaSubmit = useCallback(
    async (
      rawPrompt: string,
      retryOverride?: QaPendingRetry,
    ) => {
      // Synchronous lock prevents double-click / rapid Enter duplicate requests.
      if (qaSubmittingLockRef.current) return;
      if (!activeVersion) return;

      const prompt = (retryOverride?.prompt ?? rawPrompt).trim();
      const scope = retryOverride?.scope ?? qaScope;
      const versionIdForRequest =
        retryOverride?.document_version_id ?? activeVersion.id;
      const pageNumberForRequest =
        scope === "page"
          ? (retryOverride?.page_number ?? currentPage)
          : undefined;
      const selectionForRequest =
        scope === "selection"
          ? (retryOverride?.selection ??
            qaSelection.map((entry) => ({
              block_id: entry.block_id,
              source_sentence_id: entry.source_sentence_id ?? null,
            })))
          : undefined;

      if (!prompt || prompt.length > QA_MAX_PROMPT_LENGTH) return;
      if (
        scope === "selection" &&
        (!selectionForRequest ||
          selectionForRequest.length < 1 ||
          selectionForRequest.length > QA_MAX_SELECTION_ITEMS)
      ) {
        setQaError({
          kind: "validation",
          code: "INVALID_SELECTION",
          message:
            locale === "vi"
              ? `Vui lòng chọn từ 1 đến ${QA_MAX_SELECTION_ITEMS} đoạn/ô trước khi gửi câu hỏi.`
              : `Select between 1 and ${QA_MAX_SELECTION_ITEMS} spans/cells before submitting.`,
        });
        return;
      }

      const fingerprint = buildQaRequestFingerprint({
        document_version_id: versionIdForRequest,
        prompt,
        scope,
        page_number: pageNumberForRequest,
        selection: selectionForRequest,
      });

      // If we already know an answer_id for this exact retry, prioritize GET status check first.
      if (
        retryOverride?.answer_id ||
        (qaPendingRetry &&
          qaPendingRetry.fingerprint === fingerprint &&
          qaPendingRetry.answer_id)
      ) {
        const knownAnswerId =
          retryOverride?.answer_id ?? qaPendingRetry!.answer_id!;
        await handleRefreshQaAnswer(knownAnswerId);
        return;
      }

      // Reuse exact Idempotency-Key when retrying the identical intent; mint new key only when intent changes.
      const idempotencyKey =
        retryOverride?.idempotency_key ||
        (qaPendingRetry && qaPendingRetry.fingerprint === fingerprint
          ? qaPendingRetry.idempotency_key
          : generateQaIdempotencyKey());

      const epoch = qaEpochRef.current;
      qaSubmittingLockRef.current = true;
      setQaSubmitting(true);
      setQaError(null);

      qaSubmitAbortRef.current?.abort();
      const controller = new AbortController();
      qaSubmitAbortRef.current = controller;

      try {
        const response = await createQaAnswer(
          {
            document_version_id: versionIdForRequest,
            prompt,
            model: QA_DEFAULT_MODEL,
            context: QA_DEFAULT_CONTEXT,
            scope,
            page_number: pageNumberForRequest,
            selection: selectionForRequest,
          },
          {
            idempotencyKey,
            csrfToken: session.csrf_token,
            signal: controller.signal,
          },
        );
        if (controller.signal.aborted || epoch !== qaEpochRef.current) return;

        setQaPendingRetry(null);
        setQaDraftPrompt("");
        setQaTurns((prev) => {
          const existingIdx = prev.findIndex(
            (t) => t.answer_id === response.answer_id,
          );
          const nextTurn: QaTurn = {
            answer_id: response.answer_id,
            document_version_id: versionIdForRequest,
            prompt,
            scope,
            page_number: pageNumberForRequest,
            selection_count: selectionForRequest?.length,
            idempotency_key: idempotencyKey,
            created_at: Date.now(),
            response,
          };
          if (existingIdx >= 0) {
            const copy = [...prev];
            copy[existingIdx] = nextTurn;
            return copy;
          }
          return [...prev, nextTurn];
        });
        void syncQuota();
      } catch (err: unknown) {
        if (controller.signal.aborted || epoch !== qaEpochRef.current) return;
        if (err instanceof ApiError) {
          if (err.status === 401 || err.status === 403 || err.status === 404) {
            handleApiAccessError(err);
            return;
          }
          const classified = classifyQaApiError(err, locale);
          setQaError(classified);
          if (classified.retryable) {
            setQaPendingRetry({
              document_version_id: versionIdForRequest,
              prompt,
              scope,
              page_number: pageNumberForRequest,
              selection: selectionForRequest,
              idempotency_key: idempotencyKey,
              answer_id: null,
              fingerprint,
            });
          } else {
            setQaPendingRetry(null);
          }
          if (err.status === 429) {
            void syncQuota();
          }
        } else {
          // Network failure / missing ACK: keep the EXACT same Idempotency-Key & payload for safe retry.
          setQaPendingRetry({
            document_version_id: versionIdForRequest,
            prompt,
            scope,
            page_number: pageNumberForRequest,
            selection: selectionForRequest,
            idempotency_key: idempotencyKey,
            answer_id: null,
            fingerprint,
          });
          setQaError({
            kind: "network",
            code: "NETWORK_INTERRUPTED",
            message:
              locale === "vi"
                ? "Mất kết nối sau khi gửi yêu cầu. Hệ thống giữ nguyên khóa Idempotency-Key cũ — bấm «Thử lại an toàn» để kiểm tra/gửi lại đúng yêu cầu này mà không tạo lượt mới."
                : "Connection dropped after sending. Keeping the exact Idempotency-Key — click Safe Retry without creating a duplicate request.",
            retryable: true,
          });
        }
      } finally {
        qaSubmittingLockRef.current = false;
        if (epoch === qaEpochRef.current && !controller.signal.aborted) {
          setQaSubmitting(false);
        }
      }
    },
    [
      activeVersion,
      currentPage,
      handleApiAccessError,
      handleRefreshQaAnswer,
      locale,
      qaPendingRetry,
      qaScope,
      qaSelection,
      session.csrf_token,
      syncQuota,
    ],
  );

  const handleOpenQaCitation = useCallback(
    async (answerId: string, citationId: string) => {
      if (!detail || !activeVersion) return;
      const epoch = qaEpochRef.current;
      const key = `${answerId}:${citationId}`;
      qaCitationAbortRef.current?.abort();
      const controller = new AbortController();
      qaCitationAbortRef.current = controller;

      setResolvingCitationKey(key);
      setQaError(null);

      try {
        const resolved = await resolveQaCitation(
          answerId,
          citationId,
          controller.signal,
        );
        if (controller.signal.aborted || epoch !== qaEpochRef.current) return;

        // Save previous reading location so user can jump back easily.
        setPreviousReadingLocation({
          documentVersionId: activeVersion.id,
          pageNumber: currentPage,
          highlight,
        });
        setVerifiedQaCitation({
          answer_id: answerId,
          citation_id: citationId,
          hit: resolved,
        });

        highlightNonceRef.current += 1;
        const target = highlightFromQaCitation(
          resolved,
          highlightNonceRef.current,
        );

        // Strictly open the exact server-verified document_version_id (never silently upgrade to newer version).
        if (resolved.document_version_id !== activeVersion.id) {
          const matchedVersion = detail.versions.find(
            (v) => v.id === resolved.document_version_id,
          );
          if (!matchedVersion) {
            setToast(
              locale === "vi"
                ? `Nguồn thuộc phiên bản ${resolved.document_version_id} không có trong danh sách phiên bản đang mở.`
                : `Citation belongs to version ${resolved.document_version_id}, which is unavailable in this view.`,
            );
            return;
          }
          await handleSelectVersion(matchedVersion, {
            preserveHighlight: target,
            targetPage: target.page_number,
            preserveQaState: true,
          });
        } else {
          setCurrentPage(target.page_number);
          setHighlight(target);
        }
        emitHighlightReadingAnchor(target);
        ensureOriginalPdfVisible();
        if (
          typeof window !== "undefined" &&
          window.innerWidth >= 768 &&
          window.innerWidth < 1280
        ) {
          setUtilityPanel("closed");
        }
      } catch (err: unknown) {
        if (controller.signal.aborted || epoch !== qaEpochRef.current) return;
        if (err instanceof ApiError) {
          if (err.status === 401 || err.status === 403 || err.status === 404) {
            // Security contract: 401/403/404 immediately wipes all QA state, highlights, previews, and citations.
            handleApiAccessError(err);
            return;
          }
          setQaError(classifyQaApiError(err, locale));
        } else {
          setQaError({
            kind: "network",
            message:
              locale === "vi"
                ? "Mất kết nối khi xác minh nguồn trích dẫn. Vui lòng thử lại."
                : "Connection lost while verifying citation source. Please retry.",
          });
        }
      } finally {
        if (epoch === qaEpochRef.current && !controller.signal.aborted) {
          setResolvingCitationKey((cur) => (cur === key ? null : cur));
        }
      }
    },
    [
      activeVersion,
      currentPage,
      detail,
      emitHighlightReadingAnchor,
      ensureOriginalPdfVisible,
      handleApiAccessError,
      handleSelectVersion,
      highlight,
      locale,
    ],
  );

  const handleReturnPreviousLocation = useCallback(async () => {
    if (!previousReadingLocation || !detail || !activeVersion) return;
    const prevLoc = previousReadingLocation;
    setPreviousReadingLocation(null);
    if (prevLoc.documentVersionId !== activeVersion.id) {
      const matched = detail.versions.find(
        (v) => v.id === prevLoc.documentVersionId,
      );
      if (matched) {
        await handleSelectVersion(matched, {
          preserveHighlight: prevLoc.highlight,
          targetPage: prevLoc.pageNumber,
          preserveQaState: true,
        });
        if (syncScroll) {
          navSeqRef.current += 1;
          setReadingAnchor({
            pageNumber: prevLoc.pageNumber,
            pageRatio: 0,
            blockId: prevLoc.highlight?.block_id ?? null,
            origin: "nav",
            seq: navSeqRef.current,
          });
        }
        return;
      }
    }
    setHighlight(prevLoc.highlight);
    setCurrentPage(prevLoc.pageNumber);
    if (syncScroll) {
      navSeqRef.current += 1;
      setReadingAnchor({
        pageNumber: prevLoc.pageNumber,
        pageRatio: 0,
        blockId: prevLoc.highlight?.block_id ?? null,
        origin: "nav",
        seq: navSeqRef.current,
      });
    }
    setMobileTab("original");
  }, [activeVersion, detail, handleSelectVersion, previousReadingLocation, syncScroll]);

  const handleLogout = useCallback(async () => {
    wipeSensitiveState();
    chatStore.wipeAll();
    await logout();
  }, [chatStore, wipeSensitiveState, logout]);

  const chatV1Enabled =
    chatState.capabilitiesStatus === "ready" &&
    Boolean(chatState.capabilities?.enabled);

  // Restore & remember the active Reader chat conversation ID (opaque IDs only, per user+doc)
  // so reloading Reader restores an active run / pending clarification card cleanly.
  const readerRestoreKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!chatV1Enabled || accessDenied || detail?.document.id !== documentId) {
      return;
    }
    const restoreKey = `${session.user.id}:${documentId}`;
    if (readerRestoreKeyRef.current !== restoreKey) {
      readerRestoreKeyRef.current = restoreKey;
      const snap = chatStore.getSnapshot();
      if (snap.activeConversationId) {
        chatStore.rememberReaderConversation(
          documentId,
          snap.activeConversationId,
        );
        if (snap.activeConversation?.active_run_id && !snap.activeRun) {
          void chatStore.reconcileActiveRun();
        }
      } else {
        const savedConvId =
          chatStore.getRememberedReaderConversation(documentId);
        if (savedConvId) {
          void chatStore.openConversation(savedConvId, {
            silentNotFound: true,
          });
        }
      }
      return;
    }
    if (chatState.activeConversationId) {
      chatStore.rememberReaderConversation(
        documentId,
        chatState.activeConversationId,
      );
    } else {
      chatStore.clearReaderConversation(documentId);
    }
  }, [
    accessDenied,
    chatState.activeConversationId,
    chatStore,
    chatV1Enabled,
    detail?.document.id,
    documentId,
    session.user.id,
  ]);

  // Sync Reader span selections to shared Chat v1 scope when selection scope is active.
  useEffect(() => {
    if (!chatV1Enabled || !activeVersion) return;
    if (qaSelection.length > 0 && chatState.scope.type === "selection") {
      chatStore.syncReaderSelectionScope(
        activeVersion.id,
        qaSelection.map((entry) => ({
          block_id: entry.block_id,
          source_sentence_id: entry.source_sentence_id ?? null,
        })),
        locale === "vi"
          ? `${qaSelection.length} đoạn đã chọn`
          : `${qaSelection.length} selected spans`,
      );
    }
  }, [
    activeVersion,
    chatState.scope.type,
    chatStore,
    chatV1Enabled,
    locale,
    qaSelection,
  ]);

  const handleExpandChatToFullTab = useCallback(() => {
    if (!detail || !activeVersion) return;
    chatStore.setReaderReturn({
      notebookId: detail.document.notebook_id,
      documentId: detail.document.id,
      documentVersionId: activeVersion.id,
      documentTitle: detail.document.title,
      pageNumber: currentPage,
      zoom,
      highlight,
    });
    const convId = chatStore.getSnapshot().activeConversationId;
    router.push(
      convId ? `/app/chat/${encodeURIComponent(convId)}` : "/app/chat",
    );
  }, [activeVersion, chatStore, currentPage, detail, highlight, router, zoom]);

  const handleOpenChatCitationHit = useCallback(
    async (
      _messageId: string,
      _citationId: string,
      resolved: QaResolvedCitationHit,
    ) => {
      if (!detail || !activeVersion) return;
      setPreviousReadingLocation({
        documentVersionId: activeVersion.id,
        pageNumber: currentPage,
        highlight,
      });
      highlightNonceRef.current += 1;
      const target = highlightFromQaCitation(
        resolved,
        highlightNonceRef.current,
      );

      if (resolved.document_id === detail.document.id) {
        if (resolved.document_version_id !== activeVersion.id) {
          const matchedVersion = detail.versions.find(
            (v) => v.id === resolved.document_version_id,
          );
          if (!matchedVersion) {
            setToast(
              locale === "vi"
                ? `Nguồn thuộc phiên bản ${resolved.document_version_id} không khả dụng.`
                : `Citation version ${resolved.document_version_id} is unavailable.`,
            );
            return;
          }
          await handleSelectVersion(matchedVersion, {
            preserveHighlight: target,
            targetPage: target.page_number,
            preserveQaState: true,
          });
        } else {
          setCurrentPage(target.page_number);
          setHighlight(target);
        }
        emitHighlightReadingAnchor(target);
        ensureOriginalPdfVisible();
        if (
          typeof window !== "undefined" &&
          window.innerWidth >= 768 &&
          window.innerWidth < 1280
        ) {
          setUtilityPanel("closed");
        }
        return;
      }

      // Cross-document citation from multi-PDF / library chat -> open target PDF at exact version/page/spans!
      await handleOpenResolvedHit(resolved);
    },
    [
      activeVersion,
      currentPage,
      detail,
      emitHighlightReadingAnchor,
      ensureOriginalPdfVisible,
      handleOpenResolvedHit,
      handleSelectVersion,
      highlight,
      locale,
    ],
  );

  const handleVisionContentUpdated = useCallback(() => {
    setVisionUpdateNonce((n) => n + 1);
    void syncQuota();
    if (activeVersionId) {
      fetchVersionPages(activeVersionId)
        .then((res) => setExtractedPages(res.pages))
        .catch(() => {});
    }
  }, [activeVersionId, syncQuota]);

  const handleAskAiWithSelection = useCallback(
    (excerpt: string) => {
      const cleaned = excerpt.trim().slice(0, 600);
      if (!cleaned) return;
      if (isDesktopSplit) {
        if (!panels.ai) {
          applyPanelsTransition({ ...panels, ai: true }, true);
        }
      } else {
        setMobileTab("chat");
      }
      if (chatV1Enabled) {
        const prefix =
          locale === "vi"
            ? `Giải thích đoạn này trong tài liệu:\n“${cleaned}”\n`
            : `Explain this passage from the document:\n“${cleaned}”\n`;
        chatStore.setDraftText(prefix);
      } else {
        setQaDraftPrompt(
          locale === "vi"
            ? `Giải thích đoạn này: “${cleaned}”`
            : `Explain this passage: “${cleaned}”`,
        );
      }
    },
    [applyPanelsTransition, chatStore, chatV1Enabled, isDesktopSplit, locale, panels],
  );

  const handleOpenGlossaryWithPrefill = useCallback(
    (prefill?: GlossaryDraftPrefill) => {
      setGlossaryPrefill(prefill ?? null);
      setGlossaryOpenNonce((n) => n + 1);
      setGlossaryOpen(true);
    },
    [],
  );

  // Dedicated Access Denied / Revoked Screen (zero leaked content!)
  if (accessDenied) {
    const isRevoked = accessDenied.code === "ACCESS_REVOKED";
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-4 py-12 text-ink">
        <div
          role="alert"
          className="w-full max-w-lg rounded-2xl border border-danger/30 bg-surface p-7 shadow-sm"
        >
          <div className="flex items-start gap-3.5">
            <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-danger-bg text-danger">
              <ShieldAlert className="h-6 w-6" aria-hidden="true" />
            </span>
            <div>
              <Badge tone="danger">
                HTTP {accessDenied.status} · {accessDenied.code}
              </Badge>
              <h1 className="mt-2.5 text-lg font-semibold text-ink">
                {isRevoked
                  ? locale === "vi"
                    ? "Quyền truy cập tài liệu đã bị thu hồi"
                    : "Document access has been revoked"
                  : locale === "vi"
                    ? "Không có quyền truy cập tài liệu này"
                    : "Access to this document is denied"}
              </h1>
              <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
                {accessDenied.message}
              </p>
              <p className="mt-2 text-xs text-ink-muted">
                {locale === "vi"
                  ? "Nội dung PDF, tiến độ và trích dẫn nguồn đã được ngừng cấp và xóa khỏi bộ nhớ phiên giao diện. Sự kiện từ chối đã được ghi vào nhật ký kiểm toán."
                  : "PDF content, progress, and citations have been cleared from UI state and the denial has been audited."}
              </p>
            </div>
          </div>
          <div className="mt-6 flex flex-wrap items-center gap-2.5">
            <Link
              href="/app"
              className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-xs font-semibold text-on-primary no-underline hover:bg-primary-hover"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>
                {locale === "vi"
                  ? "Quay về Thư viện cá nhân"
                  : "Back to Personal Library"}
              </span>
            </Link>
            <Button variant="secondary" onClick={() => void handleLogout()}>
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>{locale === "vi" ? t("Đăng xuất") : "Sign out"}</span>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (loading || !detail || !activeVersion) {
    return (
      <div className="min-h-dvh bg-canvas p-6">
        <LoadingState />
      </div>
    );
  }

  const openPanelCount = countOpenPanels(panels);
  const activeLayoutId = layoutIdFromPanels(panels);
  const isTabletThreePaneOverlay =
    isDesktopSplit && !isLgViewport && panels.en && panels.vi && panels.ai;

  const enVisible = isDesktopSplit ? panels.en : mobileTab === "original";
  const viVisible = isDesktopSplit ? panels.vi : mobileTab === "translation";
  const aiVisible = isDesktopSplit ? panels.ai : mobileTab === "chat";
  const aiInlineDesktop = isDesktopSplit && panels.ai && !isTabletThreePaneOverlay;

  const inlineDesktopKeys: ReaderPanelKey[] = isDesktopSplit
    ? (["en", "vi", "ai"] as const).filter((k) =>
        k === "ai" ? aiInlineDesktop : panels[k],
      )
    : [];

  const getFlexBasisForKey = (key: ReaderPanelKey): string | undefined => {
    if (!isDesktopSplit) return undefined;
    if (key === "ai" && isTabletThreePaneOverlay) return undefined;
    if (inlineDesktopKeys.length === 1) return "100%";
    if (inlineDesktopKeys.length === 2) {
      const idx = inlineDesktopKeys.indexOf(key);
      if (idx === 0) return `${(ratios.split2 * 100).toFixed(3)}%`;
      if (idx === 1) return `${((1 - ratios.split2) * 100).toFixed(3)}%`;
    }
    if (inlineDesktopKeys.length === 3) {
      const idx = inlineDesktopKeys.indexOf(key);
      if (idx >= 0) return `${(ratios.split3[idx] * 100).toFixed(3)}%`;
    }
    return undefined;
  };

  const renderPanelControls = (key: ReaderPanelKey) => {
    const isMaximized = openPanelCount === 1 && panels[key];
    const isLastOpen = openPanelCount <= 1 && panels[key];
    const nameVi = key === "en" ? "PDF gốc" : key === "vi" ? "Bản dịch" : "Chat AI";
    const nameEn = key === "en" ? "Source PDF" : key === "vi" ? "Translation" : "AI Chat";
    return (
      <div className="hidden shrink-0 items-center gap-0.5 md:flex">
        <button
          type="button"
          data-testid={`reader-panel-maximize-${key}`}
          aria-pressed={isMaximized}
          title={
            isMaximized
              ? locale === "vi"
                ? `Khôi phục bố cục (${nameVi})`
                : `Restore layout (${nameEn})`
              : locale === "vi"
                ? `Phóng to ${nameVi}`
                : `Maximize ${nameEn}`
          }
          aria-label={
            isMaximized
              ? locale === "vi"
                ? `Khôi phục bố cục từ ${nameVi}`
                : `Restore layout from ${nameEn}`
              : locale === "vi"
                ? `Phóng to ${nameVi}`
                : `Maximize ${nameEn}`
          }
          onClick={() => handleMaximizeOrRestorePanel(key)}
          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-canvas hover:text-ink"
        >
          {isMaximized ? (
            <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          data-testid={`reader-panel-hide-${key}`}
          disabled={isLastOpen}
          title={
            isLastOpen
              ? locale === "vi"
                ? "Luôn giữ ít nhất một panel mở"
                : "At least one panel must stay open"
              : locale === "vi"
                ? `Ẩn ${nameVi}`
                : `Hide ${nameEn}`
          }
          aria-label={
            locale === "vi" ? `Ẩn panel ${nameVi}` : `Hide ${nameEn} panel`
          }
          onClick={() => handleTogglePanel(key)}
          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-canvas hover:text-ink disabled:cursor-not-allowed disabled:opacity-35"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    );
  };

  const renderDivider = (
    kind: "split2" | "split3-left" | "split3-right",
    testId: string,
    ariaLabel: string,
    valueNow: number,
  ) => (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={ariaLabel}
      aria-valuemin={20}
      aria-valuemax={76}
      aria-valuenow={Math.round(valueNow)}
      tabIndex={0}
      data-testid={testId}
      onPointerDown={(e) => {
        e.preventDefault();
        setDraggingDivider(kind);
      }}
      onDoubleClick={() => {
        if (kind === "split2") {
          setRatios((prev) => ({ ...prev, split2: DEFAULT_READER_RATIOS.split2 }));
        } else {
          setRatios((prev) => ({
            ...prev,
            split3: [...DEFAULT_READER_RATIOS.split3],
          }));
        }
      }}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        const delta = e.key === "ArrowRight" ? 0.03 : -0.03;
        if (kind === "split2") {
          setRatios((prev) => ({ ...prev, split2: clampSplit2(prev.split2 + delta) }));
        } else if (kind === "split3-left") {
          setRatios((prev) => {
            const [a, b, c] = prev.split3;
            return { ...prev, split3: clampSplit3([a + delta, b - delta, c]) };
          });
        } else {
          setRatios((prev) => {
            const [a, b, c] = prev.split3;
            return { ...prev, split3: clampSplit3([a, b + delta, c - delta]) };
          });
        }
      }}
      className={`group hidden w-2.5 shrink-0 cursor-col-resize items-center justify-center rounded-full transition-colors hover:bg-primary-soft/70 focus-visible:bg-primary-soft md:flex ${
        draggingDivider === kind ? "bg-primary-soft" : "bg-transparent"
      }`}
    >
      <span
        aria-hidden="true"
        className={`h-10 w-1 rounded-full transition-colors ${
          draggingDivider === kind
            ? "bg-primary"
            : "bg-border group-hover:bg-primary/60"
        }`}
      />
    </div>
  );

  const renderAssistantContent = () =>
    chatV1Enabled ? (
      <ChatSurface
        mode="compact"
        notebooks={libraryNotebooks}
        documents={libraryDocuments}
        quota={quota}
        onOpenAccountQuota={() => router.push("/app?section=account")}
        panelControls={renderPanelControls("ai")}
        readerContext={{
          documentId: detail.document.id,
          documentTitle: detail.document.title,
          documentVersionId: activeVersion.id,
          notebookId: detail.document.notebook_id,
          notebookTitle: detail.notebook?.title,
          currentPage,
          selectionCount: qaSelection.length,
          onRequestSelectionPicker: () => {
            setQaScope("selection");
            chatStore.setScope(
              {
                type: "selection",
                document_version_id: activeVersion.id,
                selection: qaSelection.map((entry) => ({
                  block_id: entry.block_id,
                  source_sentence_id: entry.source_sentence_id ?? null,
                })),
              },
              qaSelection.length > 0
                ? locale === "vi"
                  ? `${qaSelection.length} đoạn đã chọn`
                  : `${qaSelection.length} selected spans`
                : locale === "vi"
                  ? "Chọn đoạn ở cột Bản dịch"
                  : "Pick spans in Translation",
            );
          },
        }}
        onExpandToFullTab={handleExpandChatToFullTab}
        onOpenCitationHit={(mid, cid, hit) =>
          void handleOpenChatCitationHit(mid, cid, hit)
        }
      />
    ) : (
      <AssistantPanel
        activeTab={qaActiveTab}
        onActiveTabChange={setQaActiveTab}
        activeVersion={activeVersion}
        currentPage={currentPage}
        citations={citations}
        extractedPages={extractedPages}
        verifiedCitation={verifiedCitation}
        models={models}
        selectedModel={selectedModel}
        quota={quota}
        draftPrompt={qaDraftPrompt}
        onDraftPromptChange={setQaDraftPrompt}
        qaScope={qaScope}
        onQaScopeChange={handleQaScopeChange}
        qaSelection={qaSelection}
        onToggleSelectionEntry={handleToggleQaSelection}
        onSelectRowEntries={handleSelectRowEntries}
        onClearSelection={() => setQaSelection([])}
        selectionLostNotice={qaSelectionLostNotice}
        onAcknowledgeSelectionLost={handleAcknowledgeSelectionLost}
        qaTurns={qaTurns}
        qaSubmitting={qaSubmitting}
        qaRefreshingAnswerId={qaRefreshingAnswerId}
        resolvingCitationKey={resolvingCitationKey}
        qaError={qaError}
        pendingRetry={qaPendingRetry}
        verifiedQaCitation={verifiedQaCitation}
        previousReadingLocation={previousReadingLocation}
        onReturnPreviousLocation={() => void handleReturnPreviousLocation()}
        onSelectModel={setSelectedModel}
        onInspectCitation={(c) => void handleInspectCitation(c)}
        onSubmitQa={(promptText) => void executeQaSubmit(promptText)}
        onRetryQa={() => {
          if (!qaPendingRetry) return;
          void executeQaSubmit(qaPendingRetry.prompt, qaPendingRetry);
        }}
        onRefreshQaAnswer={(answerId) => void handleRefreshQaAnswer(answerId)}
        onOpenQaCitation={(answerId, citationId) =>
          void handleOpenQaCitation(answerId, citationId)
        }
        onOpenVisionPanel={() => setUtilityPanel("vision")}
        hasVisionRegions={(visionInventory?.regions.length ?? 0) > 0}
      />
    );

  return (
    <div
      ref={containerRef}
      className="lexora-user-shell flex h-dvh w-full flex-col overflow-hidden bg-canvas text-ink"
    >
      {/* Main Column: Top Document Tab Bar + Resizable Split Workspace */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* B. Elevated Floating Document Toolbar */}
        <ReaderToolbar
          detail={detail}
          activeVersion={activeVersion}
          currentPage={currentPage}
          pageCount={pageCount}
          setCurrentPage={setCurrentPage}
          onNavigatePage={handleNavigatePage}
          zoom={zoom}
          setZoom={setZoom}
          syncScroll={syncScroll}
          setSyncScroll={setSyncScroll}
          showThumbnails={showThumbnails}
          setShowThumbnails={setShowThumbnails}
          isFullscreen={isFullscreen}
          toggleFullscreen={toggleFullscreen}
          searchOpen={utilityPanel === "search"}
          onToggleSearch={() =>
            setUtilityPanel((prev) => (prev === "search" ? "closed" : "search"))
          }
          visionRegionCount={visionInventory?.regions.length ?? 0}
          visionOpen={utilityPanel === "vision"}
          onToggleVision={() =>
            setUtilityPanel((prev) => (prev === "vision" ? "closed" : "vision"))
          }
          rightOpen={isDesktopSplit ? panels.ai : mobileTab === "chat"}
          setRightOpen={(next) => {
            if (!isDesktopSplit) {
              const open =
                typeof next === "function" ? next(mobileTab === "chat") : next;
              setUtilityPanel("closed");
              setMobileTab(open ? "chat" : "original");
              return;
            }
            const open =
              typeof next === "function" ? next(panels.ai) : next;
            if (open === panels.ai) return;
            handleTogglePanel("ai");
          }}
          mobileTab={mobileTab}
          setMobileTab={setMobileTab}
          panels={panels}
          previousPanels={previousPanels}
          onSelectLayoutPreset={handleSelectLayoutPreset}
          onTogglePanel={handleTogglePanel}
          onRestorePreviousLayout={handleRestorePreviousLayout}
          onResetDefaultLayout={handleResetDefaultLayout}
          onOpenGlossary={() => handleOpenGlossaryWithPrefill()}
          translationDownloadStatus={translationDownloadStatus}
          exportEndpointSupported={exportEndpointSupported}
        />

        {/* Read-First Opt-in Vision Proposal Strip (only when pages/regions need Vision) */}
        {visionInventory &&
        visionInventory.regions.length > 0 &&
        !visionPromptDismissed &&
        utilityPanel !== "vision" ? (
          <div
            role="status"
            data-testid="vision-proposal-banner"
            className="mx-3 mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-warning-bg px-3.5 py-2 text-xs text-ink"
          >
            <div className="flex min-w-0 items-center gap-2">
              <Eye className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
              <p className="leading-snug">
                {locale === "vi"
                  ? `Phát hiện ${visionInventory.regions.length} trang/vùng cần xử lý Vision (${visionInventory.regions.filter((r) => r.cached).length} đã có cache). PDF vẫn đọc được ngay; chỉ gửi ảnh và tính phí riêng khi bạn xác nhận.`
                  : `Detected ${visionInventory.regions.length} page/regions needing Vision (${visionInventory.regions.filter((r) => r.cached).length} cached). PDF stays readable now; images are sent with a separate fee only if you confirm.`}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                type="button"
                variant="secondary"
                data-testid="vision-banner-read-only-btn"
                onClick={() => setVisionPromptDismissed(true)}
                className="!min-h-7 !rounded-lg !px-2.5 !text-[11px]"
              >
                {locale === "vi" ? "Chỉ đọc" : "Read only"}
              </Button>
              <Button
                type="button"
                data-testid="vision-banner-open-btn"
                onClick={() => setUtilityPanel("vision")}
                className="!min-h-7 !rounded-lg !px-2.5 !text-[11px]"
              >
                {locale === "vi" ? "Xem vùng cần Vision" : "Review Vision regions"}
              </Button>
            </div>
          </div>
        ) : null}

        <main
          id="main-content"
          data-testid="reader-workspace-main"
          data-layout={activeLayoutId}
          className={`relative flex min-h-0 flex-1 gap-3 overflow-hidden p-3 ${
            draggingDivider ? "select-none" : ""
          }`}
        >
          <div
            ref={workspaceRowRef}
            className="flex min-h-0 min-w-0 flex-1 overflow-hidden"
          >
            {/* Panel 1: Original PDF (EN) — stays mounted across all 7 layouts */}
            <div
              id="reader-original-pane"
              aria-label={t("PDF gốc")}
              aria-hidden={!enVisible}
              style={{
                flexBasis: enVisible ? getFlexBasisForKey("en") : undefined,
              }}
              className={`h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-xs ${
                enVisible ? "flex" : "hidden"
              }`}
            >
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-2.5">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="inline-flex h-6 shrink-0 items-center whitespace-nowrap rounded-md bg-primary-soft px-2 font-mono text-[11px] font-bold text-primary">
                    EN
                  </span>
                  <span className="truncate text-sm font-semibold text-ink">
                    {locale === "vi"
                      ? "Tiếng Anh · Bản gốc PDF"
                      : "English · Source PDF"}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {previousReadingLocation ? (
                    <button
                      type="button"
                      data-testid="pdf-return-prev-location"
                      onClick={() => void handleReturnPreviousLocation()}
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-primary/35 bg-primary-soft/60 px-2 py-1 text-[11px] font-semibold text-primary transition-colors hover:bg-primary-soft"
                    >
                      <ArrowLeft className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>
                        {locale === "vi"
                          ? `Về Tr.${previousReadingLocation.pageNumber}`
                          : `Back p.${previousReadingLocation.pageNumber}`}
                      </span>
                    </button>
                  ) : null}
                  <span className="shrink-0 whitespace-nowrap font-mono text-[11px] text-ink-muted">
                    {locale === "vi"
                      ? `Trang ${currentPage}/${pageCount}`
                      : `Page ${currentPage}/${pageCount}`}
                  </span>
                  {renderPanelControls("en")}
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-hidden">
                <PdfCanvasViewer
                  key={activeVersion.id}
                  visible={enVisible}
                  versionId={activeVersion.id}
                  zoom={zoom}
                  currentPage={currentPage}
                  onPagesLoaded={setPageCount}
                  onPageSelect={setCurrentPage}
                  onAccessError={handleApiAccessError}
                  showThumbnails={showThumbnails}
                  highlight={highlight}
                  syncScroll={syncScroll}
                  readingAnchor={readingAnchor}
                  onReadingAnchorChange={handleReadingAnchorChange}
                  extractedPages={extractedPages}
                />
              </div>
            </div>

            {/* Divider between EN and VI (or EN and AI when VI is hidden) */}
            {isDesktopSplit &&
            enVisible &&
            (viVisible || aiInlineDesktop)
              ? renderDivider(
                  inlineDesktopKeys.length === 3 ? "split3-left" : "split2",
                  "reader-divider-1",
                  locale === "vi"
                    ? "Điều chỉnh độ rộng khung PDF gốc"
                    : "Resize source PDF pane",
                  (inlineDesktopKeys.length === 3
                    ? ratios.split3[0]
                    : ratios.split2) * 100,
                )
              : null}

            {/* Panel 2: Bilingual Translation (VI) — stays mounted across all 7 layouts */}
            <div
              id="reader-translation-pane"
              aria-hidden={!viVisible}
              style={{
                flexBasis: viVisible ? getFlexBasisForKey("vi") : undefined,
              }}
              className={`h-full min-h-0 min-w-0 flex-1 overflow-hidden rounded-2xl border border-border bg-surface shadow-xs ${
                viVisible ? "block" : "hidden"
              }`}
            >
              <TranslationPanel
                key={activeVersion.id}
                visible={viVisible}
                versionId={activeVersion.id}
                csrfToken={session.csrf_token}
                currentPage={currentPage}
                pageCount={pageCount}
                zoom={zoom}
                pages={extractedPages}
                models={models}
                selectedModel={selectedModel}
                onSelectModel={setSelectedModel}
                activeHighlight={highlight}
                onActiveChange={setTranslationActive}
                onSelectHighlight={(target) => {
                  setHighlight(target);
                  setCurrentPage(target.page_number);
                  ensureOriginalPdfVisible();
                }}
                onAccessError={handleApiAccessError}
                syncScroll={syncScroll}
                readingAnchor={readingAnchor}
                onReadingAnchorChange={handleReadingAnchorChange}
                visionUpdateNonce={visionUpdateNonce}
                qaSelectionActive={
                  (qaScope === "selection" ||
                    (chatV1Enabled && chatState.scope.type === "selection")) &&
                  aiVisible
                }
                qaSelectedKeys={qaSelectedKeys}
                onToggleQaSelection={handleToggleQaSelection}
                panelControls={renderPanelControls("vi")}
                onAskAiWithSelection={handleAskAiWithSelection}
                onAddToGlossary={handleOpenGlossaryWithPrefill}
                onTranslationStatusChange={setTranslationDownloadStatus}
              />
            </div>

            {/* Divider between VI and AI */}
            {isDesktopSplit && viVisible && aiInlineDesktop
              ? renderDivider(
                  inlineDesktopKeys.length === 3 ? "split3-right" : "split2",
                  inlineDesktopKeys.length === 3
                    ? "reader-divider-2"
                    : "reader-divider-1",
                  locale === "vi"
                    ? "Điều chỉnh độ rộng khung Chat AI"
                    : "Resize AI Chat pane",
                  (inlineDesktopKeys.length === 3
                    ? ratios.split3[0] + ratios.split3[1]
                    : ratios.split2) * 100,
                )
              : null}

            {/* Panel 3: AI Chat — single persistent mount across Desktop, Tablet & Mobile */}
            <aside
              id="reader-assistant-pane"
              aria-label={t("Trợ lý AI & Trích dẫn")}
              aria-hidden={!aiVisible}
              style={{
                flexBasis: aiInlineDesktop ? getFlexBasisForKey("ai") : undefined,
              }}
              className={
                !aiVisible
                  ? "hidden"
                  : isTabletThreePaneOverlay
                    ? "fixed inset-y-3 right-3 z-30 flex w-[min(390px,calc(100vw-24px))] flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-xl"
                    : "flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-xs"
              }
            >
              {renderAssistantContent()}
            </aside>
          </div>

          {/* Right Utility Panel (xl+): Search PDF or Luna Vision */}
          {utilityPanel !== "closed" && isXlViewport ? (
            <aside
              aria-label={
                utilityPanel === "search"
                  ? t("Tìm nội dung PDF")
                  : "Luna Vision"
              }
              className="h-full w-[340px] shrink-0 min-h-0 overflow-hidden rounded-2xl border border-border bg-surface shadow-xs"
            >
              {utilityPanel === "search" ? (
                <RetrievalSearchPanel
                  userId={session.user.id}
                  csrfToken={session.csrf_token}
                  currentVersionId={activeVersion.id}
                  notebookId={detail.document.notebook_id}
                  defaultScope="current_pdf"
                  autoFocus
                  onOpenResolvedHit={handleOpenResolvedHit}
                  onUnauthorized={handleApiAccessError}
                  onRevokedCurrentDocument={handleApiAccessError}
                  onClose={() => setUtilityPanel("closed")}
                />
              ) : (
                <VisionPanel
                  versionId={activeVersion.id}
                  csrfToken={session.csrf_token}
                  inventory={visionInventory}
                  loadingInventory={visionLoading}
                  onRefreshInventory={() => refreshVisionInventory()}
                  onHighlightTarget={(target) => {
                    setHighlight(target);
                    setCurrentPage(target.page_number);
                    ensureOriginalPdfVisible();
                  }}
                  onVisionContentUpdated={handleVisionContentUpdated}
                  onQuotaChanged={() => void syncQuota()}
                  onAccessError={handleApiAccessError}
                  onReadOnlyDismiss={() => {
                    setVisionPromptDismissed(true);
                    setUtilityPanel("closed");
                  }}
                />
              )}
            </aside>
          ) : null}
        </main>

        {/* Mobile/Tablet (<xl) Sheet for Search PDF or Luna Vision */}
        {!isXlViewport ? (
          <Sheet
            open={utilityPanel !== "closed"}
            side="right"
            title={
              utilityPanel === "search"
                ? t("Tìm nội dung PDF")
                : "Luna Vision"
            }
            onClose={() => setUtilityPanel("closed")}
          >
            <div className="-m-4 h-[calc(100dvh-64px)]">
              {utilityPanel === "search" ? (
                <RetrievalSearchPanel
                  userId={session.user.id}
                  csrfToken={session.csrf_token}
                  currentVersionId={activeVersion.id}
                  notebookId={detail.document.notebook_id}
                  defaultScope="current_pdf"
                  autoFocus
                  onOpenResolvedHit={handleOpenResolvedHit}
                  onUnauthorized={handleApiAccessError}
                  onRevokedCurrentDocument={handleApiAccessError}
                />
              ) : (
                <VisionPanel
                  versionId={activeVersion.id}
                  csrfToken={session.csrf_token}
                  inventory={visionInventory}
                  loadingInventory={visionLoading}
                  onRefreshInventory={() => refreshVisionInventory()}
                  onHighlightTarget={(target) => {
                    setHighlight(target);
                    setCurrentPage(target.page_number);
                    ensureOriginalPdfVisible();
                    setUtilityPanel("closed");
                  }}
                  onVisionContentUpdated={handleVisionContentUpdated}
                  onQuotaChanged={() => void syncQuota()}
                  onAccessError={handleApiAccessError}
                  onReadOnlyDismiss={() => {
                    setVisionPromptDismissed(true);
                    setUtilityPanel("closed");
                  }}
                />
              )}
            </div>
          </Sheet>
        ) : null}
      </div>

      <GlossarySheet
        key={`glossary-${glossaryOpenNonce}`}
        open={glossaryOpen}
        documentTitle={detail.document.title}
        locale={locale}
        prefill={glossaryPrefill}
        backendPersistenceReady={false}
        onClose={() => setGlossaryOpen(false)}
      />

      <Toast message={toast} onClose={() => setToast("")} />
    </div>
  );
}
