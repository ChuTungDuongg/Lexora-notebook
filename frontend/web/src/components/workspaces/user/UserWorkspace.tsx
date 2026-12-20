"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AccountQuotaPanel } from "./AccountQuotaPanel";
import { AiBehaviourPanel, PersonalStatsPanel, RecentReadingPanel } from "./UserTabsPanels";
import { DonutQuotaCard, SegmentedBarCard } from "../admin/OpsCharts";
import { useSmartRefresh } from "@/lib/useSmartRefresh";
import { workspaceText } from "@/lib/workspace-copy";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ChevronRight,
  FileSearch,
  FolderPlus,
  LayoutGrid,
  List,
  PanelRight,
  Plus,
  Search,
  Upload,
} from "lucide-react";
import {
  Button,
  Dialog,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  Sheet,
  Toast,
} from "@/components/ui";
import {
  AiOperationItem,
  ApiError,
  AuthMeResponse,
  DocumentItem,
  NotebookItem,
  RetrievalHit,
  UploadDocumentResponse,
  UploadUsageSummary,
  UserQuotaResponse,
  UserWorkspaceResponse,
  apiFetch,
  createNotebook,
  fetchDocumentDetail,
  fetchNotebookDocuments,
  fetchNotebooks,
  fetchUploadUsage,
  fetchUserQuota,
  fetchUserUsageHistory,
  fetchVersionProgress,
  renameNotebook,
} from "@/lib/api";
import { useLocale } from "@/lib/i18n";
import { getChatStore } from "@/lib/chat-store";
import {
  clearPendingRetrievalTarget,
  setPendingRetrievalTarget,
} from "@/lib/retrieval-handoff";
import { cn, formatBytes } from "@/lib/utils";
import { DocumentInfoPanel } from "./DocumentInfoPanel";
import { DocumentList } from "./DocumentList";
import type { UserNavSection } from "./LibrarySidebar";
import { UserTopBar } from "./UserTopBar";
import { NotebookFolder } from "./NotebookFolder";
import { ReleaseCheck } from "./ReleaseCheck";
import { UploadPdfDialog } from "./UploadPdfDialog";
import { RetrievalSearchPanel } from "./reader/RetrievalSearchPanel";

type SortKey = "updated_desc" | "title_asc" | "docs_desc";
type WorkspaceSection = Exclude<UserNavSection, "chat">;

function parseWorkspaceSection(value: string | null): WorkspaceSection {
  switch (value) {
    case "library":
    case "recent":
    case "stats":
    case "ai-settings":
    case "account":
    case "desktop":
      return value;
    default:
      return "library";
  }
}

