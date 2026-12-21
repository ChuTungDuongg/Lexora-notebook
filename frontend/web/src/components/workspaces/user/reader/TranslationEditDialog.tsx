"use client";

import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Info,
  Loader2,
  RotateCcw,
  Save,
} from "lucide-react";
import { Badge, Button, Dialog } from "@/components/ui";
import {
  revertTranslationBlock,
  updateTranslationBlock,
  type TranslationBlock,
} from "@/lib/api";

export function TranslationEditDialog({
  open,
  blocks,
  initialBlockId,
  locale,
  versionId,
  jobId,
  csrfToken,
  backendPersistenceReady = false,
  onBlockUpdated,
  onClose,
}: {
  open: boolean;
  blocks: TranslationBlock[];
  initialBlockId: string | null;
  locale: "vi" | "en";
  versionId: string;
  jobId: string | null;
  csrfToken?: string;
  /** True only when backend proofreading is supported for the selected saved real terminal job. */
  backendPersistenceReady?: boolean;
  onBlockUpdated?: (block: TranslationBlock) => void;
  onClose: () => void;
}) {
  const vi = locale === "vi";
  const initialIndex = Math.max(
    0,
    initialBlockId
      ? blocks.findIndex((b) => b.block_id === initialBlockId)
      : 0,
  );
  const [blockIndex, setBlockIndex] = useState(initialIndex);
  const currentBlock = blocks[blockIndex] ?? blocks[0] ?? null;
  const [draftText, setDraftText] = useState(currentBlock?.target_text ?? "");
  const [pendingAction, setPendingAction] = useState<
    null | { type: "close" } | { type: "goto"; index: number }
  >(null);
  const [saving, setSaving] = useState(false);
  const [reverting, setReverting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [savedNotice, setSavedNotice] = useState("");

  if (!open || !currentBlock) return null;

  const busy = saving || reverting;
  const canPersist = backendPersistenceReady && Boolean(jobId);
  const isDirty = draftText !== currentBlock.target_text;
  const isEdited = currentBlock.edited_at != null;

  const navigateToIndex = (nextIndex: number) => {
    const clamped = Math.max(0, Math.min(blocks.length - 1, nextIndex));
    setBlockIndex(clamped);
    setDraftText(blocks[clamped]?.target_text ?? "");
    setPendingAction(null);
    setErrorMessage("");
    setSavedNotice("");
  };

  const requestClose = () => {
    if (busy) return;
    if (isDirty) {
      setPendingAction({ type: "close" });
      return;
    }
    onClose();
  };

  const requestGoto = (nextIndex: number) => {
    if (busy || nextIndex < 0 || nextIndex >= blocks.length) return;
    if (isDirty) {
      setPendingAction({ type: "goto", index: nextIndex });
      return;
    }
    navigateToIndex(nextIndex);
  };

  const confirmDiscard = () => {
    if (!pendingAction) return;
    if (pendingAction.type === "close") {
      setPendingAction(null);
      onClose();
    } else {
      navigateToIndex(pendingAction.index);
    }
  };

  const handleSave = async () => {
    if (!canPersist || !jobId || busy || !isDirty || !draftText.trim()) return;
    setSaving(true);
    setErrorMessage("");
    setSavedNotice("");
    try {
      const updated = await updateTranslationBlock(
        versionId,
        currentBlock.block_id,
        {
          target_text: draftText,
          job_id: jobId,
          edit_revision: currentBlock.edit_revision ?? 0,
        },
        { csrfToken },
      );
      setDraftText(updated.target_text);
      setPendingAction(null);
      setSavedNotice(vi ? "Đã lưu hiệu đính." : "Edit saved.");
      onBlockUpdated?.(updated);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : vi
            ? "Không thể lưu hiệu đính. Bản nháp của bạn vẫn được giữ nguyên."
            : "Unable to save edit. Your draft has been preserved.",
      );
    } finally {
      setSaving(false);
    }
  };

  const handleRevert = async () => {
    if (!canPersist || !jobId || busy || !isEdited) return;
    setReverting(true);
    setErrorMessage("");
    setSavedNotice("");
    try {
      const updated = await revertTranslationBlock(
        versionId,
        currentBlock.block_id,
        {
          job_id: jobId,
          edit_revision: currentBlock.edit_revision ?? 0,
        },
        { csrfToken },
      );
      setDraftText(updated.target_text);
      setPendingAction(null);
      setSavedNotice(
        vi ? "Đã khôi phục bản dịch máy." : "Reverted to machine translation.",
      );
      onBlockUpdated?.(updated);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : vi
            ? "Không thể khôi phục bản dịch máy. Bản nháp của bạn vẫn được giữ nguyên."
            : "Unable to revert to machine translation. Your draft has been preserved.",
      );
    } finally {
      setReverting(false);
    }
  };

  return (
    <Dialog
      open={open}
      title={
        vi
          ? `Hiệu đính bản dịch · Trang ${currentBlock.page_number}`
          : `Edit translation · Page ${currentBlock.page_number}`
      }
      closeLabel={vi ? "Đóng" : "Close"}
      onClose={requestClose}
      className="!w-[min(640px,calc(100vw-24px))] !rounded-2xl !p-5 sm:!p-6"
    >
      <div
        data-testid="translation-edit-dialog"
        className="space-y-4 text-xs text-ink"
      >
        {/* Block stepper + Edited status */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={busy || blockIndex <= 0}
              aria-label={vi ? "Đoạn trước" : "Previous block"}
              onClick={() => requestGoto(blockIndex - 1)}
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-border bg-canvas text-ink-secondary transition-colors hover:bg-surface hover:text-ink disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <span className="px-1 font-mono text-[11px] font-semibold text-ink">
              {vi
                ? `Đoạn ${blockIndex + 1} / ${blocks.length}`
                : `Block ${blockIndex + 1} / ${blocks.length}`}
            </span>
            <button
              type="button"
              disabled={busy || blockIndex >= blocks.length - 1}
              aria-label={vi ? "Đoạn sau" : "Next block"}
              onClick={() => requestGoto(blockIndex + 1)}
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-border bg-canvas text-ink-secondary transition-colors hover:bg-surface hover:text-ink disabled:opacity-40"
            >
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {isEdited ? (
              <Badge tone="default">
                {vi ? "Đã hiệu đính" : "Manually edited"}
              </Badge>
            ) : (
              <Badge tone="muted">
                {vi ? "Bản dịch máy" : "Machine translated"}
              </Badge>
            )}
            {isDirty ? (
              <Badge tone="warning" data-testid="translation-edit-dirty-badge">
                {vi ? "Bản nháp chưa lưu" : "Unsaved draft"}
              </Badge>
            ) : null}
          </div>
        </div>

        {/* Unsaved draft confirmation banner */}
        {pendingAction ? (
          <div
            role="alert"
            data-testid="translation-edit-unsaved-warning"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/40 bg-warning-bg px-3 py-2.5 text-warning"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="font-medium text-ink">
                {vi
                  ? "Bạn có thay đổi chưa lưu. Rời khỏi sẽ mất bản nháp này."
                  : "You have unsaved changes. Leaving will discard this draft."}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setPendingAction(null)}
                className="!min-h-7 !rounded-lg !px-2.5 !text-[11px]"
              >
                {vi ? "Tiếp tục sửa" : "Keep editing"}
              </Button>
              <Button
                type="button"
                data-testid="translation-edit-discard-btn"
                onClick={confirmDiscard}
                className="!min-h-7 !rounded-lg !px-2.5 !text-[11px]"
              >
                {vi ? "Bỏ thay đổi" : "Discard"}
              </Button>
            </div>
          </div>
        ) : null}

        {/* Source EN (read-only, scrollable for long blocks) */}
        <div className="space-y-1">
          <span className="block font-semibold text-ink-secondary">
            {vi ? "Nguyên văn tiếng Anh (EN)" : "Original English (EN)"}
          </span>
          <div className="max-h-40 overflow-y-auto rounded-xl border border-border bg-canvas/70 p-3 text-[13px] leading-relaxed whitespace-pre-wrap break-words text-ink-secondary">
            {currentBlock.source_text}
          </div>
        </div>

        {/* Target VI textarea */}
        <label className="block space-y-1.5">
          <span className="block font-semibold text-ink">
            {vi ? "Bản dịch tiếng Việt (VI)" : "Vietnamese translation (VI)"}
          </span>
          <textarea
            data-testid="translation-edit-textarea"
            rows={5}
            disabled={busy}
            value={draftText}
            onChange={(e) => {
              setDraftText(e.target.value);
              if (savedNotice) setSavedNotice("");
              if (errorMessage) setErrorMessage("");
            }}
            className="min-h-[120px] w-full resize-y rounded-xl border border-border bg-surface p-3 text-[14px] leading-relaxed text-ink outline-none transition-colors focus:border-primary disabled:opacity-60"
          />
        </label>

        {savedNotice ? (
          <div
            role="status"
            data-testid="translation-edit-saved-notice"
            className="flex items-center gap-2 rounded-xl border border-primary/30 bg-primary-soft/45 px-3 py-2 text-[11.5px] font-medium text-ink"
          >
            <CheckCircle2
              className="h-4 w-4 shrink-0 text-primary"
              aria-hidden="true"
            />
            <span>{savedNotice}</span>
          </div>
        ) : null}

        {errorMessage ? (
          <div
            role="alert"
            data-testid="translation-edit-error"
            className="flex items-start gap-2 rounded-xl border border-danger/30 bg-danger-bg px-3 py-2 text-[11.5px] leading-relaxed text-danger"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        ) : null}

        {/* Backend persistence status notice (honest, never calls Luna) */}
        {!canPersist ? (
          <div
            role="status"
            data-testid="translation-edit-backend-notice"
            className="flex items-start gap-2 rounded-xl border border-border bg-surface-muted/80 px-3 py-2.5 text-[11.5px] leading-relaxed text-ink-secondary"
          >
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <span>
              {vi
                ? "Sửa thủ công không gọi Luna và giữ nguyên phiên bản tài liệu, trang, đoạn và trích dẫn. Nút Lưu và Khôi phục bản dịch máy đang tạm khóa vì bản dịch này chưa hỗ trợ lưu hiệu đính."
                : "Manual edits never call Luna and preserve document version, page, block, and citation locators. Save and Revert to machine translation are currently disabled because proofreading persistence is not available for this translation."}
            </span>
          </div>
        ) : null}

        {/* Footer actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <Button
            type="button"
            variant="secondary"
            disabled={!canPersist || !isEdited || busy}
            onClick={() => void handleRevert()}
            title={
              !canPersist
                ? vi
                  ? "Chờ backend hỗ trợ lưu và khôi phục bản dịch máy"
                  : "Waiting for backend revert API"
                : undefined
            }
            data-testid="translation-edit-revert-btn"
            className="!min-h-8 !rounded-lg !px-3 !text-xs"
          >
            {reverting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {vi ? "Khôi phục bản dịch máy" : "Revert to machine translation"}
            </span>
          </Button>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              data-testid="translation-edit-cancel-btn"
              onClick={requestClose}
              className="!min-h-8 !rounded-lg !px-3.5 !text-xs"
            >
              {vi ? "Hủy" : "Cancel"}
            </Button>
            <Button
              type="button"
              disabled={!canPersist || !isDirty || !draftText.trim() || busy}
              onClick={() => void handleSave()}
              title={
                !canPersist
                  ? vi
                    ? "Chờ backend bổ sung API lưu hiệu đính thủ công"
                    : "Waiting for backend manual-edit persistence API"
                  : undefined
              }
              data-testid="translation-edit-save-btn"
              className="!min-h-8 !rounded-lg !px-4 !text-xs"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{vi ? "Lưu hiệu đính" : "Save edit"}</span>
            </Button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
