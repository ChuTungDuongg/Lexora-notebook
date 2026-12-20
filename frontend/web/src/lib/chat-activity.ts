import type { ChatRunStatus } from "./chat-api";

/* ============================================================================
 * Honest Allowlisted Server Run Activity Events (VI / EN)
 * ============================================================================
 * Strictly maps ONLY real allowlisted server event types to localized copy.
 * - Ignores usage.updated, conversation.updated, and all unknown event types.
 * - Never exposes raw event names, model thoughts, unvalidated deltas,
 *   private arguments, prompts, or fabricated progress stages/percentages.
 */

export type ChatAllowedActivityEventType =
  | "run.started"
  | "sources.ready"
  | "progress"
  | "review.step.1"
  | "review.step.2"
  | "review.step.3"
  | "approval.required"
  | "research.started"
  | "research.completed"
  | "analysis.queued"
  | "analysis.started"
  | "analysis.completed"
  | "feedback.submitted"
  | "message.block"
  | "citation.ready"
  | "run.completed"
  | "run.cancelled"
  | "run.failed";

export interface ChatRunActivityStep {
  eventId: number;
  type: ChatAllowedActivityEventType;
  at: number;
}

export interface ChatRunActivity {
  runId: string;
  conversationId: string;
  startedAt: number;
  endedAt: number | null;
  status: ChatRunStatus;
  currentType: ChatAllowedActivityEventType | null;
  steps: ChatRunActivityStep[];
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
  "sources.ready": {
    vi: "Đã chọn ngữ cảnh tài liệu",
    en: "Document context selected",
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
  "approval.required": {
    vi: "Tạm dừng chờ bạn xác nhận",
    en: "Paused for your confirmation",
    kind: "approval",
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

export function getActivityEventLabel(
  type: ChatAllowedActivityEventType,
  vi: boolean,
): string {
  const meta = CHAT_ACTIVITY_EVENT_META[type];
  return vi ? meta.vi : meta.en;
}
