"use client";

import { useEffect, useState } from "react";
import {
  Check,
  ChevronDown,
  Loader2,
  ShieldAlert,
  Sparkles,
  Wrench,
} from "lucide-react";
import { Badge } from "@/components/ui";
import {
  CHAT_ACTIVITY_EVENT_META,
  getActivityEventLabel,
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

function ActivityStepsList({
  steps,
  isLive,
  vi,
}: {
  steps: ChatRunActivityStep[];
  isLive: boolean;
  vi: boolean;
}) {
  return (
    <ol
      data-testid="chat-run-activity-steps"
      className="space-y-1.5 border-t border-border/70 pt-2 text-[11.5px]"
    >
      {steps.map((step, idx) => {
        const meta = CHAT_ACTIVITY_EVENT_META[step.type];
        const isCurrent = isLive && idx === steps.length - 1;
        const isTool = meta.kind === "tool";
        const isApproval = meta.kind === "approval";
        return (
          <li
            key={`${step.eventId}-${step.type}`}
            data-testid="chat-run-activity-step"
            data-event-type={step.type}
            data-event-id={step.eventId}
            className={cn(
              "flex items-center justify-between gap-2 rounded-lg px-2 py-1",
              isCurrent ? "bg-primary-soft/55 text-ink" : "text-ink-secondary",
            )}
          >
            <span className="flex min-w-0 items-center gap-2">
              {isCurrent ? (
                <span
                  className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center"
                  aria-hidden="true"
                >
                  <span className="h-2 w-2 rounded-full bg-primary motion-safe:animate-pulse" />
                </span>
              ) : isApproval ? (
                <ShieldAlert
                  className="h-3.5 w-3.5 shrink-0 text-primary"
                  aria-hidden="true"
                />
              ) : (
                <Check
                  className="h-3.5 w-3.5 shrink-0 text-primary"
                  aria-hidden="true"
                />
              )}
              <span className={cn("truncate", isCurrent && "font-medium")}>
                {vi ? meta.vi : meta.en}
              </span>
            </span>

            {isTool ? (
              <span className="inline-flex shrink-0 items-center gap-1 rounded bg-canvas px-1.5 py-0.5 text-[10px] font-medium text-ink-muted">
                <Wrench className="h-2.5 w-2.5" aria-hidden="true" />
                <span>{vi ? "Công cụ" : "Tool"}</span>
              </span>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Compact live inline activity indicator shown while a run is pending/running.
 * - Live current step lives inside aria-live="polite" (only updates on real server events).
 * - Elapsed seconds ticks outside aria-live to avoid screen-reader spam.
 * - Subtle motion honors prefers-reduced-motion.
 */
export function ChatLiveActivityCard({
  activity,
  status,
  submitting,
  isSimulated,
  vi,
  compact = false,
}: {
  activity: ChatRunActivity | null;
  status: ChatRunStatus | null;
  submitting: boolean;
  isSimulated?: boolean;
  vi: boolean;
  compact?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [fallbackStartMs] = useState<number>(() => Date.now());
  const startedAt = activity?.startedAt ?? fallbackStartMs;
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const elapsedSec = Math.max(0, Math.floor((nowMs - startedAt) / 1000));
  const steps = activity?.steps ?? [];
  const currentType = activity?.currentType ?? null;

  const currentLabel = currentType
    ? getActivityEventLabel(currentType, vi)
    : submitting
      ? vi
        ? "Đang gửi yêu cầu…"
        : "Sending request…"
      : status === "pending"
        ? vi
          ? "Đang chờ xử lý…"
          : "Waiting to start…"
        : vi
          ? "Đang xử lý yêu cầu…"
          : "Processing request…";

  return (
    <div
      data-testid="chat-run-progress"
      aria-live="off"
      className={cn(
        "space-y-2 rounded-2xl border border-border bg-surface text-xs shadow-2xs",
        compact ? "p-3" : "p-3.5",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="flex min-w-0 items-center gap-2 text-ink"
        >
          <Loader2
            className="h-3.5 w-3.5 shrink-0 animate-spin text-primary motion-reduce:animate-none"
            aria-hidden="true"
          />
          <span
            data-testid="chat-run-current-step"
            className="truncate font-medium text-ink"
          >
            {currentLabel}
          </span>
        </div>

        {/* Elapsed seconds & expand control live OUTSIDE aria-live to prevent SR spam */}
        <div className="flex shrink-0 items-center gap-1.5">
          <span
            data-testid="chat-run-elapsed"
            aria-hidden="true"
            aria-live="off"
            className="rounded-md bg-canvas px-1.5 py-0.5 font-mono text-[10.5px] text-ink-muted"
          >
            {formatElapsedSeconds(elapsedSec)}
          </span>

          {isSimulated ? (
            <Badge tone="warning">{vi ? "Mô phỏng" : "Mock"}</Badge>
          ) : null}

          {steps.length > 0 ? (
            <button
              type="button"
              data-testid="chat-run-activity-toggle"
              aria-expanded={expanded}
              onClick={() => setExpanded((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-canvas px-2 py-0.5 text-[11px] font-medium text-ink-secondary transition-colors hover:border-primary/45 hover:text-ink"
            >
              <span>
                {vi
                  ? `${steps.length} bước`
                  : `${steps.length} ${steps.length === 1 ? "step" : "steps"}`}
              </span>
              <ChevronDown
                className={cn(
                  "h-3 w-3 transition-transform motion-reduce:transition-none",
                  expanded && "rotate-180",
                )}
                aria-hidden="true"
              />
            </button>
          ) : null}
        </div>
      </div>

      {expanded && steps.length > 0 ? (
        <ActivityStepsList steps={steps} isLive vi={vi} />
      ) : null}
    </div>
  );
}

/**
 * Sensible collapsed-by-default summary on a completed assistant message
 * when live server activity steps were observed during its run.
 */
export function ChatCompletedActivitySummary({
  activity,
  vi,
}: {
  activity: ChatRunActivity;
  vi: boolean;
}) {
  const [expanded, setExpanded] = useState(false);

  if (activity.steps.length === 0) return null;

  const durationSec =
    activity.endedAt !== null
      ? Math.max(0, Math.round((activity.endedAt - activity.startedAt) / 1000))
      : null;

  const visibleSteps = activity.steps;

  return (
    <div
      data-testid="chat-run-activity-summary"
      className="rounded-xl border border-border/80 bg-canvas/45 px-2.5 py-1.5 text-[11px]"
    >
      <button
        type="button"
        data-testid="chat-run-activity-summary-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between gap-2 text-left text-ink-secondary transition-colors hover:text-ink"
      >
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <Sparkles className="h-3 w-3 shrink-0 text-primary" aria-hidden="true" />
          <span className="truncate font-medium">
            {vi
              ? `Đã xử lý · ${visibleSteps.length} bước`
              : `Processed · ${visibleSteps.length} ${visibleSteps.length === 1 ? "step" : "steps"}`}
          </span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[10.5px] text-ink-muted">
          {durationSec !== null ? (
            <span>{formatElapsedSeconds(durationSec)}</span>
          ) : null}
          <ChevronDown
            className={cn(
              "h-3 w-3 transition-transform motion-reduce:transition-none",
              expanded && "rotate-180",
            )}
            aria-hidden="true"
          />
        </span>
      </button>

      {expanded ? (
        <div className="mt-1.5">
          <ActivityStepsList steps={visibleSteps} isLive={false} vi={vi} />
        </div>
      ) : null}
    </div>
  );
}
