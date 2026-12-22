import type { ChatRunEvent, ChatRunStatus } from "./chat-api";

/* ============================================================================
 * Honest Allowlisted Server Run Activity Events (VI / EN)
 * ============================================================================
 * Strictly maps ONLY real allowlisted server event types to localized copy.
 * - Ignores usage.updated, conversation.updated, and all unknown event types.
 * - Never exposes raw event names, model thoughts, unvalidated deltas,
 *   private arguments, prompts, or fabricated progress stages/percentages.
 * - Parses ONLY safe numeric metadata: timestamp_ms, step_id, duration_ms,
 *   sources_count, page_number.
 * - Deduplicates strictly by event_id and suppresses redundant sources.ready
 *   when structured retrieval events are present.
 * - Computes elapsed time strictly from first/last server timestamp_ms
 *   (legacy historical replay without timestamps yields null elapsed).
 */

export type ChatAllowedActivityEventType =
  | "run.started"
  | "retrieval.started"
  | "retrieval.completed"
  | "document.reading"
  | "document.read.completed"
  | "sources.ready"
  | "agent.processing"
  | "progress"
  | "review.step.1"
  | "review.step.2"
  | "review.step.3"
  | "verification.started"
  | "verification.completed"
  | "approval.required"
  | "clarification.required"
  | "clarification.resumed"
  | "research.started"
  | "research.completed"
  | "analysis.queued"
  | "analysis.started"
  | "analysis.completed"
  | "tool.failed"
  | "feedback.submitted"
  | "message.block"
  | "citation.ready"
  | "run.completed"
  | "run.insufficient_evidence"
  | "run.cancelled"
  | "run.failed";

export type ChatActivityPhase =
  | "pending"
  | "running"
  | "awaiting_approval"
  | "completed"
  | "insufficient_evidence"
  | "cancelled"
  | "failed";

export interface ChatRunActivityStep {
  eventId: number;
  type: ChatAllowedActivityEventType;
  timestampMs: number | null;
  stepId?: number;
  durationMs?: number;
  sourcesCount?: number;
  pageNumber?: number;
}

export interface ChatRunActivity {
  runId: string;
  conversationId: string;
  firstTimestampMs: number | null;
  lastTimestampMs: number | null;
  liveStartedAtMs: number | null;
  status: ChatRunStatus;
  currentType: ChatAllowedActivityEventType | null;
  steps: ChatRunActivityStep[];
  seenEventIds: number[];
  replayed?: boolean;
}

export interface ActivityEventMeta {
  vi: string;
  en: string;
  kind: "step" | "tool" | "approval" | "terminal";
}

export const CHAT_ACTIVITY_EVENT_META: Record<
  ChatAllowedActivityEventType,
  ActivityEventMeta
