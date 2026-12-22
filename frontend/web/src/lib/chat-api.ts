import {
  ApiError,
  apiFetch,
  readCsrfCookie,
  type QaResolvedCitationHit,
  type QaSelectionItem,
} from "./api";

/* ============================================================================
 * LEXORA-CHAT-v1 · revision 1 — Typed API Contract (/api/chat)
 * ============================================================================
 * - Base: /api/chat (same cookies, X-CSRF-Token, private no-store, ApiError)
 * - Send Idempotency-Key on ALL write requests (POST, PATCH, DELETE)
 * - Unix seconds timestamps; opaque IDs; no personal content in URLs
 */

export interface ChatModelCapability {
  id: string;
  label: string;
  reasoning: string[];
  images: boolean;
}

export interface ChatFeatureFlags {
  memory: boolean;
  attachments: boolean;
  external_search: boolean;
  feedback: boolean;
  interactive: boolean;
  evidence: boolean;
  analysis: boolean;
  temporary: boolean;
  multi_agent: boolean;
  read_link: boolean;
  regenerate?: boolean;
  branching?: boolean;
  quick_check_choices?: boolean;
  knowledge_scope?: boolean;
}

export interface ChatLimits {
  text: number;
  images: number;
  image_bytes: number;
  total_bytes: number;
  pixels: number;
  research_tokens?: number;
  image_turn_tokens?: number;
}

export const DEFAULT_RESEARCH_MAX_CALLS = 3;
export const DEFAULT_RESEARCH_TOKEN_CEILING = 72000;
export const DEFAULT_IMAGE_TURN_TOKEN_CAP = 64000;

export interface ChatCapabilitiesResponse {
  enabled: boolean;
  is_simulated: boolean;
  models: ChatModelCapability[];
  features: ChatFeatureFlags;
  limits: ChatLimits;
  disabled_reasons: Record<string, string>;
}

export interface ChatConversation {
  id: string;
  title: string;
  title_source: string;
  title_version: number;
  revision: number;
  pinned: boolean;
  archived: boolean;
  temporary: boolean;
  updated_at: number;
  last_message_id: string | null;
  active_run_id: string | null;
}

export interface ChatConversationListResponse {
  items: ChatConversation[];
  next_cursor: string | null;
}

export type ChatScope =
  | { type: "none" }
  | { type: "document"; document_version_id: string }
  | { type: "page"; document_version_id: string; page_number: number }
  | {
      type: "selection";
      document_version_id: string;
      selection: QaSelectionItem[];
    }
  | { type: "document_versions"; ids: string[] }
  | { type: "notebook"; ids: [string] }
  | { type: "owned_library" }
  | { type: "library" };

export const ANNOTATION_MAX_NOTE_LENGTH = 500;

export interface ChatAnnotation {
  kind: "message_block";
  message_id: string;
  revision: number;
  block_id: string;
  start?: number;
  end?: number;
  value?: number | string;
  note?: string;
}

export interface ChatCitation {
  id: string;
  document_version_id: string;
  page_number: number;
  label: string;
}

export interface ChatVisualItem {
  id: string;
  label: string;
  text: string;
  value?: number;
  unit?: string;
}

export interface ChatProcessTransition {
  from_id: string;
  to_id: string;
  label: string;
}

export interface ChatParameterChartParams {
  jobs: number;
  minutes_per_job: number;
  startup_minutes: number;
}

export interface ChatParameterChartControl {
  name: string;
  min: number;
  max: number;
  step: number;
  default: number;
}

export interface ChatParameterChartRangeControl {
  min: number;
  max: number;
  step: number;
  default: number;
}

export interface ChatParameterChartTimeControls {
  minutes_per_job: ChatParameterChartRangeControl;
  startup_minutes: ChatParameterChartRangeControl;
}

export interface ChatMessageBlock {
  block_id: string;
  kind:
    | "text"
    | "parameter_chart"
    | "process"
    | "pyramid"
    | "interactive_lesson"
    | "quick_check"
    | "flashcard"
    | string;
  schema_version: number;
  text?: string;
  fallback: string;
  citation_ids: string[];
  title?: string;
  subtitle?: string;
  parameters?: ChatParameterChartParams;
  control?: ChatParameterChartControl;
  time_controls?: ChatParameterChartTimeControls;
  calculator?: "parallel_equal_jobs_v1" | string;
  unit?: string;
  items?: ChatVisualItem[];
  transitions?: ChatProcessTransition[];
  data?: Record<string, unknown>;
}

export interface ChatSearchConsentProposal {
  kind: "search_consent";
  research_query: string;
  expires_at: number;
}

export interface ChatCalculateProposal {
  kind: "calculate";
  analysis: ChatAnalysisPayload;
  expires_at: number;
}

export interface ChatDraftFeedbackProposal {
  kind: "draft_feedback";
  feedback: CreateTurnFeedbackPayload;
  expires_at: number;
}

export type ChatMessageProposal =
  | ChatSearchConsentProposal
  | ChatCalculateProposal
  | ChatDraftFeedbackProposal;

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  parent_message_id: string | null;
  run_id: string | null;
  revision: number;
  text: string;
  blocks: ChatMessageBlock[];
  citations: ChatCitation[];
  attachment_ids: string[];
  scope: ChatScope;
  created_at: number;
  proposal?: ChatMessageProposal | null;
}

export interface ChatMessageActivityRecord {
  status: ChatRunStatus;
  events: ChatRunEvent[];
}

export interface ChatMessagesResponse {
  items: ChatMessage[];
  next_cursor: string | null;
  conversation: ChatConversation;
  activity?: Record<string, ChatMessageActivityRecord>;
}