export function UserWorkspace({
  session,
  logout,
}: {
  session: AuthMeResponse;
  logout: () => Promise<void>;
}) {
  const { locale } = useLocale();
  const router = useRouter();
  const searchParams = useSearchParams();
  const t = (text: string) => workspaceText(locale, text);
  const section: WorkspaceSection = useMemo(
    () => parseWorkspaceSection(searchParams.get("section")),
    [searchParams],
  );
  const [workspaceData, setWorkspaceData] =
    useState<UserWorkspaceResponse | null>(null);
  const [notebooks, setNotebooks] = useState<NotebookItem[]>([]);
  const [allDocuments, setAllDocuments] = useState<DocumentItem[]>([]);
  const [notebookDocs, setNotebookDocs] = useState<DocumentItem[]>([]);
  const [activeNotebookId, setActiveNotebookId] = useState<string | null>(null);
  const [selectedNotebookId, setSelectedNotebookId] = useState<string | null>(
    null,
  );
  const [selectedDocument, setSelectedDocument] = useState<DocumentItem | null>(
    null,
  );

  const [loading, setLoading] = useState(true);
  const [docsLoading, setDocsLoading] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");

  const [search, setSearch] = useState("");
  const [searchMode, setSearchMode] = useState<"filename" | "content">(
    "filename",
  );
  const [sortBy, setSortBy] = useState<SortKey>("updated_desc");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [infoOpen, setInfoOpen] = useState(false);
  const [mobileInfoOpen, setMobileInfoOpen] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [renameTarget, setRenameTarget] = useState<NotebookItem | null>(null);
  const [renameTitle, setRenameTitle] = useState("");
  const [renameDesc, setRenameDesc] = useState("");

  const [addPdfOpen, setAddPdfOpen] = useState(false);
  const [releaseOpen, setReleaseOpen] = useState(false);
  const [selectedModel, setSelectedModel] = useState("Lexora AI");
  const [uploadUsage, setUploadUsage] = useState<UploadUsageSummary | null>(
    null,
  );
  const [quota, setQuota] = useState<UserQuotaResponse | null>(null);
  const [usageHistory, setUsageHistory] = useState<AiOperationItem[]>([]);

  const abortRef = useRef<AbortController | null>(null);

  const navigateToSection = useCallback(
    (next: UserNavSection) => {
      if (next === "chat") {
        router.push("/app/chat");
        return;
      }
      setActiveNotebookId(null);
      setSelectedDocument(null);
      const currentParam = searchParams.get("section");
      if (
        parseWorkspaceSection(currentParam) === next &&
        currentParam === next
      ) {
        return;
      }
      router.push(`/app?section=${encodeURIComponent(next)}`, {
        scroll: false,
      });
    },
    [router, searchParams],
  );

  const clearAccountState = useCallback(() => {
    abortRef.current?.abort();
    clearPendingRetrievalTarget();
    setWorkspaceData(null);
    setNotebooks([]);
    setAllDocuments([]);
    setNotebookDocs([]);
    setActiveNotebookId(null);
    setSelectedNotebookId(null);
    setSelectedDocument(null);
    setUploadUsage(null);
    setQuota(null);
    setUsageHistory([]);
    setSearch("");
    setSearchMode("filename");
  }, []);

  const loadLibrary = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError("");
    try {
      const [ws, nbRes, usageRes, quotaRes, historyRes] = await Promise.all([
        apiFetch<UserWorkspaceResponse>("/api/user/workspace", {
          signal: controller.signal,
        }),
        fetchNotebooks({ limit: 100 }, controller.signal),
        fetchUploadUsage(controller.signal).catch(() => null),
        fetchUserQuota(controller.signal).catch(() => null),
        fetchUserUsageHistory({ limit: 30 }, controller.signal).catch(
          () => null,
        ),
      ]);
      if (controller.signal.aborted) return;
      setWorkspaceData(ws);
      setNotebooks(nbRes.notebooks);
      setAllDocuments(ws.documents ?? []);
      setUploadUsage(usageRes);
      setQuota(quotaRes);
      setUsageHistory(historyRes?.operations ?? []);
      setSelectedNotebookId((prev) =>
        prev && nbRes.notebooks.some((n) => n.id === prev)
          ? prev
          : (nbRes.notebooks.find((n) => n.document_count > 0)?.id ??
            nbRes.notebooks[0]?.id ??
            null),
      );
    } catch (err: unknown) {
      if (controller.signal.aborted) return;
      if (err instanceof ApiError && err.status === 401) {
        clearAccountState();
        window.location.replace("/login?reason=session_revoked");
        return;
      }
      setError(
        err instanceof Error
          ? err.message
          : locale === "vi"
            ? "Không thể tải thư viện tài liệu."
            : "Unable to load personal library.",
      );
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [clearAccountState, locale]);

  // Reset & reload cleanly whenever authenticated user changes.
  useEffect(() => {
    const timer = setTimeout(() => {
      clearAccountState();
      void loadLibrary();
    }, 0);
    return () => {
      clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [session.user.id, clearAccountState, loadLibrary]);

  const refreshQuota = useCallback(async (signal:AbortSignal) => {
    const [result, uploads, history] = await Promise.all([fetchUserQuota(signal), fetchUploadUsage(signal), fetchUserUsageHistory({limit:30},signal)]);
    if (!signal.aborted) { setQuota(result); setUploadUsage(uploads); setUsageHistory(history.operations); }
  }, []);
  useSmartRefresh(refreshQuota, false, session.user.id);

  // Load documents for the currently opened notebook.
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      if (!activeNotebookId) {
        setNotebookDocs([]);
        setDocsLoading(false);
        return;
      }
      setDocsLoading(true);
      fetchNotebookDocuments(
        activeNotebookId,
        { limit: 100 },
        controller.signal,
      )
        .then((res) => {
          if (controller.signal.aborted) return;
          setNotebookDocs(res.documents);
          setSelectedDocument(res.documents[0] ?? null);
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return;
          if (
            err instanceof ApiError &&
            (err.status === 403 || err.status === 404)
          ) {
            setActiveNotebookId(null);
            setNotebookDocs([]);
            setSelectedDocument(null);
            setToast(err.message);
            return;
          }
          setError(
            err instanceof Error
              ? err.message
              : "Không thể tải tài liệu của notebook.",
          );
        })
        .finally(() => {
          if (!controller.signal.aborted) setDocsLoading(false);
        });
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [activeNotebookId]);

  // Controlled background polling for any pending/processing documents (single loop, slows when tab hidden).
  const activeVersionIdsKey = useMemo(() => {
    const combined = [...allDocuments, ...notebookDocs];
    const seen = new Set<string>();
    for (const d of combined) {
      if (
        d.latest_version_id &&
        (d.status === "pending" ||
          d.status === "processing" ||
          d.progress_status === "queued" ||
          d.progress_status === "running" ||
          d.progress_status === "retry_wait")
      ) {
        seen.add(d.latest_version_id);
      }
    }
    return [...seen].sort().join(",");
  }, [allDocuments, notebookDocs]);

  useEffect(() => {
    if (!activeVersionIdsKey) return;
    const versionIds = activeVersionIdsKey.split(",").filter(Boolean);
    if (!versionIds.length) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const controller = new AbortController();

    const pollOnce = async () => {
      if (document.hidden) { timer=setTimeout(()=>void pollOnce(),4000); return; }
      let anyFinished = false;
      for (const vid of versionIds) {
        if (cancelled) return;
        try {
          const prog = await fetchVersionProgress(vid, controller.signal);
          if (cancelled) return;
          const mappedDocStatus =
            prog.status === "completed"
              ? "ready"
              : prog.status === "failed"
                ? "failed"
                : prog.status === "running" || prog.status === "retry_wait"
                  ? "processing"
                  : "pending";
          if (prog.status === "completed" || prog.status === "failed") {
            anyFinished = true;
          }
          const applyPatch = (list: DocumentItem[]) =>
            list.map((doc) =>
              doc.latest_version_id === vid
                ? {
                    ...doc,
                    status: mappedDocStatus as DocumentItem["status"],
                    progress_status: prog.status,
                    progress_percent: prog.progress,
                    pages_processed: prog.pages_processed,
                    page_count: prog.total_pages || doc.page_count,
                  }
                : doc,
            );
          setAllDocuments(applyPatch);
          setNotebookDocs(applyPatch);
          setSelectedDocument((prev) =>
            prev && prev.latest_version_id === vid
              ? {
                  ...prev,
                  status: mappedDocStatus as DocumentItem["status"],
                  progress_status: prog.status,
                  progress_percent: prog.progress,
                  pages_processed: prog.pages_processed,
                }
              : prev,
          );
        } catch (err: unknown) {
          if (err instanceof ApiError && err.status === 401) {
            clearAccountState();
            window.location.replace("/login?reason=session_revoked");
            return;
          }
        }
      }
      if (!cancelled) {
        if (anyFinished) {
          void loadLibrary();
          return;
        }
        const delay =
          typeof document !== "undefined" && document.hidden ? 10000 : 4000;
        timer = setTimeout(() => void pollOnce(), delay);
      }
    };

    timer = setTimeout(() => void pollOnce(), 1200);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      controller.abort();
    };
  }, [activeVersionIdsKey, clearAccountState, loadLibrary]);

  const handleUploaded = useCallback(
    (result: UploadDocumentResponse) => {
      if (section !== "library") {
        router.push("/app?section=library", { scroll: false });
      }
      setActiveNotebookId(result.notebook_id);
      setSelectedNotebookId(result.notebook_id);
      setToast(
        result.reused
          ? locale === "vi"
            ? `Đã tái sử dụng bản PDF "${result.title}" (${result.job_id}) — không tạo bản trùng.`
            : `Reused existing PDF "${result.title}" (${result.job_id}) — no duplicate created.`
          : locale === "vi"
            ? `Đã tiếp nhận "${result.title}" (${result.page_count} trang · ${result.job_id}). Đang xử lý nền.`
            : `Accepted "${result.title}" (${result.page_count} pages · ${result.job_id}). Processing in background.`,
      );
      void loadLibrary();
      fetchNotebookDocuments(result.notebook_id, { limit: 100 })
        .then((res) => {
          setNotebookDocs(res.documents);
          const created = res.documents.find(
            (d) => d.id === result.document_id,
          );
          if (created) setSelectedDocument(created);
        })
        .catch(() => {});
    },
    [loadLibrary, locale, router, section],
  );

  const handleLogout = useCallback(async () => {
    clearAccountState();
    getChatStore().wipeAll();
    await logout();
  }, [clearAccountState, logout]);

  const currentActiveNotebookId =
    section === "library" ? activeNotebookId : null;

  const activeNotebook = useMemo(
    () => notebooks.find((n) => n.id === currentActiveNotebookId) ?? null,
    [notebooks, currentActiveNotebookId],
  );

  const selectedNotebook = useMemo(
    () =>
      notebooks.find(
        (n) => n.id === (currentActiveNotebookId ?? selectedNotebookId),
      ) ?? null,
    [notebooks, currentActiveNotebookId, selectedNotebookId],
  );

  const filteredNotebooks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? notebooks.filter(
          (n) =>
            n.title.toLowerCase().includes(q) ||
            n.description.toLowerCase().includes(q) ||
            allDocuments.some(
              (d) =>
                d.notebook_id === n.id && d.title.toLowerCase().includes(q),
            ),
        )
      : [...notebooks];

    list.sort((a, b) => {
      if (sortBy === "title_asc") return a.title.localeCompare(b.title, "vi");
      if (sortBy === "docs_desc") return b.document_count - a.document_count;
      return b.updated_at - a.updated_at;
    });
    return list;
  }, [notebooks, allDocuments, search, sortBy]);

  const filteredDocuments = useMemo(() => {
    const base = activeNotebookId ? notebookDocs : allDocuments;
    const q = search.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (d) =>
        d.title.toLowerCase().includes(q) ||
        d.original_filename.toLowerCase().includes(q) ||
        d.category.toLowerCase().includes(q),
    );
  }, [activeNotebookId, notebookDocs, allDocuments, search]);

  const totalStorageBytes = useMemo(
    () => notebooks.reduce((sum, nb) => sum + (nb.total_file_size || 0), 0),
    [notebooks],
  );

  async function handleCreateNotebook() {
    const title = newTitle.trim();
    if (!title) return;
    setSubmitting(true);
    try {
      const created = await createNotebook(
        { title, description: newDesc.trim() },
        session.csrf_token,
      );
      setNotebooks((prev) => [created, ...prev]);
      setSelectedNotebookId(created.id);
      setNewTitle("");
      setNewDesc("");
      setCreateOpen(false);
      setToast(
        locale === "vi"
          ? `Đã tạo notebook "${created.title}".`
          : `Created notebook "${created.title}".`,
      );
    } catch (err: unknown) {
      setToast(err instanceof Error ? err.message : "Không thể tạo notebook.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRenameNotebook() {
    if (!renameTarget || !renameTitle.trim()) return;
    setSubmitting(true);
    try {
      const updated = await renameNotebook(
        renameTarget.id,
        { title: renameTitle.trim(), description: renameDesc.trim() },
        session.csrf_token,
      );
      setNotebooks((prev) =>
        prev.map((n) => (n.id === updated.id ? updated : n)),
      );
      setRenameTarget(null);
      setToast(
        locale === "vi" ? "Đã cập nhật tên notebook." : "Notebook renamed.",
      );
    } catch (err: unknown) {
      setToast(
        err instanceof Error ? err.message : "Không thể đổi tên notebook.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  const handleOpenRetrievalHit = useCallback(
    async (hit: RetrievalHit) => {
      try {
        let targetNotebookId =
          hit.notebook_id ??
          allDocuments.find((d) => d.id === hit.document_id)?.notebook_id ??
          notebookDocs.find((d) => d.id === hit.document_id)?.notebook_id;
        if (!targetNotebookId) {
          const detail = await fetchDocumentDetail(hit.document_id);
          targetNotebookId = detail.document.notebook_id;
        }
        setPendingRetrievalTarget(session.user.id, hit.document_id, hit);
        router.push(
          `/app/notebooks/${encodeURIComponent(targetNotebookId)}/documents/${encodeURIComponent(hit.document_id)}`,
        );
      } catch (err: unknown) {
        if (err instanceof ApiError && err.status === 401) {
          clearAccountState();
          window.location.replace("/login?reason=session_revoked");
          return;
        }
        setToast(
          err instanceof Error
            ? err.message
            : locale === "vi"
              ? "Không thể mở tài liệu nguồn."
              : "Unable to open source document.",
        );
      }
    },
    [allDocuments, notebookDocs, session.user.id, router, clearAccountState, locale],
  );

  const openNotebook = useCallback(
    (notebookId: string) => {
      if (section !== "library") {
        router.push("/app?section=library", { scroll: false });
      }
      setActiveNotebookId(notebookId);
      setSelectedNotebookId(notebookId);
      setSelectedDocument(null);
    },
    [router, section],
  );

  if (error) {
    return (
      <div className="min-h-screen bg-canvas p-6">
        <ErrorState message={error} onRetry={() => void loadLibrary()} />
      </div>
    );
  }

  if (loading && !workspaceData) {
    return (
      <div className="min-h-screen bg-canvas p-6">
        <LoadingState />
      </div>
    );
  }

  return (
    <div className="lexora-user-shell flex h-dvh w-full flex-col overflow-hidden bg-canvas text-ink">
      <UserTopBar
        session={session}
        section={section}
        notebooks={notebooks}
        activeNotebookId={currentActiveNotebookId}
        onSection={navigateToSection}
        onNotebook={openNotebook}
        logout={handleLogout}
      />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Center Main Workspace */}
        <main
          id="main-content"
          className="flex min-w-0 flex-1 flex-col overflow-hidden bg-transparent"
        >
          {/* Notebook context is shown only inside a notebook. */}
          {section === "library" && activeNotebook ? (
            <header className="flex h-12 shrink-0 items-center border-b border-border bg-surface/90 px-4 backdrop-blur-sm lg:px-8">
              <div className="mx-auto flex w-full max-w-6xl items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setActiveNotebookId(null);
                    setSelectedDocument(null);
                  }}
                  aria-label={
                    locale === "vi"
                      ? "Quay lại danh sách notebook"
                      : "Back to notebooks"
                  }
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-secondary transition-colors hover:bg-canvas hover:text-ink"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                </button>

                <nav
                  aria-label="Breadcrumb"
                  className="flex min-w-0 items-center gap-1.5 text-xs text-ink-muted"
                >
                  <button
                    type="button"
                    onClick={() => navigateToSection("library")}
                    className="truncate font-medium text-ink-secondary hover:text-primary"
                  >
                    {locale === "vi" ? t("Thư viện") : "Library"}
                  </button>
                  <ChevronRight
                    className="h-3.5 w-3.5 shrink-0 opacity-60"
                    aria-hidden="true"
                  />
                  <span className="truncate font-semibold text-ink">
                    {activeNotebook.title}
                  </span>
                </nav>
              </div>
            </header>
          ) : null}

          {/* Scrollable Content Region */}
          <div className="flex-1 overflow-y-auto px-4 py-6 lg:px-8">
            {section === "library" ? (
              <div className="mx-auto max-w-6xl space-y-5">
                {/* Page Title & Actions */}
                <div className="rounded-2xl border border-border bg-surface p-5 shadow-xs sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <span className="inline-flex rounded-full bg-primary-soft px-2.5 py-0.5 text-[11px] font-semibold text-primary">
                      Lexora Studio
                    </span>
                    <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
                      {activeNotebook
                        ? activeNotebook.title
                        : locale === "vi"
                          ? t("Thư viện cá nhân")
                          : "Personal library"}
                    </h1>
                    <p className="mt-1 text-sm text-ink-muted">
                      {activeNotebook
                        ? activeNotebook.description ||
                          `${activeNotebook.document_count} ${locale === "vi" ? "tài liệu" : "documents"} · ${formatBytes(activeNotebook.total_file_size)}`
                        : locale === "vi"
                          ? `${notebooks.length} notebook · ${allDocuments.length} tài liệu riêng tư`
                          : `${notebooks.length} private notebooks · ${allDocuments.length} account-isolated documents`}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      aria-label={t("Bật tắt bảng thông tin")}
                      aria-pressed={infoOpen}
                      title={t("Xem chi tiết tài liệu hoặc notebook đang chọn")}
                      onClick={() => {
                        if (window.innerWidth < 1280) setMobileInfoOpen(true);
                        else setInfoOpen((v) => !v);
                      }}
                      className={cn(
                        "inline-flex min-h-10 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors",
                        infoOpen
                          ? "border-primary/40 bg-primary-soft text-primary"
                          : "border-border bg-surface text-ink-secondary hover:border-primary/40 hover:bg-canvas hover:text-ink",
                      )}
                    >
                      <PanelRight className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{locale === "vi" ? "Chi tiết" : "Inspector"}</span>
                    </button>
                    <Button
                      variant="secondary"
                      onClick={() => setCreateOpen(true)}
                      className="!min-h-10 !rounded-xl !px-3.5 !text-xs"
                    >
                      <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {locale === "vi" ? t("Tạo notebook") : "New notebook"}
                      </span>
                    </Button>
                    <Button
                      onClick={() => setAddPdfOpen(true)}
                      className="!min-h-10 !rounded-xl !px-4 !text-xs shadow-xs"
                    >
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{locale === "vi" ? t("Thêm PDF") : "Upload PDF"}</span>
                    </Button>
                  </div>
                </div>
                </div>

                {/* Budget Quota Left (Donut Pie Chart) + Equal-Height Library Summary */}
                {!activeNotebook ? (() => {
                  const readyCount = allDocuments.filter((d) => d.status === "ready").length;
                  const processingCount = allDocuments.filter((d) => d.status === "processing" || d.status === "pending").length;
                  const failedCount = allDocuments.filter((d) => d.status === "failed").length;
                  const totalPages = allDocuments.reduce((sum, d) => sum + (d.page_count || d.pages || 0), 0);
                  const pctLeft =
                    quota && quota.plan_tokens > 0
                      ? Math.round((quota.available_tokens / quota.plan_tokens) * 100)
                      : 100;
                  const continueDocs = allDocuments.slice(0, 3);
                  const cardThemes = [
                    {
                      bg: "bg-surface border-border hover:border-primary/45",
                      cover: "from-blue-600 via-indigo-600 to-slate-900",
                    },
                    {
                      bg: "bg-surface border-border hover:border-primary/45",
                      cover: "from-orange-500 via-rose-500 to-slate-900",
                    },
                    {
                      bg: "bg-surface border-border hover:border-primary/45",
                      cover: "from-indigo-600 via-violet-600 to-slate-900",
                    },
                  ];
                  const nbMap = new Map(notebooks.map((nb) => [nb.id, nb.title]));

                  return (
                    <div className="space-y-6">
                      <div className="grid items-stretch gap-4 lg:grid-cols-12">
                        {quota ? (
                          <button
                            type="button"
                            onClick={() => navigateToSection("account")}
                            data-testid="library-quota-summary"
                            className="h-full text-left transition-transform hover:-translate-y-0.5 lg:col-span-6"
                          >
                            <DonutQuotaCard
                              title={locale === "vi" ? "Hạn mức Token còn lại · Mô phỏng" : "Budget Quota Left · Mock"}
                              centerValue={`${pctLeft}%`}
                              centerLabel={locale === "vi" ? "còn lại" : "left"}
                              footerNote={locale === "vi" ? "Chi tiết sổ token →" : "Token ledger →"}
                              segments={[
                                { label: locale === "vi" ? "Khả dụng" : "Available", value: quota.available_tokens, color: "#2563EB" },
                                { label: locale === "vi" ? "Đã chốt" : "Settled", value: quota.settled_tokens, color: "#10B981" },
                                { label: locale === "vi" ? "Đang giữ" : "Held", value: quota.held_tokens, color: "#F59E0B" },
                              ]}
                            />
                          </button>
                        ) : null}
                        <div className={quota ? "h-full lg:col-span-6" : "h-full lg:col-span-12"}>
                          <div className="h-full [&>div]:h-full">
                            <SegmentedBarCard
                              title={
                                locale === "vi"
                                  ? `Trạng thái thư viện · ${totalPages} trang`
                                  : `Library status · ${totalPages} pages`
                              }
                              unit="PDF"
                              segments={[
                                { label: locale === "vi" ? "Sẵn sàng" : "Ready", value: readyCount, color: "#2563EB" },
                                { label: locale === "vi" ? "Đang xử lý" : "Processing", value: processingCount, color: "#F59E0B" },
                                { label: locale === "vi" ? "Cần kiểm tra" : "Failed", value: failedCount, color: "#EF4444" },
                              ]}
                            />
                          </div>
                        </div>
                      </div>

                      {continueDocs.length > 0 ? (
                        <section aria-label={locale === "vi" ? "Đọc tiếp" : "Continue reading"} className="space-y-3">
                          <h2 className="text-base font-semibold tracking-tight text-ink">
                            {locale === "vi" ? "Đọc tiếp" : "Continue reading"}
                          </h2>
                          <div className="grid gap-4 md:grid-cols-3">
                            {continueDocs.map((doc, idx) => {
                              const theme = cardThemes[idx % cardThemes.length];
                              const pages = doc.page_count || doc.pages || 1;
                              const pct = doc.progress_percent ?? (doc.status === "ready" ? 100 : 25);
                              const nbName = nbMap.get(doc.notebook_id) || "Notebook";
                              return (
                                <Link
                                  key={doc.id}
                                  href={`/app/notebooks/${doc.notebook_id}/documents/${doc.id}`}
                                  className={`group flex items-center gap-4 rounded-2xl border p-4 no-underline transition-all hover:-translate-y-0.5 hover:shadow-md ${theme.bg}`}
                                >
                                  <div
                                    className={`flex h-24 w-18 shrink-0 flex-col justify-between rounded-xl bg-gradient-to-br p-2.5 text-white shadow-md ${theme.cover}`}
                                  >
                                    <span className="line-clamp-3 text-[10px] leading-tight font-semibold">
                                      {doc.title}
                                    </span>
                                    <span className="font-mono text-[9px] text-white/75">
                                      PDF
                                    </span>
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <p className="truncate text-[11px] font-medium text-ink-muted">
                                      {nbName}
                                    </p>
                                    <h3 className="mt-0.5 truncate text-sm font-semibold text-ink group-hover:text-primary">
                                      {doc.title}
                                    </h3>
                                    <div className="mt-3 flex items-center gap-2">
                                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-border">
                                        <div
                                          className="h-full rounded-full bg-primary"
                                          style={{ width: `${Math.max(8, Math.min(100, pct))}%` }}
                                        />
                                      </div>
                                      <span className="font-mono text-[11px] font-medium text-ink-secondary">
                                        {pct}%
                                      </span>
                                    </div>
                                    <p className="mt-1.5 text-[11px] text-ink-muted">
                                      {locale === "vi" ? `${pages} trang` : `${pages} pages`} ·{" "}
                                      {doc.status === "ready"
                                        ? locale === "vi"
                                          ? "Sẵn sàng"
                                          : "Ready"
                                        : locale === "vi"
                                          ? "Đang xử lý"
                                          : "Processing"}
                                    </p>
                                  </div>
                                </Link>
                              );
                            })}
                          </div>
                        </section>
                      ) : null}
                    </div>
                  );
                })() : null}

                {/* Search, Sort & Grid/List Toolbar */}
                <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface p-3 shadow-xs">
                  <div
                    role="group"
                    aria-label={
                      locale === "vi"
                        ? "Chế độ tìm kiếm thư viện"
                        : "Library search mode"
                    }
                    className="inline-flex shrink-0 rounded-xl border border-border bg-surface-muted p-0.5 text-xs"
                  >
                    <button
                      type="button"
                      aria-pressed={searchMode === "filename"}
                      data-testid="library-search-mode-filename"
                      onClick={() => setSearchMode("filename")}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium transition-colors",
                        searchMode === "filename"
                          ? "bg-surface text-primary shadow-xs"
                          : "text-ink-muted hover:text-ink",
                      )}
                    >
                      <Search className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t("Tìm tên tệp")}</span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={searchMode === "content"}
                      data-testid="library-search-mode-content"
                      onClick={() => setSearchMode("content")}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium transition-colors",
                        searchMode === "content"
                          ? "bg-surface text-primary shadow-xs"
                          : "text-ink-muted hover:text-ink",
                      )}
                    >
                      <FileSearch className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t("Tìm nội dung PDF")}</span>
                    </button>
                  </div>

                  {searchMode === "filename" ? (
                    <div className="relative min-w-[180px] flex-1">
                      <Search
                        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                        aria-hidden="true"
                      />
                      <input
                        type="search"
                        aria-label={
                          locale === "vi"
                            ? "Lọc theo tên notebook hoặc tên tệp"
                            : "Filter by notebook or filename"
                        }
                        placeholder={
                          locale === "vi"
                            ? "Lọc tên notebook hoặc tên tệp…"
                            : "Filter notebook or filename…"
                        }
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        className="h-10 w-full rounded-xl border border-border bg-surface-muted pl-9 pr-3 text-xs text-ink placeholder:text-ink-muted focus:border-primary focus:bg-surface focus:outline-none"
                      />
                    </div>
                  ) : (
                    <p className="min-w-[180px] flex-1 text-xs text-ink-muted">
                      {activeNotebook
                        ? locale === "vi"
                          ? `Tìm trực tiếp trong nội dung PDF của notebook “${activeNotebook.title}”.`
                          : `Search directly inside PDF text in notebook “${activeNotebook.title}”.`
                        : locale === "vi"
                          ? "Tìm trực tiếp trong nội dung PDF thuộc thư viện cá nhân của bạn."
                          : "Search directly inside PDF text across your personal library."}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label={t("Chọn notebook")}
                      value={activeNotebookId ?? ""}
                      onChange={(e) => {
                        if (e.target.value) openNotebook(e.target.value);
                        else {
                          setActiveNotebookId(null);
                          setSelectedDocument(null);
                        }
                      }}
                      className="h-10 max-w-52 rounded-md border border-border bg-surface px-3 text-sm text-ink-secondary"
                    >
                      <option value="">{t("Tất cả notebook")}</option>
                      {notebooks.map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.title}
                        </option>
                      ))}
                    </select>
                    {!activeNotebook ? (
                      <select
                        aria-label={
                          locale === "vi"
                            ? "Sắp xếp notebook"
                            : "Sort notebooks"
                        }
                        value={sortBy}
                        onChange={(e) => setSortBy(e.target.value as SortKey)}
                        className="h-10 rounded-xl border border-border bg-surface px-3 text-xs font-medium text-ink-secondary focus:border-primary focus:outline-none"
                      >
                        <option value="updated_desc">
                          {locale === "vi"
                            ? "Cập nhật mới nhất"
                            : "Recently updated"}
                        </option>
                        <option value="title_asc">
                          {locale === "vi" ? "Tên A–Z" : "Title A–Z"}
                        </option>
                        <option value="docs_desc">
                          {locale === "vi"
                            ? "Nhiều tài liệu nhất"
                            : "Most documents"}
                        </option>
                      </select>
                    ) : null}

                    <div
                      role="group"
                      aria-label={
                        locale === "vi" ? "Chế độ hiển thị" : "View mode"
                      }
                      className="inline-flex rounded-xl border border-border bg-surface-muted p-0.5"
                    >
                      <button
                        type="button"
                        aria-pressed={viewMode === "grid"}
                        aria-label={locale === "vi" ? "Dạng lưới" : "Grid view"}
                        onClick={() => setViewMode("grid")}
                        className={cn(
                          "inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors",
                          viewMode === "grid"
                            ? "bg-surface text-primary shadow-xs"
                            : "text-ink-muted hover:text-ink",
                        )}
                      >
                        <LayoutGrid className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-pressed={viewMode === "list"}
                        aria-label={
                          locale === "vi" ? "Dạng danh sách" : "List view"
                        }
                        onClick={() => setViewMode("list")}
                        className={cn(
                          "inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors",
                          viewMode === "list"
                            ? "bg-surface text-primary shadow-xs"
                            : "text-ink-muted hover:text-ink",
                        )}
                      >
                        <List className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>

                {searchMode === "content" ? (
                  <RetrievalSearchPanel
                    key={`${session.user.id}:${activeNotebookId ?? "library"}`}
                    userId={session.user.id}
                    csrfToken={session.csrf_token}
                    notebookId={activeNotebookId}
                    defaultScope={activeNotebookId ? "notebook" : "library"}
                    allowedScopes={
                      activeNotebookId ? ["notebook", "library"] : ["library"]
                    }
                    autoFocus
                    compact
                    onOpenResolvedHit={handleOpenRetrievalHit}
                    onUnauthorized={() => {
                      clearAccountState();
                      window.location.replace("/login?reason=session_revoked");
                    }}
                    onClose={() => setSearchMode("filename")}
                  />
                ) : null}
                </div>

                {/* Active Notebook Document List OR Folder Grid */}
                {activeNotebook ? (
                  docsLoading ? (
                    <LoadingState />
                  ) : (
                    <DocumentList
                      documents={filteredDocuments}
                      viewMode={viewMode}
                      selectedDocumentId={selectedDocument?.id ?? null}
                      onSelectDocument={(doc) => setSelectedDocument(doc)}
                    />
                  )
                ) : (
                  <div className="space-y-8">
                    {/* Scoped Documents Quick Section */}
                    {filteredDocuments.length > 0 ? (
                      <section
                        aria-labelledby="recent-docs-heading"
                        className="space-y-3 border-t border-border pt-6"
                      >
                        <div className="flex items-center justify-between">
                          <h2
                            id="recent-docs-heading"
                            className="text-sm font-semibold text-ink"
                          >
                            {locale === "vi"
                              ? "Tài liệu của bạn"
                              : "Your documents"}
                          </h2>
                          <span className="font-mono text-xs text-ink-muted">
                            {filteredDocuments.length} PDF
                          </span>
                        </div>
                        <DocumentList
                          documents={filteredDocuments}
                          viewMode="list"
                          selectedDocumentId={selectedDocument?.id ?? null}
                          onSelectDocument={(doc) => setSelectedDocument(doc)}
                        />
                      </section>
                    ) : null}
                    <details open className="group rounded-2xl border border-border bg-surface p-5 shadow-xs"><summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold text-ink [&::-webkit-details-marker]:hidden group-open:mb-4"><span>{locale === "vi" ? "Sắp xếp theo notebook" : "Organize by notebook"}</span><span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted"><span>{filteredNotebooks.length} notebook</span><ChevronRight className="h-4 w-4 transition-transform group-open:rotate-90" aria-hidden="true" /></span></summary>
                      {filteredNotebooks.length === 0 ? (
                        <EmptyState
                          message={
                            locale === "vi"
                              ? "Chưa có tài liệu phù hợp. Hãy thử từ khóa khác."
                              : "No matching notebooks or documents found."
                          }
                        />
                      ) : viewMode === "grid" ? (
                        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
                          {filteredNotebooks.map((nb) => {
                            const firstDoc = allDocuments.find(
                              (d) => d.notebook_id === nb.id,
                            );
                            return (
                              <NotebookFolder
                                key={nb.id}
                                notebook={nb}
                                selected={selectedNotebookId === nb.id}
                                locale={locale}
                                previewText={
                                  firstDoc
                                    ? `${firstDoc.title} · ${firstDoc.page_count ?? firstDoc.pages ?? 1}p`
                                    : undefined
                                }
                                onSelect={() => {
                                  setSelectedNotebookId(nb.id);
                                  setSelectedDocument(null);
                                }}
                                onOpen={() => openNotebook(nb.id)}
                                onRename={() => {
                                  setRenameTarget(nb);
                                  setRenameTitle(nb.title);
                                  setRenameDesc(nb.description);
                                }}
                              />
                            );
                          })}
                        </div>
                      ) : (
                        <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
                          <table className="w-full border-collapse text-left text-xs">
                            <caption className="sr-only">
                              Danh sách notebook
                            </caption>
                            <thead>
                              <tr className="border-b border-border bg-surface-muted text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                                <th scope="col" className="px-4 py-3">
                                  {t("Notebook")}
                                </th>
                                <th scope="col" className="px-4 py-3">
                                  {locale === "vi" ? "Tài liệu" : "Docs"}
                                </th>
                                <th scope="col" className="px-4 py-3">
                                  {locale === "vi" ? "Dung lượng" : "Size"}
                                </th>
                                <th
                                  scope="col"
                                  className="px-4 py-3 text-right"
                                >
                                  {locale === "vi" ? t("Thao tác") : "Actions"}
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border">
                              {filteredNotebooks.map((nb) => (
                                <tr
                                  key={nb.id}
                                  onClick={() => {
                                    setSelectedNotebookId(nb.id);
                                    setSelectedDocument(null);
                                  }}
                                  className={cn(
                                    "cursor-pointer transition-colors",
                                    selectedNotebookId === nb.id
                                      ? "bg-primary-soft/60"
                                      : "hover:bg-canvas/70",
                                  )}
                                >
                                  <td className="px-4 py-3 font-semibold text-ink">
                                    {nb.title}
                                  </td>
                                  <td className="px-4 py-3 font-mono text-ink-secondary">
                                    {nb.document_count}
                                  </td>
                                  <td className="px-4 py-3 font-mono text-ink-secondary">
                                    {formatBytes(nb.total_file_size)}
                                  </td>
                                  <td className="px-4 py-3 text-right">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        openNotebook(nb.id);
                                      }}
                                      className="rounded-lg bg-primary px-3 py-1.5 text-[11.5px] font-semibold text-on-primary hover:bg-primary-hover"
                                    >
                                      {locale === "vi" ? "Mở" : "Open"}
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </details>

                  </div>
                )}
              </div>
            ) : null}

            {section === "recent" ? (
              <RecentReadingPanel documents={allDocuments} notebooks={notebooks} />
            ) : null}
            {section === "stats" ? (
              <PersonalStatsPanel
                documents={allDocuments}
                notebooks={notebooks}
                quota={quota}
                usageHistory={usageHistory}
                onOpenAccount={() => navigateToSection("account")}
              />
            ) : null}
            {section === "ai-settings" && workspaceData ? (
              <AiBehaviourPanel
                userId={session.user.id}
                workspaceData={workspaceData}
                selectedModel={selectedModel}
                setSelectedModel={setSelectedModel}
              />
            ) : null}
            {section === "account" && workspaceData ? <AccountQuotaPanel session={session} workspaceData={workspaceData} quota={quota} usageHistory={usageHistory} selectedModel={selectedModel} setSelectedModel={setSelectedModel}/> : null}
            {section === "desktop" ? (
              <div className="mx-auto max-w-3xl space-y-5">
                <div>
                  <h1 className="text-2xl font-semibold tracking-tight text-ink">
                    Lexora Desktop
                  </h1>
                  <p className="mt-1 text-xs text-ink-secondary">
                    {locale === "vi"
                      ? "Kiểm tra phiên bản tương thích qua API U02 và tải từ nguồn chính thức được máy chủ phê duyệt."
                      : "Verify compatible Desktop builds via U02 API and download from allowlisted sources."}
                  </p>
                </div>
                <div className="rounded-2xl border border-border bg-surface p-5">
                  <div className="mb-4 flex items-center justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-semibold text-ink">
                        {locale === "vi"
                          ? "Đọc tài liệu trên máy tính"
                          : "Read PDFs on Desktop"}
                      </h2>
                      <p className="mt-0.5 text-xs text-ink-secondary">
                        {locale === "vi"
                          ? "Kênh Stable không bao giờ trả bản Beta hoặc Internal."
                          : "Stable channel never returns Beta or Internal releases."}
                      </p>
                    </div>
                    <Button onClick={() => setReleaseOpen(true)}>
                      {locale === "vi"
                        ? "Kiểm tra và tải Desktop"
                        : "Check & Download Desktop"}
                    </Button>
                  </div>
                  <ReleaseCheck />
                </div>
              </div>
            ) : null}
          </div>
        </main>

        {/* Desktop Right Info Panel */}
        {infoOpen ? (
          <aside className="hidden h-full w-[288px] shrink-0 border-l border-border xl:block">
            <DocumentInfoPanel
              selectedNotebook={selectedNotebook}
              selectedDocument={selectedDocument}
              totalNotebooks={notebooks.length}
              totalDocuments={allDocuments.length}
              totalStorageBytes={totalStorageBytes}
              quota={quota}
              onCollapse={() => setInfoOpen(false)}
              onOpenNotebook={openNotebook}
              onRenameNotebook={(nb) => {
                setRenameTarget(nb);
                setRenameTitle(nb.title);
                setRenameDesc(nb.description);
              }}
            />
          </aside>
        ) : null}
      </div>

      {/* Mobile / Tablet Info Sheet */}
      <Sheet
        open={mobileInfoOpen}
        side="right"
        title={locale === "vi" ? "Thông tin" : "Info"}
        onClose={() => setMobileInfoOpen(false)}
      >
        <div className="-m-4 h-[calc(100dvh-56px)]">
          <DocumentInfoPanel
            selectedNotebook={selectedNotebook}
            selectedDocument={selectedDocument}
            totalNotebooks={notebooks.length}
            totalDocuments={allDocuments.length}
            totalStorageBytes={totalStorageBytes}
            quota={quota}
            onOpenNotebook={(id) => {
              setMobileInfoOpen(false);
              openNotebook(id);
            }}
            onRenameNotebook={(nb) => {
              setMobileInfoOpen(false);
              setRenameTarget(nb);
              setRenameTitle(nb.title);
              setRenameDesc(nb.description);
            }}
          />
        </div>
      </Sheet>

      {/* Create Notebook Dialog */}
      <Dialog
        open={createOpen}
        title={locale === "vi" ? "Tạo notebook mới" : "Create new notebook"}
        onClose={() => setCreateOpen(false)}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleCreateNotebook();
          }}
          className="space-y-4 pt-2"
        >
          <Input
            label={locale === "vi" ? "Tên notebook" : "Notebook title"}
            placeholder={
              locale === "vi"
                ? "Ví dụ: Nghiên cứu Luật học kỳ 2…"
                : "e.g. Semester 2 Research…"
            }
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            required
          />
          <Input
            label={
              locale === "vi"
                ? "Mô tả ngắn (tùy chọn)"
                : "Description (optional)"
            }
            placeholder={
              locale === "vi"
                ? "Ghi chú phạm vi tài liệu của notebook"
                : "Short scope description"
            }
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              onClick={() => setCreateOpen(false)}
              disabled={submitting}
            >
              {locale === "vi" ? t("Hủy") : "Cancel"}
            </Button>
            <Button type="submit" disabled={!newTitle.trim() || submitting}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>
                {submitting
                  ? "Đang tạo…"
                  : locale === "vi"
                    ? t("Tạo notebook")
                    : "Create"}
              </span>
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Rename Notebook Dialog */}
      <Dialog
        open={!!renameTarget}
        title={locale === "vi" ? "Đổi tên notebook" : "Rename notebook"}
        onClose={() => setRenameTarget(null)}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleRenameNotebook();
          }}
          className="space-y-4 pt-2"
        >
          <Input
            label={locale === "vi" ? "Tên mới" : "New title"}
            value={renameTitle}
            onChange={(e) => setRenameTitle(e.target.value)}
            required
          />
          <Input
            label={locale === "vi" ? "Mô tả" : "Description"}
            value={renameDesc}
            onChange={(e) => setRenameDesc(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              onClick={() => setRenameTarget(null)}
              disabled={submitting}
            >
              {locale === "vi" ? t("Hủy") : "Cancel"}
            </Button>
            <Button type="submit" disabled={!renameTitle.trim() || submitting}>
              {submitting
                ? "Đang lưu…"
                : locale === "vi"
                  ? "Lưu thay đổi"
                  : "Save"}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Real Day 04/05 PDF Upload Dialog */}
      <UploadPdfDialog
        open={addPdfOpen}
        notebooks={notebooks}
        defaultNotebookId={activeNotebookId ?? selectedNotebookId}
        csrfToken={session.csrf_token}
        userId={session.user.id}
        usage={uploadUsage}
        quota={quota}
        onClose={() => setAddPdfOpen(false)}
        onUploaded={handleUploaded}
      />

      {/* Desktop Release Check Dialog */}
      <Dialog
        open={releaseOpen}
        title="Kiểm tra Lexora Desktop"
        onClose={() => setReleaseOpen(false)}
      >
        <ReleaseCheck />
      </Dialog>

      <Toast message={toast} onClose={() => setToast("")} />
    </div>
  );
}