> = {
  "run.started": {
    vi: "Đã tiếp nhận yêu cầu",
    en: "Request started",
    kind: "step",
  },
  "retrieval.started": {
    vi: "Đang tìm ngữ cảnh tài liệu",
    en: "Retrieving document context",
    kind: "step",
  },
  "retrieval.completed": {
    vi: "Đã tìm xong ngữ cảnh tài liệu",
    en: "Document context retrieved",
    kind: "step",
  },
  "document.reading": {
    vi: "Đang đọc nội dung tài liệu",
    en: "Reading document content",
    kind: "step",
  },
  "document.read.completed": {
    vi: "Đã đọc xong nội dung tài liệu",
    en: "Finished reading document",
    kind: "step",
  },
  "sources.ready": {
    vi: "Đã chọn ngữ cảnh tài liệu",
    en: "Document context selected",
    kind: "step",
  },
  "agent.processing": {
    vi: "Đang xử lý với mô hình",
    en: "Processing with model",
    kind: "step",
  },
  progress: {
    vi: "Đang soạn câu trả lời",
    en: "Composing reply",
    kind: "step",
  },
  "review.step.1": {
    vi: "Đang tìm dẫn chứng",
    en: "Finding evidence",
    kind: "step",
  },
  "review.step.2": {
    vi: "Đang kiểm tra đối chiếu",
    en: "Checking evidence",
    kind: "step",
  },
  "review.step.3": {
    vi: "Đang tổng hợp câu trả lời",
    en: "Synthesizing answer",
    kind: "step",
  },
  "verification.started": {
    vi: "Đang kiểm chứng dẫn chứng",
    en: "Verifying evidence",
    kind: "step",
  },
  "verification.completed": {
    vi: "Đã kiểm chứng dẫn chứng",
    en: "Evidence verified",
    kind: "step",
  },
  "approval.required": {
    vi: "Tạm dừng chờ bạn xác nhận",
    en: "Paused for your confirmation",
    kind: "approval",
  },
  "clarification.required": {
    vi: "Chờ bạn làm rõ yêu cầu",
    en: "Waiting for your clarification",
    kind: "approval",
  },
  "clarification.resumed": {
    vi: "Đã nhận làm rõ, đang tiếp tục",
    en: "Clarification received, resuming",
    kind: "step",
  },
  "research.started": {
    vi: "Đang tra cứu thư mục nguồn ngoài",
    en: "Searching external bibliography",
    kind: "tool",
  },
  "research.completed": {
    vi: "Đã xong tra cứu nguồn ngoài",
    en: "External bibliography complete",
    kind: "tool",
  },
  "analysis.queued": {
    vi: "Đang chờ sandbox nhận việc",
    en: "Waiting for sandbox worker",
    kind: "tool",
  },
  "analysis.started": {
    vi: "Đang chạy tính toán cục bộ",
    en: "Running sandbox calculation",
    kind: "tool",
  },
  "analysis.completed": {
    vi: "Đã xong tính toán cục bộ",
    en: "Sandbox calculation complete",
    kind: "tool",
  },
  "tool.failed": {
    vi: "Một bước công cụ không hoàn tất",
    en: "A tool step did not complete",
    kind: "tool",
  },
  "feedback.submitted": {
    vi: "Đã ghi nhận góp ý",
    en: "Feedback submitted",
    kind: "tool",
  },
  "message.block": {
    vi: "Đang hoàn thiện nội dung hiển thị",
    en: "Preparing response content",
    kind: "step",
  },
  "citation.ready": {
    vi: "Đã gắn trích dẫn nguồn",
    en: "Citations attached",
    kind: "step",
  },
  "run.completed": {
    vi: "Hoàn tất",
    en: "Completed",
    kind: "terminal",
  },
  "run.insufficient_evidence": {
    vi: "Chưa đủ căn cứ trong tài liệu",
    en: "Insufficient document evidence",
    kind: "terminal",
  },
  "run.cancelled": {
    vi: "Đã dừng theo yêu cầu",
    en: "Stopped by request",
    kind: "terminal",
  },
  "run.failed": {
    vi: "Không hoàn tất được lượt xử lý",
    en: "Run did not complete",
    kind: "terminal",
  },
};

const ALLOWED_RUN_STATUSES: ReadonlySet<ChatRunStatus> = new Set<ChatRunStatus>(
  [
    "pending",
    "running",
    "awaiting_approval",
    "completed",
    "insufficient_evidence",
    "cancelled",
    "failed",
  ],
);

const TERMINAL_STATUSES: ReadonlySet<ChatRunStatus> = new Set<ChatRunStatus>([
  "completed",
  "insufficient_evidence",
  "cancelled",
  "failed",
]);

export function parseAllowedActivityEventType(
  rawType: string | undefined | null,
): ChatAllowedActivityEventType | null {
  if (typeof rawType !== "string") return null;
  const trimmed = rawType.trim();
  if (Object.prototype.hasOwnProperty.call(CHAT_ACTIVITY_EVENT_META, trimmed)) {
    return trimmed as ChatAllowedActivityEventType;
  }
  return null;
}

export function parseAllowedRunStatus(rawStatus: unknown): ChatRunStatus | null {
  if (typeof rawStatus !== "string") return null;
  const trimmed = rawStatus.trim() as ChatRunStatus;
  return ALLOWED_RUN_STATUSES.has(trimmed) ? trimmed : null;
}

export function parseSafeTimestampMs(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return Math.trunc(value);
}

export function parseSafeStepId(value: unknown): number | undefined {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0
  ) {
    return undefined;
  }
  return value;
}

