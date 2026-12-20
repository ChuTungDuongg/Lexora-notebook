"use client";

import { useState } from "react";
import {
  ArrowUpRight,
  Bookmark,
  Brain,
  Check,
  FileCheck2,
  GraduationCap,
  Loader2,
  Pencil,
  Plus,
  Quote,
  Trash2,
  X,
} from "lucide-react";
import { Badge, Button, ConfirmDialog } from "@/components/ui";
import {
  countCodePoints,
  normalizeNfcTrim,
  type ChatCapabilitiesResponse,
  type ChatEvidenceItem,
  type ChatMemoryState,
  type ChatMessage,
  type ChatStudyResponse,
} from "@/lib/chat-api";
import type { ChatVerifiedCitation } from "@/lib/chat-store";
import { useLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export type ChatRightTab = "sources" | "evidence" | "memory";

export function ChatRightDrawer({
  activeTab,
  onTabChange,
  capabilities,
  messages,
  verifiedCitation,
  resolvingCitationKey,
  onResolveCitation,
  onOpenHitInReader,
  evidence,
  evidenceLoading,
  evidenceBusy,
  evidenceError,
  studyResult,
  studyLoading,
  onRemoveEvidence,
  onGenerateStudy,
  memory,
  memoryLoading,
  memoryBusy,
  memoryError,
  onToggleMemory,
  onAddMemory,
  onEditMemory,
  onRemoveMemory,
  onClearAllMemory,
  onClose,
}: {
  activeTab: ChatRightTab;
  onTabChange: (tab: ChatRightTab) => void;
  capabilities: ChatCapabilitiesResponse;
  messages: ChatMessage[];
  verifiedCitation: ChatVerifiedCitation | null;
  resolvingCitationKey: string | null;
  onResolveCitation: (messageId: string, citationId: string) => void;
  onOpenHitInReader?: (verified: ChatVerifiedCitation) => void;
  evidence: ChatEvidenceItem[];
  evidenceLoading: boolean;
  evidenceBusy: boolean;
  evidenceError: string | null;
  studyResult: ChatStudyResponse | null;
  studyLoading: boolean;
  onRemoveEvidence: (id: string) => void;
  onGenerateStudy: (ids: string[]) => void;
  memory: ChatMemoryState | null;
  memoryLoading: boolean;
  memoryBusy: boolean;
  memoryError: string | null;
  onToggleMemory: (enabled: boolean) => void;
  onAddMemory: (text: string) => Promise<boolean>;
  onEditMemory: (id: string, text: string) => Promise<boolean>;
  onRemoveMemory: (id: string) => void;
  onClearAllMemory: () => void;
  onClose: () => void;
}) {
  const { locale } = useLocale();
  const vi = locale === "vi";

  const [newMemoryText, setNewMemoryText] = useState("");
  const [editingMemId, setEditingMemId] = useState<string | null>(null);
  const [editingMemText, setEditingMemText] = useState("");
  const [confirmClearMem, setConfirmClearMem] = useState(false);
  const [selectedEvidenceIds, setSelectedEvidenceIds] = useState<string[]>([]);

  const allCitations = messages.flatMap((m) =>
    m.citations.map((c, idx) => ({
      messageId: m.id,
      citation: c,
      index: idx + 1,
    })),
  );

  const newMemLen = countCodePoints(normalizeNfcTrim(newMemoryText));

  const toggleEvidenceSelection = (id: string) => {
    setSelectedEvidenceIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  return (
    <aside
      data-testid="chat-right-drawer"
      aria-label={vi ? "Nguồn, chứng cứ và bộ nhớ" : "Sources, evidence and memory"}
      className="flex h-full min-h-0 flex-col border-l border-border bg-surface text-ink"
    >
      {/* Header Tabs */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-2.5">
        <div role="tablist" className="flex items-center gap-1">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "sources"}
            onClick={() => onTabChange("sources")}
            className={cn(
              "inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors",
              activeTab === "sources"
                ? "bg-primary-soft text-primary"
                : "text-ink-muted hover:bg-canvas hover:text-ink",
            )}
          >
            <Quote className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{vi ? "Nguồn" : "Sources"}</span>
          </button>

          {capabilities.features.evidence ? (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "evidence"}
              onClick={() => onTabChange("evidence")}
              className={cn(
                "inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors",
                activeTab === "evidence"
                  ? "bg-primary-soft text-primary"
                  : "text-ink-muted hover:bg-canvas hover:text-ink",
              )}
            >
              <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{vi ? "Chứng cứ" : "Evidence"}</span>
            </button>
          ) : null}

          {capabilities.features.memory ? (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "memory"}
              onClick={() => onTabChange("memory")}
              className={cn(
                "inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors",
                activeTab === "memory"
                  ? "bg-primary-soft text-primary"
                  : "text-ink-muted hover:bg-canvas hover:text-ink",
              )}
            >
              <Brain className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{vi ? "Bộ nhớ" : "Memory"}</span>
            </button>
          ) : null}
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label={vi ? "Đóng ngăn phụ" : "Close side drawer"}
          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-ink-muted hover:bg-canvas hover:text-ink"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Drawer Scroll Body */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3.5 text-xs">
        {/* 1. SOURCES TAB */}
        {activeTab === "sources" ? (
          <div className="space-y-4">
            {verifiedCitation ? (
              <div
                data-testid="chat-verified-citation-card"
                className="space-y-2 rounded-xl border border-primary/35 bg-primary-soft/30 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-primary">
                    <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {vi ? "Đã xác minh từ máy chủ" : "Verified by server"}
                    </span>
                  </span>
                  <Badge>{verifiedCitation.hit.label}</Badge>
                </div>
                <p className="font-semibold text-ink">
                  {verifiedCitation.hit.title}
                </p>
                <p className="font-mono text-[10.5px] text-ink-secondary">
                  v{verifiedCitation.hit.version_number} ·{" "}
                  {vi
                    ? `Trang ${verifiedCitation.hit.page_number}`
                    : `Page ${verifiedCitation.hit.page_number}`}{" "}
                  · {verifiedCitation.hit.spans.length}{" "}
                  {vi ? "vùng" : "spans"}
                </p>
                {verifiedCitation.hit.excerpt ? (
                  <p className="whitespace-pre-wrap break-words rounded-lg border border-border/70 bg-surface p-2.5 leading-relaxed text-ink">
                    {verifiedCitation.hit.excerpt}
                  </p>
                ) : null}
                {onOpenHitInReader ? (
                  <Button
                    type="button"
                    data-testid="chat-open-citation-in-reader-btn"
                    onClick={() => onOpenHitInReader(verifiedCitation)}
                    className="!min-h-8 w-full !rounded-xl !text-xs"
                  >
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {vi ? "Mở đúng trang trong PDF Reader" : "Open in PDF Reader"}
                    </span>
                  </Button>
                ) : null}
              </div>
            ) : null}

            <div className="space-y-2">
              <p className="font-semibold text-ink">
                {vi
                  ? `Tất cả trích dẫn (${allCitations.length})`
                  : `All citations (${allCitations.length})`}
              </p>
              {allCitations.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border bg-canvas/40 p-4 text-center text-ink-muted">
                  {vi
                    ? "Chưa có nguồn trích dẫn nào trong cuộc trò chuyện này."
                    : "No citations in this conversation yet."}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {allCitations.map(({ messageId, citation, index }) => {
                    const key = `${messageId}:${citation.id}`;
                    const isResolving = resolvingCitationKey === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        disabled={Boolean(resolvingCitationKey)}
                        onClick={() => onResolveCitation(messageId, citation.id)}
                        className="flex w-full items-center justify-between gap-2 rounded-xl border border-border bg-canvas/50 p-2.5 text-left transition-colors hover:border-primary/45 hover:bg-surface"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded bg-primary-soft px-1 font-mono text-[10.5px] font-bold text-primary">
                            [{index}]
                          </span>
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-ink">
                              {citation.label ||
                                (vi
                                  ? `Trang ${citation.page_number}`
                                  : `Page ${citation.page_number}`)}
                            </p>
                            <p className="truncate font-mono text-[10px] text-ink-muted">
                              p.{citation.page_number} ·{" "}
                              {citation.document_version_id}
                            </p>
                          </div>
                        </div>
                        {isResolving ? (
                          <Loader2
                            className="h-3.5 w-3.5 shrink-0 animate-spin text-primary"
                            aria-hidden="true"
                          />
                        ) : (
                          <span className="shrink-0 font-medium text-primary">
                            {vi ? "Xác minh" : "Verify"}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : null}

        {/* 2. EVIDENCE & STUDY TAB */}
        {activeTab === "evidence" && capabilities.features.evidence ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold text-ink">
                {vi
                  ? `Chứng cứ đã lưu (${evidence.length})`
                  : `Saved evidence (${evidence.length})`}
              </p>
              {evidence.length > 0 ? (
                <Button
                  type="button"
                  disabled={
                    studyLoading ||
                    (selectedEvidenceIds.length === 0 && evidence.length === 0)
                  }
                  data-testid="chat-generate-study-btn"
                  onClick={() =>
                    onGenerateStudy(
                      selectedEvidenceIds.length > 0
                        ? selectedEvidenceIds
                        : evidence.map((e) => e.id),
                    )
                  }
                  className="!min-h-7 !rounded-lg !px-2.5 !text-[11px]"
                >
                  {studyLoading ? (
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                  ) : (
                    <GraduationCap className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{vi ? "Tạo bộ ôn tập" : "Generate study"}</span>
                </Button>
              ) : null}
            </div>

            {evidenceError ? (
              <p role="alert" className="rounded-lg bg-danger-bg p-2.5 text-danger">
                {evidenceError}
              </p>
            ) : null}

            {evidenceLoading ? (
              <div className="flex justify-center py-6">
                <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
              </div>
            ) : evidence.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border bg-canvas/40 p-4 text-center text-ink-muted">
                {vi
                  ? "Bấm «Lưu nguồn» dưới câu trả lời có dẫn chứng để gom chứng cứ ôn tập."
                  : "Click Save evidence under cited answers to collect study passages."}
              </p>
            ) : (
              <div className="space-y-2">
                {evidence.map((ev) => {
                  const checked = selectedEvidenceIds.includes(ev.id);
                  return (
                    <div
                      key={ev.id}
                      data-testid="chat-evidence-item"
                      className="space-y-1.5 rounded-xl border border-border bg-canvas/50 p-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <label className="flex min-w-0 cursor-pointer items-center gap-2 font-semibold text-ink">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleEvidenceSelection(ev.id)}
                            className="h-3.5 w-3.5 accent-primary"
                          />
                          <span className="truncate">{ev.label}</span>
                        </label>
                        <button
                          type="button"
                          disabled={evidenceBusy}
                          aria-label={vi ? "Xóa chứng cứ" : "Remove evidence"}
                          onClick={() => onRemoveEvidence(ev.id)}
                          className="text-ink-muted hover:text-danger"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                      <p className="whitespace-pre-wrap break-words text-[11.5px] leading-relaxed text-ink-secondary">
                        {ev.text}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Generated Study Matrix & Questions */}
            {studyResult ? (
              <div
                data-testid="chat-study-result"
                className="space-y-3 border-t border-border pt-3"
              >
                <p className="font-semibold text-primary">
                  {vi ? "Bộ ôn tập từ trích đoạn gốc" : "Study pack from cited passages"}
                </p>

                {studyResult.matrix.length > 0 ? (
                  <div className="overflow-x-auto rounded-xl border border-border bg-surface">
                    <table className="w-full border-collapse text-left text-[11.5px]">
                      <thead>
                        <tr className="border-b border-border bg-surface-muted text-ink-secondary">
                          <th className="px-2.5 py-1.5 font-semibold">
                            {vi ? "Nguồn" : "Source"}
                          </th>
                          <th className="px-2.5 py-1.5 font-semibold">
                            {vi ? "Đoạn trích" : "Passage"}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {studyResult.matrix.map((row) => (
                          <tr key={row.id}>
                            <td className="px-2.5 py-2 font-medium text-ink">
                              {row.label}
                            </td>
                            <td className="px-2.5 py-2 text-ink-secondary">
                              {row.text}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}

                {studyResult.questions.length > 0 ? (
                  <div className="space-y-2">
                    {studyResult.questions.map((q, idx) => (
                      <details
                        key={q.id}
                        className="rounded-xl border border-border bg-canvas/50 p-2.5"
                      >
                        <summary className="cursor-pointer font-semibold text-ink">
                          {idx + 1}. {q.prompt}
                        </summary>
                        <div className="mt-2 space-y-1 border-t border-border pt-2 text-[11.5px]">
                          <p className="font-medium text-primary">
                            {vi ? "Đáp án:" : "Answer:"} {q.answer}
                          </p>
                          {q.explanation ? (
                            <p className="text-ink-secondary">{q.explanation}</p>
                          ) : null}
                        </div>
                      </details>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* 3. MEMORY TAB */}
        {activeTab === "memory" && capabilities.features.memory ? (
          <div className="space-y-4" data-testid="chat-memory-panel">
            {memoryLoading && !memory ? (
              <div className="flex justify-center py-6">
                <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
              </div>
            ) : memory ? (
              <>
                <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-canvas/50 p-3">
                  <div>
                    <p className="font-semibold text-ink">
                      {vi ? "Bật bộ nhớ hội thoại" : "Enable chat memory"}
                    </p>
                    <p className="mt-0.5 text-[11px] text-ink-muted">
                      {vi
                        ? "Ghi nhớ các tùy chọn học tập ngắn qua các phiên."
                        : "Remember concise study preferences across sessions."}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={memory.enabled}
                    disabled={memoryBusy}
                    data-testid="chat-memory-toggle"
                    onClick={() => onToggleMemory(!memory.enabled)}
                    className={cn(
                      "relative inline-flex h-6 w-10 shrink-0 items-center rounded-full transition-colors disabled:opacity-50",
                      memory.enabled ? "bg-primary" : "bg-border-strong",
                    )}
                  >
                    <span
                      className={cn(
                        "inline-block h-4 w-4 rounded-full bg-white shadow-xs transition-transform",
                        memory.enabled ? "translate-x-5" : "translate-x-1",
                      )}
                    />
                  </button>
                </div>

                {/* Server Capacity Meter (Unicode NFC code points; item_limit = max chars per single entry) */}
                {(() => {
                  const pct =
                    memory.limit_chars > 0
                      ? Math.min(
                          100,
                          Math.round(
                            (memory.used_chars / memory.limit_chars) * 100,
                          ),
                        )
                      : 0;
                  const isFull =
                    memory.limit_chars > 0 &&
                    memory.used_chars >= memory.limit_chars;
                  const isNearFull = !isFull && pct >= 80;
                  const addOverItem = newMemLen > memory.item_limit;
                  const addOverTotal =
                    memory.used_chars + newMemLen > memory.limit_chars;

                  return (
                    <>
                      <div className="space-y-1.5 rounded-xl border border-border bg-surface p-3">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-ink-secondary">
                            {vi ? "Tổng dung lượng bộ nhớ" : "Total memory capacity"}
                          </span>
                          <span
                            data-testid="chat-memory-capacity"
                            className={cn(
                              "font-mono font-semibold",
                              isFull
                                ? "text-danger"
                                : isNearFull
                                  ? "text-warning"
                                  : "text-ink",
                            )}
                          >
                            {memory.used_chars}/{memory.limit_chars}{" "}
                            {vi ? "ký tự" : "chars"} ({pct}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-border">
                          <div
                            className={cn(
                              "h-full rounded-full transition-all",
                              isFull
                                ? "bg-danger"
                                : isNearFull
                                  ? "bg-warning"
                                  : "bg-primary",
                            )}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <p className="text-[10.5px] text-ink-muted">
                          {vi
                            ? `${memory.items.length} mục đã lưu · Tối đa ${memory.item_limit} ký tự NFC / mục`
                            : `${memory.items.length} items saved · Max ${memory.item_limit} NFC chars per entry`}
                        </p>
                      </div>

                      {isFull ? (
                        <p
                          role="status"
                          data-testid="chat-memory-full-warning"
                          className="rounded-xl border border-danger/35 bg-danger-bg px-3 py-2 text-[11px] text-danger"
                        >
                          {vi
                            ? "Bộ nhớ đã đầy (100%). Hãy xóa bớt hoặc rút gọn mục cũ để lưu thêm."
                            : "Memory is full (100%). Delete or shorten existing entries to free space."}
                        </p>
                      ) : isNearFull ? (
                        <p
                          role="status"
                          data-testid="chat-memory-80-warning"
                          className="rounded-xl border border-warning/35 bg-warning-bg px-3 py-2 text-[11px] text-warning"
                        >
                          {vi
                            ? `Bộ nhớ đã dùng ${pct}% (≥80%). Bạn có thể xóa bớt mục không còn cần thiết.`
                            : `Memory is at ${pct}% (≥80%). Consider removing unneeded entries.`}
                        </p>
                      ) : null}

                      {memoryError ? (
                        <p
                          role="alert"
                          data-testid="chat-memory-error"
                          className="rounded-xl border border-danger/35 bg-danger-bg p-2.5 text-danger"
                        >
                          {memoryError}
                        </p>
                      ) : null}

                      {/* Add Memory Form */}
                      {!memory.enabled ? (
                        <p
                          data-testid="chat-memory-disabled-guidance"
                          className="rounded-xl border border-border bg-canvas/50 px-3 py-2 text-[11px] text-ink-muted"
                        >
                          {vi
                            ? "Bộ nhớ đang tắt. Bật công tắc ở trên để thêm hoặc sửa ghi nhớ (bạn vẫn có thể xóa mục cũ)."
                            : "Memory is off. Turn on the switch above to add or edit entries (you can still delete old items)."}
                        </p>
                      ) : null}
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (
                            !memory.enabled ||
                            addOverItem ||
                            addOverTotal ||
                            newMemLen === 0
                          ) {
                            return;
                          }
                          void onAddMemory(newMemoryText).then((ok) => {
                            if (ok) setNewMemoryText("");
                          });
                        }}
                        className="space-y-2"
                      >
                        <textarea
                          rows={2}
                          disabled={!memory.enabled || memoryBusy || isFull}
                          data-testid="chat-memory-input"
                          value={newMemoryText}
                          onChange={(e) => setNewMemoryText(e.target.value)}
                          placeholder={
                            vi
                              ? "Ví dụ: Ưu tiên giải thích bằng tiếng Việt và giữ thuật ngữ gốc…"
                              : "Example: Prefer Vietnamese explanations with original terms…"
                          }
                          className="w-full resize-none rounded-xl border border-border bg-canvas p-2.5 text-xs text-ink outline-none focus:border-primary disabled:opacity-50"
                        />
                        <div className="flex items-center justify-between gap-2">
                          <span
                            data-testid="chat-memory-add-counter"
                            className={cn(
                              "font-mono text-[10.5px]",
                              addOverItem || addOverTotal
                                ? "font-semibold text-danger"
                                : "text-ink-muted",
                            )}
                          >
                            {newMemLen}/{memory.item_limit}{" "}
                            {vi ? "ký tự NFC / mục" : "NFC chars / entry"}
                            {addOverTotal && !addOverItem
                              ? vi
                                ? " (vượt tổng bộ nhớ)"
                                : " (exceeds total limit)"
                              : ""}
                          </span>
                          <Button
                            type="submit"
                            disabled={
                              !memory.enabled ||
                              memoryBusy ||
                              newMemLen === 0 ||
                              addOverItem ||
                              addOverTotal
                            }
                            data-testid="chat-memory-add-btn"
                            className="!min-h-8 !rounded-xl !px-3 !text-xs"
                          >
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{vi ? "Thêm ghi nhớ" : "Add memory"}</span>
                          </Button>
                        </div>
                      </form>
                    </>
                  );
                })()}

                {/* Memory Items List */}
                <div className="space-y-2">
                  {memory.items.map((item) => {
                    const isEditing = editingMemId === item.id;
                    const editLen = isEditing
                      ? countCodePoints(normalizeNfcTrim(editingMemText))
                      : 0;
                    const oldItemLen = countCodePoints(
                      normalizeNfcTrim(item.text),
                    );
                    const editOverItem = editLen > memory.item_limit;
                    const editOverTotal =
                      Math.max(0, memory.used_chars - oldItemLen) + editLen >
                      memory.limit_chars;
                    return (
                      <div
                        key={item.id}
                        data-testid="chat-memory-item"
                        className="rounded-xl border border-border bg-canvas/50 p-2.5"
                      >
                        {isEditing ? (
                          <div className="space-y-2">
                            <textarea
                              rows={2}
                              disabled={!memory.enabled || memoryBusy}
                              data-testid="chat-memory-edit-input"
                              value={editingMemText}
                              onChange={(e) => setEditingMemText(e.target.value)}
                              className="w-full resize-none rounded-lg border border-primary bg-surface p-2 text-xs text-ink outline-none disabled:opacity-50"
                            />
                            <div className="flex items-center justify-between gap-2">
                              <span
                                data-testid="chat-memory-edit-counter"
                                className={cn(
                                  "font-mono text-[10px]",
                                  editOverItem || editOverTotal
                                    ? "font-semibold text-danger"
                                    : "text-ink-muted",
                                )}
                              >
                                {editLen}/{memory.item_limit} NFC
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setEditingMemId(null)}
                                  className="rounded-lg px-2 py-1 text-[11px] text-ink-muted hover:bg-surface"
                                >
                                  {vi ? "Hủy" : "Cancel"}
                                </button>
                                <button
                                  type="button"
                                  data-testid="chat-memory-edit-save-btn"
                                  disabled={
                                    !memory.enabled ||
                                    memoryBusy ||
                                    editLen === 0 ||
                                    editOverItem ||
                                    editOverTotal
                                  }
                                  onClick={() =>
                                    void onEditMemory(
                                      item.id,
                                      editingMemText,
                                    ).then((ok) => {
                                      if (ok) setEditingMemId(null);
                                    })
                                  }
                                  className="inline-flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1 text-[11px] font-semibold text-on-primary disabled:opacity-50"
                                >
                                  <Check className="h-3 w-3" aria-hidden="true" />
                                  <span>{vi ? "Lưu" : "Save"}</span>
                                </button>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-start justify-between gap-2">
                            <p className="whitespace-pre-wrap break-words leading-relaxed text-ink">
                              {item.text}
                            </p>
                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                disabled={!memory.enabled || memoryBusy}
                                aria-label={vi ? "Sửa mục bộ nhớ" : "Edit memory item"}
                                onClick={() => {
                                  setEditingMemId(item.id);
                                  setEditingMemText(item.text);
                                }}
                                className="inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-muted hover:bg-surface hover:text-ink disabled:opacity-40"
                              >
                                <Pencil className="h-3 w-3" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                disabled={memoryBusy}
                                aria-label={vi ? "Xóa mục bộ nhớ" : "Delete memory item"}
                                onClick={() => onRemoveMemory(item.id)}
                                className="inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-muted hover:bg-surface hover:text-danger"
                              >
                                <Trash2 className="h-3 w-3" aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {memory.items.length > 0 ? (
                    <button
                      type="button"
                      disabled={memoryBusy}
                      data-testid="chat-memory-clear-all-btn"
                      onClick={() => setConfirmClearMem(true)}
                      className="w-full rounded-xl border border-danger/30 bg-danger-bg/60 py-2 text-xs font-medium text-danger hover:bg-danger-bg"
                    >
                      {vi ? "Xóa toàn bộ bộ nhớ" : "Clear all memory"}
                    </button>
                  ) : (
                    <p className="py-3 text-center text-ink-muted">
                      {vi ? "Chưa có mục ghi nhớ nào." : "No memory items yet."}
                    </p>
                  )}
                </div>
              </>
            ) : (
              <p className="py-4 text-center text-ink-muted">
                {memoryError ||
                  (vi ? "Không thể tải bộ nhớ." : "Unable to load memory.")}
              </p>
            )}
          </div>
        ) : null}
      </div>

      <ConfirmDialog
        open={confirmClearMem}
        title={vi ? "Xóa toàn bộ bộ nhớ AI?" : "Clear all AI memory?"}
        description={
          vi
            ? "Mọi mục ghi nhớ đã lưu sẽ bị xóa vĩnh viễn."
            : "All saved memory items will be permanently cleared."
        }
        confirmLabel={vi ? "Xác nhận xóa" : "Clear all"}
        cancelLabel={vi ? "Hủy" : "Cancel"}
        destructive
        busy={memoryBusy}
        onConfirm={() => {
          onClearAllMemory();
          setConfirmClearMem(false);
        }}
        onClose={() => setConfirmClearMem(false)}
      />
    </aside>
  );
}