export type ChatRunStatus =
  | "pending"
  | "running"
  | "awaiting_approval"
  | "completed"
  | "insufficient_evidence"
  | "cancelled"
  | "failed";

export type ChatBillingStatus =
  | "no_charge"
  | "held"
  | "dispatched"
  | "unknown"
  | "settled"
  | "released";

export interface ChatRunApproval {
  action_id: string;
  revision: number;
  kind?: string;
  category?: "bug" | "idea" | "other" | string;
  text?: string;
  query?: string;
  research_query?: string;
  tool?: string;
  title?: string;
  expires_at?: number;
}

export interface ChatRunClarificationOption {
  id: string;
  label: string;
  recommended: boolean;
}

export interface ChatRunClarification {
  id: string;
  question: string;
  options: ChatRunClarificationOption[];
}

export type ChatClarificationKind = "choice" | "text" | "skip";

export interface SubmitChatClarificationPayload {
  clarification_id: string;
  kind: ChatClarificationKind;
  value: string | null;
}

export interface ChatRunUsageCall {
  step: string;
  operation_id?: string | null;
  billing_status: ChatBillingStatus | string;
  provider_tokens?: number | null;
}

export interface ChatRunUsage {
  billing_period?: string | null;
  reserved_tokens?: number | null;
  held_tokens?: number | null;
  provider_tokens?: number | null;
  plan_charged_tokens?: number | null;
  released_tokens?: number | null;
  available_after?: number | null;
  context_used_tokens?: number | null;
  context_limit_tokens?: number | null;
  calls?: ChatRunUsageCall[];
}

export interface ChatRun {
  run_id: string;
  conversation_id: string;
  message_id: string | null;
  version: number;
  status: ChatRunStatus;
  billing_status: ChatBillingStatus;
  operation_id: string | null;
  is_simulated: boolean;
  reason: string | null;
  usage: ChatRunUsage | null;
  approval: ChatRunApproval | null;
  clarification?: ChatRunClarification | null;
  ticket_id?: string | null;
}

export interface ChatRunEvent {
  event_id: number;
  run_id: string;
  conversation_id?: string;
  type: string;
  timestamp_ms?: number;
  step_id?: number;
  duration_ms?: number;
  sources_count?: number;
  page_number?: number;
  label?: string;
  text?: string;
  delta?: string;
  status?: ChatRunStatus;
  data?: Record<string, unknown>;
}

export interface CreateTurnFeedbackPayload {
  category: "bug" | "idea" | "other";
  text: string;
}

export type ChatVisualRequest = "parameter_chart" | "process" | "pyramid";

export type ChatKnowledgeScope = "auto" | "documents";

export type ChatAnalysisTask =
  | "compare_metrics"
  | "summarize_table"
  | "simulate_parallel_jobs";

export interface ChatAnalysisCompareMetrics {
  task: "compare_metrics";
  parameters: {
    start: number;
    end: number;
    unit: string;
    other_unit: string;
  };
}

export interface ChatAnalysisSummarizeTable {
  task: "summarize_table";
  parameters: {
    values: number[];
    unit: string;
  };
}

export interface ChatAnalysisSimulateParallelJobs {
  task: "simulate_parallel_jobs";
  parameters: {
    jobs: number;
    workers: number;
    startup: number;
    minutes: number;
  };
}

export type ChatAnalysisPayload =
  | ChatAnalysisCompareMetrics
  | ChatAnalysisSummarizeTable
  | ChatAnalysisSimulateParallelJobs;

export const ANALYSIS_MAX_ABS_NUMBER = 1e12;
export const ANALYSIS_MAX_TABLE_VALUES = 100;
export const ANALYSIS_UNIT_REGEX = /^[\p{L}\p{N} %°\/.-]{1,30}$/u;

export function validateAnalysisUnit(raw: string): {
  valid: boolean;
  value: string;
} {
  const clean = raw.normalize("NFC").trim();
  const len = Array.from(clean).length;
  if (len < 1 || len > 30) return { valid: false, value: clean };
  return { valid: ANALYSIS_UNIT_REGEX.test(clean), value: clean };
}

export function parseAnalysisNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)) {
    return null;
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || Math.abs(num) > ANALYSIS_MAX_ABS_NUMBER) {
    return null;
  }
  return num;
}

export function parseAnalysisInt(
  raw: string,
  min: number,
  max: number,
): number | null {
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num < min || num > max) return null;
  return num;
}

