"use client";

import { useEffect, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  ChevronDown,
  Clock,
  Loader2,
  ShieldAlert,
  Sparkles,
  Wrench,
} from "lucide-react";
import { Badge } from "@/components/ui";
import {
  CHAT_ACTIVITY_EVENT_META,
  getActivityElapsedMs,
  getActivityEventLabel,
  getActivityPhase,
  getVisibleActivitySteps,
  type ChatActivityPhase,
  type ChatRunActivity,
  type ChatRunActivityStep,
} from "@/lib/chat-activity";
import type { ChatRunStatus } from "@/lib/chat-api";
import { cn } from "@/lib/utils";

function formatElapsedSeconds(elapsedSec: number): string {
  const safe = Math.max(0, Math.floor(elapsedSec));
  if (safe < 60) return `${safe}s`;
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}m ${s}s`;
}

function formatDurationMs(durationMs: number): string {
  const safe = Math.max(0, Math.round(durationMs));
  if (safe < 1000) return `${safe}ms`;
  if (safe < 60_000) {
    return `${(safe / 1000).toFixed(1).replace(/\.0$/, "")}s`;
  }
  const m = Math.floor(safe / 60_000);
  const s = Math.round((safe % 60_000) / 1000);
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
}

function formatCompletedDuration(elapsedMs: number, vi: boolean): string {
  const safeMs = Math.max(0, Math.round(elapsedMs));
  if (safeMs < 1000) return `${safeMs}ms`;
  const totalSec = Math.round(safeMs / 1000);
  if (totalSec < 60) {
    return vi ? `${totalSec} giây` : `${totalSec}s`;
  }
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  if (vi) {
    return s > 0 ? `${m} phút ${s} giây` : `${m} phút`;
  }
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
}

function formatCompletedSummaryLine(
  phase: ChatActivityPhase,
  elapsedMs: number | null,
  vi: boolean,
): string {
  const prefix =
    phase === "insufficient_evidence"
      ? vi
        ? "Chưa đủ căn cứ"
        : "Insufficient evidence"
      : phase === "cancelled"
        ? vi
          ? "Đã dừng"
          : "Stopped"
        : phase === "failed"
          ? vi
            ? "Không hoàn tất"
            : "Did not complete"
          : vi
            ? "Đã xử lý"
            : "Processed";

  if (elapsedMs === null) {
    return prefix;
  }

  const dur = formatCompletedDuration(elapsedMs, vi);
  return vi ? `${prefix} trong ${dur}` : `${prefix} in ${dur}`;
}

const FINISHED_TOOL_STEP_LABELS: Partial<
  Record<ChatRunActivityStep["type"], { vi: string; en: string }>
> = {
  "research.started": {
    vi: "Đã bắt đầu tra cứu thư mục nguồn ngoài",
    en: "Started external bibliography search",
  },
  "analysis.queued": {
    vi: "Đã xếp hàng chờ sandbox",
    en: "Queued for sandbox worker",
  },
  "analysis.started": {
    vi: "Đã bắt đầu tính toán cục bộ",
    en: "Started sandbox calculation",
  },
};

function getActivityStepLabel(
  type: ChatRunActivityStep["type"],
  inProgress: boolean,
  vi: boolean,
): string {
  if (!inProgress) {
    const finished = FINISHED_TOOL_STEP_LABELS[type];
    if (finished) return vi ? finished.vi : finished.en;
  }
  const meta = CHAT_ACTIVITY_EVENT_META[type];
  return vi ? meta.vi : meta.en;
}

function StepMetaPills({
  step,
  vi,
}: {
  step: ChatRunActivityStep;
  vi: boolean;
}) {
  const hasSources = step.sourcesCount !== undefined;
  const hasPage = step.pageNumber !== undefined;
  const hasDuration = step.durationMs !== undefined;
  if (!hasSources && !hasPage && !hasDuration) return null;

  return (
    <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[10px] text-ink-muted">
      {hasSources ? (
        <span
          data-testid="chat-run-step-sources"
          className="rounded bg-canvas px-1 py-0.5"
        >
          {vi
            ? `${step.sourcesCount} nguồn`
            : `${step.sourcesCount} ${step.sourcesCount === 1 ? "src" : "srcs"}`}
        </span>
      ) : null}
      {hasPage ? (
        <span
          data-testid="chat-run-step-page"
          className="rounded bg-canvas px-1 py-0.5"
        >
          {vi ? `Tr. ${step.pageNumber}` : `p. ${step.pageNumber}`}
        </span>
      ) : null}
      {hasDuration ? (
        <span
          data-testid="chat-run-step-duration"
          className="rounded bg-canvas px-1 py-0.5"
        >
          {formatDurationMs(step.durationMs!)}
        </span>
      ) : null}
    </span>
  );
}

function ActivityStepsList({
  steps,
  isLive,
  phase,
  vi,
}: {
  steps: ChatRunActivityStep[];
  isLive: boolean;
  phase: ChatActivityPhase;
  vi: boolean;
}) {
  return (
    <ol
      data-testid="chat-run-activity-steps"
      className="space-y-1 border-t border-border/60 pt-1.5 text-[11px]"
    >
      {steps.map((step, idx) => {
        const meta = CHAT_ACTIVITY_EVENT_META[step.type];
        const isLast = idx === steps.length - 1;
        const isPendingStep =
          isLive && isLast && (phase === "pending" || step.type === "analysis.queued");
        const isActiveStep = isLive && isLast && !isPendingStep;
        const isTool = meta.kind === "tool";
        const isApproval = meta.kind === "approval";
        const isFailure =
          step.type === "tool.failed" || step.type === "run.failed";
        const isInsufficient = step.type === "run.insufficient_evidence";
        const stepPhase = isPendingStep
          ? "pending"
          : isActiveStep
            ? "active"
            : isFailure
              ? "failed"
              : isInsufficient
                ? "warning"
                : isApproval
                  ? "approval"
                  : "completed";

        return (
          <li
            key={`${step.eventId}-${step.type}`}
            data-testid="chat-run-activity-step"
            data-event-type={step.type}
            data-event-id={step.eventId}
            data-step-phase={stepPhase}
            className={cn(
              "flex items-center justify-between gap-2 rounded-md px-1.5 py-0.5",
              isActiveStep
                ? "bg-primary-soft/50 text-ink"
                : isPendingStep
                  ? "bg-canvas/70 text-ink-secondary"
                  : "text-ink-secondary",
            )}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              {isPendingStep ? (
                <Clock
                  className="h-3 w-3 shrink-0 text-ink-muted"
                  aria-hidden="true"
                />
              ) : isActiveStep ? (
                <span
                  className="inline-flex h-3 w-3 shrink-0 items-center justify-center"
                  aria-hidden="true"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-primary motion-safe:animate-pulse" />
                </span>
              ) : isFailure ? (
                <AlertCircle
                  className="h-3 w-3 shrink-0 text-warning"
                  aria-hidden="true"
                />
              ) : isInsufficient ? (
                <AlertTriangle
                  className="h-3 w-3 shrink-0 text-warning"
                  aria-hidden="true"
                />
              ) : isApproval ? (
                <ShieldAlert
                  className="h-3 w-3 shrink-0 text-primary"
                  aria-hidden="true"
                />
              ) : (
                <Check
                  className="h-3 w-3 shrink-0 text-primary"
                  aria-hidden="true"
                />
              )}
              <span
                className={cn(
                  "truncate",
                  (isActiveStep || isPendingStep) && "font-medium",
                )}
              >
                {getActivityStepLabel(
                  step.type,
                  isActiveStep || isPendingStep,
                  vi,
                )}
              </span>
            </span>

            <span className="flex shrink-0 items-center gap-1">
              <StepMetaPills step={step} vi={vi} />
              {isTool ? (
                <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-canvas px-1 py-0.5 text-[10px] font-medium text-ink-muted">
                  <Wrench className="h-2.5 w-2.5" aria-hidden="true" />
                  <span>{vi ? "Công cụ" : "Tool"}</span>
                </span>
              ) : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Compact live inline activity panel shown ONLY after at least one allowlisted
 * server event has been received for the active run.
 * - Live current step lives inside aria-live="polite" (updates on real server events only).
 * - Elapsed seconds ticks outside aria-live to avoid screen-reader spam.
 * - Supports proper pending phase distinct from active running phase.
 */
export function ChatLiveActivityCard({
  activity,
  status,
  isSimulated,
  vi,
  compact = false,
}: {
  activity: ChatRunActivity | null;
  status: ChatRunStatus | null;
  isSimulated?: boolean;
  vi: boolean;
  compact?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const visibleSteps = getVisibleActivitySteps(activity);
  const hasEvents = Boolean(activity && visibleSteps.length > 0);

  useEffect(() => {
    if (!hasEvents) return;
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [hasEvents]);

  if (!activity || visibleSteps.length === 0) {
    return null;
  }

  const phase = getActivityPhase(activity, status);
  const isPendingPhase = phase === "pending";
  const currentStep = visibleSteps[visibleSteps.length - 1];
  const currentLabel = getActivityEventLabel(currentStep.type, vi);
  const startAnchorMs = activity.firstTimestampMs ?? activity.liveStartedAtMs;
  const elapsedSec =
    startAnchorMs !== null
      ? Math.max(0, Math.floor((nowMs - startAnchorMs) / 1000))
      : null;

  return (
    <div
      data-testid="chat-run-progress"
      data-phase={phase}
      aria-live="off"
      className={cn(
        "space-y-1.5 rounded-xl border border-border/80 bg-surface/90 text-[11.5px]",
        compact ? "px-2.5 py-1.5" : "px-3 py-2",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="flex min-w-0 items-center gap-1.5 text-ink"
        >
          {isPendingPhase ? (
            <Clock
              className="h-3 w-3 shrink-0 text-ink-muted"
              aria-hidden="true"
            />
          ) : (
            <Loader2
              className="h-3 w-3 shrink-0 animate-spin text-primary motion-reduce:animate-none"
              aria-hidden="true"
            />
          )}
          <span
            data-testid="chat-run-current-step"
            className="truncate font-medium text-ink"
          >
            {currentLabel}
          </span>
        </div>

        {/* Pending tag, step metadata, elapsed seconds & expand toggle live OUTSIDE aria-live */}
        <div className="flex shrink-0 items-center gap-1">
          <StepMetaPills step={currentStep} vi={vi} />

          {isPendingPhase ? (
            <span
              data-testid="chat-run-pending-phase"
              className="rounded bg-canvas px-1.5 py-0.5 text-[10px] font-medium text-ink-muted"
            >
              {vi ? "Đang chờ" : "Pending"}
            </span>
          ) : null}

          {elapsedSec !== null ? (
            <span
              data-testid="chat-run-elapsed"
              aria-hidden="true"
              aria-live="off"
              className="rounded bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-ink-muted"
            >
              {formatElapsedSeconds(elapsedSec)}
            </span>
          ) : null}

          {isSimulated ? (
            <Badge tone="warning">{vi ? "Mô phỏng" : "Mock"}</Badge>
          ) : null}

          <button
            type="button"
            data-testid="chat-run-activity-toggle"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md border border-border/80 bg-canvas px-1.5 py-0.5 text-[10.5px] font-medium text-ink-secondary transition-colors hover:border-primary/45 hover:text-ink"
          >
            <span>
              {vi
                ? `${visibleSteps.length} bước`
                : `${visibleSteps.length} ${visibleSteps.length === 1 ? "step" : "steps"}`}
            </span>
            <ChevronDown
              className={cn(
                "h-3 w-3 transition-transform motion-reduce:transition-none",
                expanded && "rotate-180",
              )}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {expanded ? (
        <ActivityStepsList
          steps={visibleSteps}
          isLive
          phase={phase}
          vi={vi}
        />
      ) : null}
    </div>
  );
}

/**
 * Single-line collapsed-by-default summary rendered OUTSIDE the assistant card
 * when allowlisted server activity steps exist for its run.
 */
export function ChatCompletedActivitySummary({
  activity,
  vi,
}: {
  activity: ChatRunActivity;
  vi: boolean;
}) {
  const [expanded, setExpanded] = useState(false);

  const visibleSteps = getVisibleActivitySteps(activity);
  if (visibleSteps.length === 0) return null;

  const phase = getActivityPhase(activity);
  const elapsedMs = getActivityElapsedMs(activity);
  const summaryLabel = formatCompletedSummaryLine(phase, elapsedMs, vi);

  return (
    <div
      data-testid="chat-run-activity-summary"
      data-phase={phase}
      className="text-[11px]"
    >
      <button
        type="button"
        data-testid="chat-run-activity-summary-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        className="inline-flex max-w-full items-center gap-1.5 rounded-md px-1 py-0.5 text-left text-ink-muted transition-colors hover:text-ink"
      >
        {phase === "failed" ? (
          <AlertCircle
            className="h-3 w-3 shrink-0 text-warning"
            aria-hidden="true"
          />
        ) : phase === "insufficient_evidence" ? (
          <AlertTriangle
            className="h-3 w-3 shrink-0 text-warning"
            aria-hidden="true"
          />
        ) : (
          <Sparkles
            className="h-3 w-3 shrink-0 text-primary"
            aria-hidden="true"
          />
        )}
        <span className="truncate font-medium">{summaryLabel}</span>
        <ChevronDown
          className={cn(
            "h-3 w-3 shrink-0 transition-transform motion-reduce:transition-none",
            expanded && "rotate-180",
          )}
          aria-hidden="true"
        />
      </button>

      {expanded ? (
        <div className="mt-1 rounded-xl border border-border/70 bg-canvas/40 px-2 py-1.5">
          <ActivityStepsList
            steps={visibleSteps}
            isLive={false}
            phase={phase}
            vi={vi}
          />
        </div>
      ) : null}
    </div>
  );
}
