"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowLeft, RefreshCw, Sparkles } from "lucide-react";
import { Button, LoadingState, Sheet, Toast } from "@/components/ui";
import { UserTopBar } from "@/components/workspaces/user/UserTopBar";
import {
  ApiError,
  type AuthMeResponse,
  type DocumentItem,
  type NotebookItem,
  type UserQuotaResponse,
  type UserWorkspaceResponse,
  apiFetch,
  fetchDocumentDetail,
  fetchNotebooks,
  fetchUserQuota,
} from "@/lib/api";
import { useLocale } from "@/lib/i18n";
import { setPendingRetrievalTarget } from "@/lib/retrieval-handoff";
import type { ChatVerifiedCitation } from "@/lib/chat-store";
import { ChatHistorySidebar } from "./ChatHistorySidebar";
import { useChatStore } from "./ChatProvider";
import { ChatRightDrawer, type ChatRightTab } from "./ChatRightDrawer";
import { ChatSurface } from "./ChatSurface";

export function ChatWorkspace({
  session,
  logout,
  initialConversationId = null,
}: {
  session: AuthMeResponse;
  logout: () => Promise<void>;
  initialConversationId?: string | null;
}) {
  const { locale } = useLocale();
  const vi = locale === "vi";
  const router = useRouter();
  const { store, state } = useChatStore();

  const [notebooks, setNotebooks] = useState<NotebookItem[]>([]);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [quota, setQuota] = useState<UserQuotaResponse | null>(null);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false);
  const [rightTab, setRightTab] = useState<ChatRightTab>("sources");
  const [isLgViewport, setIsLgViewport] = useState(true);
  const [isXlViewport, setIsXlViewport] = useState(true);

  useEffect(() => {
    const lgQuery = window.matchMedia("(min-width: 1024px)");
    const xlQuery = window.matchMedia("(min-width: 1280px)");
    const sync = () => {
      setIsLgViewport(lgQuery.matches);
      setIsXlViewport(xlQuery.matches);
    };
    const timer = setTimeout(sync, 0);
    lgQuery.addEventListener("change", sync);
    xlQuery.addEventListener("change", sync);
    return () => {
      clearTimeout(timer);
      lgQuery.removeEventListener("change", sync);
      xlQuery.removeEventListener("change", sync);
    };
  }, []);

  // Bind store to authenticated user & wire unauthorized/quota handlers.
  useEffect(() => {
    store.setHandlers({
      onUnauthorized: () => {
        router.replace("/login?reason=session_revoked");
      },
      onQuotaChanged: () => {
        void fetchUserQuota()
          .then((q) => setQuota(q))
          .catch(() => {});
      },
    });
    store.bindSession(session.user.id, session.csrf_token);
  }, [session.user.id, session.csrf_token, store, router]);

  const suppressInitialSyncRef = useRef(false);
  const lastInitialConvIdRef = useRef<string | null>(initialConversationId);

  // Sync route (/app/chat vs /app/chat/[id]) once capabilities are ready, without
  // re-opening a stale initialConversationId while navigating away from /app/chat/[id].
  useEffect(() => {
    if (lastInitialConvIdRef.current !== initialConversationId) {
      lastInitialConvIdRef.current = initialConversationId;
      suppressInitialSyncRef.current = false;
    }
    if (state.capabilitiesStatus !== "ready") return;
    if (suppressInitialSyncRef.current) return;

    const snap = store.getSnapshot();
    if (initialConversationId) {
      if (
        snap.activeConversationId !== initialConversationId ||
        (!snap.activeConversation && !snap.messagesLoading)
      ) {
        void store.openConversation(initialConversationId);
      } else if (snap.activeConversation?.active_run_id && !snap.activeRun) {
        void store.reconcileActiveRun();
      }
    } else if (
      snap.activeConversationId &&
      !snap.activeConversation?.temporary
    ) {
      store.startNewConversation({ temporary: false });
    }
  }, [initialConversationId, state.capabilitiesStatus, store]);

  // Load authorized notebooks, documents & quota for scope picker and balance pill.
  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      apiFetch<UserWorkspaceResponse>("/api/user/workspace", {
        signal: controller.signal,
      }).catch(() => null),
      fetchNotebooks({ limit: 100 }, controller.signal).catch(() => null),
      fetchUserQuota(controller.signal).catch(() => null),
    ]).then(([ws, nbRes, qRes]) => {
      if (controller.signal.aborted) return;
      if (ws?.documents) setDocuments(ws.documents);
      if (nbRes?.notebooks) setNotebooks(nbRes.notebooks);
      if (qRes) setQuota(qRes);
    });
    return () => controller.abort();
  }, [session.user.id]);

  // Escape key closes mobile drawer or right sources panel smoothly.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === "Escape") {
        if (mobileSidebarOpen) setMobileSidebarOpen(false);
        else if (rightDrawerOpen) setRightDrawerOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileSidebarOpen, rightDrawerOpen]);

  const handleLogout = useCallback(async () => {
    store.wipeAll();
    await logout();
  }, [store, logout]);

  const openRightTab = useCallback(
    (tab: ChatRightTab) => {
      if (rightDrawerOpen && rightTab === tab) {
        setRightDrawerOpen(false);
        return;
      }
      setRightTab(tab);
      setRightDrawerOpen(true);
      if (tab === "memory") void store.loadMemory();
      if (tab === "evidence") void store.loadEvidence();
    },
    [rightDrawerOpen, rightTab, store],
  );

  const handleOpenVerifiedCitationInReader = useCallback(
    async (verified: ChatVerifiedCitation) => {
      const hit = verified.hit;
      try {
        let nbId =
          hit.notebook_id ??
          documents.find((d) => d.id === hit.document_id)?.notebook_id;
        if (!nbId) {
          const detail = await fetchDocumentDetail(hit.document_id);
          nbId = detail.document.notebook_id;
        }
        setPendingRetrievalTarget(session.user.id, hit.document_id, hit);
        router.push(
          `/app/notebooks/${encodeURIComponent(nbId)}/documents/${encodeURIComponent(hit.document_id)}`,
        );
      } catch (err: unknown) {
        if (err instanceof ApiError && err.status === 401) {
          store.wipeAll();
          router.replace("/login?reason=session_revoked");
          return;
        }
        store.setToast(
          err instanceof Error
            ? err.message
            : vi
              ? "Không thể mở tài liệu nguồn."
              : "Unable to open source document.",
        );
      }
    },
    [documents, router, session.user.id, store, vi],
  );

  const handleReturnToReader = useCallback(() => {
    const ret = state.readerReturn;
    if (!ret) return;
    router.push(
      `/app/notebooks/${encodeURIComponent(ret.notebookId)}/documents/${encodeURIComponent(ret.documentId)}`,
    );
  }, [state.readerReturn, router]);

  const handleSelectSection = useCallback(
    (section: string) => {
      if (section === "chat") return;
      router.push(`/app?section=${encodeURIComponent(section)}`);
    },
    [router],
  );

  const handleNewChat = useCallback(
    (closeMobile = false) => {
      if (initialConversationId) {
        suppressInitialSyncRef.current = true;
      }
      store.startNewConversation({ temporary: false });
      if (closeMobile) setMobileSidebarOpen(false);
      router.push("/app/chat");
    },
    [initialConversationId, router, store],
  );

  const handleNewTemporaryChat = useCallback(
    (closeMobile = false) => {
      if (initialConversationId) {
        suppressInitialSyncRef.current = true;
      }
      store.startNewConversation({ temporary: true });
      if (closeMobile) setMobileSidebarOpen(false);
      router.push("/app/chat");
    },
    [initialConversationId, router, store],
  );

  const handleSelectConversation = useCallback(
    (id: string, closeMobile = false) => {
      if (initialConversationId && initialConversationId !== id) {
        suppressInitialSyncRef.current = true;
      }
      void store.openConversation(id);
      if (closeMobile) setMobileSidebarOpen(false);
      router.push(`/app/chat/${encodeURIComponent(id)}`);
    },
    [initialConversationId, router, store],
  );

  const handleDeleteConversation = useCallback(
    async (id: string, closeMobile = false) => {
      const wasActive =
        store.getSnapshot().activeConversationId === id ||
        initialConversationId === id;
      if (wasActive && initialConversationId) {
        suppressInitialSyncRef.current = true;
      }
      const ok = await store.removeConversation(id);
      if (ok && wasActive) {
        if (closeMobile) setMobileSidebarOpen(false);
        router.push("/app/chat");
      } else if (!ok && wasActive) {
        suppressInitialSyncRef.current = false;
      }
      return ok;
    },
    [initialConversationId, router, store],
  );

  return (
    <div className="lexora-user-shell flex h-dvh w-full flex-col overflow-hidden bg-canvas text-ink">
      <UserTopBar
        session={session}
        section="chat"
        fullWidth
        sidebarAligned={
          state.capabilitiesStatus === "ready" &&
          Boolean(state.capabilities) &&
          sidebarOpen &&
          isLgViewport
        }
        onSection={handleSelectSection}
        logout={handleLogout}
      />

      {state.capabilitiesStatus === "idle" ||
      state.capabilitiesStatus === "loading" ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <LoadingState />
        </div>
      ) : state.capabilitiesStatus !== "ready" || !state.capabilities ? (
        /* Honest disabled / backend-pending state — zero fake/hardcoded responses */
        <main
          id="main-content"
          className="flex flex-1 flex-col items-center justify-center p-6"
        >
          <div
            data-testid="chat-capabilities-unavailable"
            className="w-full max-w-md space-y-4 rounded-2xl border border-border bg-surface p-6 text-center shadow-xs"
          >
            <div className="mx-auto inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-primary-soft text-primary">
              {state.capabilitiesStatus === "disabled" ? (
                <Sparkles className="h-5 w-5" aria-hidden="true" />
              ) : (
                <AlertCircle className="h-5 w-5" aria-hidden="true" />
              )}
            </div>
            <div className="space-y-1.5">
              <h1 className="text-base font-semibold text-ink">
                {state.capabilitiesStatus === "disabled"
                  ? vi
                    ? "Chat AI chưa được bật cho tài khoản hoặc máy chủ này"
                    : "AI Chat is currently disabled"
                  : vi
                    ? "Chưa kết nối được máy chủ Chat API"
                    : "Unable to reach Chat API"}
              </h1>
              <p className="text-xs leading-relaxed text-ink-muted">
                {state.capabilitiesStatus === "disabled"
                  ? vi
                    ? "Tính năng hỏi đáp gắn nguồn trực tiếp trong PDF Reader (Day 09) vẫn hoạt động bình thường."
                    : "Grounded Q&A inside the PDF Reader (Day 09) remains available."
                  : vi
                    ? "Vui lòng kiểm tra kết nối máy chủ API (/api/chat/capabilities) rồi thử lại. Không hiển thị dữ liệu giả lập."
                    : "Please verify the API server (/api/chat/capabilities) and retry. No synthetic data is injected."}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <Button
                type="button"
                onClick={() => void store.loadCapabilities()}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{vi ? "Thử lại" : "Retry"}</span>
              </Button>
              <Link
                href="/app"
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-border bg-surface px-4 text-xs font-semibold text-ink-secondary no-underline hover:bg-canvas hover:text-ink"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{vi ? "Về Thư viện" : "Back to Library"}</span>
              </Link>
            </div>
          </div>
        </main>
      ) : (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Desktop Left Collapsible History Sidebar */}
          {sidebarOpen && isLgViewport ? (
            <aside className="h-full w-[264px] shrink-0 border-r border-border">
              <ChatHistorySidebar
                capabilities={state.capabilities}
                conversations={state.conversations}
                loading={state.conversationsLoading}
                hasMore={Boolean(state.conversationsNextCursor)}
                archivedFilter={state.archivedFilter}
                search={state.historySearch}
                activeConversationId={state.activeConversationId}
                onSearchChange={(v) => store.setHistorySearch(v)}
                onToggleArchived={(arch) =>
                  void store.loadConversations({ reset: true, archived: arch })
                }
                onLoadMore={() => void store.loadConversations({ reset: false })}
                onNewChat={() => handleNewChat(false)}
                onNewTemporaryChat={() => handleNewTemporaryChat(false)}
                onSelectConversation={(id) =>
                  handleSelectConversation(id, false)
                }
                onRenameConversation={(id, title) =>
                  store.updateConversationMeta(id, { title })
                }
                onPinConversation={(id, pinned) =>
                  store.updateConversationMeta(id, { pinned })
                }
                onArchiveConversation={(id, archived) =>
                  store.updateConversationMeta(id, { archived })
                }
                onDeleteConversation={(id) =>
                  handleDeleteConversation(id, false)
                }
                onOpenMemory={() => openRightTab("memory")}
                onOpenEvidence={() => openRightTab("evidence")}
                onCollapse={() => setSidebarOpen(false)}
              />
            </aside>
          ) : null}

          {/* Center Chat Surface */}
          <main
            id="main-content"
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          >
            <ChatSurface
              mode="full"
              notebooks={notebooks}
              documents={documents}
              quota={quota}
              onReturnToReader={
                state.readerReturn ? handleReturnToReader : undefined
              }
              onOpenCitationHit={() => {
                setRightTab("sources");
                setRightDrawerOpen(true);
              }}
              onOpenRightDrawer={openRightTab}
              rightDrawerOpen={rightDrawerOpen}
              sidebarCollapsed={!isLgViewport || !sidebarOpen}
              onOpenSidebar={() => {
                if (!isLgViewport) {
                  setMobileSidebarOpen(true);
                } else {
                  setSidebarOpen(true);
                }
              }}
              onConversationCreated={(convId) => {
                if (store.getSnapshot().activeConversationId === convId) {
                  router.replace(`/app/chat/${encodeURIComponent(convId)}`);
                }
              }}
              onOpenAccountQuota={() => router.push("/app?section=account")}
            />
          </main>

          {/* Desktop On-Demand Right Drawer (Sources / Evidence / Memory) */}
          {rightDrawerOpen && isXlViewport ? (
            <div className="h-full w-[340px] shrink-0">
              <ChatRightDrawer
                activeTab={rightTab}
                onTabChange={(tab) => {
                  setRightTab(tab);
                  if (tab === "memory") void store.loadMemory();
                  if (tab === "evidence") void store.loadEvidence();
                }}
                capabilities={state.capabilities}
                messages={state.messages}
                verifiedCitation={state.verifiedCitation}
                resolvingCitationKey={state.resolvingCitationKey}
                onResolveCitation={(mid, cid) =>
                  void store.resolveCitation(mid, cid)
                }
                onOpenHitInReader={(v) =>
                  void handleOpenVerifiedCitationInReader(v)
                }
                evidence={state.evidence}
                evidenceLoading={state.evidenceLoading}
                evidenceBusy={state.evidenceBusy}
                evidenceError={state.evidenceError}
                studyResult={state.studyResult}
                studyLoading={state.studyLoading}
                onRemoveEvidence={(id) => void store.removeEvidence(id)}
                onGenerateStudy={(ids) => void store.createStudyPack(ids)}
                memory={state.memory}
                memoryLoading={state.memoryLoading}
                memoryBusy={state.memoryBusy}
                memoryError={state.memoryError}
                onToggleMemory={(en) => void store.toggleMemoryEnabled(en)}
                onAddMemory={(txt) => store.addMemoryItem(txt)}
                onEditMemory={(id, txt) => store.editMemoryItem(id, txt)}
                onRemoveMemory={(id) => void store.removeMemoryItem(id)}
                onClearAllMemory={() => void store.wipeAllMemory()}
                onClose={() => setRightDrawerOpen(false)}
              />
            </div>
          ) : null}

          {/* Mobile/Tablet History Sheet (<lg) */}
          {!isLgViewport ? (
            <Sheet
              open={mobileSidebarOpen}
              side="left"
              title={vi ? "Lịch sử Chat AI" : "Chat History"}
              onClose={() => setMobileSidebarOpen(false)}
            >
              <div className="-m-4 h-[calc(100dvh-56px)]">
                <ChatHistorySidebar
                  capabilities={state.capabilities}
                  conversations={state.conversations}
                  loading={state.conversationsLoading}
                  hasMore={Boolean(state.conversationsNextCursor)}
                  archivedFilter={state.archivedFilter}
                  search={state.historySearch}
                  activeConversationId={state.activeConversationId}
                  onSearchChange={(v) => store.setHistorySearch(v)}
                  onToggleArchived={(arch) =>
                    void store.loadConversations({ reset: true, archived: arch })
                  }
                  onLoadMore={() => void store.loadConversations({ reset: false })}
                  onNewChat={() => handleNewChat(true)}
                  onNewTemporaryChat={() => handleNewTemporaryChat(true)}
                  onSelectConversation={(id) =>
                    handleSelectConversation(id, true)
                  }
                  onRenameConversation={(id, title) =>
                    store.updateConversationMeta(id, { title })
                  }
                  onPinConversation={(id, pinned) =>
                    store.updateConversationMeta(id, { pinned })
                  }
                  onArchiveConversation={(id, archived) =>
                    store.updateConversationMeta(id, { archived })
                  }
                  onDeleteConversation={(id) =>
                    handleDeleteConversation(id, true)
                  }
                  onOpenMemory={() => {
                    setMobileSidebarOpen(false);
                    openRightTab("memory");
                  }}
                  onOpenEvidence={() => {
                    setMobileSidebarOpen(false);
                    openRightTab("evidence");
                  }}
                />
              </div>
            </Sheet>
          ) : null}

          {/* Mobile/Tablet Right Drawer Sheet (<xl) */}
          {!isXlViewport ? (
            <Sheet
              open={rightDrawerOpen}
              side="right"
              title={
                rightTab === "memory"
                  ? vi
                    ? "Bộ nhớ AI"
                    : "AI Memory"
                  : rightTab === "evidence"
                    ? vi
                      ? "Chứng cứ & Ôn tập"
                      : "Evidence & Study"
                    : vi
                      ? "Nguồn trích dẫn"
                      : "Sources"
              }
              onClose={() => setRightDrawerOpen(false)}
            >
              <div className="-m-4 h-[calc(100dvh-56px)]">
                <ChatRightDrawer
                  activeTab={rightTab}
                  onTabChange={(tab) => {
                    setRightTab(tab);
                    if (tab === "memory") void store.loadMemory();
                    if (tab === "evidence") void store.loadEvidence();
                  }}
                  capabilities={state.capabilities}
                  messages={state.messages}
                  verifiedCitation={state.verifiedCitation}
                  resolvingCitationKey={state.resolvingCitationKey}
                  onResolveCitation={(mid, cid) =>
                    void store.resolveCitation(mid, cid)
                  }
                  onOpenHitInReader={(v) =>
                    void handleOpenVerifiedCitationInReader(v)
                  }
                  evidence={state.evidence}
                  evidenceLoading={state.evidenceLoading}
                  evidenceBusy={state.evidenceBusy}
                  evidenceError={state.evidenceError}
                  studyResult={state.studyResult}
                  studyLoading={state.studyLoading}
                  onRemoveEvidence={(id) => void store.removeEvidence(id)}
                  onGenerateStudy={(ids) => void store.createStudyPack(ids)}
                  memory={state.memory}
                  memoryLoading={state.memoryLoading}
                  memoryBusy={state.memoryBusy}
                  memoryError={state.memoryError}
                  onToggleMemory={(en) => void store.toggleMemoryEnabled(en)}
                  onAddMemory={(txt) => store.addMemoryItem(txt)}
                  onEditMemory={(id, txt) => store.editMemoryItem(id, txt)}
                  onRemoveMemory={(id) => void store.removeMemoryItem(id)}
                  onClearAllMemory={() => void store.wipeAllMemory()}
                  onClose={() => setRightDrawerOpen(false)}
                />
              </div>
            </Sheet>
          ) : null}
        </div>
      )}

      <Toast message={state.toast ?? ""} onClose={() => store.setToast(null)} />
    </div>
  );
}
