"use client";
import { useSmartRefresh } from "@/lib/useSmartRefresh";
import { workspaceText } from "@/lib/workspace-copy";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Eye,
  LogOut,
  ShieldAlert,
} from "lucide-react";
import {
  Badge,
  Button,
  LoadingState,
  Sheet,
  Toast,
} from "@/components/ui";
import {
  AiOperationItem,
  ApiError,
  AuthMeResponse,
  CitationItem,
  DocumentDetailResponse,
  DocumentVersionItem,
  ExtractedPageItem,
  ProcessingProgressItem,
  RetrievalHit,
  UserQuotaResponse,
  UserWorkspaceResponse,
  VisionInventoryResponse,
  apiFetch,
  cancelAiOperation,
  createAiOperation,
  fetchCitation,
  fetchDocumentDetail,
  fetchDocumentVision,
  fetchUserQuota,
  fetchUserUsageHistory,
  fetchVersionCitations,
  fetchVersionPages,
  fetchVersionProgress,
} from "@/lib/api";
import {
  clearPendingRetrievalTarget,
  consumePendingRetrievalTarget,
  setPendingRetrievalTarget,
} from "@/lib/retrieval-handoff";
import {
  PdfHighlightTarget,
  ReadingAnchor,
  highlightFromRetrievalHit,
} from "@/lib/translation-context";

