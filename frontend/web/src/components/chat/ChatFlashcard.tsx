"use client";

import { useId, useMemo, useState } from "react";
import {
  CheckCircle2,
  Eye,
  Layers,
  Lightbulb,
  MessageSquarePlus,
  RotateCcw,
  XCircle,
} from "lucide-react";
import type { ChatMessageBlock } from "@/lib/chat-api";
import type { ChatPracticeItemState } from "@/lib/chat-store";
import { useLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/* ============================================================================
 * Compact Inline Flashcard Block (schema_version = 1, kind = "flashcard")
 * ============================================================================
 * - Strictly validates backend block.data; renders block.fallback (front-only) on malformed input.
 * - Never renders `back` or `explanation` in DOM until explicitly revealed (no spoiler).
 * - Pure offline local interaction (zero auto-POST, zero storage, zero new deps).
 * - Annotation values on explicit click: card_front | card_revealed | card_again | card_known.
 */

export interface FlashcardData {
  front: string;
  back: string;
  hint: string | null;
  explanation: string | null;
  lessonIndex: number | null;
  lessonTotal: number | null;
}

const MIN_LESSON_TOTAL = 2;
const MAX_LESSON_TOTAL = 8;

const KNOWN_SURFACE =
  "border-[#137552]/65 bg-[#E1F6EE] text-[#137552] [[data-theme='dark']_&]:border-[#8CE8C4]/55 [[data-theme='dark']_&]:bg-[#163E36] [[data-theme='dark']_&]:text-[#8CE8C4]";

const AGAIN_SURFACE = "border-warning/65 bg-warning-bg text-warning";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function parseFlashcardBlock(
  block: ChatMessageBlock,
): FlashcardData | null {
  if (block.schema_version !== 1) return null;
  if (!isRecord(block.data)) return null;

  const d = block.data;
  const front = readNonEmptyString(d.front);
  const back = readNonEmptyString(d.back);
  if (!front || !back) return null;

  let hint: string | null = null;
  if (d.hint !== undefined && d.hint !== null) {
    if (typeof d.hint !== "string") return null;
    const trimmedHint = d.hint.trim();
    hint = trimmedHint.length > 0 ? trimmedHint : null;
  }

  let explanation: string | null = null;
  if (d.explanation !== undefined && d.explanation !== null) {
    if (typeof d.explanation !== "string") return null;
    const trimmedExp = d.explanation.trim();
    explanation = trimmedExp.length > 0 ? trimmedExp : null;
  }

  let lessonIndex: number | null = null;
  let lessonTotal: number | null = null;
  if (d.lesson_index !== undefined || d.lesson_total !== undefined) {
    if (
      typeof d.lesson_index === "number" &&
      Number.isInteger(d.lesson_index) &&
      typeof d.lesson_total === "number" &&
      Number.isInteger(d.lesson_total) &&
      d.lesson_total >= MIN_LESSON_TOTAL &&
      d.lesson_total <= MAX_LESSON_TOTAL &&
      d.lesson_index >= 1 &&
      d.lesson_index <= d.lesson_total
    ) {
      lessonIndex = d.lesson_index;
      lessonTotal = d.lesson_total;
    }
  }

  return {
    front,
    back,
    hint,
    explanation,
    lessonIndex,
    lessonTotal,
  };
}

export interface ChatFlashcardProps {
  block: ChatMessageBlock;
  messageRevision: number;
  itemState?: ChatPracticeItemState | null;
  onItemStateChange?: (patch: Partial<ChatPracticeItemState>) => void;
  onAskAboutVisual?: (
    blockId: string,
    messageRevision: number,
    annotationValue: number | string,
    displayLabel: string,
    displayExcerpt: string,
  ) => void;
}

export function ChatFlashcard({
  block,
  messageRevision,
  itemState,
  onItemStateChange,
  onAskAboutVisual,
}: ChatFlashcardProps) {
  const { locale } = useLocale();
  const vi = locale === "vi";
  const uid = useId();

  const card = useMemo(() => parseFlashcardBlock(block), [block]);
  const [localRevealed, setLocalRevealed] = useState(false);
  const [localShowHint, setLocalShowHint] = useState(false);
  const [localSelfGrade, setLocalSelfGrade] = useState<"again" | "known" | null>(
    null,
  );

  const isControlled = Boolean(onItemStateChange);
  const revealed = isControlled ? Boolean(itemState?.revealed) : localRevealed;
  const showHint = isControlled ? Boolean(itemState?.showHint) : localShowHint;
  const selfGrade = isControlled
    ? (itemState?.selfGrade ?? null)
    : localSelfGrade;

  const updateState = (patch: Partial<ChatPracticeItemState>) => {
    if (onItemStateChange) {
      onItemStateChange(patch);
      return;
    }
    if ("revealed" in patch) setLocalRevealed(Boolean(patch.revealed));
    if ("showHint" in patch) setLocalShowHint(Boolean(patch.showHint));
    if ("selfGrade" in patch) setLocalSelfGrade(patch.selfGrade ?? null);
  };

  if (!card) {
    return (
      <div
        data-testid="flashcard-fallback"
        className="whitespace-pre-wrap text-sm leading-relaxed text-ink-secondary"
      >
        {block.fallback || block.text || ""}
      </div>
    );
  }

  const annotationValue = !revealed
    ? "card_front"
    : selfGrade === "again"
      ? "card_again"
      : selfGrade === "known"
        ? "card_known"
        : "card_revealed";

  const headingId = `${uid}-front`;
  const hintId = `${uid}-hint`;
  const backId = `${uid}-back`;

  const handleAskClick = () => {
    const prefix = vi ? "Thẻ ghi nhớ" : "Flashcard";
    const stepSuffix =
      card.lessonIndex && card.lessonTotal
        ? ` ${card.lessonIndex}/${card.lessonTotal}`
        : "";
    if (!revealed) {
      onAskAboutVisual?.(
        block.block_id,
        messageRevision,
        annotationValue,
        `${prefix}${stepSuffix} · ${vi ? "Mặt trước" : "Front"}`,
        card.front,
      );
      return;
    }
    const statusLabel =
      selfGrade === "known"
        ? vi
          ? "Đã nhớ"
          : "Known"
        : selfGrade === "again"
          ? vi
            ? "Chưa nhớ"
            : "Review again"
          : vi
            ? "Đã lật"
            : "Revealed";
    onAskAboutVisual?.(
      block.block_id,
      messageRevision,
      annotationValue,
      `${prefix}${stepSuffix} · ${statusLabel}`,
      `${card.front} → ${card.back}`,
    );
  };

  return (
    <section
      data-testid="flashcard"
      data-block-id={block.block_id}
      data-revealed={revealed ? "true" : "false"}
      data-self-grade={selfGrade ?? ""}
      aria-labelledby={headingId}
      className="my-1.5 overflow-hidden rounded-2xl border border-border bg-surface px-3.5 py-3 shadow-2xs sm:px-4 sm:py-3.5"
    >
      {/* Compact Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
          <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{vi ? "Thẻ ghi nhớ" : "Flashcard"}</span>
          {card.lessonIndex !== null && card.lessonTotal !== null ? (
            <span
              data-testid="flashcard-lesson-badge"
              className="rounded-md bg-primary-soft px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-primary"
            >
              {card.lessonIndex}/{card.lessonTotal}
            </span>
          ) : null}
        </div>

        {card.hint ? (
          <button
            type="button"
            data-testid="flashcard-hint-toggle"
            aria-expanded={showHint}
            aria-controls={hintId}
            onClick={() => updateState({ showHint: !showHint })}
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-canvas px-2 py-0.5 text-[11px] font-medium text-ink-secondary transition-colors hover:border-primary/45 hover:text-primary"
          >
            <Lightbulb className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>
              {showHint
                ? vi
                  ? "Ẩn gợi ý"
                  : "Hide hint"
                : vi
                  ? "Gợi ý"
                  : "Hint"}
            </span>
          </button>
        ) : null}
      </div>

      {/* Front Side (Always Visible, Zero Spoiler) */}
      <h4
        id={headingId}
        data-testid="flashcard-front"
        className="mt-1.5 break-words text-sm font-semibold leading-snug text-ink"
      >
        {card.front}
      </h4>

      {/* Optional Local Hint */}
      {card.hint && showHint ? (
        <p
          id={hintId}
          data-testid="flashcard-hint"
          className="mt-2 break-words rounded-xl border border-primary/20 bg-primary-soft/40 px-3 py-2 text-xs leading-relaxed text-ink-secondary"
        >
          {card.hint}
        </p>
      ) : null}

      {/* Reveal Button OR Revealed Back + Offline Self-Grade */}
      {!revealed ? (
        <div className="mt-3">
          <button
            type="button"
            data-testid="flashcard-reveal-btn"
            aria-expanded="false"
            aria-controls={backId}
            onClick={() => updateState({ revealed: true })}
            className="inline-flex items-center gap-1.5 rounded-xl border border-primary/40 bg-primary-soft/55 px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary-soft"
          >
            <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{vi ? "Lật xem đáp án" : "Reveal answer"}</span>
          </button>
        </div>
      ) : (
        <div
          id={backId}
          data-testid="flashcard-back"
          role="region"
          aria-live="polite"
          className="mt-2.5 space-y-2 rounded-xl border border-primary/25 bg-canvas/70 px-3 py-2.5 text-xs leading-relaxed text-ink"
        >
          <p className="break-words text-[13px] font-medium leading-relaxed text-ink">
            {card.back}
          </p>
          {card.explanation ? (
            <p
              data-testid="flashcard-explanation"
              className="break-words border-t border-border/70 pt-1.5 text-xs text-ink-secondary"
            >
              {card.explanation}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <button
              type="button"
              data-testid="flashcard-mark-again"
              aria-pressed={selfGrade === "again"}
              onClick={() => updateState({ selfGrade: "again" })}
              className={cn(
                "inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                selfGrade === "again"
                  ? cn(AGAIN_SURFACE, "font-semibold")
                  : "border-border bg-surface text-ink-secondary hover:border-warning/60 hover:text-warning",
              )}
            >
              <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{vi ? "Chưa nhớ" : "Review again"}</span>
            </button>
            <button
              type="button"
              data-testid="flashcard-mark-known"
              aria-pressed={selfGrade === "known"}
              onClick={() => updateState({ selfGrade: "known" })}
              className={cn(
                "inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                selfGrade === "known"
                  ? cn(KNOWN_SURFACE, "font-semibold")
                  : "border-border bg-surface text-ink-secondary hover:border-[#137552]/55 hover:text-[#137552]",
              )}
            >
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{vi ? "Đã nhớ" : "Got it"}</span>
            </button>
          </div>
        </div>
      )}

      {/* Footer Actions */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2.5">
        {revealed ? (
          <button
            type="button"
            data-testid="flashcard-retry"
            onClick={() => updateState({ revealed: false, selfGrade: null })}
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-canvas px-2.5 py-1 text-[11.5px] font-medium text-ink-secondary transition-colors hover:border-primary/50 hover:text-ink"
          >
            <RotateCcw className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{vi ? "Úp thẻ" : "Flip back"}</span>
          </button>
        ) : (
          <span className="text-[11.5px] text-ink-muted">
            {vi ? "Tự nhẩm rồi lật thẻ kiểm tra" : "Recall first, then reveal"}
          </span>
        )}

        <button
          type="button"
          data-testid="flashcard-ask"
          data-annotation-value={annotationValue}
          disabled={!onAskAboutVisual}
          onClick={handleAskClick}
          className="inline-flex items-center gap-1.5 rounded-lg border border-primary/35 bg-primary-soft/60 px-2.5 py-1 text-[11.5px] font-semibold text-primary transition-colors hover:border-primary hover:bg-primary-soft disabled:cursor-not-allowed disabled:opacity-50"
        >
          <MessageSquarePlus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{vi ? "Hỏi về phần này" : "Ask about this"}</span>
        </button>
      </div>
    </section>
  );
}