export function parseSafeDurationMs(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return undefined;
  }
  return Math.round(value);
}

export function parseSafeSourcesCount(value: unknown): number | undefined {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0
  ) {
    return undefined;
  }
  return value;
}

export function parseSafePageNumber(value: unknown): number | undefined {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 1
  ) {
    return undefined;
  }
  return value;
}

export function sanitizeChatRunEvent(
  raw: unknown,
  expectedRunId?: string,
): ChatRunEvent | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const eventId = obj.event_id;
  if (
    typeof eventId !== "number" ||
    !Number.isSafeInteger(eventId) ||
    eventId <= 0
  ) {
    return null;
  }
  const runId = typeof obj.run_id === "string" ? obj.run_id.trim() : "";
  if (!runId || (expectedRunId && runId !== expectedRunId)) {
    return null;
  }
  const allowedType = parseAllowedActivityEventType(
    typeof obj.type === "string" ? obj.type : null,
  );
  if (!allowedType) return null;

  const timestampMs = parseSafeTimestampMs(obj.timestamp_ms);
  const stepId = parseSafeStepId(obj.step_id);
  const durationMs = parseSafeDurationMs(obj.duration_ms);
  const sourcesCount = parseSafeSourcesCount(obj.sources_count);
  const pageNumber = parseSafePageNumber(obj.page_number);

  return {
    event_id: eventId,
    run_id: runId,
    ...(typeof obj.conversation_id === "string" && obj.conversation_id.trim()
      ? { conversation_id: obj.conversation_id.trim() }
      : {}),
    type: allowedType,
    ...(timestampMs !== null ? { timestamp_ms: timestampMs } : {}),
    ...(stepId !== undefined ? { step_id: stepId } : {}),
    ...(durationMs !== undefined ? { duration_ms: durationMs } : {}),
    ...(sourcesCount !== undefined ? { sources_count: sourcesCount } : {}),
    ...(pageNumber !== undefined ? { page_number: pageNumber } : {}),
  };
}

export function getActivityEventLabel(
  type: ChatAllowedActivityEventType,
  vi: boolean,
): string {
  const meta = CHAT_ACTIVITY_EVENT_META[type];
  return vi ? meta.vi : meta.en;
}

export function hasStructuredRetrievalSteps(
  steps: readonly ChatRunActivityStep[],
): boolean {
  return steps.some(
    (s) => s.type === "retrieval.started" || s.type === "retrieval.completed",
  );
}

export function getVisibleActivitySteps(
  activity: Pick<ChatRunActivity, "steps"> | null | undefined,
): ChatRunActivityStep[] {
  if (!activity || !Array.isArray(activity.steps) || activity.steps.length === 0) {
    return [];
  }
  if (!hasStructuredRetrievalSteps(activity.steps)) {
    return activity.steps;
  }
  return activity.steps.filter((s) => s.type !== "sources.ready");
}

export function getActivityElapsedMs(
  activity: Pick<ChatRunActivity, "firstTimestampMs" | "lastTimestampMs"> | null | undefined,
): number | null {
  if (!activity) return null;
  if (
    activity.firstTimestampMs === null ||
    activity.lastTimestampMs === null ||
    activity.lastTimestampMs < activity.firstTimestampMs
  ) {
    return null;
  }
  return activity.lastTimestampMs - activity.firstTimestampMs;
}

export function getActivityPhase(
  activity: ChatRunActivity | null | undefined,
  overrideStatus?: ChatRunStatus | null,
): ChatActivityPhase {
  const status = overrideStatus ?? activity?.status ?? "pending";
  if (status === "pending") return "pending";
  if (status === "awaiting_approval") return "awaiting_approval";
  if (status === "completed") return "completed";
  if (status === "insufficient_evidence") return "insufficient_evidence";
  if (status === "cancelled") return "cancelled";
  if (status === "failed") return "failed";
  if (activity?.currentType === "analysis.queued") return "pending";
  return "running";
}