export function parseAnalysisTableValues(raw: string): {
  valid: boolean;
  values: number[];
  errorKind?: "empty" | "too_many" | "invalid_number";
} {
  const tokens = raw
    .trim()
    .split(/[\s,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.length === 0) {
    return { valid: false, values: [], errorKind: "empty" };
  }
  if (tokens.length > ANALYSIS_MAX_TABLE_VALUES) {
    return { valid: false, values: [], errorKind: "too_many" };
  }
  const values: number[] = [];
  for (const tok of tokens) {
    const parsed = parseAnalysisNumber(tok);
    if (parsed === null) {
      return { valid: false, values: [], errorKind: "invalid_number" };
    }
    values.push(parsed);
  }
  return { valid: true, values };
}

export function buildAnalysisShortLabel(
  analysis: ChatAnalysisPayload,
  vi: boolean,
): string {
  switch (analysis.task) {
    case "compare_metrics": {
      const { start, end, unit, other_unit } = analysis.parameters;
      const unitPart =
        unit === other_unit ? unit : `${unit} → ${other_unit}`;
      return vi
        ? `So sánh chỉ số: ${start} → ${end} ${unitPart}`
        : `Compare metrics: ${start} → ${end} ${unitPart}`;
    }
    case "summarize_table": {
      const { values, unit } = analysis.parameters;
      return vi
        ? `Tổng hợp bảng (${values.length} giá trị, ${unit})`
        : `Summarize table (${values.length} values, ${unit})`;
    }
    case "simulate_parallel_jobs": {
      const { jobs, workers, startup, minutes } = analysis.parameters;
      return vi
        ? `Mô phỏng ${jobs} tác vụ · ${workers} luồng (${startup}+${minutes} phút)`
        : `Simulate ${jobs} jobs · ${workers} workers (${startup}+${minutes} min)`;
    }
  }
}

export function isValidChatProposal(
  value: unknown,
): value is ChatMessageProposal {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  if (
    typeof candidate.expires_at !== "number" ||
    !Number.isFinite(candidate.expires_at)
  ) {
    return false;
  }
  if (candidate.kind === "search_consent") {
    return (
      typeof candidate.research_query === "string" &&
      candidate.research_query.trim().length > 0
    );
  }
  if (candidate.kind === "draft_feedback") {
    const fb = candidate.feedback as Record<string, unknown> | null | undefined;
    if (!fb || typeof fb !== "object") return false;
    const validCategory =
      fb.category === "bug" ||
      fb.category === "idea" ||
      fb.category === "other";
    return (
      validCategory &&
      typeof fb.text === "string" &&
      fb.text.trim().length > 0
    );
  }
  if (candidate.kind === "calculate") {
    const analysis = candidate.analysis as
      | Record<string, unknown>
      | null
      | undefined;
    if (!analysis || typeof analysis !== "object") return false;
    const params = analysis.parameters as
      | Record<string, unknown>
      | null
      | undefined;
    if (!params || typeof params !== "object") return false;
    if (analysis.task === "compare_metrics") {
      return (
        typeof params.start === "number" &&
        Number.isFinite(params.start) &&
        typeof params.end === "number" &&
        Number.isFinite(params.end) &&
        typeof params.unit === "string" &&
        params.unit.trim().length > 0 &&
        typeof params.other_unit === "string" &&
        params.other_unit.trim().length > 0
      );
    }
    if (analysis.task === "summarize_table") {
      return (
        Array.isArray(params.values) &&
        params.values.length > 0 &&
        params.values.every(
          (v) => typeof v === "number" && Number.isFinite(v),
        ) &&
        typeof params.unit === "string" &&
        params.unit.trim().length > 0
      );
    }
    if (analysis.task === "simulate_parallel_jobs") {
      return (
        typeof params.jobs === "number" &&
        Number.isFinite(params.jobs) &&
        typeof params.workers === "number" &&
        Number.isFinite(params.workers) &&
        typeof params.startup === "number" &&
        Number.isFinite(params.startup) &&
        typeof params.minutes === "number" &&
        Number.isFinite(params.minutes)
      );
    }
  }
  return false;
}

export function isProposalCapabilityEnabled(
  proposal: ChatMessageProposal,
  capabilities: ChatCapabilitiesResponse,
): boolean {
  switch (proposal.kind) {
    case "calculate":
      return capabilities.features.analysis === true;
    case "search_consent":
      return capabilities.features.external_search === true;
    case "draft_feedback":
      return capabilities.features.feedback === true;
  }
}

export function isMessageProposalEligible(params: {
  message: ChatMessage;
  messages: ChatMessage[];
  conversation: ChatConversation | null;
  capabilities: ChatCapabilitiesResponse | null;
  activeRun: ChatRun | null;
  submitting: boolean;
  hasPendingRetry: boolean;
  nowSeconds?: number;
}): boolean {
  const {
    message,
    messages,
    conversation,
    capabilities,
    activeRun,
    submitting,
    hasPendingRetry,
  } = params;

  if (!capabilities || !capabilities.enabled) return false;
  if (message.role !== "assistant") return false;
  if (!isValidChatProposal(message.proposal)) return false;
  if (
    typeof message.revision !== "number" ||
    !Number.isInteger(message.revision) ||
    message.revision < 1
  ) {
    return false;
  }
  if (submitting || hasPendingRetry) return false;
  if (activeRun && !isTerminalRunStatus(activeRun.status)) return false;
  if (conversation?.active_run_id) return false;

  if (messages.length === 0) return false;
  const lastMsg = messages[messages.length - 1];
  if (lastMsg.id !== message.id || lastMsg.revision !== message.revision) {
    return false;
  }
  if (
    conversation?.last_message_id &&
    conversation.last_message_id !== message.id
  ) {
    return false;
  }
  if (messages.length > 1 && message.parent_message_id !== null) {
    const prevMsg = messages[messages.length - 2];
    if (prevMsg.id !== message.parent_message_id) {
      return false;
    }
  }
  if (!isProposalCapabilityEnabled(message.proposal, capabilities)) {
    return false;
  }
  const nowSeconds = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (message.proposal.expires_at <= nowSeconds) {
    return false;
  }
  return true;
}

export function buildProposalActionLabel(
  proposal: ChatMessageProposal,
  vi: boolean,
): string {
  switch (proposal.kind) {
    case "calculate":
      return buildAnalysisShortLabel(proposal.analysis, vi);
    case "search_consent": {
      const q = proposal.research_query.trim();
      const shortQ = Array.from(q).slice(0, 120).join("");
      return vi
        ? `Xác nhận tra cứu nguồn ngoài: ${shortQ}`
        : `Review external lookup: ${shortQ}`;
    }
    case "draft_feedback": {
      const cat =
        proposal.feedback.category === "bug"
          ? vi
            ? "lỗi"
            : "bug"
          : proposal.feedback.category === "idea"
            ? vi
              ? "ý tưởng"
              : "idea"
            : vi
              ? "khác"
              : "other";
      return vi
        ? `Xác nhận bản nháp góp ý (${cat})`
        : `Review feedback draft (${cat})`;
    }
  }
}

export function buildProposalTurnPayload(
  message: ChatMessage,
  proposal: ChatMessageProposal,
  vi: boolean,
): CreateChatTurnPayload {
  const base: CreateChatTurnPayload = {
    text: buildProposalActionLabel(proposal, vi),
    proposal_revision: message.revision,
    parent_message_id: message.id,
    scope: { type: "none" },
  };
  switch (proposal.kind) {
    case "calculate":
      return {
        ...base,
        mode: "analysis",
        analysis: proposal.analysis,
      };
    case "search_consent":
      return {
        ...base,
        external_search: true,
        research_query: proposal.research_query,
      };
    case "draft_feedback":
      return {
        ...base,
        feedback: proposal.feedback,
      };
  }
}

export interface CreateChatTurnPayload {
  text: string;
  parent_message_id: string | null;
  scope: ChatScope;
  proposal_revision?: number;
  model?: string;
  reasoning?: string | null;
  mode?: "standard" | "multi_agent" | "analysis" | string;
  annotations?: ChatAnnotation[];
  attachment_ids?: string[];
  external_search?: boolean;
  research_query?: string;
  knowledge_scope?: "documents";
  feedback?: CreateTurnFeedbackPayload;
  visual?: ChatVisualRequest;
  analysis?: ChatAnalysisPayload;
  confirm_images?: boolean;
}

export interface ChatMemoryItem {
  id: string;
  text: string;
}

export interface ChatMemoryState {
  enabled: boolean;
  revision: number;
  used_chars: number;
  limit_chars: number;
  item_limit: number;
  items: ChatMemoryItem[];
}

export interface ChatAttachmentUploadResponse {
  id: string;
  width: number;
  height: number;
  mime: string;
  size: number;
}

export interface ChatEvidenceItem {
  id: string;
  message_id: string;
  citation_id: string;
  text: string;
  label: string;
}

export interface ChatStudyMatrixRow {
  id: string;
  label: string;
  text: string;
}

export interface ChatStudyQuestion {
  id: string;
  prompt: string;
  answer: string;
  explanation: string;
}

export interface ChatStudyResponse {
  matrix: ChatStudyMatrixRow[];
  questions: ChatStudyQuestion[];
}

export interface AdminFeedbackItem {
  id: string;
  ticket_id?: string;
  category: string;
  text: string;
  status?: string;
  created_at?: number;
}

export const TERMINAL_RUN_STATUSES = new Set<ChatRunStatus>([
  "completed",
  "insufficient_evidence",
  "cancelled",
  "failed",
]);

export function isTerminalRunStatus(status: ChatRunStatus): boolean {
  return TERMINAL_RUN_STATUSES.has(status);
}

export function generateChatIdempotencyKey(prefix = "chat"): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, "")}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Normalizes text via Unicode NFC, trims whitespace, and counts Unicode code points
 * (NOT UTF-16 code units), matching contract requirement for memory & annotations.
 */
