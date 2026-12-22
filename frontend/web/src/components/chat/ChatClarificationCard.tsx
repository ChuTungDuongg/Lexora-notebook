"use client";

import {
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  Check,
  HelpCircle,
  Loader2,
  Send,
  SkipForward,
  Sparkles,
  X,
  XCircle,
} from "lucide-react";
import { Badge, Button } from "@/components/ui";
import type {
  ChatClarificationKind,
  ChatRunClarification,
} from "@/lib/chat-api";
import type { ChatClarificationDraft } from "@/lib/chat-store";
import { useLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function ChatClarificationCard({
  runId,
  clarification,
  busy = false,
  compact = false,
  draft,
  onDraftChange,
  onSubmit,
  onCancelRun,
}: {
  runId: string;
  clarification: ChatRunClarification;
  busy?: boolean;
  compact?: boolean;
  draft?: ChatClarificationDraft | null;
  onDraftChange?: (draft: ChatClarificationDraft | null) => void;
  onSubmit: (
    kind: ChatClarificationKind,
    value: string | null,
  ) => void | Promise<unknown>;
  onCancelRun?: () => void | Promise<unknown>;
}) {
  const { locale } = useLocale();
  const vi = locale === "vi";

  const clarificationKey = `${runId}:${clarification.id}`;
  const [localDraft, setLocalDraft] = useState<ChatClarificationDraft>({
    key: clarificationKey,
    optionId: null,
    customText: "",
    dismissed: false,
  });

  const composingRef = useRef(false);
  const inFlightKeyRef = useRef<string | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  const isControlled = onDraftChange !== undefined;
  const rawDraft = isControlled ? draft : localDraft;
  const activeDraft: ChatClarificationDraft =
    rawDraft && rawDraft.key === clarificationKey
      ? rawDraft
      : {
          key: clarificationKey,
          optionId: null,
          customText: "",
          dismissed: false,
        };

  const commitDraft = (next: ChatClarificationDraft) => {
    if (isControlled) {
      onDraftChange(next);
    } else {
      setLocalDraft(next);
    }
  };

  const isDismissed = activeDraft.dismissed;
  const selectedOptionId = activeDraft.optionId;
  const customText = activeDraft.customText;
  const trimmedText = customText.trim();
  const options = Array.isArray(clarification.options)
    ? clarification.options
    : [];

  const canSend =
    !busy && (Boolean(selectedOptionId) || trimmedText.length > 0);

  const triggerSubmit = (
    kind: ChatClarificationKind,
    value: string | null,
  ) => {
    if (busy || inFlightKeyRef.current === clarificationKey) return;
    const keyAtSubmit = clarificationKey;
    inFlightKeyRef.current = keyAtSubmit;
    void Promise.resolve(onSubmit(kind, value)).finally(() => {
      if (inFlightKeyRef.current === keyAtSubmit) {
        inFlightKeyRef.current = null;
      }
    });
  };

  const selectOption = (optionId: string) => {
    if (busy || inFlightKeyRef.current === clarificationKey) return;
    commitDraft({
      key: clarificationKey,
      optionId,
      customText: "",
      dismissed: activeDraft.dismissed,
    });
  };

  const updateCustomText = (value: string) => {
    if (busy || inFlightKeyRef.current === clarificationKey) return;
    commitDraft({
      key: clarificationKey,
      optionId: null,
      customText: value,
      dismissed: activeDraft.dismissed,
    });
  };

  const handleSend = () => {
    if (busy || inFlightKeyRef.current === clarificationKey) return;
    if (selectedOptionId) {
      triggerSubmit("choice", selectedOptionId);
      return;
    }
    if (trimmedText.length > 0) {
      triggerSubmit("text", trimmedText);
    }
  };

  const handleSkip = () => {
    if (busy || inFlightKeyRef.current === clarificationKey) return;
    triggerSubmit("skip", null);
  };

  const handleCancelRun = () => {
    if (busy || inFlightKeyRef.current === clarificationKey || !onCancelRun) {
      return;
    }
    const keyAtCancel = clarificationKey;
    inFlightKeyRef.current = keyAtCancel;
    void Promise.resolve(onCancelRun()).finally(() => {
      if (inFlightKeyRef.current === keyAtCancel) {
        inFlightKeyRef.current = null;
      }
    });
  };

  const handleCloseLocal = () => {
    if (busy || inFlightKeyRef.current === clarificationKey) return;
    commitDraft({
      ...activeDraft,
      key: clarificationKey,
      dismissed: true,
    });
  };

  const handleReopenLocal = () => {
    commitDraft({
      ...activeDraft,
      key: clarificationKey,
      dismissed: false,
    });
  };

  const handleCardKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (
      composingRef.current ||
      e.nativeEvent.isComposing ||
      e.keyCode === 229
    ) {
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      handleCloseLocal();
    }
  };

  const handleOptionKeyDown = (
    e: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    if (options.length === 0) return;
    if (e.key === "ArrowDown" || e.key === "ArrowRight") {
      e.preventDefault();
      const nextIdx = (index + 1) % options.length;
      selectOption(options[nextIdx].id);
      optionRefs.current[nextIdx]?.focus();
    } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
      e.preventDefault();
      const prevIdx = (index - 1 + options.length) % options.length;
      selectOption(options[prevIdx].id);
      optionRefs.current[prevIdx]?.focus();
    } else if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (e.repeat) return;
      if (selectedOptionId === options[index].id && !busy) {
        triggerSubmit("choice", options[index].id);
      } else {
        selectOption(options[index].id);
      }
    }
  };

  const handleInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (
      composingRef.current ||
      e.nativeEvent.isComposing ||
      e.keyCode === 229
    ) {
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (e.repeat) return;
      handleSend();
    }
  };

  const wrapperClass = cn(
    "shrink-0 bg-transparent",
    compact ? "px-2.5 pt-1.5 pb-0.5" : "px-3 pt-2 pb-0.5 sm:px-6",
  );

  if (isDismissed) {
    return (
      <div className={wrapperClass}>
        <div
          data-testid="chat-clarification-reopen-bar"
          className={cn(
            "flex items-center justify-between gap-2 rounded-2xl border border-primary/30 bg-surface/95 px-3 py-2 text-xs shadow-xs",
            !compact && "mx-auto w-full max-w-3xl",
          )}
        >
          <div className="flex min-w-0 items-center gap-2 text-ink-secondary">
            <HelpCircle
              className="h-3.5 w-3.5 shrink-0 text-primary"
              aria-hidden="true"
            />
            <span className="truncate font-medium text-ink">
              {vi
                ? "AI đang chờ bạn làm rõ yêu cầu"
                : "AI is waiting for your clarification"}
            </span>
          </div>
          <Button
            type="button"
            variant="secondary"
            data-testid="chat-clarification-reopen-btn"
            onClick={handleReopenLocal}
            className="!min-h-7 shrink-0 !rounded-xl !px-2.5 !text-[11px]"
          >
            {vi ? "Mở lại" : "Reopen"}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className={wrapperClass}>
      <section
        role="region"
        aria-label={vi ? "Câu hỏi làm rõ từ AI" : "Clarifying question from AI"}
        data-testid="chat-clarification-card"
        onKeyDown={handleCardKeyDown}
        className={cn(
          "rounded-2xl border border-primary/35 bg-surface shadow-sm",
          compact ? "space-y-2.5 p-3" : "mx-auto w-full max-w-3xl space-y-3 p-3.5 sm:p-4",
        )}
      >
        {/* Header: Question + Local Close */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-start gap-2">
            <HelpCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-primary"
              aria-hidden="true"
            />
            <div className="min-w-0 space-y-0.5">
              <p className="text-[11px] font-semibold tracking-wide text-primary uppercase">
                {vi ? "Cần làm rõ thêm" : "Quick clarification"}
              </p>
              <p
                data-testid="chat-clarification-question"
                className={cn(
                  "break-words font-medium text-ink",
                  compact ? "text-xs leading-snug" : "text-xs sm:text-sm leading-relaxed",
                )}
              >
                {clarification.question}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            data-testid="chat-clarification-close-btn"
            onClick={handleCloseLocal}
            title={
              vi
                ? "Ẩn tạm thẻ này (không gửi câu trả lời)"
                : "Hide locally without answering"
            }
            aria-label={
              vi
                ? "Ẩn tạm câu hỏi làm rõ"
                : "Hide clarifying question"
            }
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-canvas hover:text-ink disabled:opacity-45"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Selectable Options */}
        {options.length > 0 ? (
          <div
            role="radiogroup"
            aria-label={clarification.question}
            className={cn(
              "grid gap-1.5",
              !compact && options.length <= 4 ? "sm:grid-cols-2" : "grid-cols-1",
            )}
          >
            {options.map((option, index) => {
              const selected = selectedOptionId === option.id;
              return (
                <button
                  key={option.id}
                  ref={(el) => {
                    optionRefs.current[index] = el;
                  }}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={busy}
                  data-testid={`chat-clarification-option-${option.id}`}
                  onClick={() => selectOption(option.id)}
                  onKeyDown={(e) => handleOptionKeyDown(e, index)}
                  className={cn(
                    "flex min-h-9 w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary disabled:opacity-50",
                    selected
                      ? "border-primary bg-primary-soft/75 font-medium text-ink"
                      : "border-border bg-canvas/70 text-ink-secondary hover:border-primary/40 hover:bg-canvas hover:text-ink",
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      aria-hidden="true"
                      className={cn(
                        "inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border",
                        selected
                          ? "border-primary bg-primary text-on-primary"
                          : "border-border bg-surface",
                      )}
                    >
                      {selected ? <Check className="h-2.5 w-2.5" /> : null}
                    </span>
                    <span className="break-words leading-snug">
                      {option.label}
                    </span>
                  </span>
                  {option.recommended ? (
                    <Badge
                      tone="default"
                      data-testid="chat-clarification-recommended-badge"
                      className="shrink-0 whitespace-nowrap !px-1.5 !py-0.5 !text-[10px]"
                    >
                      <Sparkles
                        className="mr-0.5 inline h-2.5 w-2.5"
                        aria-hidden="true"
                      />
                      {vi ? "Đề xuất" : "Recommended"}
                    </Badge>
                  ) : null}
                </button>
              );
            })}
          </div>
        ) : null}

        {/* Free-text input + Skip / Send actions */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <input
            ref={inputRef}
            type="text"
            maxLength={1000}
            value={customText}
            disabled={busy}
            data-testid="chat-clarification-text-input"
            aria-label={
              vi
                ? "Nhập câu trả lời tùy chỉnh"
                : "Type a custom clarification answer"
            }
            placeholder={
              vi
                ? "Hoặc nhập câu trả lời khác…"
                : "Or type a custom answer…"
            }
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={() => {
              composingRef.current = false;
            }}
            onChange={(e) => updateCustomText(e.target.value)}
            onKeyDown={handleInputKeyDown}
            className="h-9 min-w-0 flex-1 rounded-xl border border-border bg-canvas px-3 text-xs text-ink outline-none placeholder:text-ink-muted focus:border-primary disabled:opacity-50"
          />
          <div className="flex shrink-0 items-center justify-end gap-1.5">
            {onCancelRun ? (
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                data-testid="chat-clarification-cancel-btn"
                onClick={handleCancelRun}
                className="!min-h-9 !rounded-xl !px-3 !text-xs"
              >
                <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{vi ? "Hủy lượt" : "Cancel run"}</span>
              </Button>
            ) : null}
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              data-testid="chat-clarification-skip-btn"
              onClick={handleSkip}
              className="!min-h-9 !rounded-xl !px-3 !text-xs"
            >
              <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{vi ? "Bỏ qua" : "Skip"}</span>
            </Button>
            <Button
              type="button"
              disabled={!canSend}
              data-testid="chat-clarification-send-btn"
              onClick={handleSend}
              className="!min-h-9 !rounded-xl !px-3.5 !text-xs"
            >
              {busy ? (
                <Loader2
                  className="h-3.5 w-3.5 animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{vi ? "Gửi" : "Send"}</span>
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}
