"use client";
import { workspaceText } from "@/lib/workspace-copy";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ChevronRight,
  FolderPlus,
  LayoutGrid,
  List,
  LockKeyhole,
  PanelRight,
  Plus,
  Search,
  Upload,
} from "lucide-react";
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  Select,
  Sheet,
  Toast,
} from "@/components/ui";
import {
  AiOperationItem,
  ApiError,
  AuthMeResponse,
  DocumentItem,
  NotebookItem,
  UploadDocumentResponse,
  UploadUsageSummary,
  UserQuotaResponse,
  UserWorkspaceResponse,
  apiFetch,
  createNotebook,
  fetchNotebookDocuments,
  fetchNotebooks,
  fetchUploadUsage,
  fetchUserQuota,
  fetchUserUsageHistory,
  fetchVersionProgress,
  renameNotebook,
} from "@/lib/api";
import { useLocale } from "@/lib/i18n";
import { cn, formatBytes, formatTimestamp } from "@/lib/utils";
import { DocumentInfoPanel } from "./DocumentInfoPanel";
import { DocumentList } from "./DocumentList";
import type { UserNavSection } from "./LibrarySidebar";
import { UserTopBar } from "./UserTopBar";
import { NotebookFolder } from "./NotebookFolder";
import { ReleaseCheck } from "./ReleaseCheck";
import { UploadPdfDialog } from "./UploadPdfDialog";

type SortKey = "updated_desc" | "title_asc" | "docs_desc";

