"use client";

import { useId, useMemo, useState } from "react";
import {
  CheckCircle2,
  HelpCircle,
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
 * Compact Inline Quick-Check Block (schema_version = 1, kind = "quick_check")
 * ============================================================================
 * Lightweight inline practice question (MCQ or Cloze fill-in with choices) rendered
 * as part of a normal assistant reply.
 * - Strictly validates backend block.data; renders block.fallback on malformed input.
 * - Supports both standalone local state and message-scoped in-memory ChatStore state
 *   (survives Reader sidebar toggle & Expand/Return; resets cleanly on reload).
 * - Zero auto-POSTs, zero storage, zero spoilers before selection.
 * - Calls onAskAboutVisual ONLY on explicit click with check_open or check_0..check_5.
 */

export interface QuickCheckAnswer {
  label: string;
  explanation: string;
}

export type QuickCheckMode = "mcq" | "cloze";

export interface QuickCheckData {
  question: string;
  hint: string | null;
  answers: QuickCheckAnswer[];
  correct: number;
  mode: QuickCheckMode;
  lessonIndex: number | null;
  lessonTotal: number | null;
}

const MIN_ANSWERS = 2;
const MAX_ANSWERS = 6;
const MIN_LESSON_TOTAL = 2;
const MAX_LESSON_TOTAL = 8;

const CLOZE_BLANK_RE = /(\{\{\s*blank\s*\}\}|_{3,})/gi;

const OK_SURFACE =
  "border-[#137552]/65 bg-[#E1F6EE] text-[#137552] [[data-theme='dark']_&]:border-[#8CE8C4]/55 [[data-theme='dark']_&]:bg-[#163E36] [[data-theme='dark']_&]:text-[#8CE8C4]";

const BAD_SURFACE = "border-danger/65 bg-danger-bg text-danger";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function parseQuickCheckBlock(
  block: ChatMessageBlock,
): QuickCheckData | null {
  if (block.schema_version !== 1) return null;
  if (!isRecord(block.data)) return null;

  const d = block.data;
  const question = readNonEmptyString(d.question);
  if (!question) return null;

  let hint: string | null = null;
  if (d.hint !== undefined && d.hint !== null) {
    if (typeof d.hint !== "string") return null;
    const trimmedHint = d.hint.trim();
    hint = trimmedHint.length > 0 ? trimmedHint : null;
  }

  if (!Array.isArray(d.answers)) return null;
  if (d.answers.length < MIN_ANSWERS || d.answers.length > MAX_ANSWERS) {
    return null;
  }

  const answers: QuickCheckAnswer[] = [];
  for (const raw of d.answers) {
    if (!isRecord(raw)) return null;
    const label = readNonEmptyString(raw.label);
    const explanation = readNonEmptyString(raw.explanation);
    if (!label || !explanation) return null;
    answers.push({ label, explanation });
  }

  const normalizedLabels = answers.map((a) => a.label.toLowerCase());
  if (new Set(normalizedLabels).size !== normalizedLabels.length) {
    return null;
  }

  if (
    typeof d.correct !== "number" ||
    !Number.isInteger(d.correct) ||
    d.correct < 0 ||
    d.correct >= answers.length
  ) {
    return null;
  }

  const mode: QuickCheckMode = d.mode === "cloze" ? "cloze" : "mcq";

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
    question,
    hint,
    answers,
    correct: d.correct,
    mode,
    lessonIndex,
    lessonTotal,
  };
}

function renderClozeQuestion(
  question: string,
  chosenLabel: string | null,
  isCorrect: boolean,
) {
  const parts = question.split(CLOZE_BLANK_RE);
  if (parts.length === 1) {
    return (
      <>
        <span>{question}</span>{" "}
        <span
          data-testid="quick-check-cloze-slot"
          className={cn(
            "inline-block rounded-md border px-2 py-0.5 font-mono text-xs align-baseline",
            chosenLabel
              ? isCorrect
                ? OK_SURFACE
                : BAD_SURFACE
              : "border-dashed border-primary/50 bg-primary-soft/35 text-primary",
          )}
        >
          {chosenLabel ?? "____"}
        </span>
      </>
    );
  }
  return parts.map((segment, idx) => {
    const isBlank = idx % 2 === 1;
    if (!isBlank) {
      return <span key={`seg-${idx}`}>{segment}</span>;
    }
    return (
      <span
        key={`blank-${idx}`}
        data-testid="quick-check-cloze-slot"
        className={cn(
          "mx-0.5 inline-block rounded-md border px-2 py-0.5 font-mono text-xs align-baseline",
          chosenLabel
            ? isCorrect
              ? OK_SURFACE
              : BAD_SURFACE
            : "border-dashed border-primary/50 bg-primary-soft/35 text-primary",
        )}
      >
        {chosenLabel ?? "____"}
      </span>
    );
  });
}

