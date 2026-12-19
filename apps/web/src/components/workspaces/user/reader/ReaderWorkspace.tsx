"use client";
import { workspaceText } from "@/lib/workspace-copy";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  MoreHorizontal,
  Bot,
  FileText,
  Layers,
  LogOut,
  Maximize2,
  Minimize2,
  ShieldAlert,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  Badge,
  Button,
  LoadingState,
  Sheet,
  Toast,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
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
  UserQuotaResponse,
  UserWorkspaceResponse,
  TranslationBlock,
  apiFetch,
  cancelAiOperation,
  createAiOperation,
  documentVersionContentUrl,
  fetchCitation,
  fetchDocumentDetail,
  fetchUserQuota,
  fetchUserUsageHistory,
  fetchVersionCitations,
  fetchVersionPages,
  fetchVersionProgress,
} from "@/lib/api";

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
import { UserTopBar } from "../UserTopBar";
import { TranslationPanel } from "./TranslationPanel";
import { AssistantPanel } from "./AssistantPanel";
import { PdfCanvasViewer } from "./PdfCanvasViewer";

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
  const [rightOpen, setRightOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState("original");
  const [highlight, setHighlight] = useState<TranslationBlock | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [toast, setToast] = useState("");

  const abortRef = useRef<AbortController | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const wipeSensitiveState = useCallback(() => {
    abortRef.current?.abort();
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
          const preferredVersion =
            docRes.latest_version?.status === "failed" &&
            docRes.latest_ready_version
              ? docRes.latest_ready_version
              : (docRes.latest_version ?? docRes.versions[0] ?? null);
          setActiveVersion(preferredVersion);
          setProgress(docRes.latest_progress);
          setCitations(docRes.citations);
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

  // Poll progress & extracted page checkpoints while active version is still running.
  const activeVersionId = activeVersion?.id ?? null;
  const activeProgressStatus = progress?.status ?? null;
  useEffect(() => {
    if (
      !activeVersionId ||
      (activeProgressStatus !== "queued" &&
        activeProgressStatus !== "running" &&
        activeProgressStatus !== "retry_wait")
    ) {
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const [latestProg, pagesRes] = await Promise.all([
          fetchVersionProgress(activeVersionId, controller.signal),
          fetchVersionPages(activeVersionId, controller.signal).catch(
            () => null,
          ),
        ]);
        if (cancelled) return;
        setProgress(latestProg);
        if (pagesRes) setExtractedPages(pagesRes.pages);
      } catch (err: unknown) {
        if (!cancelled && err instanceof ApiError) handleApiAccessError(err);
      }
    }, 1500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    activeVersionId,
    activeProgressStatus,
    progress?.pages_processed,
    handleApiAccessError,
  ]);

  const handleSelectVersion = useCallback(
    async (version: DocumentVersionItem) => {
      setActiveVersion(version);
      setVerifiedCitation(null);
      setCurrentPage(1);
      const controller = new AbortController();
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
        setProgress(progRes);
        setCitations(citRes.citations);
        setExtractedPages(pagesRes.pages);
      } catch (err: unknown) {
        if (err instanceof ApiError) handleApiAccessError(err);
      }
    },
    [handleApiAccessError],
  );

  const handleRefreshProgress = useCallback(async () => {
    if (!activeVersion) return;
    try {
      const latest = await fetchVersionProgress(activeVersion.id);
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
        const verified = await fetchCitation(citation.id);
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

  const syncQuotaAndOperations = useCallback(async () => {
    if (!detail) return;
    try {
      const [quotaRes, usageRes] = await Promise.all([
        fetchUserQuota(),
        fetchUserUsageHistory({ limit: 50 }),
      ]);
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
    }
  }, [detail, activeVersion, handleApiAccessError]);

  // Synchronize balance & AI operations across two windows when tab regains focus.
  useEffect(() => {
    const onFocusOrVisible = () => {
      if (document.visibilityState === "hidden") return;
      void syncQuotaAndOperations();
    };
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);
    // Some desktop/browser shells do not emit focus when switching windows.
    // A bounded read-only refresh also picks up worker settlement from another tab.
    const timer = window.setInterval(onFocusOrVisible, 3000);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
    };
  }, [syncQuotaAndOperations]);

  const executeAiOperation = useCallback(
    async (
      operationType: "qa" | "translate",
      prompt: string,
      modelName: string,
      existingKey?: string,
    ) => {
      if (!activeVersion) return;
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
          },
        );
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
        setAiSubmitting(false);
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
      <UserTopBar session={session} logout={handleLogout} />
      {/* Main Column: Top Document Tab Bar + Resizable Split Workspace */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* B. Top Document Bar */}
        <header className="flex h-13 shrink-0 items-center justify-between gap-3 border-b border-border bg-surface px-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            {/* Active Document Tab Pill */}
            <div className="inline-flex min-w-0 max-w-[340px] items-center gap-2 text-sm font-medium text-ink">
              <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{detail.document.title}</span>
              <span className="font-mono text-[10px] opacity-80">
                v{activeVersion.version_number}
              </span>
            </div>
            <span className="hidden truncate border-l border-border pl-3 text-xs text-ink-muted xl:inline">
              {detail.notebook?.title ?? ""}
            </span>
          </div>

          {/* Page & Zoom Controls */}
          <div className="flex shrink-0 items-center gap-1.5">
            <div className="flex items-center gap-1 px-1 text-xs">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                aria-label={t("Trang trước")}
                className="inline-flex h-6 w-6 items-center justify-center rounded text-ink-secondary hover:bg-surface disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <span className="px-1.5 font-mono text-[11px] text-ink">
                {currentPage} / {pageCount}
              </span>
              <button
                type="button"
                disabled={currentPage >= pageCount}
                onClick={() =>
                  setCurrentPage((p) => Math.min(pageCount, p + 1))
                }
                aria-label={t("Trang sau")}
                className="inline-flex h-6 w-6 items-center justify-center rounded text-ink-secondary hover:bg-surface disabled:opacity-40"
              >
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="hidden items-center gap-1 border-l border-border px-2 text-xs md:flex">
              <button
                type="button"
                disabled={zoom <= 75}
                onClick={() => setZoom((z) => Math.max(75, z - 25))}
                aria-label={t("Thu nhỏ")}
                className="inline-flex h-6 w-6 items-center justify-center rounded text-ink-secondary hover:bg-surface disabled:opacity-40"
              >
                <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <span className="min-w-[40px] text-center font-mono text-[11px] text-ink">
                {zoom}%
              </span>
              <button
                type="button"
                disabled={zoom >= 175}
                onClick={() => setZoom((z) => Math.min(175, z + 25))}
                aria-label={t("Phóng to")}
                className="inline-flex h-6 w-6 items-center justify-center rounded text-ink-secondary hover:bg-surface disabled:opacity-40"
              >
                <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  aria-label={t("Công cụ PDF và trợ lý")}
                  className="flex h-9 w-9 items-center justify-center rounded-md text-ink-secondary hover:bg-canvas"
                >
                  <MoreHorizontal size={20} aria-hidden />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setShowThumbnails((v) => !v)}>
                  <Layers size={15} aria-hidden />
                  {showThumbnails
                    ? t("Ẩn trang thu nhỏ")
                    : t("Hiện trang thu nhỏ")}
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <a
                    href={documentVersionContentUrl(activeVersion.id, true)}
                    download
                  >
                    <Download size={15} aria-hidden />
                    {t("Tải PDF gốc")}
                  </a>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={toggleFullscreen}>
                  {isFullscreen ? (
                    <Minimize2 size={15} aria-hidden />
                  ) : (
                    <Maximize2 size={15} aria-hidden />
                  )}
                  {isFullscreen ? t("Thoát toàn màn hình") : t("Toàn màn hình")}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setRightOpen(true)}>
                  <Bot size={15} aria-hidden />
                  {t("Mở trợ lý AI")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        <div className="shrink-0 border-b border-border bg-surface md:hidden">
          <div
            role="tablist"
            aria-label={t("Nội dung đọc")}
            className="flex w-full bg-surface px-3"
          >
            <button
              role="tab"
              aria-selected={mobileTab === "original"}
              onClick={() => setMobileTab("original")}
              className={`flex-1 border-b-2 py-3 text-sm ${mobileTab === "original" ? "border-primary font-medium text-primary" : "border-transparent text-ink-muted"}`}
            >
              {t("Gốc")}
            </button>
            <button
              role="tab"
              aria-selected={mobileTab === "translation"}
              onClick={() => setMobileTab("translation")}
              className={`flex-1 border-b-2 py-3 text-sm ${mobileTab === "translation" ? "border-primary font-medium text-primary" : "border-transparent text-ink-muted"}`}
            >
              {t("Bản dịch")}
            </button>
          </div>
        </div>
        <main
          id="main-content"
          className="grid min-h-0 flex-1 overflow-hidden md:grid-cols-2"
        >
          <div
            className={`h-full min-h-0 min-w-0 overflow-hidden ${mobileTab === "original" ? "block" : "hidden"} md:block`}
            aria-label={t("PDF gốc")}
          >
            <PdfCanvasViewer
              versionId={activeVersion.id}
              zoom={zoom}
              currentPage={currentPage}
              onPagesLoaded={setPageCount}
              onPageSelect={setCurrentPage}
              onAccessError={handleApiAccessError}
              showThumbnails={showThumbnails}
              highlight={highlight}
            />
          </div>
          <div
            className={`h-full min-h-0 min-w-0 overflow-hidden ${mobileTab === "translation" ? "block" : "hidden"} md:block`}
          >
            <TranslationPanel
              key={activeVersion.id}
              versionId={activeVersion.id}
              csrfToken={session.csrf_token}
              currentPage={currentPage}
              pages={extractedPages}
              onBlock={(block) => {
                setHighlight(block);
                setCurrentPage(block.page_number);
                setMobileTab("original");
              }}
              onAccessError={handleApiAccessError}
            />
          </div>
        </main>
        <Sheet
          open={rightOpen}
          side="right"
          title={t("Trợ lý AI & Trích dẫn")}
          onClose={() => setRightOpen(false)}
        >
          <div className="-m-4 h-[calc(100dvh-64px)]">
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
          </div>
        </Sheet>
      </div>

      <Toast message={toast} onClose={() => setToast("")} />
    </div>
  );
}