export function normalizeNfcTrim(text: string): string {
  return text.normalize("NFC").trim();
}

export function countCodePoints(text: string): number {
  return Array.from(text).length;
}

/**
 * Converts a UTF-16 string index (e.g. from DOM Selection / textarea) into
 * a Unicode code-point offset on the NFC-normalized string.
 */
export function utf16OffsetToCodePointOffset(
  source: string,
  utf16Offset: number,
): number {
  const clamped = Math.max(0, Math.min(source.length, utf16Offset));
  return Array.from(source.slice(0, clamped)).length;
}

export function sliceByCodePoints(
  source: string,
  start?: number,
  end?: number,
): string {
  const cps = Array.from(source);
  const s = start === undefined ? 0 : Math.max(0, Math.min(cps.length, start));
  const e =
    end === undefined ? cps.length : Math.max(s, Math.min(cps.length, end));
  return cps.slice(s, e).join("");
}

/* ========================= API Calls ========================= */

export async function fetchChatCapabilities(
  signal?: AbortSignal,
): Promise<ChatCapabilitiesResponse> {
  return apiFetch<ChatCapabilitiesResponse>("/api/chat/capabilities", {
    signal,
    skipWorkspaceNotify: true,
  });
}

export async function listChatConversations(
  params: { archived?: boolean; limit?: number; cursor?: string | null } = {},
  signal?: AbortSignal,
): Promise<ChatConversationListResponse> {
  const sp = new URLSearchParams();
  sp.set("archived", String(params.archived === true));
  sp.set("limit", String(params.limit ?? 30));
  if (params.cursor) sp.set("cursor", params.cursor);
  return apiFetch<ChatConversationListResponse>(
    `/api/chat/conversations?${sp.toString()}`,
    { signal, skipWorkspaceNotify: true },
  );
}

export async function fetchChatConversation(
  conversationId: string,
  signal?: AbortSignal,
): Promise<ChatConversation> {
  return apiFetch<ChatConversation>(
    `/api/chat/conversations/${encodeURIComponent(conversationId)}`,
    { signal, skipWorkspaceNotify: true },
  );
}

export async function createChatConversation(
  payload: { temporary?: boolean } = {},
  options: {
    idempotencyKey?: string;
    csrfToken?: string;
    signal?: AbortSignal;
  } = {},
): Promise<ChatConversation> {
  const body = payload.temporary ? { temporary: true } : {};
  return apiFetch<ChatConversation>("/api/chat/conversations", {
    method: "POST",
    headers: {
      "Idempotency-Key":
        options.idempotencyKey || generateChatIdempotencyKey("conv"),
    },
    body: JSON.stringify(body),
    csrfToken: options.csrfToken,
    signal: options.signal,
    skipWorkspaceNotify: true,
  });
}

