"use client";

import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  ArrowDown,
  BarChart3,
  Check,
  CheckCircle2,
  GitBranch,
  HelpCircle,
  MessageSquarePlus,
  RotateCcw,
  Table2,
  Triangle,
  X,
  XCircle,
} from "lucide-react";
import type { ChatMessageBlock } from "@/lib/chat-api";
import { useLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/* ============================================================================
 * Interactive Lesson Block (schema_version = 1, kind = "interactive_lesson")
 * ============================================================================
 * Pure local simulation rendered inside /app/chat assistant messages.
 * - Strictly validates backend block.data; renders block.fallback on malformed input.
 * - Zero arbitrary HTML evaluation, zero external assets, zero POSTs.
 * - Calls onAskAboutVisual ONLY on explicit click of the Ask button.
 */

export interface InteractiveLessonItem {
  label: string;
  text: string;
  example: string;
}

export interface InteractiveLessonChart {
  jobs: number;
  minutes_per_job: number;
  startup_minutes: number;
  workers: number;
}

export interface InteractiveLessonQuizAnswer {
  label: string;
  explanation: string;
}

export interface InteractiveLessonQuiz {
  question: string;
  hint: string;
  answers: InteractiveLessonQuizAnswer[];
  correct: number;
  review_level: number;
}

export interface InteractiveLessonData {
  intro: string;
  flow_title: string;
  pyramid_title: string;
  chart_title: string;
  entry: string;
  blocked: string;
  allowed: string;
  after: string;
  steps: InteractiveLessonItem[];
  levels: InteractiveLessonItem[];
  chart: InteractiveLessonChart;
  quiz: InteractiveLessonQuiz;
}

type LessonTab = "flow" | "pyramid" | "chart" | "quiz";

const TAB_ORDER: LessonTab[] = ["flow", "pyramid", "chart", "quiz"];

// High-contrast (>= 5.3:1 with #FFFFFF) palette for up to 6 pyramid tiers (index 0 = bottom).
const TIER_COLORS = [
  "#0E7460",
  "#315DA9",
  "#9A5212",
  "#6B46A8",
  "#A63A50",
  "#335C67",
] as const;

const MIN_ITEMS = 2;
const MAX_ITEMS = 6;
const MIN_WORKERS = 1;
const MAX_WORKERS = 8;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readFiniteNumber(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value;
}

function parseLessonItems(value: unknown): InteractiveLessonItem[] | null {
  if (!Array.isArray(value)) return null;
  if (value.length < MIN_ITEMS || value.length > MAX_ITEMS) return null;
  const items: InteractiveLessonItem[] = [];
  for (const raw of value) {
    if (!isRecord(raw)) return null;
    const label = readNonEmptyString(raw.label);
    const text = readNonEmptyString(raw.text);
    const example = readNonEmptyString(raw.example);
    if (!label || !text || !example) return null;
    items.push({ label, text, example });
  }
  return items;
}

export function parseInteractiveLessonBlock(
  block: ChatMessageBlock,
): InteractiveLessonData | null {
  if (block.schema_version !== 1) return null;
  if (!isRecord(block.data)) return null;

  const d = block.data;
  const intro = readNonEmptyString(d.intro);
  const flow_title = readNonEmptyString(d.flow_title);
  const pyramid_title = readNonEmptyString(d.pyramid_title);
  const chart_title = readNonEmptyString(d.chart_title);
  const entry = readNonEmptyString(d.entry);
  const blocked = readNonEmptyString(d.blocked);
  const allowed = readNonEmptyString(d.allowed);
  const after = readNonEmptyString(d.after);

  if (
    !intro ||
    !flow_title ||
    !pyramid_title ||
    !chart_title ||
    !entry ||
    !blocked ||
    !allowed ||
    !after
  ) {
    return null;
  }

  const steps = parseLessonItems(d.steps);
  const levels = parseLessonItems(d.levels);
  if (!steps || !levels) return null;

  if (!isRecord(d.chart)) return null;
  const jobs = readFiniteNumber(d.chart.jobs);
  const minutes_per_job = readFiniteNumber(d.chart.minutes_per_job);
  const startup_minutes = readFiniteNumber(d.chart.startup_minutes);
  const workers = readFiniteNumber(d.chart.workers);
  if (
    jobs === null ||
    !Number.isInteger(jobs) || jobs < 1 || jobs > 10000 ||
    minutes_per_job === null ||
    !Number.isInteger(minutes_per_job) || minutes_per_job < 1 || minutes_per_job > 1440 ||
    startup_minutes === null ||
    !Number.isInteger(startup_minutes) || startup_minutes < 0 || startup_minutes > 1440 ||
    workers === null ||
    !Number.isInteger(workers) ||
    workers < MIN_WORKERS ||
    workers > MAX_WORKERS
  ) {
    return null;
  }

  if (!isRecord(d.quiz)) return null;
  const question = readNonEmptyString(d.quiz.question);
  const hint = readNonEmptyString(d.quiz.hint);
  if (!question || !hint) return null;

  if (!Array.isArray(d.quiz.answers)) return null;
  if (d.quiz.answers.length < MIN_ITEMS || d.quiz.answers.length > MAX_ITEMS) {
    return null;
  }
  const answers: InteractiveLessonQuizAnswer[] = [];
  for (const rawAns of d.quiz.answers) {
    if (!isRecord(rawAns)) return null;
    const label = readNonEmptyString(rawAns.label);
    const explanation = readNonEmptyString(rawAns.explanation);
    if (!label || !explanation) return null;
    answers.push({ label, explanation });
  }

  for (const group of [steps, levels, answers]) {
    const labels = group.map((item) => item.label.toLowerCase());
    if (new Set(labels).size !== labels.length) return null;
  }
  const correct = readFiniteNumber(d.quiz.correct);
  const review_level = readFiniteNumber(d.quiz.review_level);
  if (
    correct === null ||
    !Number.isInteger(correct) ||
    correct < 0 ||
    correct >= answers.length ||
    review_level === null ||
    !Number.isInteger(review_level) ||
    review_level < 0 ||
    review_level >= levels.length
  ) {
    return null;
  }

  return {
    intro,
    flow_title,
    pyramid_title,
    chart_title,
    entry,
    blocked,
    allowed,
    after,
    steps,
    levels,
    chart: { jobs, minutes_per_job, startup_minutes, workers },
    quiz: { question, hint, answers, correct, review_level },
  };
}

function roundClean(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function formatNum(value: number, vi: boolean): string {
  const clean = roundClean(value);
  return clean.toLocaleString(vi ? "vi-VN" : "en-US", {
    maximumFractionDigits: 2,
  });
}

function computeWorkerMinutes(chart: InteractiveLessonChart, n: number): number {
  return roundClean(
    chart.startup_minutes + Math.ceil(chart.jobs / n) * chart.minutes_per_job,
  );
}

function computeNiceAxis(maxVal: number): { yMax: number; ticks: number[] } {
  const safeMax = Math.max(1, maxVal);
  const rawStep = safeMax / 5;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const normalized = rawStep / magnitude;
  const factor =
    normalized <= 1
      ? 1
      : normalized <= 2
        ? 2
        : normalized <= 2.5
          ? 2.5
          : normalized <= 5
            ? 5
            : 10;
  const step = factor * magnitude;
  const yMax = roundClean(Math.ceil(safeMax / step) * step);
  const ticks: number[] = [];
  for (let v = 0; v <= yMax + step * 0.001; v += step) {
    ticks.push(roundClean(v));
  }
  return { yMax: Math.max(step, yMax), ticks };
}

function splitPyramidLabel(label: string, maxChars: number): string[] {
  if (label.length <= maxChars) return [label];
  const words = label.split(/\s+/);
  if (words.length === 1) {
    return [label.slice(0, maxChars - 1) + "…"];
  }
  const mid = Math.ceil(label.length / 2);
  let bestSplit = 1;
  let bestDiff = Infinity;
  let acc = 0;
  for (let i = 0; i < words.length - 1; i++) {
    acc += (i > 0 ? 1 : 0) + words[i].length;
    const diff = Math.abs(acc - mid);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestSplit = i + 1;
    }
  }
  const line1 = words.slice(0, bestSplit).join(" ");
  const line2 = words.slice(bestSplit).join(" ");
  const clamp = (s: string) =>
    s.length > maxChars + 3 ? s.slice(0, maxChars + 2) + "…" : s;
  return [clamp(line1), clamp(line2)];
}

const OK_SURFACE =
  "border-[#137552]/65 bg-[#E1F6EE] text-[#137552] [[data-theme='dark']_&]:border-[#8CE8C4]/55 [[data-theme='dark']_&]:bg-[#163E36] [[data-theme='dark']_&]:text-[#8CE8C4]";

const OK_TEXT = "text-[#137552] [[data-theme='dark']_&]:text-[#8CE8C4]";

const BAD_SURFACE = "border-danger/65 bg-danger-bg text-danger";

export interface ChatInteractiveLessonProps {
  block: ChatMessageBlock;
  messageRevision: number;
  onAskAboutVisual?: (
    blockId: string,
    messageRevision: number,
    annotationValue: number | string,
    displayLabel: string,
    displayExcerpt: string,
  ) => void;
}

export function ChatInteractiveLesson({
  block,
  messageRevision,
  onAskAboutVisual,
}: ChatInteractiveLessonProps) {
  const { locale } = useLocale();
  const vi = locale === "vi";
  const uid = useId();

  const lesson = useMemo(() => parseInteractiveLessonBlock(block), [block]);

  const initialStep = lesson ? Math.min(1, lesson.steps.length - 1) : 0;
  const initialTier = lesson ? Math.min(1, lesson.levels.length - 1) : 0;
  const initialWorkers = lesson ? lesson.chart.workers : 2;

  const [activeTab, setActiveTab] = useState<LessonTab>("flow");
  const [selectedStep, setSelectedStep] = useState<number>(initialStep);
  const [failingStep, setFailingStep] = useState<number | null>(null);
  const [flowFocusEntry, setFlowFocusEntry] = useState<boolean>(false);
  const [selectedTier, setSelectedTier] = useState<number>(initialTier);
  const [workers, setWorkers] = useState<number>(initialWorkers);
  const [quizChoice, setQuizChoice] = useState<number | null>(null);
  const [showTextEquivalent, setShowTextEquivalent] = useState<boolean>(false);

  const tabRefs = useRef<Record<LessonTab, HTMLButtonElement | null>>({
    flow: null,
    pyramid: null,
    chart: null,
    quiz: null,
  });
  const tierRefs = useRef<Array<SVGGElement | null>>([]);
  const pointRefs = useRef<Array<SVGGElement | null>>([]);

  // Malformed payload: render fallback cleanly as plain text
  if (!lesson) {
    return (
      <div
        data-testid="interactive-lesson-fallback"
        className="whitespace-pre-wrap text-sm leading-relaxed text-ink-secondary"
      >
        {block.fallback || block.text || ""}
      </div>
    );
  }

  // Clamp indices defensively in case block prop changes without remount
  const safeSelectedStep = Math.max(
    0,
    Math.min(lesson.steps.length - 1, selectedStep),
  );
  const safeFailingStep =
    failingStep !== null &&
    failingStep >= 0 &&
    failingStep < lesson.steps.length
      ? failingStep
      : null;
  const safeSelectedTier = Math.max(
    0,
    Math.min(lesson.levels.length - 1, selectedTier),
  );
  const safeWorkers = Math.max(
    MIN_WORKERS,
    Math.min(MAX_WORKERS, Math.round(workers)),
  );
  const safeQuizChoice =
    quizChoice !== null &&
    quizChoice >= 0 &&
    quizChoice < lesson.quiz.answers.length
      ? quizChoice
      : null;

  const heading =
    readNonEmptyString(block.title) ??
    (vi ? "Bài học tương tác" : "Interactive lesson");

  const tabs: Array<{ id: LessonTab; label: string; icon: typeof GitBranch }> = [
    { id: "flow", label: lesson.flow_title, icon: GitBranch },
    { id: "pyramid", label: lesson.pyramid_title, icon: Triangle },
    { id: "chart", label: lesson.chart_title, icon: BarChart3 },
    {
      id: "quiz",
      label: vi ? "Tự kiểm tra" : "Self-check",
      icon: HelpCircle,
    },
  ];

  // Precompute chart series for 1..8 workers
  const chartPoints = Array.from({ length: MAX_WORKERS }, (_, idx) => {
    const n = idx + 1;
    return { n, total: computeWorkerMinutes(lesson.chart, n) };
  });
  const baselineTotal = chartPoints[0].total;
  const activePoint = chartPoints[safeWorkers - 1];
  const savingsMinutes = roundClean(Math.max(0, baselineTotal - activePoint.total));
  const savingsPct =
    baselineTotal > 0 ? Math.round((savingsMinutes / baselineTotal) * 100) : 0;
  const maxChartTotal = Math.max(...chartPoints.map((p) => p.total));
  const { yMax, ticks: yTicks } = computeNiceAxis(maxChartTotal);

  const allPass = safeFailingStep === null;
  const totalSteps = lesson.steps.length;
  const passedCount = allPass ? totalSteps : totalSteps - 1;
  const currentStep = lesson.steps[safeSelectedStep];
  const activeLevel = lesson.levels[safeSelectedTier];
  const reviewLevel = lesson.levels[lesson.quiz.review_level];

  const handleReset = () => {
    setActiveTab("flow");
    setSelectedStep(initialStep);
    setFailingStep(null);
    setFlowFocusEntry(false);
    setSelectedTier(initialTier);
    setWorkers(initialWorkers);
    setQuizChoice(null);
    setShowTextEquivalent(false);
  };

  const handleTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    idx: number,
  ) => {
    let nextIdx: number | null = null;
    if (event.key === "ArrowRight") {
      nextIdx = (idx + 1) % TAB_ORDER.length;
    } else if (event.key === "ArrowLeft") {
      nextIdx = (idx - 1 + TAB_ORDER.length) % TAB_ORDER.length;
    } else if (event.key === "Home") {
      nextIdx = 0;
    } else if (event.key === "End") {
      nextIdx = TAB_ORDER.length - 1;
    }
    if (nextIdx !== null) {
      event.preventDefault();
      const nextTab = TAB_ORDER[nextIdx];
      setActiveTab(nextTab);
      tabRefs.current[nextTab]?.focus();
    }
  };

  // Compute EXACT annotation value + display label/excerpt for "Hỏi về phần này"
  const askPayload = (() => {
    if (activeTab === "flow") {
      const value = `flow_${flowFocusEntry ? "entry" : safeSelectedStep}_${
        safeFailingStep === null ? "ok" : safeFailingStep
      }`;
      const labelSubject = flowFocusEntry ? lesson.entry : currentStep.label;
      const displayLabel = `${lesson.flow_title} · ${labelSubject}`;
      const statusSuffix =
        safeFailingStep === null
          ? vi
            ? `(${passedCount}/${totalSteps} đạt)`
            : `(${passedCount}/${totalSteps} passed)`
          : vi
            ? `(lỗi tại ${lesson.steps[safeFailingStep].label}, ${passedCount}/${totalSteps} đạt)`
            : `(failing at ${lesson.steps[safeFailingStep].label}, ${passedCount}/${totalSteps} passed)`;
      const displayExcerpt = flowFocusEntry
        ? `${lesson.entry} ${statusSuffix}`
        : `${currentStep.label}: ${currentStep.text} ${statusSuffix}`;
      return { value, displayLabel, displayExcerpt };
    }
    if (activeTab === "pyramid") {
      const value = `tier_${safeSelectedTier}`;
      const displayLabel = `${lesson.pyramid_title} · ${activeLevel.label}`;
      const displayExcerpt = `${activeLevel.label}: ${activeLevel.text}`;
      return { value, displayLabel, displayExcerpt };
    }
    if (activeTab === "chart") {
      const value = `workers_${safeWorkers}`;
      const workerWord = vi
        ? "worker"
        : safeWorkers === 1
          ? "worker"
          : "workers";
      const unitWord = vi ? "phút" : "minutes";
      const displayLabel = `${lesson.chart_title} · ${safeWorkers} ${workerWord}`;
      const displayExcerpt = `${safeWorkers} ${workerWord} → ${formatNum(activePoint.total, vi)} ${unitWord} (${formatNum(lesson.chart.startup_minutes, vi)} + ceil(${formatNum(lesson.chart.jobs, vi)}/${safeWorkers})×${formatNum(lesson.chart.minutes_per_job, vi)})`;
      return { value, displayLabel, displayExcerpt };
    }
    const value = `quiz_${safeQuizChoice === null ? "open" : safeQuizChoice}`;
    const quizTabLabel = vi ? "Tự kiểm tra" : "Self-check";
    if (safeQuizChoice === null) {
      return {
        value,
        displayLabel: `${quizTabLabel} · ${vi ? "Câu hỏi thực hành" : "Practice question"}`,
        displayExcerpt: lesson.quiz.question,
      };
    }
    const chosen = lesson.quiz.answers[safeQuizChoice];
    return {
      value,
      displayLabel: `${quizTabLabel} · ${chosen.label}`,
      displayExcerpt: `${lesson.quiz.question} → ${chosen.label}: ${chosen.explanation}`,
    };
  })();

  const handleAskClick = () => {
    onAskAboutVisual?.(
      block.block_id,
      messageRevision,
      askPayload.value,
      askPayload.displayLabel,
      askPayload.displayExcerpt,
    );
  };

  /* -------------------- Pyramid Geometry (2..6 tiers) -------------------- */
  const pyramidGeometry = (() => {
    const n = lesson.levels.length;
    const svgW = 560;
    const centerX = svgW / 2;
    const padTop = 16;
    const padBottom = 16;
    const gap = 8;
    const tierH = n <= 3 ? 96 : n === 4 ? 76 : n === 5 ? 64 : 56;
    const totalPyrH = n * tierH + (n - 1) * gap;
    const svgH = padTop + totalPyrH + padBottom;
    const bottomHalfW = 258;
    const topLabelLen = lesson.levels[n - 1].label.length;
    // Keep apex pointy for <=3 short labels, or wide flat top so labels never overflow
    const topHalfW = n <= 3 && topLabelLen <= 12 ? 0 : 94;

    const halfWidthAtY = (y: number) => {
      const ratio = Math.max(0, Math.min(1, (y - padTop) / totalPyrH));
      return topHalfW + ratio * (bottomHalfW - topHalfW);
    };

    // Index 0 is bottom tier, index n - 1 is top tier
    const tiers = lesson.levels.map((level, idx) => {
      const rowFromTop = n - 1 - idx;
      const yTop = padTop + rowFromTop * (tierH + gap);
      const yBottom = yTop + tierH;
      const hwTop = halfWidthAtY(yTop);
      const hwBottom = halfWidthAtY(yBottom);

      const xTopL = roundClean(centerX - hwTop);
      const xTopR = roundClean(centerX + hwTop);
      const xBotL = roundClean(centerX - hwBottom);
      const xBotR = roundClean(centerX + hwBottom);

      const path =
        hwTop < 1
          ? `M${centerX} ${yTop} L${xBotR} ${yBottom} H${xBotL} Z`
          : `M${xTopL} ${yTop} H${xTopR} L${xBotR} ${yBottom} H${xBotL} Z`;

      // Position text lower in a triangular apex tier so it has maximum horizontal room
      const isApexTriangle = hwTop < 1;
      const textCenterY = isApexTriangle
        ? yTop + tierH * 0.72
        : yTop + tierH * 0.52;
      const availWidth = halfWidthAtY(textCenterY) * 1.72;
      const maxChars = Math.max(10, Math.floor(availWidth / 11.5));
      const lines = splitPyramidLabel(level.label, maxChars);
      const baseFontSize = n <= 3 ? 21 : n === 4 ? 19 : 17;
      const longestLine = Math.max(...lines.map((l) => l.length));
      const fittedFontSize = Math.max(
        13,
        Math.min(baseFontSize, Math.floor((availWidth / Math.max(1, longestLine)) * 1.65)),
      );

      return {
        idx,
        level,
        path,
        fill: TIER_COLORS[idx % TIER_COLORS.length],
        textCenterY,
        lines,
        fontSize: fittedFontSize,
      };
    });

    return { svgW, svgH, tiers };
  })();

  /* -------------------- Chart Geometry (1..8 workers) -------------------- */
  const chartGeometry = (() => {
    const svgW = 540;
    const svgH = 290;
    const padLeft = 52;
    const padRight = 24;
    const padTop = 34;
    const padBottom = 46;
    const plotW = svgW - padLeft - padRight;
    const plotH = svgH - padTop - padBottom;
    const stepX = plotW / (MAX_WORKERS - 1);

    const xOf = (idx: number) => roundClean(padLeft + idx * stepX);
    const yOf = (val: number) =>
      roundClean(padTop + plotH * (1 - Math.max(0, val) / yMax));

    const plotted = chartPoints.map((pt, idx) => ({
      ...pt,
      idx,
      cx: xOf(idx),
      cy: yOf(pt.total),
    }));

    const linePoints = plotted.map((p) => `${p.cx},${p.cy}`).join(" ");
    const baselineY = roundClean(padTop + plotH);
    const areaPoints = `${plotted[0].cx},${baselineY} ${linePoints} ${
      plotted[plotted.length - 1].cx
    },${baselineY}`;

    return {
      svgW,
      svgH,
      padLeft,
      padRight,
      padTop,
      baselineY,
      yOf,
      plotted,
      linePoints,
      areaPoints,
    };
  })();

  /* -------------------- Stage Renderer -------------------- */
  const renderStage = () => {
    if (activeTab === "flow") {
      return (
        <div className="mx-auto flex w-full max-w-[460px] flex-col items-center">
          {/* Entry button */}
          <button
            type="button"
            data-testid="interactive-lesson-entry"
            aria-pressed={flowFocusEntry}
            onClick={() => setFlowFocusEntry(true)}
            className={cn(
              "max-w-full rounded-xl border px-4 py-2 text-center text-xs font-semibold transition-colors sm:text-[13.5px]",
              flowFocusEntry
                ? "border-primary bg-primary-soft text-primary shadow-2xs"
                : "border-border bg-surface text-ink hover:border-primary/60 hover:text-primary",
            )}
          >
            <span className="break-words">{lesson.entry}</span>
          </button>

          <div
            className="my-1.5 flex items-center justify-center text-ink-muted"
            aria-hidden="true"
          >
            <ArrowDown className="h-4 w-4" />
          </div>

          {/* Group of checks */}
          <div className="w-full rounded-2xl border border-primary/20 bg-primary-soft/65 p-2.5 sm:p-3.5">
            <div className="mb-2 text-center text-xs font-semibold text-primary">
              {vi ? "Các bước kiểm tra" : "Check steps"}
            </div>
            <div className="grid grid-cols-2 gap-1.5 sm:gap-2">
              {lesson.steps.map((step, idx) => {
                const isSelected = !flowFocusEntry && safeSelectedStep === idx;
                const isFailing = safeFailingStep === idx;
                return (
                  <button
                    key={`${step.label}-${idx}`}
                    type="button"
                    data-testid={`interactive-lesson-step-${idx}`}
                    aria-pressed={isSelected}
                    onClick={() => {
                      setSelectedStep(idx);
                      setFlowFocusEntry(false);
                    }}
                    className={cn(
                      "flex min-w-0 items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-center text-xs font-medium transition-colors sm:px-2.5 sm:text-[13px]",
                      isFailing
                        ? cn(
                            BAD_SURFACE,
                            "font-semibold",
                            isSelected && "ring-2 ring-danger/45",
                          )
                        : isSelected
                          ? "border-primary bg-primary font-semibold text-on-primary shadow-2xs"
                          : "border-border bg-surface text-ink hover:border-primary/55 hover:text-primary",
                    )}
                  >
                    {isFailing ? (
                      <X
                        className="h-3.5 w-3.5 shrink-0 text-danger"
                        strokeWidth={2.75}
                        aria-hidden="true"
                      />
                    ) : (
                      <Check
                        className={cn(
                          "h-3.5 w-3.5 shrink-0",
                          isSelected ? "text-on-primary" : OK_TEXT,
                        )}
                        strokeWidth={2.5}
                        aria-hidden="true"
                      />
                    )}
                    <span className="break-words leading-snug">{step.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div
            className="my-1.5 flex items-center justify-center text-ink-muted"
            aria-hidden="true"
          >
            <ArrowDown className="h-4 w-4" />
          </div>

          {/* Conditional Gate Count */}
          <div
            data-testid="interactive-lesson-gate"
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold sm:text-[13px]",
              allPass ? OK_SURFACE : BAD_SURFACE,
            )}
          >
            {allPass ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>
              {vi
                ? `Cổng kiểm tra · ${passedCount}/${totalSteps} đạt`
                : `Gate · ${passedCount}/${totalSteps} passed`}
            </span>
          </div>

          <div
            className="my-1 flex select-none items-center justify-center gap-12 text-sm text-ink-muted"
            aria-hidden="true"
          >
            <span>↙</span>
            <span>↘</span>
          </div>

          {/* Two clickable branches: blocked / allowed */}
          <div className="grid w-full grid-cols-2 gap-2 sm:gap-3">
            <button
              type="button"
              data-testid="interactive-lesson-branch-blocked"
              aria-pressed={!allPass}
              onClick={() => {
                setFailingStep(safeSelectedStep);
                setFlowFocusEntry(false);
              }}
              className={cn(
                "flex min-w-0 items-center justify-center gap-1.5 rounded-xl border px-2 py-2.5 text-center text-xs font-semibold transition-colors sm:px-3 sm:text-[13px]",
                !allPass
                  ? BAD_SURFACE
                  : "border-border bg-surface text-ink-muted hover:border-danger/55 hover:text-danger",
              )}
            >
              <X className="h-3.5 w-3.5 shrink-0" strokeWidth={2.5} aria-hidden="true" />
              <span className="break-words leading-snug">{lesson.blocked}</span>
            </button>

            <button
              type="button"
              data-testid="interactive-lesson-branch-allowed"
              aria-pressed={allPass}
              onClick={() => {
                setFailingStep(null);
                setFlowFocusEntry(false);
              }}
              className={cn(
                "flex min-w-0 items-center justify-center gap-1.5 rounded-xl border px-2 py-2.5 text-center text-xs font-semibold transition-colors sm:px-3 sm:text-[13px]",
                allPass
                  ? OK_SURFACE
                  : "border-border bg-surface text-ink-muted hover:border-[#137552]/55 hover:text-[#137552] [[data-theme='dark']_&]:hover:border-[#8CE8C4]/55 [[data-theme='dark']_&]:hover:text-[#8CE8C4]",
              )}
            >
              <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={2.5} aria-hidden="true" />
              <span className="break-words leading-snug">{lesson.allowed}</span>
            </button>
          </div>

          <div
            className="my-1.5 flex items-center justify-center text-ink-muted"
            aria-hidden="true"
          >
            <ArrowDown className="h-4 w-4" />
          </div>

          {/* After caption ONLY when all pass */}
          {allPass ? (
            <p
              data-testid="interactive-lesson-after"
              className={cn(
                "text-center text-xs font-semibold leading-snug sm:text-[13.5px]",
                OK_TEXT,
              )}
            >
              {lesson.after}
            </p>
          ) : (
            <p
              data-testid="interactive-lesson-blocked-status"
              className="text-center text-xs font-semibold leading-snug text-danger sm:text-[13.5px]"
            >
              {vi
                ? `Đã dừng · Sửa "${lesson.steps[safeFailingStep].label}" và chạy lại`
                : `Halted · Fix "${lesson.steps[safeFailingStep].label}" and re-run`}
            </p>
          )}
        </div>
      );
    }

    if (activeTab === "pyramid") {
      return (
        <div className="mx-auto flex w-full max-w-[460px] flex-col items-center gap-2.5">
          <svg
            viewBox={`0 0 ${pyramidGeometry.svgW} ${pyramidGeometry.svgH}`}
            role="group"
            aria-label={lesson.pyramid_title}
            className="h-auto w-full select-none"
          >
            {pyramidGeometry.tiers.map((tier) => {
              const isSelected = safeSelectedTier === tier.idx;
              const lineHeight = tier.fontSize * 1.18;
              const firstLineY =
                tier.textCenterY - ((tier.lines.length - 1) * lineHeight) / 2;

              return (
                <g
                  key={`tier-${tier.idx}`}
                  ref={(el) => {
                    tierRefs.current[tier.idx] = el;
                  }}
                  role="button"
                  tabIndex={0}
                  data-testid={`interactive-lesson-tier-${tier.idx}`}
                  aria-pressed={isSelected}
                  aria-label={`${tier.idx + 1}/${lesson.levels.length}: ${tier.level.label}`}
                  className="group cursor-pointer outline-none"
                  onClick={() => setSelectedTier(tier.idx)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedTier(tier.idx);
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault();
                      const next = Math.min(
                        lesson.levels.length - 1,
                        tier.idx + 1,
                      );
                      setSelectedTier(next);
                      tierRefs.current[next]?.focus();
                    } else if (e.key === "ArrowDown") {
                      e.preventDefault();
                      const prev = Math.max(0, tier.idx - 1);
                      setSelectedTier(prev);
                      tierRefs.current[prev]?.focus();
                    }
                  }}
                >
                  <path
                    d={tier.path}
                    fill={tier.fill}
                    opacity={isSelected ? 1 : 0.86}
                    stroke={isSelected ? "var(--color-ink)" : "transparent"}
                    strokeWidth={isSelected ? 4 : 0}
                    strokeLinejoin="round"
                    className="transition-opacity group-hover:opacity-100 group-focus-visible:stroke-[var(--color-ring)] group-focus-visible:[stroke-dasharray:6_3] group-focus-visible:[stroke-width:4]"
                  />
                  {isSelected ? (
                    <path
                      d={tier.path}
                      fill="none"
                      stroke="#FFFFFF"
                      strokeWidth={1.5}
                      strokeOpacity={0.7}
                      strokeLinejoin="round"
                      pointerEvents="none"
                    />
                  ) : null}
                  <text
                    x={pyramidGeometry.svgW / 2}
                    y={firstLineY}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill="#FFFFFF"
                    fontSize={tier.fontSize}
                    fontWeight={isSelected ? 700 : 600}
                    pointerEvents="none"
                  >
                    {tier.lines.map((line, lineIdx) => (
                      <tspan
                        key={lineIdx}
                        x={pyramidGeometry.svgW / 2}
                        dy={lineIdx === 0 ? 0 : lineHeight}
                      >
                        {line}
                      </tspan>
                    ))}
                  </text>
                </g>
              );
            })}
          </svg>
          <p className="text-center text-xs text-ink-muted">
            {vi
              ? "Chọn hoặc dùng phím mũi tên lên/xuống để xem từng tầng."
              : "Click or use up/down arrow keys to inspect each tier."}
          </p>
        </div>
      );
    }

    if (activeTab === "chart") {
      const sliderId = `${uid}-workers-slider`;
      const unitShort = vi ? "Phút" : "Minutes";
      return (
        <div className="mx-auto flex w-full max-w-[490px] flex-col gap-3">
          <svg
            viewBox={`0 0 ${chartGeometry.svgW} ${chartGeometry.svgH}`}
            role="group"
            aria-label={lesson.chart_title}
            className="h-auto w-full select-none"
          >
            <text
              x={10}
              y={18}
              fill="var(--color-ink-muted)"
              fontSize={13}
              fontWeight={600}
            >
              {unitShort}
            </text>

            {/* Dynamic Y-axis gridlines and ticks */}
            {yTicks.map((tickVal) => {
              const y = chartGeometry.yOf(tickVal);
              return (
                <g key={tickVal}>
                  <line
                    x1={chartGeometry.padLeft - 4}
                    y1={y}
                    x2={chartGeometry.svgW - chartGeometry.padRight + 6}
                    y2={y}
                    stroke="var(--color-border)"
                    strokeWidth={1}
                    strokeDasharray={tickVal === 0 ? undefined : "3 3"}
                  />
                  <text
                    x={chartGeometry.padLeft - 10}
                    y={y + 4}
                    textAnchor="end"
                    fill="var(--color-ink-muted)"
                    fontSize={12.5}
                    fontFamily="var(--font-mono)"
                  >
                    {formatNum(tickVal, vi)}
                  </text>
                </g>
              );
            })}

            {/* Shaded area under curve */}
            <polygon
              points={chartGeometry.areaPoints}
              fill="var(--color-primary-soft)"
              fillOpacity={0.85}
            />

            {/* Main curve */}
            <polyline
              fill="none"
              stroke="var(--color-primary)"
              strokeWidth={3}
              strokeLinecap="round"
              strokeLinejoin="round"
              points={chartGeometry.linePoints}
            />

            {/* Clickable points x = 1..8 */}
            {chartGeometry.plotted.map((pt) => {
              const isSelected = safeWorkers === pt.n;
              const unitWord = vi ? "phút" : "minutes";
              const workerWord = vi
                ? "worker"
                : pt.n === 1
                  ? "worker"
                  : "workers";
              return (
                <g
                  key={pt.n}
                  ref={(el) => {
                    pointRefs.current[pt.idx] = el;
                  }}
                  role="button"
                  tabIndex={0}
                  data-testid={`interactive-lesson-chart-point-${pt.n}`}
                  aria-pressed={isSelected}
                  aria-label={`${pt.n} ${workerWord}: ${formatNum(pt.total, vi)} ${unitWord}`}
                  className="group cursor-pointer outline-none"
                  onClick={() => setWorkers(pt.n)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setWorkers(pt.n);
                    } else if (e.key === "ArrowRight") {
                      e.preventDefault();
                      const next = Math.min(MAX_WORKERS, pt.n + 1);
                      setWorkers(next);
                      pointRefs.current[next - 1]?.focus();
                    } else if (e.key === "ArrowLeft") {
                      e.preventDefault();
                      const prev = Math.max(MIN_WORKERS, pt.n - 1);
                      setWorkers(prev);
                      pointRefs.current[prev - 1]?.focus();
                    }
                  }}
                >
                  {/* Keep the whole column between the marker and its axis label clickable. */}
                  <rect
                    x={pt.cx - 22}
                    y={pt.cy - 20}
                    width={44}
                    height={chartGeometry.svgH - pt.cy + 20}
                    fill="transparent"
                  />
                  <circle
                    cx={pt.cx}
                    cy={pt.cy}
                    r={13}
                    fill="none"
                    stroke="var(--color-ring)"
                    strokeWidth={2.5}
                    strokeDasharray="4 2"
                    className="opacity-0 group-focus-visible:opacity-100"
                  />
                  {isSelected ? (
                    <circle
                      cx={pt.cx}
                      cy={pt.cy}
                      r={12}
                      fill="var(--color-primary)"
                      fillOpacity={0.18}
                    />
                  ) : null}
                  <circle
                    cx={pt.cx}
                    cy={pt.cy}
                    r={isSelected ? 7.5 : 5}
                    fill={
                      isSelected
                        ? "var(--color-primary)"
                        : "var(--color-surface)"
                    }
                    stroke="var(--color-primary)"
                    strokeWidth={2.75}
                  />
                  {isSelected ? (
                    <text
                      x={pt.cx}
                      y={Math.max(18, pt.cy - 14)}
                      textAnchor="middle"
                      fill="var(--color-primary)"
                      fontSize={13}
                      fontWeight={700}
                      fontFamily="var(--font-mono)"
                    >
                      {formatNum(pt.total, vi)}
                    </text>
                  ) : null}
                  <text
                    x={pt.cx}
                    y={chartGeometry.svgH - 14}
                    textAnchor="middle"
                    fill={
                      isSelected
                        ? "var(--color-primary)"
                        : "var(--color-ink-secondary)"
                    }
                    fontSize={14}
                    fontWeight={isSelected ? 700 : 500}
                    fontFamily="var(--font-mono)"
                  >
                    {pt.n}
                  </text>
                </g>
              );
            })}
          </svg>

          {/* Range Slider */}
          <div className="rounded-xl border border-border bg-surface/90 px-3 py-2.5">
            <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
              <label htmlFor={sliderId} className="font-semibold text-ink">
                {vi ? "Số worker chạy song song" : "Parallel workers"}
              </label>
              <span className="rounded-md bg-primary-soft px-2 py-0.5 font-mono text-xs font-bold text-primary">
                {safeWorkers}
              </span>
            </div>
            <input
              id={sliderId}
              data-testid="interactive-lesson-slider"
              type="range"
              min={MIN_WORKERS}
              max={MAX_WORKERS}
              step={1}
              value={safeWorkers}
              aria-valuetext={
                vi
                  ? `${safeWorkers} worker, ${formatNum(activePoint.total, vi)} phút`
                  : `${safeWorkers} ${safeWorkers === 1 ? "worker" : "workers"}, ${formatNum(activePoint.total, vi)} minutes`
              }
              onChange={(e) => setWorkers(Number(e.target.value))}
              className="w-full cursor-pointer accent-primary"
            />
            <p className="mt-1 text-[11px] text-ink-muted">
              {vi
                ? "Kéo thanh trượt hoặc chọn một điểm (1–8) trên đồ thị."
                : "Drag the slider or select any point (1–8) on the chart."}
            </p>
          </div>
        </div>
      );
    }

    // Tab 4: Quiz
    const isCorrect =
      safeQuizChoice !== null && safeQuizChoice === lesson.quiz.correct;

    return (
      <div className="mx-auto flex w-full max-w-[480px] flex-col gap-3 text-left">
        <div className="space-y-1">
          <span className="text-xs font-semibold text-primary">
            {vi ? "Câu hỏi thực hành" : "Practice question"}
          </span>
          <h4 className="text-sm font-semibold leading-snug text-ink sm:text-[15px]">
            {lesson.quiz.question}
          </h4>
        </div>

        <div className="space-y-2" role="group" aria-label={lesson.quiz.question}>
          {lesson.quiz.answers.map((ans, idx) => {
            const isChosen = safeQuizChoice === idx;
            const optionCorrect = idx === lesson.quiz.correct;
            const letter = String.fromCharCode(65 + idx);
            return (
              <button
                key={`${ans.label}-${idx}`}
                type="button"
                data-testid={`interactive-lesson-quiz-choice-${idx}`}
                aria-pressed={isChosen}
                onClick={() => setQuizChoice(idx)}
                className={cn(
                  "flex w-full items-start justify-between gap-2.5 rounded-xl border px-3 py-2.5 text-left text-xs transition-colors sm:text-[13.5px]",
                  isChosen
                    ? optionCorrect
                      ? cn(OK_SURFACE, "font-semibold")
                      : cn(BAD_SURFACE, "font-semibold")
                    : "border-border bg-surface text-ink hover:border-primary/55 hover:bg-primary-soft/25",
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

        {/* Immediate inline per-answer rationale */}
        {safeQuizChoice !== null ? (
          <div
            data-testid="interactive-lesson-quiz-feedback"
            aria-live="polite"
            className={cn(
              "rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed sm:text-[13px]",
              isCorrect ? OK_SURFACE : BAD_SURFACE,
            )}
          >
            <div className="mb-1 flex items-center gap-1.5 font-semibold">
              {isCorrect ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <XCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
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
            <p className="opacity-95">
              {lesson.quiz.answers[safeQuizChoice].explanation}
            </p>
          </div>
        ) : null}
      </div>
    );
  };

  /* -------------------- Right Context Detail Panel -------------------- */
  const renderDetail = () => {
    if (activeTab === "flow") {
      if (flowFocusEntry) {
        return (
          <>
            <div className="space-y-1.5" aria-live="polite">
              <div className="text-xs font-semibold text-primary">
                {vi ? "Điểm bắt đầu" : "Entry point"}
              </div>
              <h4 className="text-[15px] font-semibold leading-snug text-ink">
                {lesson.entry}
              </h4>
              <p className="text-[13px] leading-relaxed text-ink-secondary">
                {vi
                  ? `Điểm khởi đầu của ${lesson.flow_title}. Hiện có ${passedCount}/${totalSteps} bước đạt.`
                  : `Starting point for ${lesson.flow_title}. Currently ${passedCount}/${totalSteps} checks pass.`}
              </p>
            </div>

            <div className="rounded-xl border border-primary/20 bg-primary-soft/45 p-3 text-[12.5px] leading-relaxed text-ink">
              <div className="mb-1 font-semibold text-primary">
                {vi ? "Gợi ý thử nghiệm" : "Try simulating"}
              </div>
              <p className="text-ink-secondary">
                {vi
                  ? "Chọn bất kỳ bước kiểm tra nào bên trái để xem ví dụ thực tế và bật/tắt trạng thái lỗi."
                  : "Select any check step on the left to inspect its practical example and toggle pass/fail."}
              </p>
            </div>
          </>
        );
      }

      const isStepFailing = safeFailingStep === safeSelectedStep;
      return (
        <>
          <div className="space-y-1.5" aria-live="polite">
            <div className="text-xs font-semibold text-primary">
              {vi ? "Bước kiểm tra" : "Check step"} · {safeSelectedStep + 1}/
              {totalSteps}
            </div>
            <h4 className="text-[15px] font-semibold leading-snug text-ink">
              {currentStep.label}
            </h4>
            <p className="text-[13px] leading-relaxed text-ink-secondary">
              {currentStep.text}
            </p>
          </div>

          {/* Colored example panel */}
          <div className="rounded-xl border border-primary/20 bg-primary-soft/45 p-3 text-[12.5px] leading-relaxed">
            <div className="mb-1 font-semibold text-primary">
              {vi ? "Ví dụ thực tế" : "Practical example"}
            </div>
            <p className="text-ink">{currentStep.example}</p>
          </div>

          {/* Contextual Pass / Fail toggle */}
          <div className="space-y-1.5 border-t border-border pt-3">
            <div className="text-xs font-semibold text-ink">
              {vi ? "Thử thay đổi kết quả" : "Simulate result"}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                data-testid="interactive-lesson-pass"
                aria-pressed={!isStepFailing}
                onClick={() => {
                  if (safeFailingStep === safeSelectedStep) {
                    setFailingStep(null);
                  }
                }}
                className={cn(
                  "inline-flex items-center justify-center gap-1 rounded-xl border px-2.5 py-2 text-xs font-semibold transition-colors",
                  !isStepFailing
                    ? OK_SURFACE
                    : "border-border bg-surface text-ink-secondary hover:border-[#137552]/55 hover:text-[#137552] [[data-theme='dark']_&]:hover:border-[#8CE8C4]/55 [[data-theme='dark']_&]:hover:text-[#8CE8C4]",
                )}
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{vi ? "Đạt" : "Pass"}</span>
              </button>
              <button
                type="button"
                data-testid="interactive-lesson-fail"
                aria-pressed={isStepFailing}
                onClick={() => setFailingStep(safeSelectedStep)}
                className={cn(
                  "inline-flex items-center justify-center gap-1 rounded-xl border px-2.5 py-2 text-xs font-semibold transition-colors",
                  isStepFailing
                    ? BAD_SURFACE
                    : "border-border bg-surface text-ink-secondary hover:border-danger/55 hover:text-danger",
                )}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{vi ? "Gây lỗi" : "Fail"}</span>
              </button>
            </div>
          </div>
        </>
      );
    }

    if (activeTab === "pyramid") {
      return (
        <>
          <div className="space-y-1.5" aria-live="polite">
            <div className="text-xs font-semibold text-primary">
              {vi
                ? `Tầng ${safeSelectedTier + 1} / ${lesson.levels.length}`
                : `Tier ${safeSelectedTier + 1} / ${lesson.levels.length}`}
            </div>
            <h4 className="text-[15px] font-semibold leading-snug text-ink">
              {activeLevel.label}
            </h4>
            <p className="text-[13px] leading-relaxed text-ink-secondary">
              {activeLevel.text}
            </p>
          </div>

          <div className="rounded-xl border border-primary/20 bg-primary-soft/45 p-3 text-[12.5px] leading-relaxed">
            <div className="mb-1 font-semibold text-primary">
              {vi ? "Ví dụ thực tế" : "Practical example"}
            </div>
            <p className="text-ink">{activeLevel.example}</p>
          </div>

          <p className="text-[11.5px] leading-relaxed text-ink-muted">
            {vi
              ? "Độ rộng mỗi tầng chỉ minh họa phân bố thường gặp, không biểu diễn tỷ lệ chính xác."
              : "Tier widths illustrate typical distribution rather than an exact quantitative ratio."}
          </p>
        </>
      );
    }

    if (activeTab === "chart") {
      const unitWord = vi ? "phút" : "minutes";
      const workerWord = vi
        ? "worker"
        : safeWorkers === 1
          ? "worker"
          : "workers";
      return (
        <>
          <div className="space-y-1.5" aria-live="polite">
            <div className="text-xs font-semibold text-primary">
              {vi ? "Mô hình thời gian" : "Time model"}
            </div>
            <h4 className="text-[15px] font-semibold leading-snug text-ink">
              {vi
                ? `${safeWorkers} worker chạy song song`
                : `${safeWorkers} ${workerWord} in parallel`}
            </h4>
            <div data-testid="interactive-lesson-readout" className="space-y-1">
              <div className="font-mono text-2xl font-bold tracking-tight text-primary">
                {formatNum(activePoint.total, vi)} {unitWord}
              </div>
              <p className="text-[13px] leading-relaxed text-ink-secondary">
                {safeWorkers === 1
                  ? vi
                    ? "Mốc so sánh với 1 worker."
                    : "Baseline with 1 worker."
                  : vi
                    ? `Tiết kiệm ${formatNum(savingsMinutes, vi)} phút (${savingsPct}%) so với 1 worker.`
                    : `Saves ${formatNum(savingsMinutes, vi)} minutes (${savingsPct}%) vs 1 worker.`}
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-primary/20 bg-primary-soft/45 p-3 text-[12.5px] leading-relaxed">
            <div className="mb-1 font-semibold text-primary">
              {vi ? "Cách tính" : "Formula"}
            </div>
            <p className="text-ink-secondary">
              {vi
                ? `${formatNum(lesson.chart.startup_minutes, vi)} phút khởi động + ${formatNum(lesson.chart.jobs, vi)} tác vụ độc lập (${formatNum(lesson.chart.minutes_per_job, vi)} phút/tác vụ).`
                : `${formatNum(lesson.chart.startup_minutes, vi)} min startup + ${formatNum(lesson.chart.jobs, vi)} independent jobs (${formatNum(lesson.chart.minutes_per_job, vi)} min/job).`}
            </p>
            <p className="mt-2 rounded-lg bg-surface/80 px-2.5 py-1.5 font-mono text-[11.5px] font-semibold text-ink">
              {formatNum(lesson.chart.startup_minutes, vi)} + ⌈
              {formatNum(lesson.chart.jobs, vi)} ÷ {safeWorkers}⌉ ×{" "}
              {formatNum(lesson.chart.minutes_per_job, vi)} ={" "}
              {formatNum(activePoint.total, vi)} {unitWord}
            </p>
          </div>
        </>
      );
    }

    // Tab 4: Quiz detail
    const isCorrect =
      safeQuizChoice !== null && safeQuizChoice === lesson.quiz.correct;
    return (
      <>
        <div className="space-y-1.5" aria-live="polite">
          <div className="text-xs font-semibold text-primary">
            {vi ? "Kiểm tra kiến thức" : "Knowledge check"}
          </div>
          <h4 className="text-[15px] font-semibold leading-snug text-ink">
            {safeQuizChoice === null
              ? vi
                ? "Bạn chọn cách nào?"
                : "Which option fits best?"
              : isCorrect
                ? vi
                  ? "Chính xác!"
                  : "Correct!"
                : vi
                  ? "Thử lại nhé"
                  : "Try again"}
          </h4>
          <p className="text-[13px] leading-relaxed text-ink-secondary">
            {safeQuizChoice === null
              ? lesson.quiz.hint
              : isCorrect
                ? vi
                  ? `Bạn đã xác định đúng vai trò của ${reviewLevel.label}.`
                  : `You identified the role of ${reviewLevel.label} accurately.`
                : lesson.quiz.hint}
          </p>
        </div>

        <div className="rounded-xl border border-primary/20 bg-primary-soft/45 p-3 text-[12.5px] leading-relaxed">
          <div className="mb-1 font-semibold text-primary">
            {vi ? "Mục liên quan" : "Related tier"}
          </div>
          <p className="text-ink">
            {lesson.pyramid_title} ·{" "}
            <span className="font-semibold">{reviewLevel.label}</span>
          </p>
        </div>

        <div className="flex flex-col gap-2 border-t border-border pt-3">
          {safeQuizChoice !== null ? (
            <button
              type="button"
              data-testid="interactive-lesson-quiz-retry"
              onClick={() => setQuizChoice(null)}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-border bg-surface px-3 py-2 text-xs font-semibold text-ink transition-colors hover:border-primary/60 hover:text-primary"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{vi ? "Thử lại câu hỏi" : "Retry question"}</span>
            </button>
          ) : null}
          <button
            type="button"
            data-testid="interactive-lesson-quiz-review"
            onClick={() => {
              setSelectedTier(lesson.quiz.review_level);
              setActiveTab("pyramid");
            }}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-border bg-surface px-3 py-2 text-xs font-semibold text-ink transition-colors hover:border-primary/60 hover:text-primary"
          >
            <Triangle className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            <span className="truncate">
              {vi
                ? `Ôn lại: ${reviewLevel.label}`
                : `Review: ${reviewLevel.label}`}
            </span>
          </button>
        </div>
      </>
    );
  };

  /* -------------------- Text Equivalent View -------------------- */
  const renderTextEquivalent = () => {
    const unitWord = vi ? "phút" : "minutes";
    return (
      <div
        data-testid="interactive-lesson-text-equivalent"
        className="space-y-4 border-t border-border bg-canvas/55 p-4 text-xs leading-relaxed text-ink"
      >
        <div className="space-y-1.5">
          <h4 className="font-semibold text-primary">{lesson.flow_title}</h4>
          <p className="text-ink-secondary">
            {lesson.entry} → {lesson.allowed} / {lesson.blocked} ({lesson.after})
          </p>
          <ol className="list-decimal space-y-1 pl-4 text-ink-secondary">
            {lesson.steps.map((s, i) => (
              <li key={i}>
                <strong className="text-ink">{s.label}:</strong> {s.text}{" "}
                <span className="text-ink-muted">({s.example})</span>
              </li>
            ))}
          </ol>
        </div>

        <div className="space-y-1.5">
          <h4 className="font-semibold text-primary">{lesson.pyramid_title}</h4>
          <ol className="list-decimal space-y-1 pl-4 text-ink-secondary">
            {lesson.levels.map((lv, i) => (
              <li key={i}>
                <strong className="text-ink">{lv.label}:</strong> {lv.text}{" "}
                <span className="text-ink-muted">({lv.example})</span>
              </li>
            ))}
          </ol>
        </div>

        <div className="space-y-1.5">
          <h4 className="font-semibold text-primary">{lesson.chart_title}</h4>
          <div className="overflow-x-auto rounded-lg border border-border bg-surface">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-surface-muted text-ink-secondary">
                  <th className="px-2.5 py-1.5 font-semibold">
                    {vi ? "Số worker" : "Workers"}
                  </th>
                  <th className="px-2.5 py-1.5 font-semibold">
                    {vi ? `Thời gian (${unitWord})` : `Time (${unitWord})`}
                  </th>
                  <th className="px-2.5 py-1.5 font-semibold">
                    {vi ? "Tiết kiệm so với 1" : "Savings vs 1"}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {chartPoints.map((pt) => {
                  const save = roundClean(Math.max(0, baselineTotal - pt.total));
                  return (
                    <tr key={pt.n}>
                      <td className="px-2.5 py-1 font-mono font-medium text-ink">
                        {pt.n}
                      </td>
                      <td className="px-2.5 py-1 font-mono text-ink-secondary">
                        {formatNum(pt.total, vi)} {unitWord}
                      </td>
                      <td className="px-2.5 py-1 font-mono text-ink-secondary">
                        {pt.n === 1
                          ? "—"
                          : `${formatNum(save, vi)} ${unitWord}`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="space-y-1">
          <h4 className="font-semibold text-primary">
            {vi ? "Tự kiểm tra" : "Self-check"}
          </h4>
          <p className="font-medium text-ink">{lesson.quiz.question}</p>
          <ul className="list-disc space-y-0.5 pl-4 text-ink-secondary">
            {lesson.quiz.answers.map((ans, i) => (
              <li key={i}>{ans.label}</li>
            ))}
          </ul>
        </div>
      </div>
    );
  };

  return (
    <div
      data-testid="interactive-lesson"
      data-block-id={block.block_id}
      className="my-1 space-y-2.5"
    >
      {/* Visible Heading & Intro (rendered once, never duplicated) */}
      <div className="space-y-1">
        <h3 className="text-base font-semibold tracking-tight text-ink sm:text-lg">
          {heading}
        </h3>
        <p className="text-[13.5px] leading-relaxed text-ink-secondary sm:text-sm">
          {lesson.intro}
        </p>
      </div>

      {/* Main Interactive Shell */}
      <section
        aria-label={heading}
        className="@container overflow-hidden rounded-2xl border border-border bg-surface shadow-xs"
      >
        {/* Top View Tabs: 2x2 grid on mobile/narrow, 4-across on desktop */}
        <div
          role="tablist"
          aria-label={vi ? "Chọn góc nhìn bài học" : "Choose lesson view"}
          className="grid grid-cols-2 gap-1.5 border-b border-border bg-surface-muted/45 p-2 @[620px]:flex @[620px]:items-center @[620px]:gap-1 @[620px]:px-3 @[620px]:py-2.5"
        >
          {tabs.map((tab, idx) => {
            const isActive = activeTab === tab.id;
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[tab.id] = el;
                }}
                id={`${uid}-tab-${tab.id}`}
                type="button"
                role="tab"
                data-testid={`interactive-lesson-tab-${tab.id}`}
                aria-selected={isActive}
                aria-controls={`${uid}-panel`}
                onClick={() => setActiveTab(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                className={cn(
                  "flex min-w-0 items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-center text-xs font-semibold transition-colors @[620px]:flex-initial @[620px]:px-3 @[620px]:text-[13px]",
                  isActive
                    ? "bg-primary-soft text-primary shadow-2xs"
                    : "text-ink-muted hover:bg-canvas/70 hover:text-ink",
                )}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Two-column Desktop Layout (Stage left, Detail right) / Stacked Mobile */}
        <div
          id={`${uid}-panel`}
          role="tabpanel"
          aria-labelledby={`${uid}-tab-${activeTab}`}
          className="grid grid-cols-1 @[620px]:grid-cols-[minmax(0,1fr)_278px]"
        >
          <div className="lx-dot-grid flex min-w-0 items-center justify-center bg-canvas/35 p-3.5 sm:p-5 @[620px]:min-h-[372px]">
            {renderStage()}
          </div>

          <aside className="flex min-w-0 flex-col gap-3 border-t border-border bg-surface p-4 @[620px]:border-t-0 @[620px]:border-l @[620px]:p-5">
            {renderDetail()}

            <button
              type="button"
              data-testid="interactive-lesson-ask"
              data-annotation-value={askPayload.value}
              disabled={!onAskAboutVisual}
              onClick={handleAskClick}
              className="mt-auto inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-primary/35 bg-primary-soft/60 px-3 py-2 text-xs font-semibold text-primary transition-colors hover:border-primary hover:bg-primary-soft disabled:cursor-not-allowed disabled:opacity-50 sm:text-[13px]"
            >
              <MessageSquarePlus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{vi ? "Hỏi về phần này" : "Ask about this"}</span>
            </button>
          </aside>
        </div>

        {/* Collapsible Accessible Text/Table Equivalent */}
        {showTextEquivalent ? renderTextEquivalent() : null}

        {/* Footer: Local Simulation Notice, Text Equivalent Toggle, Reset */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-surface-muted/45 px-3.5 py-2.5 text-[11.5px] text-ink-muted">
          <span>
            {vi
              ? "Mô phỏng cục bộ · Dữ liệu minh họa"
              : "Local simulation · Illustrative data"}
          </span>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="interactive-lesson-text-toggle"
              aria-pressed={showTextEquivalent}
              onClick={() => setShowTextEquivalent((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface px-2.5 py-1 text-[11.5px] font-medium text-ink-secondary transition-colors hover:border-primary/50 hover:text-ink"
            >
              <Table2 className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>
                {showTextEquivalent
                  ? vi
                    ? "Ẩn bản chữ"
                    : "Hide text"
                  : vi
                    ? "Bản chữ/bảng"
                    : "Text/Table"}
              </span>
            </button>

            <button
              type="button"
              data-testid="interactive-lesson-reset"
              onClick={handleReset}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface px-2.5 py-1 text-[11.5px] font-medium text-ink-secondary transition-colors hover:border-primary/50 hover:text-ink"
            >
              <RotateCcw className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>{vi ? "Đặt lại bài học" : "Reset lesson"}</span>
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