export interface ChatQuickCheckProps {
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

export function ChatQuickCheck({
  block,
  messageRevision,
  itemState,
  onItemStateChange,
  onAskAboutVisual,
}: ChatQuickCheckProps) {
  const { locale } = useLocale();
  const vi = locale === "vi";
  const uid = useId();

  const check = useMemo(() => parseQuickCheckBlock(block), [block]);
  const [localSelectedChoice, setLocalSelectedChoice] = useState<number | null>(
    null,
  );
  const [localShowHint, setLocalShowHint] = useState<boolean>(false);

  const isControlled = Boolean(onItemStateChange);
  const selectedChoice = isControlled
    ? (itemState?.selectedChoice ?? null)
    : localSelectedChoice;
  const showHint = isControlled ? Boolean(itemState?.showHint) : localShowHint;

  const updateState = (patch: Partial<ChatPracticeItemState>) => {
    if (onItemStateChange) {
      onItemStateChange(patch);
      return;
    }
    if ("selectedChoice" in patch) {
      setLocalSelectedChoice(patch.selectedChoice ?? null);
    }
    if ("showHint" in patch) {
      setLocalShowHint(Boolean(patch.showHint));
    }
  };

  if (!check) {
    return (
      <div
        data-testid="quick-check-fallback"
        className="whitespace-pre-wrap text-sm leading-relaxed text-ink-secondary"
      >
        {block.fallback || block.text || ""}
      </div>
    );
  }

  const safeChoice =
    selectedChoice !== null &&
    selectedChoice >= 0 &&
    selectedChoice < check.answers.length
      ? selectedChoice
      : null;

  const isCorrect = safeChoice !== null && safeChoice === check.correct;
  const annotationValue =
    safeChoice === null ? "check_open" : `check_${safeChoice}`;
  const chosenLabel = safeChoice !== null ? check.answers[safeChoice].label : null;

  const headingId = `${uid}-question`;
  const hintId = `${uid}-hint`;

  const handleAskClick = () => {
    const prefix = vi ? "Kiểm tra nhanh" : "Quick check";
    const stepSuffix =
      check.lessonIndex && check.lessonTotal
        ? ` ${check.lessonIndex}/${check.lessonTotal}`
        : "";
    if (safeChoice === null) {
      onAskAboutVisual?.(
        block.block_id,
        messageRevision,
        annotationValue,
        `${prefix}${stepSuffix} · ${vi ? "Câu hỏi thực hành" : "Practice question"}`,
        check.question,
      );
      return;
    }
    const chosen = check.answers[safeChoice];
    onAskAboutVisual?.(
      block.block_id,
      messageRevision,
      annotationValue,
      `${prefix}${stepSuffix} · ${chosen.label}`,
      `${check.question} → ${chosen.label}: ${chosen.explanation}`,
    );
  };

  return (
    <section
      data-testid="quick-check"
      data-block-id={block.block_id}
      data-mode={check.mode}
      aria-labelledby={headingId}
      className="my-1.5 overflow-hidden rounded-2xl border border-border bg-surface px-3.5 py-3 shadow-2xs sm:px-4 sm:py-3.5"
    >
      {/* Compact Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
          <HelpCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            {check.mode === "cloze"
              ? vi
                ? "Điền khuyết"
                : "Fill in the blank"
              : vi
                ? "Kiểm tra nhanh"
                : "Quick check"}
          </span>
          {check.lessonIndex !== null && check.lessonTotal !== null ? (
            <span
              data-testid="quick-check-lesson-badge"
              className="rounded-md bg-primary-soft px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-primary"
            >
              {check.lessonIndex}/{check.lessonTotal}
            </span>
          ) : null}
        </div>

        {check.hint ? (
          <button
            type="button"
            data-testid="quick-check-hint-toggle"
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

      {/* Question (with highlighted cloze slot when mode === "cloze") */}
      <h4
        id={headingId}
        className="mt-1.5 break-words text-sm font-semibold leading-snug text-ink"
      >
        {check.mode === "cloze"
          ? renderClozeQuestion(check.question, chosenLabel, isCorrect)
          : check.question}
      </h4>

      {/* Optional Local Hint */}
      {check.hint && showHint ? (
        <p
          id={hintId}
          data-testid="quick-check-hint"
          className="mt-2 break-words rounded-xl border border-primary/20 bg-primary-soft/40 px-3 py-2 text-xs leading-relaxed text-ink-secondary"
        >
          {check.hint}
        </p>
      ) : null}

      {/* Accessible Answer Buttons (no spoiler) */}
      <div
        role="group"
        aria-labelledby={headingId}
        className="mt-2.5 space-y-1.5"
      >
        {check.answers.map((ans, idx) => {
          const isChosen = safeChoice === idx;
          const optionCorrect = idx === check.correct;
          const letter = String.fromCharCode(65 + idx);
          return (
            <button
              key={`${ans.label}-${idx}`}
              type="button"
              data-testid={`quick-check-choice-${idx}`}
              aria-pressed={isChosen}
              onClick={() => updateState({ selectedChoice: idx })}
              className={cn(
                "flex w-full items-start justify-between gap-2.5 rounded-xl border px-3 py-2 text-left text-xs transition-colors sm:text-[13px]",
                isChosen
                  ? optionCorrect
                    ? cn(OK_SURFACE, "font-semibold")
                    : cn(BAD_SURFACE, "font-semibold")
                  : "border-border bg-canvas/45 text-ink hover:border-primary/55 hover:bg-primary-soft/25",
              )}
            >
              <span className="min-w-0 break-words leading-snug">
                <span className="mr-1.5 font-mono font-bold">{letter}.</span>
                {ans.label}
              </span>
              {isChosen ? (
                optionCorrect ? (
                  <CheckCircle2
                    className="mt-0.5 h-4 w-4 shrink-0"
                    aria-hidden="true"
                  />
                ) : (
                  <XCircle
                    className="mt-0.5 h-4 w-4 shrink-0"
                    aria-hidden="true"
                  />
                )
              ) : null}
            </button>
          );
        })}
      </div>

      {/* Inline Feedback After Answer */}
      {safeChoice !== null ? (
        <div
          data-testid="quick-check-feedback"
          data-result={isCorrect ? "correct" : "wrong"}
          role="status"
          aria-live="polite"
          className={cn(
            "mt-2.5 rounded-xl border px-3 py-2 text-xs leading-relaxed",
            isCorrect ? OK_SURFACE : BAD_SURFACE,
          )}
        >
          <div className="mb-0.5 flex items-center gap-1.5 font-semibold">
            {isCorrect ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>
              {isCorrect
                ? vi
                  ? "Chính xác!"
                  : "Correct!"
                : vi
                  ? "Chưa chính xác"
                  : "Not quite right"}
            </span>
          </div>
          <p className="break-words opacity-95">
            {check.answers[safeChoice].explanation}
          </p>
        </div>
      ) : null}

      {/* Compact Footer Actions */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2.5">
        {safeChoice !== null ? (
          <button
            type="button"
            data-testid="quick-check-retry"
            onClick={() => updateState({ selectedChoice: null })}
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-canvas px-2.5 py-1 text-[11.5px] font-medium text-ink-secondary transition-colors hover:border-primary/50 hover:text-ink"
          >
            <RotateCcw className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{vi ? "Thử lại" : "Retry"}</span>
          </button>
        ) : (
          <span className="text-[11.5px] text-ink-muted">
            {check.mode === "cloze"
              ? vi
                ? "Chọn từ thích hợp để điền vào chỗ trống"
                : "Choose the word that fits the blank"
              : vi
                ? "Chọn một đáp án để kiểm tra"
                : "Choose an answer to check"}
          </span>
        )}

        <button
          type="button"
          data-testid="quick-check-ask"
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