export async function patchChatConversation(
  conversationId: string,
  payload: {
    revision: number;
    title?: string;
    pinned?: boolean;
    archived?: boolean;
  },
  options: {
    idempotencyKey?: string;
    csrfToken?: string;
    signal?: AbortSignal;
  } = {},
): Promise<ChatConversation> {
  return apiFetch<ChatConversation>(
    `/api/chat/conversations/${encodeURIComponent(conversationId)}`,
    {
      method: "PATCH",
      headers: {
        "Idempotency-Key":
          options.idempotencyKey || generateChatIdempotencyKey("conv_patch"),
      },
      body: JSON.stringify(payload),
      csrfToken: options.csrfToken,
      signal: options.signal,
      skipWorkspaceNotify: true,
    },
  );
}

export async function deleteChatConversation(
  conversationId: string,
  payload: { revision: number; confirmed: true },
  options: {
    idempotencyKey?: string;
    csrfToken?: string;
    signal?: AbortSignal;
  } = {},
): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(
    `/api/chat/conversations/${encodeURIComponent(conversationId)}`,
    {
      method: "DELETE",
      headers: {
        "Idempotency-Key":
          options.idempotencyKey || generateChatIdempotencyKey("conv_del"),
      },
      body: JSON.stringify(payload),
      csrfToken: options.csrfToken,
      signal: options.signal,
      skipWorkspaceNotify: true,
    },
  );
}

export interface ChatQuickCheckChoicesResponse {
  choices: Record<string, number>;
}

export interface ChatQuickCheckChoiceResult {
  choice: number;
  passed: boolean;
}

export async function fetchChatQuickCheckChoices(
  conversationId: string,
  messageId: string,
  signal?: AbortSignal,
): Promise<ChatQuickCheckChoicesResponse> {
  return apiFetch<ChatQuickCheckChoicesResponse>(
    `/api/chat/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/quick-check-choices`,
    { signal, skipWorkspaceNotify: true },
  );
}

export async function saveChatQuickCheckChoice(
  conversationId: string,
  messageId: string,
  blockId: string,
  payload: { choice: number },
  options: {
    csrfToken?: string;
    signal?: AbortSignal;
  } = {},
): Promise<ChatQuickCheckChoiceResult> {
  return apiFetch<ChatQuickCheckChoiceResult>(
    `/api/chat/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/quick-check-choices/${encodeURIComponent(blockId)}`,
    {
      method: "PUT",
      body: JSON.stringify({ choice: payload.choice }),
      csrfToken: options.csrfToken,
      signal: options.signal,
      skipWorkspaceNotify: true,
    },
  );
}

export async function fetchChatMessages(
  conversationId: string,
  params: { limit?: number; cursor?: string | null } = {},
  signal?: AbortSignal,
): Promise<ChatMessagesResponse> {
  const sp = new URLSearchParams();
  sp.set("limit", String(params.limit ?? 50));
  if (params.cursor) sp.set("cursor", params.cursor);
  return apiFetch<ChatMessagesResponse>(
    `/api/chat/conversations/${encodeURIComponent(conversationId)}/messages?${sp.toString()}`,
    { signal, skipWorkspaceNotify: true },
  );
}

export async function createChatTurn(
  conversationId: string,
  payload: CreateChatTurnPayload,
  options: {
    idempotencyKey: string;
    csrfToken?: string;
    signal?: AbortSignal;
  },
): Promise<ChatRun> {
  return apiFetch<ChatRun>(
    `/api/chat/conversations/${encodeURIComponent(conversationId)}/turns`,
    {
      method: "POST",
      headers: {
        "Idempotency-Key": options.idempotencyKey,
      },
      body: JSON.stringify(payload),
      csrfToken: options.csrfToken,
      signal: options.signal,
    },
  );
}

export async function fetchChatRun(
  runId: string,
  signal?: AbortSignal,
): Promise<ChatRun> {
  return apiFetch<ChatRun>(`/api/chat/runs/${encodeURIComponent(runId)}`, {
    signal,
    skipWorkspaceNotify: true,
  });
}

export async function cancelChatRun(
  runId: string,
  options: {
    idempotencyKey?: string;
    csrfToken?: string;
    signal?: AbortSignal;
  } = {},
): Promise<ChatRun> {
  return apiFetch<ChatRun>(
    `/api/chat/runs/${encodeURIComponent(runId)}/cancel`,
    {
      method: "POST",
      headers: {
        "Idempotency-Key":
          options.idempotencyKey || generateChatIdempotencyKey("cancel"),
      },
      body: JSON.stringify({}),
      csrfToken: options.csrfToken,
      signal: options.signal,
    },
  );
}

export async function reviseChatResearchQuery(
  runId: string,
  payload: { action_id: string; revision: number; query: string },
  options: { idempotencyKey: string; csrfToken?: string },
): Promise<ChatRun> {
  return apiFetch<ChatRun>(
    `/api/chat/runs/${encodeURIComponent(runId)}/research-query`,
    {
      method: "PATCH",
      headers: { "Idempotency-Key": options.idempotencyKey },
      body: JSON.stringify(payload),
      csrfToken: options.csrfToken,
    },
  );
}

