"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Layers,
  LogOut,
  Maximize2,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  ShieldAlert,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  Badge,
  Button,
  LoadingState,
  ResizableSplit,
  Toast,
  Tooltip,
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
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, "")}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}
import { LanguageToggle, useLocale } from "@/lib/i18n";
import { ThemeToggle } from "@/lib/theme";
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
  const router = useRouter();

  const [detail, setDetail] = useState<DocumentDetailResponse | null>(null);
  const [activeVersion, setActiveVersion] = useState<DocumentVersionItem | null>(null);
  const [progress, setProgress] = useState<ProcessingProgressItem | null>(null);
  const [citations, setCitations] = useState<CitationItem[]>([]);
  const [extractedPages, setExtractedPages] = useState<ExtractedPageItem[]>([]);
  const [verifiedCitation, setVerifiedCitation] = useState<CitationItem | null>(null);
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
  const [rightOpen, setRightOpen] = useState(true);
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
        router.replace(`/login?reason=${encodeURIComponent(err.code || "session_revoked")}`);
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
        apiFetch<UserWorkspaceResponse>("/api/user/workspace", { signal: controller.signal }).catch(
          () => null,
        ),
        fetchUserQuota(controller.signal).catch(() => null),
        fetchUserUsageHistory({ limit: 50 }, controller.signal).catch(() => null),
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
            docRes.latest_version?.status === "failed" && docRes.latest_ready_version
              ? docRes.latest_ready_version
              : docRes.latest_version ?? docRes.versions[0] ?? null;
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
                  (preferredVersion && op.document_version_id === preferredVersion.id),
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
              err instanceof Error ? err.message : "Không thể tải tài liệu được bảo vệ.",
          });
        });
    }, 0);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [documentId, notebookId, session.user.id, locale, wipeSensitiveState, handleApiAccessError]);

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
          fetchVersionPages(activeVersionId, controller.signal).catch(() => null),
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
  }, [activeVersionId, activeProgressStatus, progress?.pages_processed, handleApiAccessError]);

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
      setToast(locale === "vi" ? "Đã xác minh tiến độ mới nhất từ máy chủ." : "Progress verified.");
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
      void el.requestFullscreen?.().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      void document.exitFullscreen?.().then(() => setIsFullscreen(false)).catch(() => {});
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
    return () => {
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
        generateAiIdempotencyKey(operationType === "translate" ? "ai_tr" : "ai_qa");
      setAiSubmitting(true);
      setAiError("");
      try {
        const result = await createAiOperation(
          {
            operation_type: operationType,
            model: modelName,
            document_version_id: activeVersion.id,
            prompt,
            scope: operationType === "translate" ? "full_document" : `page_${currentPage}`,
            client_source: "web",
          },
          {
            idempotencyKey: key,
            csrfToken: session.csrf_token,
          },
        );
        setPendingRetry(null);
        setOperations((prev) => [result, ...prev.filter((item) => item.id !== result.id)]);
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
            if (err.code === "RESOURCE_NOT_FOUND" || err.code === "ACCESS_REVOKED" || err.status === 401) {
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
    [activeVersion, currentPage, session.csrf_token, syncQuotaAndOperations, handleApiAccessError, locale],
  );

  const handleCancelOperation = useCallback(
    async (operationId: string) => {
      try {
        const updated = await cancelAiOperation(operationId, session.csrf_token);
        setOperations((prev) => prev.map((op) => (op.id === updated.id ? updated : op)));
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
              <span>{locale === "vi" ? "Quay về Thư viện cá nhân" : "Back to Personal Library"}</span>
            </Link>
            <Button variant="secondary" onClick={() => void handleLogout()}>
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>{locale === "vi" ? "Đăng xuất" : "Sign out"}</span>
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
      className="flex h-dvh w-full overflow-hidden bg-canvas text-ink"
    >
      {/* A. Slim Vertical Tool Rail (Ref 03 structure, Lexora Emerald) */}
      <aside
        aria-label={locale === "vi" ? "Thanh công cụ trình đọc" : "Reader tool rail"}
        className="flex w-14 shrink-0 flex-col items-center justify-between border-r border-border bg-surface py-3"
      >
        <div className="flex flex-col items-center gap-2">
          <Tooltip label={locale === "vi" ? "Quay về Thư viện" : "Back to Library"}>
            <Link
              href="/app"
              aria-label={locale === "vi" ? "Quay về Thư viện" : "Back to Library"}
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-primary text-on-primary no-underline shadow-xs transition-colors hover:bg-primary-hover"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </Link>
          </Tooltip>

          <div className="my-1 h-px w-7 bg-border" />

          <Tooltip label={locale === "vi" ? "Xem trang thu nhỏ" : "Toggle thumbnails"}>
            <button
              type="button"
              aria-pressed={showThumbnails}
              aria-label={locale === "vi" ? "Xem trang thu nhỏ" : "Toggle thumbnails"}
              onClick={() => setShowThumbnails((v) => !v)}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-xl transition-colors ${
                showThumbnails
                  ? "bg-primary-soft text-primary"
                  : "text-ink-secondary hover:bg-canvas hover:text-ink"
              }`}
            >
              <Layers className="h-4 w-4" aria-hidden="true" />
            </button>
          </Tooltip>

          <Tooltip label={locale === "vi" ? "Bật/tắt bảng AI & Trích dẫn" : "Toggle AI & Citations panel"}>
            <button
              type="button"
              aria-pressed={rightOpen}
              aria-label={locale === "vi" ? "Bật/tắt bảng trợ lý" : "Toggle assistant panel"}
              onClick={() => setRightOpen((v) => !v)}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-xl transition-colors ${
                rightOpen
                  ? "bg-primary-soft text-primary"
                  : "text-ink-secondary hover:bg-canvas hover:text-ink"
              }`}
            >
              {rightOpen ? (
                <PanelRightClose className="h-4 w-4" aria-hidden="true" />
              ) : (
                <PanelRightOpen className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </Tooltip>

          <Tooltip label={locale === "vi" ? "Tải bản PDF được phép" : "Download authorized PDF"}>
            <a
              href={documentVersionContentUrl(activeVersion.id, true)}
              download
              aria-label={locale === "vi" ? "Tải PDF" : "Download PDF"}
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-ink-secondary transition-colors hover:bg-canvas hover:text-primary"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
            </a>
          </Tooltip>
        </div>

        <div className="flex flex-col items-center gap-2">
          <ThemeToggle />
          <Tooltip label={locale === "vi" ? "Đăng xuất" : "Sign out"}>
            <button
              type="button"
              aria-label={locale === "vi" ? "Đăng xuất" : "Sign out"}
              onClick={() => void handleLogout()}
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-border text-ink-secondary transition-colors hover:border-danger/40 hover:bg-danger-bg hover:text-danger"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
            </button>
          </Tooltip>
        </div>
      </aside>

      {/* Main Column: Top Document Tab Bar + Resizable Split Workspace */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* B. Top Document Bar */}
        <header className="flex h-13 shrink-0 items-center justify-between gap-3 border-b border-border bg-surface px-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            {/* Active Document Tab Pill */}
            <div className="inline-flex max-w-[340px] items-center gap-2 rounded-full border border-primary/35 bg-primary-soft/60 px-3 py-1 text-xs font-semibold text-primary">
              <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-primary" aria-hidden="true" />
              <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{detail.document.title}</span>
              <span className="font-mono text-[10px] opacity-80">
                v{activeVersion.version_number}
              </span>
            </div>
            <span className="hidden truncate text-xs text-ink-muted md:inline">
              {detail.notebook?.title ?? ""}
            </span>
          </div>

          {/* Page & Zoom Controls */}
          <div className="flex shrink-0 items-center gap-1.5">
            <div className="hidden items-center gap-1 rounded-lg border border-border bg-surface-muted px-1.5 py-0.5 text-xs sm:flex">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                aria-label="Trang trước"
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
                onClick={() => setCurrentPage((p) => Math.min(pageCount, p + 1))}
                aria-label="Trang sau"
                className="inline-flex h-6 w-6 items-center justify-center rounded text-ink-secondary hover:bg-surface disabled:opacity-40"
              >
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="hidden items-center gap-1 rounded-lg border border-border bg-surface-muted px-1.5 py-0.5 text-xs md:flex">
              <button
                type="button"
                disabled={zoom <= 75}
                onClick={() => setZoom((z) => Math.max(75, z - 25))}
                aria-label="Thu nhỏ"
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
                aria-label="Phóng to"
                className="inline-flex h-6 w-6 items-center justify-center rounded text-ink-secondary hover:bg-surface disabled:opacity-40"
              >
                <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? "Thoát toàn màn hình" : "Toàn màn hình"}
              className="hidden h-8 w-8 items-center justify-center rounded-lg border border-border text-ink-secondary hover:bg-canvas sm:inline-flex"
            >
              {isFullscreen ? (
                <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>

            <LanguageToggle compact />
          </div>
        </header>

        {/* C & D. Resizable Split View: PDF Reading Canvas + AI/Citations Panel */}
        <main id="main-content" className="min-h-0 flex-1 overflow-hidden">
          <ResizableSplit
            rightOpen={rightOpen}
            defaultRightPercent={31}
            left={
              <div className="flex h-full min-h-0 flex-col bg-surface">
                <PdfCanvasViewer
                  versionId={activeVersion.id}
                  zoom={zoom}
                  currentPage={currentPage}
                  onPagesLoaded={setPageCount}
                  onPageSelect={setCurrentPage}
                  onAccessError={handleApiAccessError}
                  showThumbnails={showThumbnails}
                />
              </div>
            }
            right={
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
                onRunTranslate={() => void executeAiOperation("translate", "", selectedModel)}
                onRunQa={(promptText) => void executeAiOperation("qa", promptText, selectedModel)}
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
            }
          />
        </main>
      </div>

      <Toast message={toast} onClose={() => setToast("")} />
    </div>
  );
}
