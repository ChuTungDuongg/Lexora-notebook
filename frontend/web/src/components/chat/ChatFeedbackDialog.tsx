"use client";

import { useState } from "react";
import { Flag, Send } from "lucide-react";
import { Button, Dialog } from "@/components/ui";
import type { CreateTurnFeedbackPayload } from "@/lib/chat-api";
import { useLocale } from "@/lib/i18n";

/**
 * Feedback preview & confirmation dialog: lets the user inspect exact fields,
 * omit optional context, choose category ("bug" | "idea" | "other"), and confirm.
 */
export function ChatFeedbackDialog({
  open,
  defaultMessageExcerpt,
  busy = false,
  onClose,
  onConfirm,
}: {
  open: boolean;
  defaultMessageExcerpt?: string;
  busy?: boolean;
  onClose: () => void;
  onConfirm: (payload: CreateTurnFeedbackPayload) => void;
}) {
  const { locale } = useLocale();
  const vi = locale === "vi";

  const [category, setCategory] = useState<"bug" | "idea" | "other">("bug");
  const [text, setText] = useState("");
  const [includeExcerpt, setIncludeExcerpt] = useState(
    Boolean(defaultMessageExcerpt),
  );

  const composedText = (() => {
    const clean = text.trim();
    if (includeExcerpt && defaultMessageExcerpt?.trim()) {
      const snippet = defaultMessageExcerpt.trim().slice(0, 240);
      return clean ? `${clean}\n\n[Đoạn liên quan]: ${snippet}` : snippet;
    }
    return clean;
  })();

  const handleSubmit = () => {
    if (!composedText) return;
    onConfirm({ category, text: composedText });
    setText("");
    onClose();
  };

  return (
    <Dialog
      open={open}
      title={vi ? "Gửi góp ý & xem trước nội dung" : "Send feedback & preview"}
      subtitle={
        vi
          ? "Chỉ gửi đúng nội dung bạn xác nhận bên dưới. Không đính kèm lịch sử hội thoại riêng tư."
          : "Only the exact fields confirmed below are sent. Private conversation history is never attached."
      }
      onClose={onClose}
    >
      <div className="space-y-4 pt-1 text-xs">
        <div className="space-y-1.5">
          <p className="font-semibold text-ink">
            {vi ? "Phân loại" : "Category"}
          </p>
          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: "bug", label: vi ? "Báo lỗi" : "Bug" },
                { id: "idea", label: vi ? "Đề xuất tính năng" : "Idea" },
                { id: "other", label: vi ? "Khác" : "Other" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={category === opt.id}
                onClick={() => setCategory(opt.id)}
                className={`rounded-xl border px-3 py-1.5 font-medium transition-colors ${
                  category === opt.id
                    ? "border-primary bg-primary-soft text-primary"
                    : "border-border bg-canvas text-ink-secondary hover:border-primary/40"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <label className="block space-y-1.5">
          <span className="font-semibold text-ink">
            {vi ? "Mô tả góp ý" : "Feedback details"}
          </span>
          <textarea
            rows={4}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={
              vi
                ? "Mô tả vấn đề bạn gặp hoặc gợi ý cải thiện…"
                : "Describe the issue or suggestion…"
            }
            className="w-full rounded-xl border border-border bg-canvas p-3 text-xs text-ink outline-none focus:border-primary"
          />
        </label>

        {defaultMessageExcerpt ? (
          <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-border bg-canvas/60 p-3">
            <input
              type="checkbox"
              checked={includeExcerpt}
              onChange={(e) => setIncludeExcerpt(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-primary"
            />
            <div className="min-w-0 space-y-1">
              <span className="font-medium text-ink">
                {vi
                  ? "Đính kèm đoạn trích ngắn đang chọn (bỏ tick để ẩn)"
                  : "Include short selected excerpt (uncheck to omit)"}
              </span>
              <p className="line-clamp-2 text-[11px] text-ink-muted">
                {defaultMessageExcerpt}
              </p>
            </div>
          </label>
        ) : null}

        {/* Live exact payload preview */}
        <div className="space-y-1 rounded-xl border border-border bg-surface-muted p-3">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold text-ink-secondary">
            <Flag className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            <span>{vi ? "Bản xem trước sẽ gửi đi" : "Exact payload preview"}</span>
          </p>
          <p className="font-mono text-[11px] text-ink-muted">
            category: {category}
          </p>
          <p className="whitespace-pre-wrap break-words text-[11.5px] text-ink">
            {composedText || (vi ? "(Chưa có nội dung)" : "(Empty)")}
          </p>
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {vi ? "Hủy" : "Cancel"}
          </Button>
          <Button
            disabled={busy || !composedText}
            data-testid="chat-feedback-confirm-btn"
            onClick={handleSubmit}
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{vi ? "Xác nhận gửi góp ý" : "Confirm & send"}</span>
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
