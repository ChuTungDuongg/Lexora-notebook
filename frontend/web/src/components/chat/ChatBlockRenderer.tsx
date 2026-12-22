"use client";

import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowRight,
  BarChart3,
  ChevronDown,
  Expand,
  GitBranch,
  GitCommitHorizontal,
  MessageSquarePlus,
  Pencil,
  RotateCcw,
  Table2,
  Triangle,
  X,
} from "lucide-react";
import { Dialog } from "@/components/ui";
import type {
  ChatCitation,
  ChatMessageBlock,
  ChatParameterChartTimeControls,
  ChatProcessTransition,
  ChatVisualItem,
} from "@/lib/chat-api";
import type { ChatPracticeItemState } from "@/lib/chat-store";
import { useLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { ChatFlashcard } from "./ChatFlashcard";
import { ChatInteractiveLesson } from "./ChatInteractiveLesson";
import {
  ChatCitationChip,
  buildCompactCitationIndex,
} from "./ChatCitationChip";
import { ChatMarkdown } from "./ChatMarkdown";
import { ChatQuickCheck } from "./ChatQuickCheck";

interface ChartPoint {
  n: number;
  total: number;
}

interface ChartOverrides {
  jobs?: number | null;
  minutesPerJob?: number | null;
  startupMinutes?: number | null;
}

const MIN_CUSTOM_JOBS = 1;
const MAX_CUSTOM_JOBS = 10000;
const MIN_MINUTES_PER_JOB = 1;
const MIN_STARTUP_MINUTES = 0;
const MAX_TIME_MINUTES = 1440;

function roundChartNum(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function clampJobsCount(value: number): number {
  return clampInt(value, MIN_CUSTOM_JOBS, MAX_CUSTOM_JOBS);
}

function parseValidTimeControls(
  block: ChatMessageBlock,
): ChatParameterChartTimeControls | null {
  const params = block.parameters;
  const tc = block.time_controls;
  if (!params || !tc || typeof tc !== "object" || Array.isArray(tc)) {
    return null;
  }
  const mpj = tc.minutes_per_job;
  const sm = tc.startup_minutes;
  if (
    !mpj ||
    typeof mpj !== "object" ||
    Array.isArray(mpj) ||
    !sm ||
    typeof sm !== "object" ||
    Array.isArray(sm)
  ) {
    return null;
  }
  const validRange = (
    raw: { min: unknown; max: unknown; step: unknown; default: unknown },
    minFloor: number,
    maxCeil: number,
    paramVal: number,
  ): boolean =>
    typeof raw.min === "number" &&
    Number.isInteger(raw.min) &&
    typeof raw.max === "number" &&
    Number.isInteger(raw.max) &&
    typeof raw.step === "number" &&
    Number.isInteger(raw.step) &&
    typeof raw.default === "number" &&
    Number.isInteger(raw.default) &&
    raw.min >= minFloor &&
    raw.max <= maxCeil &&
    raw.min <= raw.max &&
    raw.step === 1 &&
    raw.default >= raw.min &&
    raw.default <= raw.max &&
    raw.default === paramVal;

  if (
    !validRange(
      mpj,
      MIN_MINUTES_PER_JOB,
      MAX_TIME_MINUTES,
      params.minutes_per_job,
    ) ||
    !validRange(
      sm,
      MIN_STARTUP_MINUTES,
      MAX_TIME_MINUTES,
      params.startup_minutes,
    )
  ) {
    return null;
  }
  return {
    minutes_per_job: {
      min: mpj.min,
      max: mpj.max,
      step: mpj.step,
      default: mpj.default,
    },
    startup_minutes: {
      min: sm.min,
      max: sm.max,
      step: sm.step,
      default: sm.default,
    },
  };
}

function computeParallelEqualJobs(
  block: ChatMessageBlock,
  overrides?: ChartOverrides,
): {
  min: number;
  max: number;
  step: number;
  defaultVal: number;
  controlName: string;
  unit: string;
  originalJobs: number;
  jobs: number;
  originalMinutesPerJob: number;
  minutesPerJob: number;
  originalStartupMinutes: number;
  startupMinutes: number;
  timeControls: ChatParameterChartTimeControls | null;
  points: ChartPoint[];
} | null {
  const params = block.parameters;
  if (
    !params ||
    typeof params.jobs !== "number" ||
    !Number.isFinite(params.jobs) ||
    params.jobs <= 0 ||
    typeof params.minutes_per_job !== "number" ||
    !Number.isFinite(params.minutes_per_job) ||
    typeof params.startup_minutes !== "number" ||
    !Number.isFinite(params.startup_minutes)
  ) {
    return null;
  }
  const ctrl = block.control ?? {
    name: "workers",
    min: 1,
    max: 8,
    step: 1,
    default: 2,
  };
  const min = Math.max(1, Math.round(ctrl.min ?? 1));
  const max = Math.max(min, Math.min(8, Math.round(ctrl.max ?? 8)));
  const step = Math.max(1, Math.round(ctrl.step ?? 1));
  const defaultVal = Math.max(min, Math.min(max, Math.round(ctrl.default ?? 2)));
  const unit = block.unit || "minutes";
  const timeControls = parseValidTimeControls(block);
  const originalJobs = params.jobs;
  const originalMinutesPerJob = params.minutes_per_job;
  const originalStartupMinutes = params.startup_minutes;
  const jobs =
    typeof overrides?.jobs === "number" && Number.isFinite(overrides.jobs)
      ? clampJobsCount(overrides.jobs)
      : originalJobs;
  const minutesPerJob =
    timeControls &&
    typeof overrides?.minutesPerJob === "number" &&
    Number.isFinite(overrides.minutesPerJob)
      ? clampInt(
          overrides.minutesPerJob,
          timeControls.minutes_per_job.min,
          timeControls.minutes_per_job.max,
        )
      : originalMinutesPerJob;
  const startupMinutes =
    timeControls &&
    typeof overrides?.startupMinutes === "number" &&
    Number.isFinite(overrides.startupMinutes)
      ? clampInt(
          overrides.startupMinutes,
          timeControls.startup_minutes.min,
          timeControls.startup_minutes.max,
        )
      : originalStartupMinutes;
  const points: ChartPoint[] = [];
  for (let n = min; n <= max; n += step) {
    const total = roundChartNum(
      startupMinutes + Math.ceil(jobs / n) * minutesPerJob,
    );
    points.push({ n, total });
  }
  return {
    min,
    max,
    step,
    defaultVal,
    controlName: ctrl.name || "workers",
    unit,
    originalJobs,
    jobs,
    originalMinutesPerJob,
    minutesPerJob,
    originalStartupMinutes,
    startupMinutes,
    timeControls,
    points,
  };
}

function ParameterChartView({
  block,
  vi,
  selectedN,
  onSelectedNChange,
  jobsOverride,
  jobsInputText,
  minutesOverride,
  minutesInputText,
  startupOverride,
  startupInputText,
  detailsOpen,
  onDetailsOpenChange,
  onJobsInputChange,
  onJobsInputBlur,
  onMinutesInputChange,
  onMinutesInputBlur,
  onStartupInputChange,
  onStartupInputBlur,
  onResetAll,
  onSelectValue,
}: {
  block: ChatMessageBlock;
  vi: boolean;
  selectedN: number;
  onSelectedNChange: (n: number) => void;
  jobsOverride: number | null;
  jobsInputText: string;
  minutesOverride: number | null;
  minutesInputText: string;
  startupOverride: number | null;
  startupInputText: string;
  detailsOpen: boolean;
  onDetailsOpenChange: (open: boolean) => void;
  onJobsInputChange: (raw: string) => void;
  onJobsInputBlur: () => void;
  onMinutesInputChange: (raw: string) => void;
  onMinutesInputBlur: () => void;
  onStartupInputChange: (raw: string) => void;
  onStartupInputBlur: () => void;
  onResetAll: () => void;
  onSelectValue?: (
    value: number | string,
    label: string,
    excerpt: string,
  ) => void;
}) {
  const uid = useId();
  const model = useMemo(
    () =>
      computeParallelEqualJobs(block, {
        jobs: jobsOverride,
        minutesPerJob: minutesOverride,
        startupMinutes: startupOverride,
      }),
    [block, jobsOverride, minutesOverride, startupOverride],
  );

  if (!model || model.points.length === 0) {
    return (
      <p className="whitespace-pre-wrap text-xs leading-relaxed text-ink-secondary">
        {block.fallback || block.text || ""}
      </p>
    );
  }

  const clampedN = Math.max(model.min, Math.min(model.max, Math.round(selectedN)));
  const activePoint =
    model.points.find((p) => p.n === clampedN) ?? model.points[0];
  const maxVal = Math.max(1, ...model.points.map((p) => p.total));
  const isJobsModified = model.jobs !== model.originalJobs;
  const isTimeModified =
    Boolean(model.timeControls) &&
    (model.minutesPerJob !== model.originalMinutesPerJob ||
      model.startupMinutes !== model.originalStartupMinutes);
  const isAnyModified = isJobsModified || isTimeModified;

  const batches = Math.ceil(model.jobs / clampedN);
  const queueAfterFirstBatch = Math.max(0, model.jobs - clampedN);
  const remainder = model.jobs % clampedN;
  const lastBatchSize = remainder === 0 ? clampedN : remainder;
  const processingMinutes = roundChartNum(batches * model.minutesPerJob);
  const oneWorkerTotal = roundChartNum(
    model.startupMinutes + model.jobs * model.minutesPerJob,
  );
  const savedVsOne = roundChartNum(
    Math.max(0, oneWorkerTotal - activePoint.total),
  );
  const savedPct =
    oneWorkerTotal > 0 ? Math.round((savedVsOne / oneWorkerTotal) * 100) : 0;

  const chartW = 420;
  const chartH = 196;
  const padLeft = 52;
  const padRight = 16;
  const padTop = 20;
  const padBottom = 34;
  const plotW = chartW - padLeft - padRight;
  const plotH = chartH - padTop - padBottom;
  const slotW = plotW / model.points.length;
  const barW = Math.max(18, Math.min(34, slotW - 10));

  const unitLabel =
    model.unit === "minutes" ? (vi ? "phút" : "minutes") : model.unit;
  const controlLabel =
    model.controlName === "workers"
      ? vi
        ? "Số luồng (workers)"
        : "Workers"
      : model.controlName;

  const encodeAnnotationValue = (workerCount: number): number | string => {
    const jobsInt = Math.max(0, Math.round(model.jobs));
    const workersInt = Math.max(0, Math.round(workerCount));
    if (isTimeModified) {
      const minutesInt = Math.max(0, Math.round(model.minutesPerJob));
      const startupInt = Math.max(0, Math.round(model.startupMinutes));
      return `jobs_${jobsInt}_workers_${workersInt}_minutes_${minutesInt}_startup_${startupInt}`;
    }
    if (isJobsModified) {
      return `jobs_${jobsInt}_workers_${workersInt}`;
    }
    return workersInt;
  };

  const annotationValue = encodeAnnotationValue(clampedN);

  const batchesText = vi
    ? batches === 1
      ? `1 lượt (${lastBatchSize} tác vụ)`
      : `${batches} lượt (lượt cuối ${lastBatchSize}/${clampedN} tác vụ)`
    : batches === 1
      ? `1 batch (${lastBatchSize} ${lastBatchSize === 1 ? "job" : "jobs"})`
      : `${batches} batches (last batch: ${lastBatchSize}/${clampedN})`;

  const timeBreakdownText = vi
    ? `Khởi động ${model.startupMinutes} + xử lý ${processingMinutes} ${unitLabel}`
    : `Startup ${model.startupMinutes} + processing ${processingMinutes} ${unitLabel}`;

  const compareOneText =
    clampedN === 1
      ? vi
        ? `Mốc so sánh 1 luồng (${oneWorkerTotal} ${unitLabel})`
        : `Baseline at 1 worker (${oneWorkerTotal} ${unitLabel})`
      : vi
        ? `Nhanh hơn ${savedVsOne} ${unitLabel} (${savedPct}%) so với 1 luồng (${oneWorkerTotal} ${unitLabel})`
        : `Saves ${savedVsOne} ${unitLabel} (${savedPct}%) vs 1 worker (${oneWorkerTotal} ${unitLabel})`;

  const triggerAsk = (pt: ChartPoint) => {
    const val = encodeAnnotationValue(pt.n);
    const label = isTimeModified
      ? `${model.jobs} ${vi ? "tác vụ" : "jobs"} · ${model.controlName}=${pt.n} · ${model.minutesPerJob}/${model.startupMinutes} ${unitLabel}`
      : isJobsModified
        ? `${model.jobs} ${vi ? "tác vụ" : "jobs"} · ${model.controlName}=${pt.n}`
        : `${model.controlName}=${pt.n}`;
    const excerpt = isAnyModified
      ? `${model.jobs} ${vi ? "tác vụ" : "jobs"}, ${controlLabel}: ${pt.n} → ${pt.total} ${unitLabel} (${model.startupMinutes} + ceil(${model.jobs}/${pt.n})×${model.minutesPerJob})`
      : `${controlLabel}: ${pt.n} → ${pt.total} ${unitLabel} (${model.startupMinutes} + ceil(${model.jobs}/${pt.n})×${model.minutesPerJob})`;
    onSelectValue?.(val, label, excerpt);
  };

  const sliderId = `${uid}-slider`;
  const jobsInputId = `${uid}-jobs`;
  const minutesInputId = `${uid}-minutes`;
  const startupInputId = `${uid}-startup`;
  const detailsPanelId = `${uid}-details`;

  const resetDisabled =
    !isAnyModified &&
    jobsInputText === String(model.originalJobs) &&
    (!model.timeControls ||
      (minutesInputText === String(model.originalMinutesPerJob) &&
        startupInputText === String(model.originalStartupMinutes)));

  return (
    <div className="space-y-3">
      {/* Interactive Slider 1..8 + Exact Live Readout */}
      <div className="space-y-2 rounded-xl border border-border bg-canvas/55 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <label htmlFor={sliderId} className="font-semibold text-ink">
            {controlLabel}:{" "}
            <span
              data-testid="chat-chart-slider-value"
              className="font-mono text-primary"
            >
              {clampedN}
            </span>
          </label>
          <span
            data-testid="chat-chart-computed-value"
            className="rounded-lg bg-primary-soft px-2 py-0.5 font-mono text-xs font-semibold text-primary"
          >
            {activePoint.total} {unitLabel}
          </span>
        </div>

        <input
          id={sliderId}
          data-testid="chat-chart-slider"
          type="range"
          min={model.min}
          max={model.max}
          step={model.step}
          value={clampedN}
          onChange={(e) => onSelectedNChange(Number(e.target.value))}
          className="w-full accent-primary"
        />

        <p
          data-testid="chat-chart-readout-summary"
          aria-live="polite"
          className="text-[11.5px] leading-relaxed text-ink-secondary"
        >
          {batchesText} · {timeBreakdownText} · {compareOneText}.
        </p>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-muted">
          <span className="font-mono">
            {model.startupMinutes} + ceil({model.jobs} / {clampedN}) ×{" "}
            {model.minutesPerJob} = {activePoint.total} {unitLabel}
          </span>
          {onSelectValue ? (
            <button
              type="button"
              data-testid="chat-chart-ask-selected-btn"
              data-annotation-value={String(annotationValue)}
              onClick={() => triggerAsk(activePoint)}
              className="inline-flex items-center gap-1 rounded-lg border border-primary/35 bg-primary-soft/60 px-2 py-0.5 text-[11px] font-semibold text-primary hover:bg-primary-soft"
            >
              <MessageSquarePlus className="h-3 w-3" aria-hidden="true" />
              <span>
                {isTimeModified
                  ? vi
                    ? `Hỏi tiếp (${model.jobs} tác vụ · n=${clampedN})`
                    : `Ask (${model.jobs} jobs · n=${clampedN})`
                  : isJobsModified
                    ? vi
                      ? `Hỏi về ${model.jobs} tác vụ · n = ${clampedN}`
                      : `Ask about ${model.jobs} jobs · n = ${clampedN}`
                    : vi
                      ? `Hỏi về n = ${clampedN}`
                      : `Ask about n = ${clampedN}`}
              </span>
            </button>
          ) : null}
        </div>

        {/* Compact collapsible details to adjust jobs and optional time_controls locally */}
        <div className="border-t border-border/70 pt-2">
          <button
            type="button"
            data-testid="chat-chart-details-toggle"
            aria-expanded={detailsOpen}
            aria-controls={detailsPanelId}
            onClick={() => onDetailsOpenChange(!detailsOpen)}
            className="inline-flex flex-wrap items-center gap-1 text-[11px] font-medium text-ink-secondary transition-colors hover:text-ink"
          >
            <ChevronDown
              className={cn(
                "h-3.5 w-3.5 shrink-0 transition-transform",
                detailsOpen && "rotate-180",
              )}
              aria-hidden="true"
            />
            <span>
              {model.timeControls
                ? vi
                  ? `Tùy chỉnh thông số (${model.jobs} tác vụ)`
                  : `Adjust parameters (${model.jobs} jobs)`
                : vi
                  ? `Tùy chỉnh số tác vụ (${model.jobs})`
                  : `Adjust jobs (${model.jobs})`}
            </span>
            {isAnyModified ? (
              <span className="rounded bg-primary-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold text-primary">
                {vi ? "Đã chỉnh" : "Edited"}
              </span>
            ) : null}
          </button>

          {detailsOpen ? (
            <div
              id={detailsPanelId}
              data-testid="chat-chart-details"
              className="mt-2 space-y-2 text-xs"
            >
              <div className="flex flex-wrap items-end gap-2">
                <div className="flex flex-col gap-0.5">
                  <label
                    htmlFor={jobsInputId}
                    className="text-[10.5px] font-medium text-ink-secondary"
                  >
                    {vi ? "Số tác vụ (1–10.000)" : "Jobs (1–10,000)"}
                  </label>
                  <input
                    id={jobsInputId}
                    data-testid="chat-chart-jobs-input"
                    type="number"
                    inputMode="numeric"
                    min={MIN_CUSTOM_JOBS}
                    max={MAX_CUSTOM_JOBS}
                    step={1}
                    value={jobsInputText}
                    onChange={(e) => onJobsInputChange(e.target.value)}
                    onBlur={onJobsInputBlur}
                    className="h-7 w-24 rounded-lg border border-border bg-surface px-2 font-mono text-xs text-ink outline-none focus:border-primary"
                  />
                </div>

                {model.timeControls ? (
                  <>
                    <div className="flex flex-col gap-0.5">
                      <label
                        htmlFor={minutesInputId}
                        className="text-[10.5px] font-medium text-ink-secondary"
                      >
                        {vi
                          ? `Phút / tác vụ (${model.timeControls.minutes_per_job.min}–${model.timeControls.minutes_per_job.max})`
                          : `Min / job (${model.timeControls.minutes_per_job.min}–${model.timeControls.minutes_per_job.max})`}
                      </label>
                      <input
                        id={minutesInputId}
                        data-testid="chat-chart-minutes-input"
                        type="number"
                        inputMode="numeric"
                        min={model.timeControls.minutes_per_job.min}
                        max={model.timeControls.minutes_per_job.max}
                        step={model.timeControls.minutes_per_job.step}
                        value={minutesInputText}
                        onChange={(e) => onMinutesInputChange(e.target.value)}
                        onBlur={onMinutesInputBlur}
                        className="h-7 w-20 rounded-lg border border-border bg-surface px-2 font-mono text-xs text-ink outline-none focus:border-primary"
                      />
                    </div>

                    <div className="flex flex-col gap-0.5">
                      <label
                        htmlFor={startupInputId}
                        className="text-[10.5px] font-medium text-ink-secondary"
                      >
                        {vi
                          ? `Khởi động (${model.timeControls.startup_minutes.min}–${model.timeControls.startup_minutes.max})`
                          : `Startup (${model.timeControls.startup_minutes.min}–${model.timeControls.startup_minutes.max})`}
                      </label>
                      <input
                        id={startupInputId}
                        data-testid="chat-chart-startup-input"
                        type="number"
                        inputMode="numeric"
                        min={model.timeControls.startup_minutes.min}
                        max={model.timeControls.startup_minutes.max}
                        step={model.timeControls.startup_minutes.step}
                        value={startupInputText}
                        onChange={(e) => onStartupInputChange(e.target.value)}
                        onBlur={onStartupInputBlur}
                        className="h-7 w-20 rounded-lg border border-border bg-surface px-2 font-mono text-xs text-ink outline-none focus:border-primary"
                      />
                    </div>
                  </>
                ) : null}

                <button
                  type="button"
                  data-testid="chat-chart-jobs-reset"
                  disabled={resetDisabled}
                  onClick={onResetAll}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-border bg-surface px-2 text-[11px] font-medium text-ink-secondary transition-colors hover:border-primary/45 hover:text-ink disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  <span>{vi ? "Đặt lại" : "Reset"}</span>
                </button>
              </div>

              <p
                data-testid="chat-chart-queue-info"
                data-queue-after-first={queueAfterFirstBatch}
                data-rounds={batches}
                className="text-[11px] leading-snug text-ink-muted"
              >
                {vi
                  ? `Hàng đợi sau lượt đầu: ${queueAfterFirstBatch} tác vụ · Số lượt chạy: ${batches}`
                  : `Queue after 1st batch: ${queueAfterFirstBatch} jobs · Rounds: ${batches}`}
              </p>
            </div>
          ) : null}
        </div>
      </div>

      {/* Responsive SVG Bar Chart for n = min..max */}
      <div className="overflow-x-auto">
        <svg
          viewBox={`0 0 ${chartW} ${chartH}`}
          role="img"
          aria-label={
            block.title ||
            (vi
              ? `Biểu đồ thời gian theo ${controlLabel}`
              : `Time chart by ${controlLabel}`)
          }
          className="h-auto w-full min-w-[300px]"
        >
          {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
            const y = padTop + plotH * (1 - ratio);
            const tickVal = Math.round(maxVal * ratio);
            return (
              <g key={ratio}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={chartW - padRight}
                  y2={y}
                  stroke="var(--color-border)"
                  strokeWidth="1"
                  strokeDasharray={ratio === 0 ? undefined : "3 3"}
                />
                <text
                  x={padLeft - 6}
                  y={y + 3}
                  textAnchor="end"
                  fill="var(--color-ink-muted)"
                  fontSize="10"
                  fontFamily="var(--font-mono)"
                >
                  {tickVal}
                </text>
              </g>
            );
          })}

          {model.points.map((pt, idx) => {
            const isSelected = pt.n === clampedN;
            const h = Math.max(4, (pt.total / maxVal) * plotH);
            const x = padLeft + idx * slotW + (slotW - barW) / 2;
            const y = padTop + plotH - h;
            const ptAnnotationValue = encodeAnnotationValue(pt.n);
            return (
              <g
                key={pt.n}
                role="button"
                tabIndex={0}
                data-testid="chat-chart-bar"
                data-chart-value={pt.n}
                data-annotation-value={String(ptAnnotationValue)}
                aria-pressed={isSelected}
                aria-label={
                  vi
                    ? `Chọn ${model.controlName}=${pt.n}: ${pt.total} ${unitLabel}`
                    : `Select ${model.controlName}=${pt.n}: ${pt.total} ${unitLabel}`
                }
                className="cursor-pointer transition-opacity hover:opacity-90"
                onClick={() => {
                  onSelectedNChange(pt.n);
                  triggerAsk(pt);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectedNChange(pt.n);
                    triggerAsk(pt);
                  }
                }}
              >
                <rect
                  x={x}
                  y={y}
                  width={barW}
                  height={h}
                  rx="5"
                  fill={isSelected ? "var(--color-primary)" : "#94A3B8"}
                />
                <text
                  x={x + barW / 2}
                  y={Math.max(12, y - 5)}
                  textAnchor="middle"
                  fill={
                    isSelected
                      ? "var(--color-primary)"
                      : "var(--color-ink-secondary)"
                  }
                  fontSize="10"
                  fontWeight={isSelected ? "700" : "500"}
                  fontFamily="var(--font-mono)"
                >
                  {pt.total}
                </text>
                <text
                  x={x + barW / 2}
                  y={chartH - 10}
                  textAnchor="middle"
                  fill={
                    isSelected
                      ? "var(--color-ink)"
                      : "var(--color-ink-muted)"
                  }
                  fontSize="10.5"
                  fontWeight={isSelected ? "700" : "400"}
                  fontFamily="var(--font-mono)"
                >
                  n={pt.n}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

const MIN_PROCESS_NODES = 2;
const MAX_PROCESS_NODES = 12;
const MIN_PROCESS_EDGES = 1;
const MAX_PROCESS_EDGES = 18;

interface BranchedProcessGraph {
  items: ChatVisualItem[];
  transitions: ChatProcessTransition[];
  itemById: Map<string, ChatVisualItem>;
  indexById: Map<string, number>;
  outgoingById: Map<string, ChatProcessTransition[]>;
  incomingById: Map<string, ChatProcessTransition[]>;
  hasDecision: boolean;
  hasBackEdge: boolean;
  layers: ChatVisualItem[][];
}

function parseBranchedProcessGraph(
  block: ChatMessageBlock,
): BranchedProcessGraph | null {
  if (block.kind !== "process" || block.schema_version !== 1) return null;
  const items = block.items;
  if (
    !Array.isArray(items) ||
    items.length < MIN_PROCESS_NODES ||
    items.length > MAX_PROCESS_NODES
  ) {
    return null;
  }
  const rawTransitions = block.transitions;
  if (
    !Array.isArray(rawTransitions) ||
    rawTransitions.length < MIN_PROCESS_EDGES ||
    rawTransitions.length > MAX_PROCESS_EDGES
  ) {
    return null;
  }

  const itemById = new Map<string, ChatVisualItem>();
  const indexById = new Map<string, number>();
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (
      !item ||
      typeof item.id !== "string" ||
      !item.id.trim() ||
      typeof item.label !== "string" ||
      !item.label.trim()
    ) {
      return null;
    }
    if (itemById.has(item.id)) return null;
    itemById.set(item.id, item);
    indexById.set(item.id, i);
  }

  const transitions: ChatProcessTransition[] = [];
  const outgoingById = new Map<string, ChatProcessTransition[]>();
  const incomingById = new Map<string, ChatProcessTransition[]>();
  const seenPairs = new Set<string>();
  const seenSourceLabels = new Set<string>();
  for (const item of items) {
    outgoingById.set(item.id, []);
    incomingById.set(item.id, []);
  }

  let hasBackEdge = false;
  for (const raw of rawTransitions) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const fromId = typeof raw.from_id === "string" ? raw.from_id : "";
    const toId = typeof raw.to_id === "string" ? raw.to_id : "";
    const label = typeof raw.label === "string" ? raw.label.trim() : "";
    if (!fromId || !toId || !label || fromId === toId) return null;
    const fromIdx = indexById.get(fromId);
    const toIdx = indexById.get(toId);
    if (fromIdx === undefined || toIdx === undefined) return null;

    const pairKey = `${fromId}\0${toId}`;
    const sourceLabelKey = `${fromId}\0${label.toLowerCase()}`;
    if (seenPairs.has(pairKey) || seenSourceLabels.has(sourceLabelKey)) {
      return null;
    }
    seenPairs.add(pairKey);
    seenSourceLabels.add(sourceLabelKey);

    if (toIdx < fromIdx) hasBackEdge = true;
    const edge: ChatProcessTransition = {
      from_id: fromId,
      to_id: toId,
      label,
    };
    transitions.push(edge);
    outgoingById.get(fromId)!.push(edge);
    incomingById.get(toId)!.push(edge);
  }

  let hasDecision = false;
  for (const edges of outgoingById.values()) {
    if (edges.length >= 2) {
      hasDecision = true;
      break;
    }
  }
  if (!hasDecision && !hasBackEdge) return null;

  // Bounded iterative BFS from items[0] verifies full reachability and gives
  // minimum distance layers for cyclic graphs without recursion or infinite loops.
  const distById = new Map<string, number>();
  const startId = items[0].id;
  distById.set(startId, 0);
  const queue: string[] = [startId];
  for (let head = 0; head < queue.length; head += 1) {
    const curId = queue[head];
    const curDist = distById.get(curId) ?? 0;
    for (const edge of outgoingById.get(curId) ?? []) {
      if (!distById.has(edge.to_id)) {
        distById.set(edge.to_id, curDist + 1);
        queue.push(edge.to_id);
      }
    }
  }
  if (distById.size !== items.length) return null;

  let depthById: Map<string, number>;
  let maxDepth = 0;
  if (hasBackEdge) {
    depthById = distById;
    for (const d of depthById.values()) {
      if (d > maxDepth) maxDepth = d;
    }
  } else {
    // Forward-only DAG: preserve longest-path topological layer layout.
    depthById = new Map<string, number>();
    for (const item of items) {
      depthById.set(item.id, 0);
    }
    for (const item of items) {
      const curDepth = depthById.get(item.id) ?? 0;
      for (const edge of outgoingById.get(item.id) ?? []) {
        const nextDepth = Math.max(depthById.get(edge.to_id) ?? 0, curDepth + 1);
        depthById.set(edge.to_id, nextDepth);
        if (nextDepth > maxDepth) maxDepth = nextDepth;
      }
    }
  }

  const layers: ChatVisualItem[][] = [];
  for (let d = 0; d <= maxDepth; d += 1) {
    const layer = items.filter((item) => (depthById.get(item.id) ?? 0) === d);
    if (layer.length > 0) layers.push(layer);
  }

  return {
    items,
    transitions,
    itemById,
    indexById,
    outgoingById,
    incomingById,
    hasDecision,
    hasBackEdge,
    layers,
  };
}

function BranchedProcessFlowView({
  graph,
  vi,
  activeStepId,
  activeTransitionKey,
  stepNotes,
  openNoteSteps,
  onActivateStep,
  onToggleStepNote,
  onStepNoteChange,
  onSelectItem,
}: {
  graph: BranchedProcessGraph;
  vi: boolean;
  activeStepId: string | null;
  activeTransitionKey: string | null;
  stepNotes: Record<string, string>;
  openNoteSteps: Record<string, boolean>;
  onActivateStep: (stepId: string, transitionKey: string) => void;
  onToggleStepNote: (stepId: string) => void;
  onStepNoteChange: (stepId: string, value: string) => void;
  onSelectItem?: (itemId: string, label: string, excerpt: string) => void;
}) {
  const uid = useId();
  const stepCardRefs = useRef<Map<string, HTMLDivElement | null>>(new Map());
  const [announcement, setAnnouncement] = useState("");

  const isEdgeBack = (edge: ChatProcessTransition) =>
    (graph.indexById.get(edge.to_id) ?? 0) <
    (graph.indexById.get(edge.from_id) ?? 0);

  const handleNavigateBranch = (edge: ChatProcessTransition) => {
    const target = graph.itemById.get(edge.to_id);
    if (!target) return;
    const edgeKey = `${edge.from_id}->${edge.to_id}:${edge.label}`;
    const back = isEdgeBack(edge);
    onActivateStep(edge.to_id, edgeKey);
    setAnnouncement(
      back
        ? vi
          ? `Đã quay lại bước ${target.label} qua nhánh ${edge.label}.`
          : `Returned to step ${target.label} via branch ${edge.label}.`
        : vi
          ? `Đã chuyển đến bước ${target.label} qua nhánh ${edge.label}.`
          : `Navigated to step ${target.label} via branch ${edge.label}.`,
    );
    const targetEl = stepCardRefs.current.get(edge.to_id);
    if (targetEl) {
      const reducedMotion =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      targetEl.scrollIntoView({
        behavior: reducedMotion ? "auto" : "smooth",
        block: "nearest",
      });
      targetEl.focus({ preventScroll: true });
    }
  };

  return (
    <div
      data-testid="chat-process-branched"
      data-has-back-edge={graph.hasBackEdge ? "true" : "false"}
      className="space-y-3"
    >
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>

      {graph.layers.map((layer, layerIdx) => (
        <div
          key={`layer-${layerIdx}`}
          className={cn(
            "grid gap-2.5",
            layer.length === 1
              ? "grid-cols-1"
              : layer.length === 2
                ? "grid-cols-1 sm:grid-cols-2"
                : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3",
          )}
        >
          {layer.map((item) => {
            const outgoing = graph.outgoingById.get(item.id) ?? [];
            const incoming = graph.incomingById.get(item.id) ?? [];
            const forwardIncoming = incoming.filter((e) => !isEdgeBack(e));
            const isDecision = outgoing.length >= 2;
            const isStart =
              item.id === graph.items[0].id || incoming.length === 0;
            const isEnd = outgoing.length === 0;
            const isActive = activeStepId === item.id;
            const noteVal = stepNotes[item.id] ?? "";
            const hasNote = noteVal.trim().length > 0;
            const isNoteOpen = Boolean(openNoteSteps[item.id]);
            const notePanelId = `${uid}-note-${item.id}`;

            const roleLabel = isDecision
              ? vi
                ? "Quyết định"
                : "Decision"
              : isStart
                ? vi
                  ? "Bắt đầu"
                  : "Start"
                : isEnd
                  ? vi
                    ? "Kết thúc"
                    : "End"
                  : vi
                    ? "Bước"
                    : "Step";

            return (
              <div
                key={item.id}
                ref={(el) => {
                  stepCardRefs.current.set(item.id, el);
                }}
                tabIndex={-1}
                data-testid="chat-process-step"
                data-step-id={item.id}
                data-step-role={
                  isDecision
                    ? "decision"
                    : isEnd
                      ? "end"
                      : isStart
                        ? "start"
                        : "step"
                }
                data-active-step={isActive ? "true" : "false"}
                aria-current={isActive ? "step" : undefined}
                className={cn(
                  "flex min-w-0 flex-col rounded-xl border p-3 transition-colors focus-visible:outline-2 focus-visible:outline-primary",
                  isActive
                    ? "border-primary bg-primary-soft/25 ring-2 ring-primary/25"
                    : isDecision
                      ? "border-primary/40 bg-canvas/75"
                      : "border-border bg-canvas/60",
                )}
              >
                {/* Primary step button preserving exact item.id annotation interaction (no note in quotes) */}
                <button
                  type="button"
                  data-testid="chat-visual-element-btn"
                  data-visual-item-id={item.id}
                  onClick={() =>
                    onSelectItem?.(
                      item.id,
                      item.label,
                      `${item.label}: ${item.text}`,
                    )
                  }
                  className="group -m-1 flex flex-col rounded-lg p-1 text-left transition-colors hover:bg-primary-soft/30 focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold",
                          isDecision
                            ? "bg-primary text-on-primary"
                            : "bg-primary-soft text-primary",
                        )}
                      >
                        {isDecision ? (
                          <GitBranch className="h-3 w-3 shrink-0" aria-hidden="true" />
                        ) : null}
                        <span>{roleLabel}</span>
                      </span>
                      {forwardIncoming.length === 1 ? (
                        <span
                          title={forwardIncoming[0].label}
                          className="max-w-[160px] truncate rounded-md border border-border bg-surface px-1.5 py-0.5 text-[10px] font-medium text-ink-muted"
                        >
                          ← {forwardIncoming[0].label}
                        </span>
                      ) : null}
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-1 text-[10.5px] font-medium text-ink-muted opacity-75 transition-opacity group-hover:text-primary group-hover:opacity-100">
                      <MessageSquarePlus className="h-3 w-3" aria-hidden="true" />
                      <span>{vi ? "Hỏi tiếp" : "Ask"}</span>
                    </span>
                  </div>
                  <p className="mt-2 break-words text-xs font-semibold text-ink">
                    {item.label}
                  </p>
                  <p className="mt-1 break-words text-xs leading-relaxed text-ink-secondary">
                    {item.text}
                  </p>
                </button>

                {/* Named outgoing alternative paths / destination controls */}
                {outgoing.length > 0 ? (
                  <div
                    role="group"
                    aria-label={
                      isDecision
                        ? vi
                          ? `Các nhánh từ ${item.label}`
                          : `Branches from ${item.label}`
                        : outgoing.length === 1 && isEdgeBack(outgoing[0])
                          ? vi
                            ? `Quay lại bước trước từ ${item.label}`
                            : `Return to earlier step from ${item.label}`
                          : vi
                            ? `Bước tiếp theo từ ${item.label}`
                            : `Next step from ${item.label}`
                    }
                    className="mt-2.5 space-y-1.5 border-t border-border/70 pt-2.5"
                  >
                    <p className="text-[10.5px] font-semibold text-ink-muted">
                      {isDecision
                        ? vi
                          ? "Các nhánh lựa chọn"
                          : "Alternative paths"
                        : outgoing.length === 1 && isEdgeBack(outgoing[0])
                          ? vi
                            ? "Lặp lại / quay lại"
                            : "Retry / return"
                          : vi
                            ? "Chuyển tiếp"
                            : "Next path"}
                    </p>
                    <div
                      className={cn(
                        "grid gap-1.5",
                        isDecision ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1",
                      )}
                    >
                      {outgoing.map((edge) => {
                        const target = graph.itemById.get(edge.to_id);
                        if (!target) return null;
                        const edgeKey = `${edge.from_id}->${edge.to_id}:${edge.label}`;
                        const isChosen = activeTransitionKey === edgeKey;
                        const back = isEdgeBack(edge);
                        return (
                          <button
                            key={edgeKey}
                            type="button"
                            data-testid="chat-process-branch-btn"
                            data-from-id={edge.from_id}
                            data-to-id={edge.to_id}
                            data-branch-label={edge.label}
                            data-decision={isDecision ? "true" : "false"}
                            data-back-edge={back ? "true" : "false"}
                            aria-pressed={isChosen}
                            aria-label={
                              back
                                ? vi
                                  ? `Quay lại bước ${target.label} qua nhánh ${edge.label}`
                                  : `Return to step ${target.label} via branch ${edge.label}`
                                : vi
                                  ? `Đi theo nhánh ${edge.label} tới ${target.label}`
                                  : `Follow branch ${edge.label} to ${target.label}`
                            }
                            onClick={() => handleNavigateBranch(edge)}
                            className={cn(
                              "flex min-w-0 items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[11.5px] transition-colors focus-visible:outline-2 focus-visible:outline-primary",
                              isChosen
                                ? "border-primary bg-primary-soft font-semibold text-primary"
                                : back
                                  ? "border-warning/50 bg-warning-bg/45 text-ink hover:border-warning hover:bg-warning-bg/75"
                                  : "border-border bg-surface text-ink hover:border-primary/60 hover:bg-primary-soft/35",
                            )}
                          >
                            <span className="min-w-0 break-words leading-snug">
                              <span
                                className={cn(
                                  "font-semibold",
                                  back ? "text-warning" : "text-primary",
                                )}
                              >
                                {edge.label}
                              </span>
                              <span className="mx-1 text-ink-muted" aria-hidden="true">
                                {back ? "↺" : "→"}
                              </span>
                              <span className="text-ink">{target.label}</span>
                              {back ? (
                                <span className="ml-1.5 inline-block rounded bg-warning-bg px-1 py-0.5 text-[9.5px] font-semibold text-warning">
                                  {vi ? "Quay lại" : "Back"}
                                </span>
                              ) : null}
                            </span>
                            {back ? (
                              <RotateCcw
                                className="h-3.5 w-3.5 shrink-0 text-warning"
                                aria-hidden="true"
                              />
                            ) : (
                              <ArrowRight
                                className="h-3.5 w-3.5 shrink-0 text-primary"
                                aria-hidden="true"
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {/* Optional local ephemeral per-step note editor (branched view only) */}
                <div className="mt-2 border-t border-border/60 pt-2">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <button
                      type="button"
                      data-testid="chat-process-note-toggle"
                      data-step-id={item.id}
                      aria-expanded={isNoteOpen}
                      aria-controls={notePanelId}
                      onClick={() => onToggleStepNote(item.id)}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary",
                        hasNote
                          ? "bg-primary-soft/70 text-primary hover:bg-primary-soft"
                          : "text-ink-muted hover:bg-surface hover:text-ink",
                      )}
                    >
                      <Pencil className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>
                        {hasNote
                          ? vi
                            ? "Ghi chú (đã nhập)"
                            : "Note (edited)"
                          : vi
                            ? "Ghi chú bước"
                            : "Step note"}
                      </span>
                    </button>
                    {!isNoteOpen && hasNote ? (
                      <span
                        data-testid="chat-process-note-preview"
                        data-step-id={item.id}
                        className="min-w-0 max-w-[180px] truncate text-[11px] text-ink-muted"
                      >
                        {noteVal.trim()}
                      </span>
                    ) : null}
                  </div>

                  {isNoteOpen ? (
                    <div id={notePanelId} className="mt-1.5 space-y-1">
                      <textarea
                        data-testid="chat-process-note-input"
                        data-step-id={item.id}
                        rows={2}
                        maxLength={300}
                        value={noteVal}
                        onChange={(e) =>
                          onStepNoteChange(item.id, e.target.value)
                        }
                        aria-label={
                          vi
                            ? `Ghi chú tạm cho bước ${item.label}`
                            : `Temporary note for step ${item.label}`
                        }
                        placeholder={
                          vi
                            ? "Ghi chú tạm tại đây (không lưu, không gửi kèm trích dẫn)…"
                            : "Temporary local note (not saved, not sent in quotes)…"
                        }
                        className="w-full min-w-0 resize-none rounded-lg border border-border bg-surface px-2 py-1.5 text-[11.5px] leading-snug text-ink placeholder:text-ink-muted focus:border-primary focus:outline-none"
                      />
                      <div className="flex items-center justify-between gap-2 text-[10px] text-ink-muted">
                        <span>
                          {vi
                            ? "Chỉ lưu tạm · không đưa vào trích dẫn"
                            : "Local only · excluded from quotes"}
                        </span>
                        {noteVal.length > 0 ? (
                          <button
                            type="button"
                            data-testid="chat-process-note-clear"
                            data-step-id={item.id}
                            onClick={() => onStepNoteChange(item.id, "")}
                            className="inline-flex items-center gap-0.5 font-medium text-ink-secondary hover:text-danger"
                          >
                            <X className="h-3 w-3" aria-hidden="true" />
                            <span>{vi ? "Xóa" : "Clear"}</span>
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function ProcessFlowView({
  items,
  vi,
  onSelectItem,
}: {
  items: ChatVisualItem[];
  vi: boolean;
  onSelectItem?: (itemId: string, label: string, excerpt: string) => void;
}) {
  return (
    <ol className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((item, idx) => (
        <li key={item.id || idx} className="relative">
          <button
            type="button"
            data-testid="chat-visual-element-btn"
            data-visual-item-id={item.id}
            onClick={() =>
              onSelectItem?.(item.id, item.label, `${item.label}: ${item.text}`)
            }
            className="group flex h-full w-full flex-col rounded-xl border border-border bg-canvas/60 p-3 text-left transition-colors hover:border-primary/50 hover:bg-primary-soft/30 focus-visible:outline-2 focus-visible:outline-primary"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary-soft px-1.5 font-mono text-[10.5px] font-bold text-primary">
                {idx + 1}
              </span>
              <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-ink-muted opacity-0 transition-opacity group-hover:opacity-100">
                <MessageSquarePlus className="h-3 w-3" aria-hidden="true" />
                <span>{vi ? "Hỏi tiếp" : "Ask"}</span>
              </span>
            </div>
            <p className="mt-2 text-xs font-semibold text-ink">{item.label}</p>
            <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
              {item.text}
            </p>
          </button>
        </li>
      ))}
    </ol>
  );
}

function PyramidView({
  items,
  vi,
  onSelectItem,
}: {
  items: ChatVisualItem[];
  vi: boolean;
  onSelectItem?: (itemId: string, label: string, excerpt: string) => void;
}) {
  const count = Math.max(1, items.length);
  return (
    <div className="flex flex-col items-center gap-2 py-1">
      {items.map((item, idx) => {
        const widthPct = Math.round(48 + ((idx + 1) / count) * 52);
        return (
          <button
            key={item.id || idx}
            type="button"
            data-testid="chat-visual-element-btn"
            data-visual-item-id={item.id}
            style={{ width: `${Math.min(100, Math.max(48, widthPct))}%` }}
            onClick={() =>
              onSelectItem?.(item.id, item.label, `${item.label}: ${item.text}`)
            }
            className="group rounded-xl border border-primary/30 bg-primary-soft/45 px-4 py-2.5 text-center transition-colors hover:border-primary hover:bg-primary-soft focus-visible:outline-2 focus-visible:outline-primary"
          >
            <div className="flex items-center justify-center gap-2">
              <span className="font-mono text-[10.5px] font-bold text-primary">
                {idx + 1}
              </span>
              <span className="text-xs font-semibold text-ink">
                {item.label}
              </span>
              <span className="sr-only">
                {vi
                  ? "— Bấm để hỏi tiếp về tầng này"
                  : "— Click to ask about this tier"}
              </span>
            </div>
            {item.text ? (
              <p className="mt-0.5 text-[11.5px] leading-snug text-ink-secondary">
                {item.text}
              </p>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

function VisualFallbackTable({
  block,
  vi,
  chartOverrides,
}: {
  block: ChatMessageBlock;
  vi: boolean;
  chartOverrides?: ChartOverrides;
}) {
  const chartModel = computeParallelEqualJobs(block, chartOverrides);
  if (chartModel && chartModel.points.length > 0) {
    const unitLabel =
      chartModel.unit === "minutes"
        ? vi
          ? "phút"
          : "minutes"
        : chartModel.unit;
    const isModified =
      chartModel.jobs !== chartModel.originalJobs ||
      chartModel.minutesPerJob !== chartModel.originalMinutesPerJob ||
      chartModel.startupMinutes !== chartModel.originalStartupMinutes;
    return (
      <div className="space-y-1.5">
        {isModified ? (
          <p className="text-[11px] font-medium text-primary">
            {vi
              ? `Đang tính với ${chartModel.jobs} tác vụ · ${chartModel.minutesPerJob} ${unitLabel}/tác vụ · khởi động ${chartModel.startupMinutes} ${unitLabel}`
              : `Calculated for ${chartModel.jobs} jobs · ${chartModel.minutesPerJob} ${unitLabel}/job · ${chartModel.startupMinutes} ${unitLabel} startup`}
          </p>
        ) : null}
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-border bg-surface-muted text-ink-secondary">
                <th className="px-3 py-2 font-semibold">
                  {chartModel.controlName}
                </th>
                <th className="px-3 py-2 font-semibold">
                  {vi ? `Tổng thời gian (${unitLabel})` : `Total (${unitLabel})`}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {chartModel.points.map((pt) => (
                <tr key={pt.n}>
                  <td className="px-3 py-2 font-mono font-medium text-ink">
                    {pt.n}
                  </td>
                  <td className="px-3 py-2 font-mono text-ink-secondary">
                    {pt.total} {unitLabel}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (block.items && block.items.length > 0) {
    const branchedGraph = parseBranchedProcessGraph(block);
    return (
      <div className="overflow-x-auto rounded-lg border border-border bg-surface">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-border bg-surface-muted text-ink-secondary">
              <th className="px-3 py-2 font-semibold">#</th>
              <th className="px-3 py-2 font-semibold">
                {vi ? "Mục" : "Item"}
              </th>
              <th className="px-3 py-2 font-semibold">
                {vi ? "Chi tiết" : "Details"}
              </th>
              {branchedGraph ? (
                <th className="px-3 py-2 font-semibold">
                  {vi ? "Nhánh tiếp theo" : "Next paths"}
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {block.items.map((it, idx) => {
              const outgoing = branchedGraph
                ? (branchedGraph.outgoingById.get(it.id) ?? [])
                : [];
              return (
                <tr key={it.id || idx}>
                  <td className="px-3 py-2 font-mono text-ink-muted">
                    {idx + 1}
                  </td>
                  <td className="px-3 py-2 font-medium text-ink">{it.label}</td>
                  <td className="px-3 py-2 text-ink-secondary">
                    {it.text || "—"}
                  </td>
                  {branchedGraph ? (
                    <td className="px-3 py-2 text-ink-secondary">
                      {outgoing.length > 0
                        ? outgoing
                            .map((edge) => {
                              const dest = branchedGraph.itemById.get(
                                edge.to_id,
                              );
                              const isBack =
                                (branchedGraph.indexById.get(edge.to_id) ?? 0) <
                                (branchedGraph.indexById.get(edge.from_id) ?? 0);
                              const destLabel = dest?.label ?? edge.to_id;
                              return isBack
                                ? `${edge.label} ↺ ${destLabel} (${vi ? "quay lại" : "back"})`
                                : `${edge.label} → ${destLabel}`;
                            })
                            .join("; ")
                        : "—"}
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <p className="whitespace-pre-wrap text-xs leading-relaxed text-ink-secondary">
      {block.fallback || block.text || ""}
    </p>
  );
}

export function formatCompactCitationDisplay(
  citation: ChatCitation,
  vi: boolean,
): {
  pageTag: string | null;
  titleText: string;
  hoverTitle: string;
} {
  const hasPage =
    typeof citation.page_number === "number" &&
    Number.isFinite(citation.page_number) &&
    citation.page_number > 0;
  const pageTag = hasPage
    ? vi
      ? `Tr.${citation.page_number}`
      : `p.${citation.page_number}`
    : null;
  const rawLabel = (citation.label ?? "").trim();
  const fallbackFull = hasPage
    ? vi
      ? `Trang ${citation.page_number}`
      : `Page ${citation.page_number}`
    : "";

  const pageMentionedRe = hasPage
    ? new RegExp(
        `\\b(?:tr\\.?|trang|p\\.?|page)\\s*${citation.page_number}\\b`,
        "i",
      )
    : null;
  const hoverTitle = rawLabel
    ? hasPage && pageMentionedRe && !pageMentionedRe.test(rawLabel)
      ? `${rawLabel} · ${pageTag}`
      : rawLabel
    : fallbackFull;

  let titleText = rawLabel;
  if (hasPage && titleText) {
    const standalonePageRe = new RegExp(
      `^(?:tr\\.?|trang|p\\.?|page)\\s*${citation.page_number}$`,
      "i",
    );
    if (standalonePageRe.test(titleText)) {
      titleText = "";
    } else {
      const trailingPageRe = new RegExp(
        `(?:\\s*[·•,|—–-]\\s*|\\s*\\(\\s*)(?:tr\\.?|trang|p\\.?|page)\\s*${citation.page_number}\\s*\\)?$`,
        "i",
      );
      titleText = titleText.replace(trailingPageRe, "").trim();
    }
  }

  return { pageTag, titleText, hoverTitle };
}

function VisualBlockCard({
  block,
  messageRevision,
  vi,
  citationChips,
  onAskAboutVisual,
}: {
  block: ChatMessageBlock;
  messageRevision: number;
  vi: boolean;
  citationChips: ReactNode;
  onAskAboutVisual?: (
    blockId: string,
    messageRevision: number,
    annotationValue: number | string,
    displayLabel: string,
    displayExcerpt: string,
  ) => void;
}) {
  const baseChartModel = useMemo(
    () =>
      block.kind === "parameter_chart" ? computeParallelEqualJobs(block) : null,
    [block],
  );
  const branchedProcessGraph = useMemo(
    () => parseBranchedProcessGraph(block),
    [block],
  );
  const [showTableFallback, setShowTableFallback] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [selectedN, setSelectedN] = useState<number>(
    baseChartModel?.defaultVal ?? 2,
  );
  const [jobsOverride, setJobsOverride] = useState<number | null>(null);
  const [jobsInputText, setJobsInputText] = useState<string>(() =>
    baseChartModel ? String(baseChartModel.originalJobs) : "",
  );
  const [minutesOverride, setMinutesOverride] = useState<number | null>(null);
  const [minutesInputText, setMinutesInputText] = useState<string>(() =>
    baseChartModel ? String(baseChartModel.originalMinutesPerJob) : "",
  );
  const [startupOverride, setStartupOverride] = useState<number | null>(null);
  const [startupInputText, setStartupInputText] = useState<string>(() =>
    baseChartModel ? String(baseChartModel.originalStartupMinutes) : "",
  );
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [activeProcessStepId, setActiveProcessStepId] = useState<string | null>(
    null,
  );
  const [activeTransitionKey, setActiveTransitionKey] = useState<string | null>(
    null,
  );
  const [processStepNotes, setProcessStepNotes] = useState<
    Record<string, string>
  >({});
  const [openNoteSteps, setOpenNoteSteps] = useState<Record<string, boolean>>(
    {},
  );

  const handleJobsInputChange = (raw: string) => {
    setJobsInputText(raw);
    const trimmed = raw.trim();
    if (!trimmed) return;
    if (!/^-?\d+$/.test(trimmed)) return;
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(parsed)) return;
    const clamped = clampJobsCount(parsed);
    setJobsOverride(
      baseChartModel && clamped === baseChartModel.originalJobs
        ? null
        : clamped,
    );
  };

  const handleJobsInputBlur = () => {
    const current = jobsOverride ?? baseChartModel?.originalJobs ?? 1;
    setJobsInputText(String(current));
  };

  const handleMinutesInputChange = (raw: string) => {
    setMinutesInputText(raw);
    const tc = baseChartModel?.timeControls;
    if (!tc) return;
    const trimmed = raw.trim();
    if (!trimmed || !/^-?\d+$/.test(trimmed)) return;
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(parsed)) return;
    const clamped = clampInt(
      parsed,
      tc.minutes_per_job.min,
      tc.minutes_per_job.max,
    );
    setMinutesOverride(
      clamped === baseChartModel.originalMinutesPerJob ? null : clamped,
    );
  };

  const handleMinutesInputBlur = () => {
    const current =
      minutesOverride ?? baseChartModel?.originalMinutesPerJob ?? 1;
    setMinutesInputText(String(current));
  };

  const handleStartupInputChange = (raw: string) => {
    setStartupInputText(raw);
    const tc = baseChartModel?.timeControls;
    if (!tc) return;
    const trimmed = raw.trim();
    if (!trimmed || !/^-?\d+$/.test(trimmed)) return;
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(parsed)) return;
    const clamped = clampInt(
      parsed,
      tc.startup_minutes.min,
      tc.startup_minutes.max,
    );
    setStartupOverride(
      clamped === baseChartModel.originalStartupMinutes ? null : clamped,
    );
  };

  const handleStartupInputBlur = () => {
    const current =
      startupOverride ?? baseChartModel?.originalStartupMinutes ?? 0;
    setStartupInputText(String(current));
  };

  const handleResetChartParams = () => {
    setJobsOverride(null);
    setMinutesOverride(null);
    setStartupOverride(null);
    if (baseChartModel) {
      setJobsInputText(String(baseChartModel.originalJobs));
      setMinutesInputText(String(baseChartModel.originalMinutesPerJob));
      setStartupInputText(String(baseChartModel.originalStartupMinutes));
    }
  };

  const chartOverrides: ChartOverrides = {
    jobs: jobsOverride,
    minutesPerJob: minutesOverride,
    startupMinutes: startupOverride,
  };

  const KindIcon =
    block.kind === "parameter_chart"
      ? BarChart3
      : block.kind === "process"
        ? GitCommitHorizontal
        : Triangle;

  const defaultTitle =
    block.kind === "parameter_chart"
      ? vi
        ? "Biểu đồ tham số"
        : "Parameter chart"
      : block.kind === "process"
        ? vi
          ? "Quy trình"
          : "Process flow"
        : vi
          ? "Mô hình phân tầng"
          : "Pyramid model";

  const renderVisualBody = () => {
    if (showTableFallback) {
      return (
        <VisualFallbackTable
          block={block}
          vi={vi}
          chartOverrides={chartOverrides}
        />
      );
    }
    if (block.kind === "parameter_chart") {
      return (
        <ParameterChartView
          block={block}
          vi={vi}
          selectedN={selectedN}
          onSelectedNChange={setSelectedN}
          jobsOverride={jobsOverride}
          jobsInputText={jobsInputText}
          minutesOverride={minutesOverride}
          minutesInputText={minutesInputText}
          startupOverride={startupOverride}
          startupInputText={startupInputText}
          detailsOpen={detailsOpen}
          onDetailsOpenChange={setDetailsOpen}
          onJobsInputChange={handleJobsInputChange}
          onJobsInputBlur={handleJobsInputBlur}
          onMinutesInputChange={handleMinutesInputChange}
          onMinutesInputBlur={handleMinutesInputBlur}
          onStartupInputChange={handleStartupInputChange}
          onStartupInputBlur={handleStartupInputBlur}
          onResetAll={handleResetChartParams}
          onSelectValue={(val, label, excerpt) =>
            onAskAboutVisual?.(
              block.block_id,
              messageRevision,
              val,
              label,
              excerpt,
            )
          }
        />
      );
    }
    if (block.kind === "process" && block.items?.length) {
      if (branchedProcessGraph) {
        return (
          <BranchedProcessFlowView
            graph={branchedProcessGraph}
            vi={vi}
            activeStepId={activeProcessStepId}
            activeTransitionKey={activeTransitionKey}
            stepNotes={processStepNotes}
            openNoteSteps={openNoteSteps}
            onActivateStep={(stepId, transitionKey) => {
              setActiveProcessStepId(stepId);
              setActiveTransitionKey(transitionKey);
            }}
            onToggleStepNote={(stepId) => {
              setOpenNoteSteps((prev) => ({
                ...prev,
                [stepId]: !prev[stepId],
              }));
            }}
            onStepNoteChange={(stepId, value) => {
              setProcessStepNotes((prev) => {
                if (!value) {
                  const next = { ...prev };
                  delete next[stepId];
                  return next;
                }
                return { ...prev, [stepId]: value };
              });
            }}
            onSelectItem={(itemId, label, excerpt) =>
              onAskAboutVisual?.(
                block.block_id,
                messageRevision,
                itemId,
                label,
                excerpt,
              )
            }
          />
        );
      }
      return (
        <ProcessFlowView
          items={block.items}
          vi={vi}
          onSelectItem={(itemId, label, excerpt) =>
            onAskAboutVisual?.(
              block.block_id,
              messageRevision,
              itemId,
              label,
              excerpt,
            )
          }
        />
      );
    }
    if (block.kind === "pyramid" && block.items?.length) {
      return (
        <PyramidView
          items={block.items}
          vi={vi}
          onSelectItem={(itemId, label, excerpt) =>
            onAskAboutVisual?.(
              block.block_id,
              messageRevision,
              itemId,
              label,
              excerpt,
            )
          }
        />
      );
    }
    return (
      <VisualFallbackTable
        block={block}
        vi={vi}
        chartOverrides={chartOverrides}
      />
    );
  };

  return (
    <section
      data-testid={`chat-visual-${block.kind}`}
      data-block-id={block.block_id}
      className="my-2 rounded-2xl border border-border bg-surface p-3.5 shadow-2xs"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <KindIcon className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <h4 className="truncate text-xs font-semibold text-ink">
            {block.title || defaultTitle}
          </h4>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            data-testid="chat-visual-fallback-toggle"
            aria-pressed={showTableFallback}
            onClick={() => setShowTableFallback((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-canvas px-2 py-1 text-[11px] font-medium text-ink-secondary transition-colors hover:border-primary/40 hover:text-ink"
          >
            <Table2 className="h-3 w-3" aria-hidden="true" />
            <span>
              {showTableFallback
                ? vi
                  ? "Xem sơ đồ"
                  : "Visual view"
                : vi
                  ? "Bản bảng/chữ"
                  : "Table/Text"}
            </span>
          </button>
          <button
            type="button"
            data-testid="chat-visual-expand-btn"
            aria-label={vi ? "Phóng lớn khối trực quan" : "Expand visual"}
            onClick={() => setExpanded(true)}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-border bg-canvas text-ink-secondary transition-colors hover:border-primary/40 hover:text-ink"
          >
            <Expand className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {renderVisualBody()}

      {block.fallback && !showTableFallback ? (
        <p className="mt-2.5 text-[11.5px] leading-relaxed text-ink-muted">
          {block.fallback}
        </p>
      ) : null}

      <p className="mt-1.5 text-[10.5px] text-ink-muted">
        {block.kind === "parameter_chart"
          ? vi
            ? "Điều chỉnh thông số và bấm nút Hỏi để đính kèm vào câu hỏi tiếp theo."
            : "Adjust controls and click Ask to attach this point to your follow-up question."
          : branchedProcessGraph
            ? vi
              ? "Chọn nhánh để chuyển tới bước tương ứng, hoặc bấm «Hỏi tiếp» để đính kèm bước vào câu hỏi."
              : "Choose a branch to jump to its step, or click Ask to attach a step to your follow-up question."
            : vi
              ? "Bấm vào một phần tử để đính kèm vào câu hỏi tiếp theo."
              : "Click any element to attach it to your follow-up question."}
      </p>

      {citationChips}

      <Dialog
        open={expanded}
        title={block.title || defaultTitle}
        onClose={() => setExpanded(false)}
        className="!w-[min(860px,calc(100vw-24px))]"
      >
        {expanded ? (
          <div className="space-y-3 pt-1">
            {renderVisualBody()}
            {block.fallback ? (
              <p className="text-xs leading-relaxed text-ink-secondary">
                {block.fallback}
              </p>
            ) : null}
          </div>
        ) : null}
      </Dialog>
    </section>
  );
}

/**
 * Typed Block Registry for LEXORA-CHAT-v1 messages.
 * - parameter_chart: exact Appendix F.2 calculator (`parallel_equal_jobs_v1`),
 *   annotation.value = integer 1..8 (or "jobs_<N>_workers_<W>" when jobs is customized).
 * - process / pyramid: annotation.value = exact item.id string.
 * - Every visual block has an accessible text/table equivalent + fullscreen modal.
 */
export function ChatBlockRenderer({
  messageId,
  messageRevision,
  block,
  citations,
  resolvingCitationKey,
  activeCitationId,
  onOpenCitation,
  onAskAboutVisual,
  practiceItemState,
  onPracticeItemStateChange,
}: {
  messageId: string;
  messageRevision: number;
  block: ChatMessageBlock;
  citations: ChatCitation[];
  resolvingCitationKey?: string | null;
  activeCitationId?: string | null;
  onOpenCitation?: (citationId: string) => void;
  onAskAboutVisual?: (
    blockId: string,
    messageRevision: number,
    annotationValue: number | string,
    displayLabel: string,
    displayExcerpt: string,
  ) => void;
  practiceItemState?: ChatPracticeItemState | null;
  onPracticeItemStateChange?: (patch: Partial<ChatPracticeItemState>) => void;
  compact?: boolean;
}) {
  const { locale } = useLocale();
  const vi = locale === "vi";

  const citationIndex = useMemo(
    () => buildCompactCitationIndex(citations),
    [citations],
  );

  const blockCitationEntries = useMemo(() => {
    const seenNumbers = new Set<number>();
    const entries = [];
    for (const id of block.citation_ids ?? []) {
      const entry = citationIndex.byId.get(id);
      if (!entry || seenNumbers.has(entry.number)) continue;
      seenNumbers.add(entry.number);
      entries.push(entry);
    }
    return entries.sort((a, b) => a.number - b.number);
  }, [block.citation_ids, citationIndex]);

  const citationChips =
    blockCitationEntries.length > 0 ? (
      <div className="mt-1.5 flex flex-wrap items-center gap-1">
        {blockCitationEntries.map(({ number, citation }) => (
          <ChatCitationChip
            key={citation.id}
            number={number}
            citation={citation}
            messageId={messageId}
            resolvingCitationKey={resolvingCitationKey}
            activeCitationId={activeCitationId}
            onOpenCitation={onOpenCitation}
            vi={vi}
            testId="chat-block-citation-btn"
          />
        ))}
      </div>
    ) : null;

  // Interactive multi-view lesson block (schema_version = 1)
  if (block.kind === "interactive_lesson") {
    return (
      <div
        data-block-id={block.block_id}
        data-message-id={messageId}
        data-message-revision={messageRevision}
        className="space-y-1.5"
      >
        <ChatInteractiveLesson
          key={`${messageId}:${messageRevision}:${block.block_id}`}
          block={block}
          messageRevision={messageRevision}
          onAskAboutVisual={onAskAboutVisual}
        />
        {citationChips}
      </div>
    );
  }

  // Compact inline practice question block (schema_version = 1)
  if (block.kind === "quick_check") {
    return (
      <div
        data-block-id={block.block_id}
        data-message-id={messageId}
        data-message-revision={messageRevision}
        className="space-y-1.5"
      >
        <ChatQuickCheck
          key={`${messageId}:${messageRevision}:${block.block_id}`}
          block={block}
          messageRevision={messageRevision}
          itemState={practiceItemState}
          onItemStateChange={onPracticeItemStateChange}
          onAskAboutVisual={onAskAboutVisual}
        />
        {citationChips}
      </div>
    );
  }

  // Compact inline flashcard block (schema_version = 1)
  if (block.kind === "flashcard") {
    return (
      <div
        data-block-id={block.block_id}
        data-message-id={messageId}
        data-message-revision={messageRevision}
        className="space-y-1.5"
      >
        <ChatFlashcard
          key={`${messageId}:${messageRevision}:${block.block_id}`}
          block={block}
          messageRevision={messageRevision}
          itemState={practiceItemState}
          onItemStateChange={onPracticeItemStateChange}
          onAskAboutVisual={onAskAboutVisual}
        />
        {citationChips}
      </div>
    );
  }

  // Standard text block
  if (block.kind === "text") {
    const textBody = block.text ?? block.fallback ?? "";
    const hasInlineRefs = /\[\d{1,3}\]/.test(textBody);
    const trimmedBody = textBody.trimEnd();
    const lastLine = trimmedBody.split(/\r?\n/).pop()?.trim() ?? "";
    const canAppendInline =
      !hasInlineRefs &&
      blockCitationEntries.length > 0 &&
      Boolean(onOpenCitation) &&
      trimmedBody.length > 0 &&
      !lastLine.startsWith("```") &&
      !lastLine.endsWith("$$") &&
      !lastLine.includes("|");

    let renderedBody = textBody;
    let showFallbackChips = !hasInlineRefs;

    if (canAppendInline) {
      const inlineMarkers = blockCitationEntries
        .map(({ citation }) => {
          const origIdx = citations.findIndex((c) => c.id === citation.id);
          return origIdx >= 0 ? `[${origIdx + 1}]` : null;
        })
        .filter((marker): marker is string => marker !== null);

      if (inlineMarkers.length > 0) {
        renderedBody = `${trimmedBody} ${inlineMarkers.join(" ")}`;
        showFallbackChips = false;
      }
    }

    return (
      <div
        data-block-id={block.block_id}
        data-message-id={messageId}
        data-message-revision={messageRevision}
        className="min-w-0 space-y-1"
      >
        <ChatMarkdown
          content={renderedBody}
          messageId={messageId}
          citations={citations}
          resolvingCitationKey={resolvingCitationKey}
          activeCitationId={activeCitationId}
          onOpenCitation={onOpenCitation}
        />
        {showFallbackChips ? citationChips : null}
      </div>
    );
  }

  const isVisual =
    block.kind === "parameter_chart" ||
    block.kind === "process" ||
    block.kind === "pyramid";

  if (!isVisual) {
    return (
      <div
        data-block-id={block.block_id}
        data-message-id={messageId}
        className="min-w-0 space-y-1"
      >
        <ChatMarkdown
          content={block.text || block.fallback || ""}
          messageId={messageId}
          citations={citations}
          resolvingCitationKey={resolvingCitationKey}
          activeCitationId={activeCitationId}
          onOpenCitation={onOpenCitation}
        />
        {citationChips}
      </div>
    );
  }

  return (
    <VisualBlockCard
      key={`${messageId}:${messageRevision}:${block.block_id}`}
      block={block}
      messageRevision={messageRevision}
      vi={vi}
      citationChips={citationChips}
      onAskAboutVisual={onAskAboutVisual}
    />
  );
}