export function UserWorkspace({
  session,
  logout,
}: {
  session: AuthMeResponse;
  logout: () => Promise<void>;
}) {
  const { locale } = useLocale();
  const t = (text: string) => workspaceText(locale, text);
  const [section, setSection] = useState<UserNavSection>("library");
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
  const [expandedUsageOpId, setExpandedUsageOpId] = useState<string | null>(
    null,
  );

  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    const sync = () => {
      const value = new URLSearchParams(window.location.search).get("section");
      if (value === "library" || value === "account" || value === "desktop") {
        setSection(value);
        setActiveNotebookId(null);
      }
    };
    const timer = setTimeout(sync, 0);
    window.addEventListener("popstate", sync);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("popstate", sync);
    };
  }, []);

  const clearAccountState = useCallback(() => {
    abortRef.current?.abort();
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
    setExpandedUsageOpId(null);
    setSearch("");
  }, []);

  const syncQuotaOnly = useCallback(async () => {
    try {
      const [usageRes, quotaRes, historyRes] = await Promise.all([
        fetchUploadUsage().catch(() => null),
        fetchUserQuota().catch(() => null),
        fetchUserUsageHistory({ limit: 30 }).catch(() => null),
      ]);
      if (usageRes) setUploadUsage(usageRes);
      if (quotaRes) setQuota(quotaRes);
      if (historyRes) setUsageHistory(historyRes.operations);
    } catch {
      // Ignore transient focus-sync errors
    }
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

  // Keep two windows of the same account synchronized on focus / visibility restore.
  useEffect(() => {
    const onFocusOrVisible = () => {
      if (document.visibilityState === "hidden") return;
      void syncQuotaOnly();
    };
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);
    return () => {
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
    };
  }, [syncQuotaOnly]);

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
          typeof document !== "undefined" && document.hidden ? 5000 : 1500;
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
      setSection("library");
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
    [loadLibrary, locale],
  );

  const handleLogout = useCallback(async () => {
    clearAccountState();
    await logout();
  }, [clearAccountState, logout]);

  const activeNotebook = useMemo(
    () => notebooks.find((n) => n.id === activeNotebookId) ?? null,
    [notebooks, activeNotebookId],
  );

  const selectedNotebook = useMemo(
    () =>
      notebooks.find(
        (n) => n.id === (activeNotebookId ?? selectedNotebookId),
      ) ?? null,
    [notebooks, activeNotebookId, selectedNotebookId],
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

  const openNotebook = useCallback((notebookId: string) => {
    setSection("library");
    setActiveNotebookId(notebookId);
    setSelectedNotebookId(notebookId);
    setSelectedDocument(null);
  }, []);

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
        activeNotebookId={activeNotebookId}
        onSection={(next) => {
          setSection(next);
          setActiveNotebookId(null);
          setSelectedDocument(null);
          window.history.pushState(null, "", `/app?section=${next}`);
        }}
        onNotebook={openNotebook}
        logout={handleLogout}
      />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Center Main Workspace */}
        <main
          id="main-content"
          className="flex min-w-0 flex-1 flex-col overflow-hidden bg-surface"
        >
          {/* Notebook context is shown only inside a notebook. */}
          {section === "library" && activeNotebook ? (
            <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border px-4 lg:px-6">
              <div className="flex min-w-0 items-center gap-2">
                {section === "library" && activeNotebook ? (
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
                ) : null}

                <nav
                  aria-label="Breadcrumb"
                  className="flex min-w-0 items-center gap-1.5 text-xs text-ink-muted"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSection("library");
                      setActiveNotebookId(null);
                      setSelectedDocument(null);
                    }}
                    className="truncate font-medium text-ink-secondary hover:text-primary"
                  >
                    {locale === "vi" ? t("Thư viện") : "Library"}
                  </button>
                  {section === "library" && activeNotebook ? (
                    <>
                      <ChevronRight
                        className="h-3.5 w-3.5 shrink-0 opacity-60"
                        aria-hidden="true"
                      />
                      <span className="truncate font-semibold text-ink">
                        {activeNotebook.title}
                      </span>
                    </>
                  ) : null}
                </nav>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (
                      typeof window !== "undefined" &&
                      window.innerWidth < 1280
                    ) {
                      setMobileInfoOpen(true);
                    } else {
                      setInfoOpen((v) => !v);
                    }
                  }}
                  aria-label={
                    locale === "vi"
                      ? t("Bật tắt bảng thông tin")
                      : "Toggle info panel"
                  }
                  className={cn(
                    "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors",
                    infoOpen
                      ? "border-primary/40 bg-primary-soft text-primary"
                      : "border-border bg-surface text-ink-secondary hover:bg-canvas",
                  )}
                >
                  <PanelRight className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">
                    {locale === "vi" ? "Thông tin" : "Info"}
                  </span>
                </button>
              </div>
            </header>
          ) : null}

          {/* Scrollable Content Region */}
          <div className="flex-1 overflow-y-auto px-4 py-6 lg:px-8">
            {section === "library" ? (
              <div className="mx-auto max-w-5xl space-y-6">
                {/* Page Title & Actions */}
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <h1 className="text-2xl font-semibold tracking-tight text-ink">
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
                      title={t("Thông tin thư viện")}
                      onClick={() => {
                        if (window.innerWidth < 1280) setMobileInfoOpen(true);
                        else setInfoOpen((v) => !v);
                      }}
                      className="flex h-9 w-9 items-center justify-center rounded-md text-ink-muted hover:bg-canvas hover:text-ink"
                    >
                      <PanelRight size={17} aria-hidden />
                    </button>
                    <Button
                      onClick={() => setAddPdfOpen(true)}
                      className="!min-h-10 !px-3.5 !text-xs"
                    >
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{locale === "vi" ? t("Thêm PDF") : "Upload PDF"}</span>
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => setCreateOpen(true)}
                      className="!min-h-10 !border-transparent !bg-transparent !px-3 !text-xs !text-ink-secondary"
                    >
                      <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {locale === "vi" ? t("Tạo notebook") : "New notebook"}
                      </span>
                    </Button>
                  </div>
                </div>

                {/* Search, Sort & Grid/List Toolbar */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="relative min-w-[180px] flex-1">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      aria-label={
                        locale === "vi"
                          ? "Tìm trong thư viện"
                          : "Search library"
                      }
                      placeholder={
                        locale === "vi"
                          ? "Tìm notebook hoặc tên tài liệu…"
                          : "Search notebooks or documents…"
                      }
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      className="h-10 w-full rounded-xl border border-border bg-surface-muted pl-9 pr-3 text-xs text-ink placeholder:text-ink-muted focus:border-primary focus:bg-surface focus:outline-none"
                    />
                  </div>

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
                    <section aria-label="Notebooks">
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
                    </section>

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
                  </div>
                )}
              </div>
            ) : null}

            {section === "account" && workspaceData ? (
              <div className="mx-auto max-w-3xl space-y-5">
                <div>
                  <h1 className="text-2xl font-semibold tracking-tight text-ink">
                    {locale === "vi"
                      ? t("Tài khoản & hạn mức")
                      : "Account & Quota"}
                  </h1>
                  <p className="mt-1 text-xs text-ink-secondary">
                    {locale === "vi"
                      ? "Danh tính và phạm vi tài nguyên luôn được xác minh phía máy chủ."
                      : "Identity and resource scope are strictly verified server-side."}
                  </p>
                </div>

                <div className="divide-y divide-border rounded-2xl border border-border bg-surface">
                  <div className="p-5">
                    <h2 className="text-sm font-semibold text-ink">
                      {locale === "vi"
                        ? "Thông tin định danh"
                        : "Verified Identity"}
                    </h2>
                    <dl className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                      <div>
                        <dt className="text-ink-muted">
                          {locale === "vi" ? "Họ tên" : "Display name"}
                        </dt>
                        <dd className="mt-0.5 font-semibold text-ink">
                          {session.user.display_name}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-muted">Email</dt>
                        <dd className="mt-0.5 font-mono text-ink">
                          {session.user.email}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-muted">
                          {locale === "vi" ? "Mã định danh" : "Account ID"}
                        </dt>
                        <dd className="mt-0.5 font-mono text-ink">
                          {session.user.id}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-muted">
                          {locale === "vi" ? "Gói dịch vụ" : "Plan"}
                        </dt>
                        <dd className="mt-0.5">
                          <Badge>{workspaceData.plan.name}</Badge>
                        </dd>
                      </div>
                    </dl>
                  </div>

                  <div className="p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-semibold text-ink">
                          {locale === "vi"
                            ? `Sổ Token & Hạn mức — Gói ${workspaceData.plan.name}`
                            : `Token Ledger — ${workspaceData.plan.name} Plan`}
                        </h2>
                        {quota ? (
                          <p className="mt-0.5 font-mono text-[11px] text-ink-muted">
                            {locale === "vi"
                              ? `Kỳ ${quota.billing_period} · Cấp lại vào ${formatTimestamp(quota.reset_at, locale)}`
                              : `Period ${quota.billing_period} · Resets ${formatTimestamp(quota.reset_at, locale)}`}
                          </p>
                        ) : null}
                      </div>
                      <Badge
                        tone={
                          quota && !quota.can_use_ai ? "warning" : "default"
                        }
                      >
                        {locale === "vi"
                          ? "Sổ token trực tiếp"
                          : "Live Token Ledger"}
                      </Badge>
                    </div>

                    <p
                      className="rounded-xl border border-border bg-surface-muted px-3.5 py-2.5 text-xs font-medium text-ink"
                      data-testid="account-quota-summary"
                    >
                      {quota
                        ? (locale === "vi" ? quota.status_summary_vi : `${quota.settled_tokens.toLocaleString("en-US")} / ${quota.plan_tokens.toLocaleString("en-US")} tokens used · ${quota.available_tokens.toLocaleString("en-US")} available`)
                        : `${workspaceData.plan.used_tokens.toLocaleString("vi-VN")} / ${workspaceData.plan.tokens.toLocaleString("vi-VN")} token / tháng`}
                    </p>

                    <progress
                      className="lx-quota"
                      aria-label="Hạn mức token kỳ hiện tại"
                      max={quota?.plan_tokens ?? workspaceData.plan.tokens}
                      value={
                        quota
                          ? quota.settled_tokens + quota.held_tokens
                          : workspaceData.plan.used_tokens
                      }
                    />

                    {quota ? (
                      <dl className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
                        <div className="rounded-xl border border-border bg-surface-muted p-3">
                          <dt className="text-[11px] text-ink-muted">
                            {locale === "vi" ? "Đã chốt" : "Settled"}
                          </dt>
                          <dd className="mt-1 font-mono font-semibold text-ink">
                            {quota.settled_tokens.toLocaleString("vi-VN")}
                          </dd>
                        </div>
                        <div className="rounded-xl border border-border bg-surface-muted p-3">
                          <dt className="text-[11px] text-ink-muted">
                            {locale === "vi" ? "Đang giữ" : "Held"}
                          </dt>
                          <dd className="mt-1 font-mono font-semibold text-warning">
                            {quota.held_tokens.toLocaleString("vi-VN")}
                          </dd>
                        </div>
                        <div className="rounded-xl border border-border bg-surface-muted p-3">
                          <dt className="text-[11px] text-ink-muted">
                            {locale === "vi" ? "Khả dụng" : "Available"}
                          </dt>
                          <dd className="mt-1 font-mono font-semibold text-primary">
                            {quota.available_tokens.toLocaleString("vi-VN")}
                          </dd>
                        </div>
                        <div className="rounded-xl border border-border bg-surface-muted p-3">
                          <dt className="text-[11px] text-ink-muted">
                            {locale === "vi"
                              ? "Lexora hỗ trợ"
                              : "Lexora subsidy"}
                          </dt>
                          <dd className="mt-1 font-mono font-semibold text-ink">
                            {quota.subsidized_tokens.toLocaleString("vi-VN")}
                          </dd>
                        </div>
                      </dl>
                    ) : null}

                    {/* Separate PDF Upload Counter & Sub-Buckets */}
                    {quota ? (
                      <div className="grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-3">
                        <div className="rounded-xl border border-border bg-canvas/50 p-3">
                          <p className="text-[11px] text-ink-muted">
                            {locale === "vi"
                              ? "Lượt tải PDF kỳ này (tách biệt)"
                              : "PDF uploads (separate)"}
                          </p>
                          <p className="mt-1 font-mono font-semibold text-ink">
                            {quota.upload_usage.upload_limit !== null
                              ? `${quota.upload_usage.used_uploads} / ${quota.upload_usage.upload_limit} PDF`
                              : `${quota.upload_usage.used_uploads} PDF`}
                          </p>
                        </div>
                        <div className="rounded-xl border border-border bg-canvas/50 p-3">
                          <p className="text-[11px] text-ink-muted">
                            Lexora AI Pro
                          </p>
                          <p className="mt-1 font-mono font-semibold text-ink">
                            {quota.pro.available.toLocaleString("vi-VN")} /{" "}
                            {quota.pro.granted.toLocaleString("vi-VN")}
                          </p>
                        </div>
                        <div className="rounded-xl border border-border bg-canvas/50 p-3">
                          <p className="text-[11px] text-ink-muted">
                            Lexora AI Ultra
                          </p>
                          <p className="mt-1 font-mono font-semibold text-ink">
                            {quota.ultra.available.toLocaleString("vi-VN")} /{" "}
                            {quota.ultra.granted.toLocaleString("vi-VN")}
                          </p>
                        </div>
                      </div>
                    ) : null}

                    {quota &&
                    (!quota.can_use_ai || !quota.can_upload_new_pdf) ? (
                      <div
                        role="status"
                        className="rounded-xl border border-warning/35 bg-warning-bg p-3 text-xs text-warning"
                      >
                        <p className="font-semibold">
                          {!quota.can_use_ai
                            ? locale === "vi"
                              ? "Đã hết token khả dụng trong kỳ này."
                              : "Token quota exhausted for this period."
                            : locale === "vi"
                              ? "Đã dùng đủ lượt tải PDF gói Free trong kỳ này (vẫn hỏi đáp AI được trên PDF cũ)."
                              : "Free PDF upload limit reached (AI Q&A still available on existing PDFs)."}
                        </p>
                        <p className="mt-1 text-ink">
                          {locale === "vi"
                            ? `Bạn vẫn đọc được toàn bộ tài liệu PDF cũ. Kỳ cấp lại tiếp theo: ${formatTimestamp(quota.reset_at, locale)}. Các gói tham khảo: Plus (800.000), Pro (2.000.000), Ultra (10.000.000) — thanh toán chưa kích hoạt trong P0.`
                            : `Existing PDFs remain readable. Next reset: ${formatTimestamp(quota.reset_at, locale)}.`}
                        </p>
                      </div>
                    ) : null}

                    <Select
                      label={t("Mô hình AI")}
                      value={selectedModel}
                      onChange={(e) => setSelectedModel(e.target.value)}
                    >
                      {workspaceData.models.map((m) => (
                        <option
                          key={m.name}
                          value={m.name}
                          disabled={!m.enabled}
                        >
                          {m.name}
                          {!m.enabled ? " — Cần nâng gói" : ""}
                        </option>
                      ))}
                    </Select>
                    <p className="flex items-center gap-1.5 text-xs text-ink-muted">
                      <LockKeyhole
                        className="h-3.5 w-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span>
                        Lexora AI Pro dành cho Pro và Ultra; Lexora AI Ultra
                        dành cho Ultra. VinAI chạy offline không qua sổ token
                        online.
                      </span>
                    </p>
                  </div>

                  {/* Live Operation Usage History (1 row per operation, expandable attempts) */}
                  <div className="p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-sm font-semibold text-ink">
                        {locale === "vi"
                          ? "Lịch sử tiêu dùng AI (Mô phỏng Gateway)"
                          : "AI Usage History"}
                      </h2>
                      <span className="font-mono text-xs text-ink-muted">
                        {usageHistory.length}{" "}
                        {locale === "vi" ? "thao tác" : "ops"}
                      </span>
                    </div>
                    {usageHistory.length === 0 ? (
                      <p className="text-xs text-ink-muted">
                        {locale === "vi"
                          ? "Chưa có lượt gọi AI nào trong kỳ này. Tải PDF để đọc không trừ token."
                          : "No AI operations recorded yet. Uploading PDFs for reading never deducts tokens."}
                      </p>
                    ) : (
                      <div className="overflow-x-auto rounded-xl border border-border">
                        <table className="w-full border-collapse text-left text-xs">
                          <thead>
                            <tr className="border-b border-border bg-surface-muted text-[11px] font-semibold text-ink-muted">
                              <th scope="col" className="px-3 py-2">
                                {locale === "vi" ? t("Thao tác") : "Operation"}
                              </th>
                              <th scope="col" className="px-3 py-2">
                                {locale === "vi" ? "Mô hình" : "Model"}
                              </th>
                              <th scope="col" className="px-3 py-2">
                                {locale === "vi" ? "Trạng thái" : "Status"}
                              </th>
                              <th scope="col" className="px-3 py-2">
                                {locale === "vi"
                                  ? "Trừ gói / Hỗ trợ"
                                  : "Plan / Subsidy"}
                              </th>
                              <th scope="col" className="px-3 py-2">
                                {locale === "vi" ? "Chi tiết" : "Details"}
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border">
                            {usageHistory.map((op) => {
                              const isOpen = expandedUsageOpId === op.id;
                              return (
                                <tr key={op.id} className="align-top">
                                  <td className="px-3 py-2">
                                    <p className="font-medium text-ink">
                                      {op.operation_type === "translate"
                                        ? "Dịch thử"
                                        : "Hỏi đáp"}
                                    </p>
                                    <p className="font-mono text-[10px] text-ink-muted">
                                      {op.id}
                                    </p>
                                  </td>
                                  <td className="px-3 py-2 font-mono text-[11px] text-ink-secondary">
                                    {op.model_label || op.model_id}
                                  </td>
                                  <td className="px-3 py-2">
                                    <Badge
                                      tone={
                                        op.status === "settled"
                                          ? "default"
                                          : op.status === "released"
                                            ? "muted"
                                            : "warning"
                                      }
                                    >
                                      {op.status}
                                    </Badge>
                                  </td>
                                  <td className="px-3 py-2 font-mono text-[11px] text-ink">
                                    {op.plan_charged_tokens.toLocaleString(
                                      "vi-VN",
                                    )}
                                    {op.subsidized_tokens > 0
                                      ? ` (+${op.subsidized_tokens.toLocaleString("vi-VN")} hỗ trợ)`
                                      : ""}
                                  </td>
                                  <td className="px-3 py-2">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedUsageOpId(
                                          isOpen ? null : op.id,
                                        )
                                      }
                                      className="text-[11px] font-medium text-primary hover:underline"
                                    >
                                      {isOpen
                                        ? "Ẩn"
                                        : `${op.attempts.length} attempt`}
                                    </button>
                                    {isOpen ? (
                                      <div className="mt-1 space-y-0.5 font-mono text-[10px] text-ink-muted">
                                        <p>
                                          Kỳ: {op.billing_period} · Key:{" "}
                                          {op.idempotency_key}
                                        </p>
                                        {op.attempts.map((a) => (
                                          <p key={a.id}>
                                            #{a.attempt_number} {a.status} ·
                                            verified{" "}
                                            {a.verified_tokens.toLocaleString(
                                              "vi-VN",
                                            )}
                                          </p>
                                        ))}
                                      </div>
                                    ) : null}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : null}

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