export async function decideChatRunAction(
  runId: string,
  payload: {
    action_id: string;
    revision: number;
    decision: "approve" | "reject";
  },
  options: {
    idempotencyKey: string;
    csrfToken?: string;
    signal?: AbortSignal;
  },
): Promise<ChatRun> {
  const query = payload.decision === "approve" ? "?background=true" : "";
  return apiFetch<ChatRun>(
    `/api/chat/runs/${encodeURIComponent(runId)}/decisions${query}`,
    {
      method: "POST",
      headers: {
        "Idempotency-Key": options.idempotencyKey,
      },
      body: JSON.stringify(payload),
      csrfToken: options.csrfToken,
      signal: options.signal,
    },
  );
}

export async function submitChatRunClarification(
  runId: string,
  payload: SubmitChatClarificationPayload,
  options: {
    idempotencyKey: string;
    csrfToken?: string;
    signal?: AbortSignal;
  },
): Promise<ChatRun> {
  return apiFetch<ChatRun>(
    `/api/chat/runs/${encodeURIComponent(runId)}/clarification`,
    {
      method: "POST",
      headers: {
        "Idempotency-Key": options.idempotencyKey,
      },
      body: JSON.stringify(payload),
      csrfToken: options.csrfToken,
      signal: options.signal,
    },
  );
}

export async function resolveChatCitation(
  messageId: string,
  citationId: string,
  signal?: AbortSignal,
): Promise<QaResolvedCitationHit> {
  return apiFetch<QaResolvedCitationHit>(
    `/api/chat/messages/${encodeURIComponent(messageId)}/citations/${encodeURIComponent(citationId)}`,
    { signal, skipWorkspaceNotify: true },
  );
}

/**
 * Streaming SSE reader for GET /api/chat/runs/{id}/events?after={after}[&live=true].
 * - Preserves finite default when `live` is omitted/false; uses live SSE when `live: true`.
 * - Uses fetch() + ReadableStream reader so cookies, AbortController, and Last-Event-ID work consistently.
 * - Updates per complete SSE frame before EOF; ignores heartbeat comments (`: ...`).
 * - Never dispatches POST; strictly validates event_id, run_id & type; strips unvalidated deltas/thoughts.
 */
export async function readChatRunEventBatch(
  runId: string,
  options: {
    after: number;
    live?: boolean;
    signal: AbortSignal;
    onEvent: (event: ChatRunEvent) => void;
  },
): Promise<{ lastEventId: number; sawTerminalEvent: boolean }> {
  const headers = new Headers({
    Accept: "text/event-stream",
  });
  if (options.after > 0) {
    headers.set("Last-Event-ID", String(options.after));
  }
  const sp = new URLSearchParams();
  sp.set("after", String(options.after));
  if (options.live) {
    sp.set("live", "true");
  }
  const response = await fetch(
    `/api/chat/runs/${encodeURIComponent(runId)}/events?${sp.toString()}`,
    {
      method: "GET",
      headers,
      credentials: "include",
      cache: "no-store",
      signal: options.signal,
    },
  );

  if (!response.ok) {
    let code = "request_failed";
    let message = `SSE failed (${response.status})`;
    try {
      const payload = await response.json();
      if (payload?.detail && typeof payload.detail === "object") {
        code = payload.detail.code ?? code;
        message = payload.detail.message ?? message;
      } else if (typeof payload?.detail === "string") {
        message = payload.detail;
      }
    } catch {
      // Ignore non-JSON body
    }
    throw new ApiError(response.status, code, message);
  }

  let lastEventId = options.after;
  let sawTerminalEvent = false;

  const body = response.body;
  if (!body) {
    return { lastEventId, sawTerminalEvent };
  }

  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  const onAbort = () => {
    void reader.cancel().catch(() => {});
  };
  if (options.signal.aborted) {
    onAbort();
    return { lastEventId, sawTerminalEvent };
  }
  options.signal.addEventListener("abort", onAbort, { once: true });

  const processFrame = (rawFrame: string) => {
    if (options.signal.aborted) return;
    const lines = rawFrame.split(/\r?\n/);
    let idStr = "";
    let eventName = "";
    const dataLines: string[] = [];
    for (const line of lines) {
      if (!line || line.startsWith(":")) continue;
      if (line.startsWith("id:")) {
        idStr = line.slice(3).trim();
      } else if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (!dataLines.length) return;
    try {
      const parsed = JSON.parse(dataLines.join("\n")) as Partial<ChatRunEvent>;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return;
      }
      const eventId =
        typeof parsed.event_id === "number"
          ? parsed.event_id
          : Number.parseInt(idStr, 10);
      if (
        !Number.isInteger(eventId) ||
        eventId <= 0 ||
        eventId <= lastEventId
      ) {
        return; // Strictly ignore duplicate / out-of-order / invalid event IDs
      }
      if (typeof parsed.run_id !== "string" || parsed.run_id !== runId) {
        return; // Strictly ignore missing or mismatched run_id
      }
      const rawType =
        typeof parsed.type === "string" && parsed.type.trim()
          ? parsed.type.trim()
          : eventName.trim();
      if (!rawType) return;

      // Never pass unvalidated deltas, model thoughts, raw labels, or private data fields to UI.
      const timestampMs =
        typeof parsed.timestamp_ms === "number" &&
        Number.isFinite(parsed.timestamp_ms) &&
        parsed.timestamp_ms > 0
          ? Math.trunc(parsed.timestamp_ms)
          : undefined;
      const stepId =
        typeof parsed.step_id === "number" &&
        Number.isSafeInteger(parsed.step_id) &&
        parsed.step_id >= 0
          ? parsed.step_id
          : undefined;
      const durationMs =
        typeof parsed.duration_ms === "number" &&
        Number.isFinite(parsed.duration_ms) &&
        parsed.duration_ms >= 0
          ? Math.round(parsed.duration_ms)
          : undefined;
      const sourcesCount =
        typeof parsed.sources_count === "number" &&
        Number.isSafeInteger(parsed.sources_count) &&
        parsed.sources_count >= 0
          ? parsed.sources_count
          : undefined;
      const pageNumber =
        typeof parsed.page_number === "number" &&
        Number.isSafeInteger(parsed.page_number) &&
        parsed.page_number >= 1
          ? parsed.page_number
          : undefined;

      const ev: ChatRunEvent = {
        event_id: eventId,
        run_id: parsed.run_id,
        ...(typeof parsed.conversation_id === "string"
          ? { conversation_id: parsed.conversation_id }
          : {}),
        type: rawType,
        ...(timestampMs !== undefined ? { timestamp_ms: timestampMs } : {}),
        ...(stepId !== undefined ? { step_id: stepId } : {}),
        ...(durationMs !== undefined ? { duration_ms: durationMs } : {}),
        ...(sourcesCount !== undefined ? { sources_count: sourcesCount } : {}),
        ...(pageNumber !== undefined ? { page_number: pageNumber } : {}),
      };
      lastEventId = eventId;
      if (
        ev.type === "run.completed" ||
        ev.type === "run.failed" ||
        ev.type === "run.cancelled" ||
        ev.type === "run.insufficient_evidence" ||
        ev.type === "approval.required" ||
        ev.type === "clarification.required" ||
        ev.type === "run.awaiting_approval"
      ) {
        sawTerminalEvent = true;
      }
      options.onEvent(ev);
    } catch {
      // Ignore malformed SSE JSON payload
    }
  };

  try {
    while (!options.signal.aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split(/\r?\n\r?\n/);
      buffer = parts.pop() ?? "";
      for (const frame of parts) {
        if (options.signal.aborted) break;
        if (frame.trim()) processFrame(frame);
      }
      if (sawTerminalEvent) {
        void reader.cancel().catch(() => {});
        break;
      }
    }
    if (!options.signal.aborted && !sawTerminalEvent) {
      buffer += decoder.decode();
      if (buffer.trim()) {
        processFrame(buffer);
      }
    }
  } finally {
    options.signal.removeEventListener("abort", onAbort);
    try {
      reader.releaseLock();
    } catch {
      // Reader already released
    }
  }

  return { lastEventId, sawTerminalEvent };
}