export function createEmptyRunActivity(
  runId: string,
  conversationId: string,
  status: ChatRunStatus,
  options: { liveStartedAtMs?: number | null; replayed?: boolean } = {},
): ChatRunActivity {
  return {
    runId,
    conversationId,
    firstTimestampMs: null,
    lastTimestampMs: null,
    liveStartedAtMs: options.liveStartedAtMs ?? null,
    status,
    currentType: null,
    steps: [],
    seenEventIds: [],
    ...(options.replayed ? { replayed: true } : {}),
  };
}

export function applyAllowlistedRunEvent(
  current: ChatRunActivity,
  ev: ChatRunEvent,
): ChatRunActivity | null {
  const allowedType = parseAllowedActivityEventType(ev.type);
  if (!allowedType) return null;
  if (
    !Number.isSafeInteger(ev.event_id) ||
    ev.event_id <= 0 ||
    current.seenEventIds.includes(ev.event_id)
  ) {
    return null;
  }

  const timestampMs = parseSafeTimestampMs(ev.timestamp_ms);
  const stepId = parseSafeStepId(ev.step_id);
  const durationMs = parseSafeDurationMs(ev.duration_ms);
  const sourcesCount = parseSafeSourcesCount(ev.sources_count);
  const pageNumber = parseSafePageNumber(ev.page_number);

  const firstTimestampMs =
    timestampMs === null
      ? current.firstTimestampMs
      : current.firstTimestampMs === null
        ? timestampMs
        : Math.min(current.firstTimestampMs, timestampMs);
  const lastTimestampMs =
    timestampMs === null
      ? current.lastTimestampMs
      : current.lastTimestampMs === null
        ? timestampMs
        : Math.max(current.lastTimestampMs, timestampMs);

  const nextSeenEventIds = [...current.seenEventIds, ev.event_id];

  // Drop duplicate legacy sources.ready when structured retrieval events exist.
  const structuredRetrievalPresent =
    hasStructuredRetrievalSteps(current.steps) ||
    allowedType === "retrieval.started" ||
    allowedType === "retrieval.completed";

  if (allowedType === "sources.ready" && structuredRetrievalPresent) {
    return {
      ...current,
      firstTimestampMs,
      lastTimestampMs,
      seenEventIds: nextSeenEventIds,
    };
  }

  const baseSteps = structuredRetrievalPresent
    ? current.steps.filter((s) => s.type !== "sources.ready")
    : current.steps;

  const newStep: ChatRunActivityStep = {
    eventId: ev.event_id,
    type: allowedType,
    timestampMs,
    ...(stepId !== undefined ? { stepId } : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
    ...(sourcesCount !== undefined ? { sourcesCount } : {}),
    ...(pageNumber !== undefined ? { pageNumber } : {}),
  };

  const lastStep =
    baseSteps.length > 0 ? baseSteps[baseSteps.length - 1] : null;
  const sameAsLast =
    lastStep !== null &&
    lastStep.type === allowedType &&
    lastStep.stepId === newStep.stepId &&
    lastStep.pageNumber === newStep.pageNumber;

  const nextSteps = sameAsLast
    ? [...baseSteps.slice(0, -1), newStep]
    : [...baseSteps, newStep];

  return {
    ...current,
    firstTimestampMs,
    lastTimestampMs,
    currentType: allowedType,
    steps: nextSteps,
    seenEventIds: nextSeenEventIds,
  };
}

export function parseServerActivityMap(
  rawActivity: unknown,
  conversationId: string,
): Record<string, ChatRunActivity> {
  if (!rawActivity || typeof rawActivity !== "object" || Array.isArray(rawActivity)) {
    return {};
  }
  const result: Record<string, ChatRunActivity> = {};
  for (const [rawRunId, rawRecord] of Object.entries(
    rawActivity as Record<string, unknown>,
  )) {
    const runId = rawRunId.trim();
    if (!runId || !rawRecord || typeof rawRecord !== "object" || Array.isArray(rawRecord)) {
      continue;
    }
    const rec = rawRecord as Record<string, unknown>;
    const status = parseAllowedRunStatus(rec.status);
    if (!status || !Array.isArray(rec.events)) continue;

    // Sanitize & deduplicate by event_id before sorting ascending.
    const byEventId = new Map<number, ChatRunEvent>();
    for (const rawEv of rec.events) {
      const sanitized = sanitizeChatRunEvent(rawEv, runId);
      if (!sanitized) continue;
      if (sanitized.conversation_id && sanitized.conversation_id !== conversationId) {
        continue;
      }
      if (!byEventId.has(sanitized.event_id)) {
        byEventId.set(sanitized.event_id, sanitized);
      }
    }

    const sortedEvents = [...byEventId.values()].sort(
      (a, b) => a.event_id - b.event_id,
    );

    let activity = createEmptyRunActivity(runId, conversationId, status, {
      liveStartedAtMs: null,
      replayed: true,
    });
    for (const ev of sortedEvents) {
      const next = applyAllowlistedRunEvent(activity, ev);
      if (next) activity = next;
    }

    if (getVisibleActivitySteps(activity).length > 0) {
      result[runId] = activity;
    }
  }
  return result;
}

export function mergeRunActivity(
  existing: ChatRunActivity | undefined,
  incoming: ChatRunActivity,
): ChatRunActivity {
  if (!existing) return incoming;
  if (existing.conversationId !== incoming.conversationId) return incoming;

  // Deduplicate steps by eventId (prefer incoming authoritative server step on tie).
  const stepByEventId = new Map<number, ChatRunActivityStep>();
  for (const step of existing.steps) {
    stepByEventId.set(step.eventId, step);
  }
  for (const step of incoming.steps) {
    stepByEventId.set(step.eventId, step);
  }

  const allSeen = new Set<number>([
    ...existing.seenEventIds,
    ...incoming.seenEventIds,
  ]);
  const sortedSteps = [...stepByEventId.values()].sort(
    (a, b) => a.eventId - b.eventId,
  );

  const hasStructured = hasStructuredRetrievalSteps(sortedSteps);
  const filteredSteps = hasStructured
    ? sortedSteps.filter((s) => s.type !== "sources.ready")
    : sortedSteps;

  const foldedSteps: ChatRunActivityStep[] = [];
  for (const step of filteredSteps) {
    const prev =
      foldedSteps.length > 0 ? foldedSteps[foldedSteps.length - 1] : null;
    if (
      prev !== null &&
      prev.type === step.type &&
      prev.stepId === step.stepId &&
      prev.pageNumber === step.pageNumber
    ) {
      foldedSteps[foldedSteps.length - 1] = step;
    } else {
      foldedSteps.push(step);
    }
  }

  let firstTimestampMs = existing.firstTimestampMs;
  if (incoming.firstTimestampMs !== null) {
    firstTimestampMs =
      firstTimestampMs === null
        ? incoming.firstTimestampMs
        : Math.min(firstTimestampMs, incoming.firstTimestampMs);
  }
  let lastTimestampMs = existing.lastTimestampMs;
  if (incoming.lastTimestampMs !== null) {
    lastTimestampMs =
      lastTimestampMs === null
        ? incoming.lastTimestampMs
        : Math.max(lastTimestampMs, incoming.lastTimestampMs);
  }

  const nextStatus = TERMINAL_STATUSES.has(incoming.status)
    ? incoming.status
    : TERMINAL_STATUSES.has(existing.status)
      ? existing.status
      : incoming.status;

  const lastVisible =
    foldedSteps.length > 0 ? foldedSteps[foldedSteps.length - 1] : null;

  return {
    runId: incoming.runId,
    conversationId: incoming.conversationId,
    firstTimestampMs,
    lastTimestampMs,
    liveStartedAtMs: existing.liveStartedAtMs ?? incoming.liveStartedAtMs,
    status: nextStatus,
    currentType: lastVisible?.type ?? incoming.currentType ?? existing.currentType,
    steps: foldedSteps,
    seenEventIds: [...allSeen].sort((a, b) => a - b),
    replayed: Boolean(existing.replayed && incoming.replayed),
  };
}

export function mergeRunActivityMaps(
  existing: Record<string, ChatRunActivity>,
  incoming: Record<string, ChatRunActivity>,
): Record<string, ChatRunActivity> {
  const entries = Object.entries(incoming);
  if (entries.length === 0) return existing;
  const next: Record<string, ChatRunActivity> = { ...existing };
  for (const [runId, activity] of entries) {
    next[runId] = mergeRunActivity(existing[runId], activity);
  }
  return next;
}
