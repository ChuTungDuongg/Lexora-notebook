"use client";

import { useMemo, useState } from "react";
import {
  Archive,
  Bookmark,
  Brain,
  Check,
  Clock,
  Loader2,
  MessageSquarePlus,
  MoreHorizontal,
  PanelLeftClose,
  Pencil,
  Pin,
  PinOff,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  Button,
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui";
import type {
  ChatCapabilitiesResponse,
  ChatConversation,
} from "@/lib/chat-api";
import { useLocale } from "@/lib/i18n";
import { cn, formatDateShort } from "@/lib/utils";

export function ChatHistorySidebar({
  capabilities,
  conversations,
  loading,
  hasMore,
  archivedFilter,
  search,
  activeConversationId,
  onSearchChange,
  onToggleArchived,
  onLoadMore,
  onNewChat,
  onNewTemporaryChat,
  onSelectConversation,
  onRenameConversation,
  onPinConversation,
  onArchiveConversation,
  onDeleteConversation,
  onOpenMemory,
  onOpenEvidence,
  onCollapse,
}: {
  capabilities: ChatCapabilitiesResponse;
  conversations: ChatConversation[];
  loading: boolean;
  hasMore: boolean;
  archivedFilter: boolean;
  search: string;
  activeConversationId: string | null;
  onSearchChange: (val: string) => void;
  onToggleArchived: (archived: boolean) => void;
  onLoadMore: () => void;
  onNewChat: () => void;
  onNewTemporaryChat: () => void;
  onSelectConversation: (id: string) => void;
  onRenameConversation: (id: string, title: string) => Promise<boolean>;
  onPinConversation: (id: string, pinned: boolean) => Promise<boolean>;
  onArchiveConversation: (id: string, archived: boolean) => Promise<boolean>;
  onDeleteConversation: (id: string) => Promise<boolean>;
  onOpenMemory: () => void;
  onOpenEvidence: () => void;
  onCollapse?: () => void;
}) {
  const { locale } = useLocale();
  const vi = locale === "vi";

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<ChatConversation | null>(
    null,
  );
  const [deleting, setDeleting] = useState(false);

  // Filter titles locally per contract ("Filter titles locally").
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const nonTemp = conversations.filter((c) => !c.temporary);
    if (!q) return nonTemp;
    return nonTemp.filter((c) => c.title.toLowerCase().includes(q));
  }, [conversations, search]);

  const pinned = useMemo(() => filtered.filter((c) => c.pinned), [filtered]);
  const regular = useMemo(() => filtered.filter((c) => !c.pinned), [filtered]);

  const submitRename = async (id: string) => {
    const clean = renameDraft.trim();
    if (!clean) {
      setRenamingId(null);
      return;
    }
    await onRenameConversation(id, clean);
    setRenamingId(null);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    await onDeleteConversation(deleteTarget.id);
    setDeleting(false);
    setDeleteTarget(null);
  };

  const renderRow = (conv: ChatConversation) => {
    const active = activeConversationId === conv.id;
    const isRenaming = renamingId === conv.id;

    if (isRenaming) {
      return (
        <div
          key={conv.id}
          className="flex items-center gap-1 rounded-xl border border-primary bg-surface px-2 py-1.5"
        >
          <input
            type="text"
            value={renameDraft}
            autoFocus
            onChange={(e) => setRenameDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void submitRename(conv.id);
              if (e.key === "Escape") setRenamingId(null);
            }}
            className="min-w-0 flex-1 bg-transparent text-xs text-ink outline-none"
          />
          <button
            type="button"
            aria-label={vi ? "Lưu tên" : "Save title"}
            onClick={() => void submitRename(conv.id)}
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-primary hover:bg-primary-soft"
          >
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={vi ? "Hủy" : "Cancel"}
            onClick={() => setRenamingId(null)}
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-muted hover:bg-canvas"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      );
    }

    return (
      <div
        key={conv.id}
        data-testid="chat-history-item"
        data-conversation-id={conv.id}
        className={cn(
          "group flex items-center gap-1 rounded-xl px-2 py-1.5 transition-colors",
          active
            ? "bg-primary-soft text-primary"
            : "text-ink-secondary hover:bg-canvas hover:text-ink",
        )}
      >
        <button
          type="button"
          onClick={() => onSelectConversation(conv.id)}
          className="min-w-0 flex-1 text-left"
        >
          <p className="truncate text-xs font-medium">
            {conv.title || (vi ? "Cuộc trò chuyện mới" : "New chat")}
          </p>
          <p className="mt-0.5 truncate font-mono text-[10px] text-ink-muted">
            {formatDateShort(conv.updated_at, locale)}
          </p>
        </button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={vi ? `Tùy chọn cho ${conv.title}` : `Options for ${conv.title}`}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-muted opacity-70 transition-opacity hover:bg-surface hover:text-ink group-hover:opacity-100"
            >
              <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onSelect={() => {
                setRenamingId(conv.id);
                setRenameDraft(conv.title);
              }}
            >
              <Pencil size={14} aria-hidden />
              {vi ? "Đổi tên" : "Rename"}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => void onPinConversation(conv.id, !conv.pinned)}
            >
              {conv.pinned ? (
                <>
                  <PinOff size={14} aria-hidden />
                  {vi ? "Bỏ ghim" : "Unpin"}
                </>
              ) : (
                <>
                  <Pin size={14} aria-hidden />
                  {vi ? "Ghim lên đầu" : "Pin"}
                </>
              )}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() =>
                void onArchiveConversation(conv.id, !conv.archived)
              }
            >
              <Archive size={14} aria-hidden />
              {conv.archived
                ? vi
                  ? "Khôi phục"
                  : "Unarchive"
                : vi
                  ? "Lưu trữ"
                  : "Archive"}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setDeleteTarget(conv)}>
              <Trash2 size={14} className="text-danger" aria-hidden />
              <span className="text-danger">{vi ? "Xóa" : "Delete"}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    );
  };

  return (
    <div
      data-testid="chat-history-sidebar"
      className="flex h-full min-h-0 flex-col bg-surface text-ink"
    >
      {/* Top Action Row */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-3">
        <Button
          type="button"
          data-testid="chat-new-btn"
          onClick={onNewChat}
          className="!min-h-9 flex-1 !rounded-xl !px-3 !text-xs"
        >
          <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{vi ? "Hội thoại mới" : "New chat"}</span>
        </Button>

        {capabilities.features.temporary ? (
          <button
            type="button"
            data-testid="chat-new-temp-btn"
            title={vi ? "Bắt đầu chat tạm" : "Start temporary chat"}
            aria-label={vi ? "Bắt đầu chat tạm" : "Start temporary chat"}
            onClick={onNewTemporaryChat}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-canvas text-ink-secondary transition-colors hover:border-primary/40 hover:text-primary"
          >
            <Clock className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}

        {onCollapse ? (
          <button
            type="button"
            onClick={onCollapse}
            aria-label={vi ? "Thu gọn lịch sử" : "Collapse history"}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-canvas text-ink-secondary transition-colors hover:text-ink"
          >
            <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {/* Local Title Filter & Archive Switch */}
      <div className="shrink-0 space-y-2 border-b border-border px-3 py-2.5">
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={vi ? "Lọc tiêu đề…" : "Filter titles…"}
            aria-label={vi ? "Lọc lịch sử hội thoại" : "Filter conversations"}
            className="h-8 w-full rounded-lg border border-border bg-surface-muted pr-2.5 pl-8 text-xs text-ink placeholder:text-ink-muted focus:border-primary focus:bg-surface focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-1 text-[11px]">
          <button
            type="button"
            aria-pressed={!archivedFilter}
            onClick={() => onToggleArchived(false)}
            className={cn(
              "flex-1 rounded-lg py-1 font-medium transition-colors",
              !archivedFilter
                ? "bg-primary-soft text-primary"
                : "text-ink-muted hover:bg-canvas hover:text-ink",
            )}
          >
            {vi ? "Gần đây" : "Active"}
          </button>
          <button
            type="button"
            aria-pressed={archivedFilter}
            onClick={() => onToggleArchived(true)}
            className={cn(
              "flex-1 rounded-lg py-1 font-medium transition-colors",
              archivedFilter
                ? "bg-primary-soft text-primary"
                : "text-ink-muted hover:bg-canvas hover:text-ink",
            )}
          >
            {vi ? "Đã lưu trữ" : "Archived"}
          </button>
        </div>
      </div>

      {/* Conversation List */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-2.5 py-2.5">
        {pinned.length > 0 ? (
          <div className="space-y-0.5">
            <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              {vi ? "Đã ghim" : "Pinned"}
            </p>
            {pinned.map(renderRow)}
          </div>
        ) : null}

        {regular.length > 0 ? (
          <div className="space-y-0.5">
            {pinned.length > 0 ? (
              <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                {archivedFilter
                  ? vi
                    ? "Đã lưu trữ"
                    : "Archived"
                  : vi
                    ? "Gần đây"
                    : "Recent"}
              </p>
            ) : null}
            {regular.map(renderRow)}
          </div>
        ) : null}

        {!loading && filtered.length === 0 ? (
          <p className="px-3 py-6 text-center text-xs text-ink-muted">
            {search.trim()
              ? vi
                ? "Không có hội thoại khớp từ khóa."
                : "No matching conversations."
              : archivedFilter
                ? vi
                  ? "Chưa có hội thoại lưu trữ."
                  : "No archived conversations."
                : vi
                  ? "Chưa có lịch sử hội thoại. Tin nhắn đầu tiên sẽ lưu tự động."
                  : "No conversation history yet. Your first turn will save automatically."}
          </p>
        ) : null}

        {loading ? (
          <div className="flex justify-center py-3">
            <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
          </div>
        ) : hasMore ? (
          <button
            type="button"
            onClick={onLoadMore}
            className="w-full rounded-lg border border-border bg-canvas py-1.5 text-[11px] font-medium text-ink-secondary hover:border-primary/40 hover:text-ink"
          >
            {vi ? "Tải thêm" : "Load more"}
          </button>
        ) : null}
      </div>

      {/* Footer Shortcuts (Memory & Evidence gated by capabilities) */}
      {(capabilities.features.memory || capabilities.features.evidence) ? (
        <div className="shrink-0 space-y-1 border-t border-border p-2.5">
          {capabilities.features.memory ? (
            <button
              type="button"
              data-testid="chat-open-memory-btn"
              onClick={onOpenMemory}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-medium text-ink-secondary transition-colors hover:bg-canvas hover:text-ink"
            >
              <Brain className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>{vi ? "Bộ nhớ AI" : "AI Memory"}</span>
            </button>
          ) : null}
          {capabilities.features.evidence ? (
            <button
              type="button"
              data-testid="chat-open-evidence-btn"
              onClick={onOpenEvidence}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-medium text-ink-secondary transition-colors hover:bg-canvas hover:text-ink"
            >
              <Bookmark className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>{vi ? "Chứng cứ & Ôn tập" : "Evidence & Study"}</span>
            </button>
          ) : null}
        </div>
      ) : null}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={vi ? "Xóa cuộc trò chuyện?" : "Delete conversation?"}
        description={
          vi
            ? `Cuộc trò chuyện “${deleteTarget?.title || ""}” sẽ bị xóa vĩnh viễn và không thể khôi phục.`
            : `Conversation “${deleteTarget?.title || ""}” will be permanently deleted.`
        }
        confirmLabel={deleting ? (vi ? "Đang xóa…" : "Deleting…") : vi ? "Xóa" : "Delete"}
        cancelLabel={vi ? "Hủy" : "Cancel"}
        destructive
        busy={deleting}
        onConfirm={() => void confirmDelete()}
        onClose={() => setDeleteTarget(null)}
      />
    </div>
  );
}