/* ========================= Memory & Preferences ========================= */

export async function fetchChatMemory(
  signal?: AbortSignal,
): Promise<ChatMemoryState> {
  return apiFetch<ChatMemoryState>("/api/chat/memory", {
    signal,
    skipWorkspaceNotify: true,
  });
}

export async function patchChatPreferences(
  payload: { revision: number; enabled: boolean },
  options: {
    idempotencyKey?: string;
    csrfToken?: string;
    signal?: AbortSignal;
  } = {},
): Promise<ChatMemoryState> {
  return apiFetch<ChatMemoryState>("/api/chat/preferences", {
    method: "PATCH",
    headers: {
      "Idempotency-Key":
        options.idempotencyKey || generateChatIdempotencyKey("pref"),
    },
    body: JSON.stringify(payload),
    csrfToken: options.csrfToken,
    signal: options.signal,
    skipWorkspaceNotify: true,
  });
}

export async function createChatMemoryItem(
  payload: { revision: number; text: string },
  options: {
    idempotencyKey?: string;
    csrfToken?: string;
    signal?: AbortSignal;
  } = {},
): Promise<ChatMemoryState> {
  return apiFetch<ChatMemoryState>("/api/chat/memory", {
    method: "POST",
    headers: {
      "Idempotency-Key":
        options.idempotencyKey || generateChatIdempotencyKey("mem_add"),
    },
    body: JSON.stringify(payload),
    csrfToken: options.csrfToken,
    signal: options.signal,
    skipWorkspaceNotify: true,
  });
}

export async function patchChatMemoryItem(
  itemId: string,
  payload: { revision: number; text: string },
  options: {
    idempotencyKey?: string;
    csrfToken?: string;
    signal?: AbortSignal;
  } = {},
): Promise<ChatMemoryState> {
  return apiFetch<ChatMemoryState>(
    `/api/chat/memory/${encodeURIComponent(itemId)}`,
    {
      method: "PATCH",
      headers: {
        "Idempotency-Key":
          options.idempotencyKey || generateChatIdempotencyKey("mem_edit"),
      },
      body: JSON.stringify(payload),
      csrfToken: options.csrfToken,
      signal: options.signal,
      skipWorkspaceNotify: true,
    },
  );
}

export async function deleteChatMemoryItem(
  itemId: string,
  payload: { revision: number },
  options: {
    idempotencyKey?: string;
    csrfToken?: string;
    signal?: AbortSignal;
  } = {},
): Promise<ChatMemoryState> {
  return apiFetch<ChatMemoryState>(
    `/api/chat/memory/${encodeURIComponent(itemId)}`,
    {
      method: "DELETE",
      headers: {
        "Idempotency-Key":
          options.idempotencyKey || generateChatIdempotencyKey("mem_del"),
      },
      body: JSON.stringify(payload),
      csrfToken: options.csrfToken,
      signal: options.signal,
      skipWorkspaceNotify: true,
    },
  );
}

export async function clearAllChatMemory(
  payload: { revision: number; confirmed: true },
  options: {
    idempotencyKey?: string;
    csrfToken?: string;
    signal?: AbortSignal;
  } = {},
): Promise<ChatMemoryState> {
  return apiFetch<ChatMemoryState>("/api/chat/memory", {
    method: "DELETE",
    headers: {
      "Idempotency-Key":
        options.idempotencyKey || generateChatIdempotencyKey("mem_clear"),
    },
    body: JSON.stringify(payload),
    csrfToken: options.csrfToken,
    signal: options.signal,
    skipWorkspaceNotify: true,
  });
}