function generateAiIdempotencyKey(prefix: string): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, "")}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}
import { useLocale } from "@/lib/i18n";
import { ReaderToolbar } from "./ReaderToolbar";
import { TranslationPanel } from "./TranslationPanel";
import { AssistantPanel } from "./AssistantPanel";
import { PdfCanvasViewer } from "./PdfCanvasViewer";
import { RetrievalSearchPanel } from "./RetrievalSearchPanel";
import { VisionPanel } from "./VisionPanel";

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
  const [operations, setOperations] = useState<AiOperationItem[]>([]);
  const [aiSubmitting, setAiSubmitting] = useState(false);
  const [aiError, setAiError] = useState("");
  const [pendingRetry, setPendingRetry] = useState<{
    operationType: "qa" | "translate";
    prompt: string;
    model: string;
    idempotencyKey: string;
  } | null>(null);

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
  const [rightPanel, setRightPanel] = useState<
    "closed" | "search" | "vision" | "assistant"
  >("closed");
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
  const [isXlViewport, setIsXlViewport] = useState(true);
  const [translationActive, setTranslationActive] = useState(false);

  useEffect(() => {
    const mdQuery = window.matchMedia("(min-width: 768px)");
    const xlQuery = window.matchMedia("(min-width: 1280px)");
    const sync = () => {
      setIsDesktopSplit(mdQuery.matches);
      setIsXlViewport(xlQuery.matches);
    };
    const timer = setTimeout(sync, 0);
    mdQuery.addEventListener("change", sync);
    xlQuery.addEventListener("change", sync);
    return () => {
      clearTimeout(timer);
      mdQuery.removeEventListener("change", sync);
      xlQuery.removeEventListener("change", sync);
    };
  }, []);
  const [highlight, setHighlight] = useState<PdfHighlightTarget | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [toast, setToast] = useState("");

  const abortRef = useRef<AbortController | null>(null);
  const quotaRequestRef = useRef<AbortController | null>(null);
  const mutationRef = useRef<AbortController | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const wipeSensitiveState = useCallback(() => {
    abortRef.current?.abort();
    quotaRequestRef.current?.abort();
    mutationRef.current?.abort();
    clearPendingRetrievalTarget();
    setRightPanel("closed");
    setVisionInventory(null);
    setVisionLoading(false);
    setVisionPromptDismissed(false);
    setVisionUpdateNonce(0);
    setAiSubmitting(false);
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
    setOperations([]);
    setAiError("");
    setPendingRetry(null);
  }, []);

  const handleApiAccessError = useCallback(
    (err: ApiError) => {
      if (err.status === 401) {
        wipeSensitiveState();
        router.replace(
          `/login?reason=${encodeURIComponent(err.code || "session_revoked")}`,
        );
        return;
      }
      if (err.status === 403 || err.status === 404) {
        wipeSensitiveState();
        setAccessDenied({
          status: err.status,
          code: err.code,
          message: err.message,
        });
        return;
      }
      setToast(err.message);
    },
    [router, wipeSensitiveState],
  );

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
        fetchUserUsageHistory({ limit: 50 }, controller.signal).catch(
          () => null,
        ),
      ])
        .then(([docRes, wsRes, quotaRes, usageRes]) => {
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
          } else {
            setCurrentPage(1);
          }
          if (quotaRes) {
      setQuota(quotaRes);
          }
          if (usageRes) {
            setOperations(
              usageRes.operations.filter(
                (op) =>
                  op.document_id === docRes.document.id ||
                  (preferredVersion &&
                    op.document_version_id === preferredVersion.id),
              ),
            );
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
      options: { preserveHighlight?: PdfHighlightTarget | null; targetPage?: number } = {},
    ) => {
      setActiveVersion(version);
      setVerifiedCitation(null);
      setHighlight(options.preserveHighlight ?? null);
      setTranslationActive(false);
      setCurrentPage(options.targetPage ?? 1);
      mutationRef.current?.abort();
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
    [handleApiAccessError],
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
        setMobileTab("original");
        if (typeof window !== "undefined" && window.innerWidth < 1280) {
          setRightPanel("closed");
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
      handleSelectVersion,
      session.user.id,
      router,
      handleApiAccessError,
      locale,
    ],
  );

  const handleRefreshProgress = useCallback(async () => {
    if (!activeVersion) return;
    try {
      const signal = abortRef.current?.signal;
      const latest = await fetchVersionProgress(activeVersion.id, signal);
      if (signal?.aborted) return;
      setProgress(latest);
      setToast(
        locale === "vi"
          ? "Đã xác minh tiến độ mới nhất từ máy chủ."
          : "Progress verified.",
      );
    } catch (err: unknown) {
      if (err instanceof ApiError) handleApiAccessError(err);
    }
  }, [activeVersion, handleApiAccessError, locale]);

  const handleInspectCitation = useCallback(
    async (citation: CitationItem) => {
      try {
        const signal = abortRef.current?.signal;
        const verified = await fetchCitation(citation.id, signal);
        if (signal?.aborted) return;
        setVerifiedCitation(verified);
        setCurrentPage(verified.page_number);
      } catch (err: unknown) {
        if (err instanceof ApiError) handleApiAccessError(err);
      }
    },
    [handleApiAccessError],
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

  const syncQuotaAndOperations = useCallback(async (signal?: AbortSignal) => {
    if (!detail || quotaRequestRef.current) return;
    const controller = new AbortController();
    quotaRequestRef.current = controller;
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) controller.abort();
    try {
      const [quotaRes, usageRes] = await Promise.all([
        fetchUserQuota(controller.signal),
        fetchUserUsageHistory({ limit: 10 }, controller.signal),
      ]);
      if (controller.signal.aborted) return;
      setQuota(quotaRes);
      setOperations(
        usageRes.operations.filter(
          (op) =>
            op.document_id === detail.document.id ||
            (activeVersion && op.document_version_id === activeVersion.id),
        ),
      );
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 401) {
        handleApiAccessError(err);
      }
      if (signal && !signal.aborted) throw err;
    } finally {
      signal?.removeEventListener("abort", abort);
      if (quotaRequestRef.current === controller) quotaRequestRef.current = null;
    }
  }, [detail, activeVersion, handleApiAccessError]);

  useEffect(() => () => { quotaRequestRef.current?.abort(); }, [documentId, activeVersionId]);
  useEffect(() => () => { mutationRef.current?.abort(); abortRef.current?.abort(); }, [documentId]);

  const activeOperation = operations.some(op => ["held", "dispatched"].includes(op.status));
  useSmartRefresh(syncQuotaAndOperations, ingestionActive || translationActive || activeOperation, `${session.user.id}:${documentId}:${activeVersionId}`);

  const executeAiOperation = useCallback(
    async (
      operationType: "qa" | "translate",
      prompt: string,
      modelName: string,
      existingKey?: string,
    ) => {
      if (!activeVersion) return;
      const controller = new AbortController();
      mutationRef.current?.abort();
      mutationRef.current = controller;
      const key =
        existingKey ||
        generateAiIdempotencyKey(
          operationType === "translate" ? "ai_tr" : "ai_qa",
        );
      setAiSubmitting(true);
      setAiError("");
      try {
        const result = await createAiOperation(
          {
            operation_type: operationType,
            model: modelName,
            document_version_id: activeVersion.id,
            prompt,
            scope:
              operationType === "translate"
                ? "full_document"
                : `page_${currentPage}`,
            client_source: "web",
          },
          {
            idempotencyKey: key,
            csrfToken: session.csrf_token,
            signal: controller.signal,
          },
        );
        if (controller.signal.aborted) return;
        setPendingRetry(null);
        setOperations((prev) => [
          result,
          ...prev.filter((item) => item.id !== result.id),
        ]);
        await syncQuotaAndOperations();
        setToast(
          result.status === "unknown"
            ? locale === "vi"
              ? "Mất kết nối sau khi gửi — hệ thống giữ nguyên số token để chờ đối soát."
              : "Disconnected after dispatch — held tokens preserved for reconciliation."
            : result.reused
              ? locale === "vi"
                ? "Đã khôi phục kết quả thao tác trước đó (không tính lặp)."
                : "Reused previous operation result without duplicate billing."
              : locale === "vi"
                ? "Đã hoàn tất giao dịch AI Gateway mô phỏng và cập nhật sổ token."
                : "Simulated AI Gateway operation settled in Token Ledger.",
        );
      } catch (err: unknown) {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError) {
          if (err.status === 401 || err.status === 403 || err.status === 404) {
            if (
              err.code === "RESOURCE_NOT_FOUND" ||
              err.code === "ACCESS_REVOKED" ||
              err.status === 401
            ) {
              handleApiAccessError(err);
              return;
            }
          }
          setAiError(err.message);
          if (err.status >= 500 || err.code === "request_failed") {
            setPendingRetry({
              operationType,
              prompt,
              model: modelName,
              idempotencyKey: key,
            });
          } else {
            setPendingRetry(null);
          }
          void syncQuotaAndOperations();
        } else {
          setAiError(
            locale === "vi"
              ? "Kết nối bị gián đoạn trước khi nhận phản hồi. Bấm Thử lại để dùng cùng mã Idempotency-Key (không gọi lặp)."
              : "Connection interrupted before response. Click Retry to reuse the same Idempotency-Key safely.",
          );
          setPendingRetry({
            operationType,
            prompt,
            model: modelName,
            idempotencyKey: key,
          });
        }
      } finally {
        if (!controller.signal.aborted) setAiSubmitting(false);
      }
    },
    [
      activeVersion,
      currentPage,
      session.csrf_token,
      syncQuotaAndOperations,
      handleApiAccessError,
      locale,
    ],
  );

  const handleCancelOperation = useCallback(
    async (operationId: string) => {
      try {
        const updated = await cancelAiOperation(
          operationId,
          session.csrf_token,
        );
        setOperations((prev) =>
          prev.map((op) => (op.id === updated.id ? updated : op)),
        );
        await syncQuotaAndOperations();
        setToast(
          locale === "vi"
            ? "Đã cập nhật trạng thái hủy thao tác và đồng bộ sổ token."
            : "Operation cancellation processed and ledger synced.",
        );
      } catch (err: unknown) {
        if (err instanceof ApiError) {
          setAiError(err.message);
        }
      }
    },
    [session.csrf_token, syncQuotaAndOperations, locale],
  );

  const handleLogout = useCallback(async () => {
    wipeSensitiveState();
    await logout();
  }, [wipeSensitiveState, logout]);

  const handleVisionContentUpdated = useCallback(() => {
    setVisionUpdateNonce((n) => n + 1);
    void syncQuotaAndOperations();
    if (activeVersionId) {
      fetchVersionPages(activeVersionId)
        .then((res) => setExtractedPages(res.pages))
        .catch(() => {});
    }
  }, [activeVersionId, syncQuotaAndOperations]);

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
          searchOpen={rightPanel === "search"}
          onToggleSearch={() =>
            setRightPanel((prev) => (prev === "search" ? "closed" : "search"))
          }
          visionRegionCount={visionInventory?.regions.length ?? 0}
          visionOpen={rightPanel === "vision"}
          onToggleVision={() =>
            setRightPanel((prev) => (prev === "vision" ? "closed" : "vision"))
          }
          rightOpen={rightPanel === "assistant"}
          setRightOpen={(next) => {
            const open =
              typeof next === "function"
                ? next(rightPanel === "assistant")
                : next;
            setRightPanel(open ? "assistant" : "closed");
          }}
          mobileTab={mobileTab}
          setMobileTab={setMobileTab}
        />

        {/* Read-First Opt-in Vision Proposal Strip (only when pages/regions need Vision) */}
        {visionInventory &&
        visionInventory.regions.length > 0 &&
        !visionPromptDismissed &&
        rightPanel !== "vision" ? (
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
                onClick={() => setRightPanel("vision")}
                className="!min-h-7 !rounded-lg !px-2.5 !text-[11px]"
              >
                {locale === "vi" ? "Xem vùng cần Vision" : "Review Vision regions"}
              </Button>
            </div>
          </div>
        ) : null}

        <main
          id="main-content"
          className={`grid min-h-0 flex-1 gap-3 overflow-hidden p-3 ${
            rightPanel !== "closed"
              ? "md:grid-cols-2 xl:grid-cols-[1fr_1fr_360px]"
              : "md:grid-cols-2"
          }`}
        >
          {/* Left Card: Original PDF */}
          <div
            className={`flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-xs ${
              mobileTab === "original" ? "flex" : "hidden"
            } md:flex`}
            aria-label={t("PDF gốc")}
            id="reader-original-pane"
          >
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-3">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-6 items-center rounded-md bg-primary-soft px-2 font-mono text-[11px] font-bold text-primary">
                  EN
                </span>
                <span className="text-sm font-semibold text-ink">
                  {locale === "vi" ? "Tiếng Anh · Bản gốc PDF" : "English · Source PDF"}
                </span>
              </div>
              <span className="font-mono text-[11px] text-ink-muted">
                {locale === "vi" ? `Trang ${currentPage}/${pageCount}` : `Page ${currentPage}/${pageCount}`}
              </span>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden">
              <PdfCanvasViewer
                key={activeVersion.id}
                visible={isDesktopSplit || mobileTab === "original"}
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

          {/* Center Card: Bilingual Translation with Context, Sentences & Sync Scroll */}
          <div
            id="reader-translation-pane"
            className={`h-full min-h-0 min-w-0 overflow-hidden rounded-2xl border border-border bg-surface shadow-xs ${
              mobileTab === "translation" ? "block" : "hidden"
            } md:block`}
          >
            <TranslationPanel
              key={activeVersion.id}
              visible={isDesktopSplit || mobileTab === "translation"}
              versionId={activeVersion.id}
              csrfToken={session.csrf_token}
              currentPage={currentPage}
              pages={extractedPages}
              models={models}
              selectedModel={selectedModel}
              onSelectModel={setSelectedModel}
              activeHighlight={highlight}
              onActiveChange={setTranslationActive}
              onSelectHighlight={(target) => {
                setHighlight(target);
                setCurrentPage(target.page_number);
                setMobileTab("original");
              }}
              onAccessError={handleApiAccessError}
              syncScroll={syncScroll}
              readingAnchor={readingAnchor}
              onReadingAnchorChange={handleReadingAnchorChange}
              visionUpdateNonce={visionUpdateNonce}
            />
          </div>

          {/* Right Card (xl+): Content Search, Luna Vision OR Inline Chat AI & Citations */}
          {rightPanel !== "closed" && isXlViewport ? (
            <aside
              aria-label={
                rightPanel === "search"
                  ? t("Tìm nội dung PDF")
                  : rightPanel === "vision"
                    ? "Luna Vision"
                    : t("Trợ lý AI & Trích dẫn")
              }
              className="h-full min-h-0 min-w-0 overflow-hidden rounded-2xl border border-border bg-surface shadow-xs"
            >
              {rightPanel === "search" ? (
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
                  onClose={() => setRightPanel("closed")}
                />
              ) : rightPanel === "vision" ? (
                <VisionPanel
                  versionId={activeVersion.id}
                  csrfToken={session.csrf_token}
                  inventory={visionInventory}
                  loadingInventory={visionLoading}
                  onRefreshInventory={() => refreshVisionInventory()}
                  onHighlightTarget={(target) => {
                    setHighlight(target);
                    setCurrentPage(target.page_number);
                    setMobileTab("original");
                  }}
                  onVisionContentUpdated={handleVisionContentUpdated}
                  onQuotaChanged={() => void syncQuotaAndOperations()}
                  onAccessError={handleApiAccessError}
                  onReadOnlyDismiss={() => {
                    setVisionPromptDismissed(true);
                    setRightPanel("closed");
                  }}
                />
              ) : (
                <AssistantPanel
                  versions={detail.versions}
                  activeVersion={activeVersion}
                  progress={progress}
                  citations={citations}
                  extractedPages={extractedPages}
                  verifiedCitation={verifiedCitation}
                  models={models}
                  selectedModel={selectedModel}
                  quota={quota}
                  operations={operations}
                  aiSubmitting={aiSubmitting}
                  aiError={aiError}
                  retryHint={
                    pendingRetry
                      ? {
                          label: pendingRetry.operationType,
                          idempotencyKey: pendingRetry.idempotencyKey,
                        }
                      : null
                  }
                  onSelectModel={setSelectedModel}
                  onSelectVersion={(v) => void handleSelectVersion(v)}
                  onInspectCitation={(c) => void handleInspectCitation(c)}
                  onRefreshProgress={() => void handleRefreshProgress()}
                  onRunTranslate={() =>
                    void executeAiOperation("translate", "", selectedModel)
                  }
                  onRunQa={(promptText) =>
                    void executeAiOperation("qa", promptText, selectedModel)
                  }
                  onRetryPending={() => {
                    if (!pendingRetry) return;
                    void executeAiOperation(
                      pendingRetry.operationType,
                      pendingRetry.prompt,
                      pendingRetry.model,
                      pendingRetry.idempotencyKey,
                    );
                  }}
                  onCancelOperation={(opId) => void handleCancelOperation(opId)}
                  onRefreshQuota={() => void syncQuotaAndOperations()}
                />
              )}
            </aside>
          ) : null}
        </main>

        {/* Mobile/Tablet (<xl) Drawer for Search PDF, Luna Vision OR Chat AI */}
        {!isXlViewport ? (
          <Sheet
            open={rightPanel !== "closed"}
            side="right"
            title={
              rightPanel === "search"
                ? t("Tìm nội dung PDF")
                : rightPanel === "vision"
                  ? "Luna Vision"
                  : t("Trợ lý AI & Trích dẫn")
            }
            onClose={() => setRightPanel("closed")}
          >
            <div className="-m-4 h-[calc(100dvh-64px)]">
              {rightPanel === "search" ? (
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
              ) : rightPanel === "vision" ? (
                <VisionPanel
                  versionId={activeVersion.id}
                  csrfToken={session.csrf_token}
                  inventory={visionInventory}
                  loadingInventory={visionLoading}
                  onRefreshInventory={() => refreshVisionInventory()}
                  onHighlightTarget={(target) => {
                    setHighlight(target);
                    setCurrentPage(target.page_number);
                    setMobileTab("original");
                    setRightPanel("closed");
                  }}
                  onVisionContentUpdated={handleVisionContentUpdated}
                  onQuotaChanged={() => void syncQuotaAndOperations()}
                  onAccessError={handleApiAccessError}
                  onReadOnlyDismiss={() => {
                    setVisionPromptDismissed(true);
                    setRightPanel("closed");
                  }}
                />
              ) : (
                <AssistantPanel
                  versions={detail.versions}
                  activeVersion={activeVersion}
                  progress={progress}
                  citations={citations}
                  extractedPages={extractedPages}
                  verifiedCitation={verifiedCitation}
                  models={models}
                  selectedModel={selectedModel}
                  quota={quota}
                  operations={operations}
                  aiSubmitting={aiSubmitting}
                  aiError={aiError}
                  retryHint={
                    pendingRetry
                      ? {
                          label: pendingRetry.operationType,
                          idempotencyKey: pendingRetry.idempotencyKey,
                        }
                      : null
                  }
                  onSelectModel={setSelectedModel}
                  onSelectVersion={(v) => void handleSelectVersion(v)}
                  onInspectCitation={(c) => void handleInspectCitation(c)}
                  onRefreshProgress={() => void handleRefreshProgress()}
                  onRunTranslate={() =>
                    void executeAiOperation("translate", "", selectedModel)
                  }
                  onRunQa={(promptText) =>
                    void executeAiOperation("qa", promptText, selectedModel)
                  }
                  onRetryPending={() => {
                    if (!pendingRetry) return;
                    void executeAiOperation(
                      pendingRetry.operationType,
                      pendingRetry.prompt,
                      pendingRetry.model,
                      pendingRetry.idempotencyKey,
                    );
                  }}
                  onCancelOperation={(opId) => void handleCancelOperation(opId)}
                  onRefreshQuota={() => void syncQuotaAndOperations()}
                />
              )}
            </div>
          </Sheet>
        ) : null}
      </div>

      <Toast message={toast} onClose={() => setToast("")} />
    </div>
  );
}