/* ========================= Attachments ========================= */

export async function uploadChatAttachment(
  file: File,
  options: {
    idempotencyKey?: string;
    csrfToken?: string;
    signal?: AbortSignal;
  } = {},
): Promise<ChatAttachmentUploadResponse> {
  const form = new FormData();
  form.append("file", file, file.name || "image.png");
  return apiFetch<ChatAttachmentUploadResponse>("/api/chat/attachments", {
    method: "POST",
    headers: {
      "Idempotency-Key":
        options.idempotencyKey || generateChatIdempotencyKey("att_up"),
    },
    body: form,
    csrfToken: options.csrfToken,
    signal: options.signal,
    skipWorkspaceNotify: true,
  });
}

export function chatAttachmentUrl(attachmentId: string): string {
  return `/api/chat/attachments/${encodeURIComponent(attachmentId)}`;
}

export async function fetchChatAttachmentBlob(
  attachmentId: string,
  signal?: AbortSignal,
): Promise<Blob> {
  const response = await fetch(chatAttachmentUrl(attachmentId), {
    method: "GET",
    credentials: "include",
    cache: "no-store",
    signal,
  });
  if (!response.ok) {
    throw new ApiError(
      response.status,
      "ATTACHMENT_FETCH_FAILED",
      `Không thể tải ảnh đính kèm (${response.status}).`,
    );
  }
  return response.blob();
}

export async function deleteChatAttachment(
  attachmentId: string,
  options: {
    idempotencyKey?: string;
    csrfToken?: string;
    signal?: AbortSignal;
  } = {},
): Promise<{ ok: boolean }> {
  const headers = new Headers({
    Accept: "application/json",
    "Idempotency-Key":
      options.idempotencyKey || generateChatIdempotencyKey("att_del"),
  });
  const csrf = options.csrfToken || readCsrfCookie();
  if (csrf) headers.set("X-CSRF-Token", csrf);

  const response = await fetch(
    `/api/chat/attachments/${encodeURIComponent(attachmentId)}`,
    {
      method: "DELETE",
      headers,
      credentials: "include",
      cache: "no-store",
      signal: options.signal,
    },
  );
  if (!response.ok) {
    throw new ApiError(
      response.status,
      "ATTACHMENT_DELETE_FAILED",
      `Không thể xóa tệp đính kèm (${response.status}).`,
    );
  }
  try {
    return (await response.json()) as { ok: boolean };
  } catch {
    return { ok: true };
  }
}

export async function measureImageDimensions(
  file: File,
): Promise<{ width: number; height: number }> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      const dims = { width: bitmap.width, height: bitmap.height };
      bitmap.close();
      return dims;
    } catch {
      // Fallback to HTMLImageElement
    }
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const dims = { width: img.naturalWidth, height: img.naturalHeight };
      URL.revokeObjectURL(url);
      resolve(dims);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Invalid image file"));
    };
    img.src = url;
  });
}

/* ========================= Evidence & Study ========================= */

export async function fetchChatEvidence(
  signal?: AbortSignal,
): Promise<{ items: ChatEvidenceItem[] }> {
  return apiFetch<{ items: ChatEvidenceItem[] }>("/api/chat/evidence", {
    signal,
    skipWorkspaceNotify: true,
  });
}

export async function saveChatEvidence(
  payload: { message_id: string; citation_id: string },
  options: {
    idempotencyKey?: string;
    csrfToken?: string;
    signal?: AbortSignal;
  } = {},
): Promise<ChatEvidenceItem> {
  return apiFetch<ChatEvidenceItem>("/api/chat/evidence", {
    method: "POST",
    headers: {
      "Idempotency-Key":
        options.idempotencyKey || generateChatIdempotencyKey("ev_add"),
    },
    body: JSON.stringify(payload),
    csrfToken: options.csrfToken,
    signal: options.signal,
    skipWorkspaceNotify: true,
  });
}

export async function deleteChatEvidence(
  evidenceId: string,
  options: {
    idempotencyKey?: string;
    csrfToken?: string;
    signal?: AbortSignal;
  } = {},
): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(
    `/api/chat/evidence/${encodeURIComponent(evidenceId)}`,
    {
      method: "DELETE",
      headers: {
        "Idempotency-Key":
          options.idempotencyKey || generateChatIdempotencyKey("ev_del"),
      },
      csrfToken: options.csrfToken,
      signal: options.signal,
      skipWorkspaceNotify: true,
    },
  );
}

export async function generateChatStudy(
  payload: { ids: string[] },
  options: {
    idempotencyKey?: string;
    csrfToken?: string;
    signal?: AbortSignal;
  } = {},
): Promise<ChatStudyResponse> {
  return apiFetch<ChatStudyResponse>("/api/chat/study", {
    method: "POST",
    headers: {
      "Idempotency-Key":
        options.idempotencyKey || generateChatIdempotencyKey("study"),
    },
    body: JSON.stringify(payload),
    csrfToken: options.csrfToken,
    signal: options.signal,
    skipWorkspaceNotify: true,
  });
}

/* ========================= Admin Feedback Inbox ========================= */

export async function fetchAdminFeedback(
  signal?: AbortSignal,
): Promise<{ items: AdminFeedbackItem[] }> {
  return apiFetch<{ items: AdminFeedbackItem[] }>("/api/admin/feedback", {
    signal,
    skipWorkspaceNotify: true,
  });
}
