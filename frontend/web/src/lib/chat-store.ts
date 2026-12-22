import {
  ApiError,
  type QaResolvedCitationHit,
  type QaSelectionItem,
} from "./api";
import {
  applyAllowlistedRunEvent,
  createEmptyRunActivity,
  getActivityEventLabel,
  mergeRunActivityMaps,
  parseServerActivityMap,
  type ChatRunActivity,
} from "./chat-activity";
import {
  ANNOTATION_MAX_NOTE_LENGTH,
  type ChatAnalysisPayload,
  type ChatAnnotation,
  type ChatAttachmentUploadResponse,
  type ChatCapabilitiesResponse,
  type ChatClarificationKind,
  type ChatConversation,
  type ChatEvidenceItem,
  type ChatKnowledgeScope,
  type ChatMemoryState,
  type ChatMessage,
  type ChatMessageProposal,
  type ChatRun,
  type ChatRunEvent,
  type ChatScope,
  type ChatStudyResponse,
  type ChatVisualRequest,
  type CreateChatTurnPayload,
  type CreateTurnFeedbackPayload,
  buildAnalysisShortLabel,
  buildProposalTurnPayload,
  cancelChatRun,
  clearAllChatMemory,
  countCodePoints,
  createChatConversation,
  createChatMemoryItem,
  createChatTurn,
  decideChatRunAction,
  reviseChatResearchQuery,
  deleteChatAttachment,
  deleteChatConversation,
  deleteChatEvidence,
  deleteChatMemoryItem,
  fetchChatCapabilities,
  fetchChatConversation,
  fetchChatEvidence,
  fetchChatMemory,
  fetchChatMessages,
  fetchChatQuickCheckChoices,
  fetchChatRun,
  generateChatIdempotencyKey,
  generateChatStudy,
  isMessageProposalEligible,
  isTerminalRunStatus,
  isValidChatProposal,
  listChatConversations,
  measureImageDimensions,
  normalizeNfcTrim,
  patchChatConversation,
  patchChatMemoryItem,
  patchChatPreferences,
  readChatRunEventBatch,
  resolveChatCitation,
  saveChatEvidence,
  saveChatQuickCheckChoice,
  submitChatRunClarification,
  uploadChatAttachment,
} from "./chat-api";
import type { PdfHighlightTarget } from "./translation-context";

export interface ChatDraftQuote {
  id: string;
  annotation: ChatAnnotation;
  sourceKind: "ai_quote" | "visual_element";
  originalExcerpt: string;
  note: string;
  label?: string;
}

export interface ChatPendingAttachment {
  localId: string;
  attachmentId: string | null;
  filename: string;
  mime: string;
  size: number;
  width: number;
  height: number;
  previewUrl: string;
  status: "uploading" | "ready" | "error";
  error?: string;
}

export interface ChatPendingTurnRetry {
  conversationId: string;
  idempotencyKey: string;
  payload: CreateChatTurnPayload;
}

export interface ChatPendingDecisionRetry {
  runId: string;
  actionId: string;
  revision: number;
  decision: "approve" | "reject";
  idempotencyKey: string;
}

export interface ChatVerifiedCitation {
  messageId: string;
  citationId: string;
  hit: QaResolvedCitationHit;
}

export interface ChatReaderReturnState {
  notebookId: string;
  documentId: string;
  documentVersionId: string;
  documentTitle?: string;
  pageNumber: number;
  zoom: number;
  scrollTop?: number;
  highlight: PdfHighlightTarget | null;
}

export interface ChatPracticeItemState {
  selectedChoice?: number | null;
  showHint?: boolean;
  revealed?: boolean;
  selfGrade?: "again" | "known" | null;
}

export interface ChatClarificationDraft {
  key: string;
  optionId: string | null;
  customText: string;
  dismissed: boolean;
}

export interface ChatErrorBanner {
  code?: string;
  status?: number;
  message: string;
  retryable?: boolean;
}

export interface ChatStoreSnapshot {
  userId: string | null;
  capabilitiesStatus: "idle" | "loading" | "ready" | "disabled" | "unavailable";
  capabilities: ChatCapabilitiesResponse | null;
  capabilityNotice: string | null;

  // Conversation history
  conversations: ChatConversation[];
  conversationsNextCursor: string | null;
  conversationsLoading: boolean;
  archivedFilter: boolean;
  historySearch: string;

  // Active conversation & messages
  activeConversationId: string | null;
  activeConversation: ChatConversation | null;
  messages: ChatMessage[];
  messagesNextCursor: string | null;
  messagesLoading: boolean;
  loadingOlderMessages: boolean;

  // Active run & live activity
  activeRun: ChatRun | null;
  runsById: Record<string, ChatRun>;
  runActivity: ChatRunActivity | null;
  runActivityByRunId: Record<string, ChatRunActivity>;
  progressLabel: string | null;
  streamingText: string;
  lastEventId: number;
  submitting: boolean;
  cancelling: boolean;
  decidingActionId: string | null;
  submittingClarificationId: string | null;

  // Composer state (shared across Full Chat & Reader!)
  draftText: string;
  clarificationDraft: ChatClarificationDraft | null;
  selectedModel: string;
  selectedReasoning: string | null;
  selectedMode: "standard" | "multi_agent" | "analysis";
  externalSearch: boolean;
  researchQuery: string;
  knowledgeScope: ChatKnowledgeScope;
  temporaryMode: boolean;
  requestedVisual: ChatVisualRequest | null;
  scope: ChatScope;
  scopeLabel: string | null;
  quotes: ChatDraftQuote[];
  attachments: ChatPendingAttachment[];

  // Retry & errors
  pendingTurnRetry: ChatPendingTurnRetry | null;
  pendingDecisionRetry: ChatPendingDecisionRetry | null;
  error: ChatErrorBanner | null;
  toast: string | null;

  // Citations & right drawer
  resolvingCitationKey: string | null;
  verifiedCitation: ChatVerifiedCitation | null;
  revokedCitationKeys: string[];

  // Memory
  memory: ChatMemoryState | null;
  memoryLoading: boolean;
  memoryBusy: boolean;
  memoryError: string | null;

  // Evidence & Study
  evidence: ChatEvidenceItem[];
  evidenceLoading: boolean;
  evidenceBusy: boolean;
  studyResult: ChatStudyResponse | null;
  studyLoading: boolean;
  evidenceError: string | null;

  // Reader <-> Full Chat handoff
  readerReturn: ChatReaderReturnState | null;

  // Active learning progress (in-memory only: survives sidebar toggle & Expand/Return, resets on reload)
  practiceStateByKey: Record<string, ChatPracticeItemState>;
}

const READER_RETURN_STORAGE_KEY = "lexora_chat_reader_return_v1";
const READER_CONV_STORAGE_KEY = "lexora_chat_reader_conv_v1";
const READER_CONV_MAX_ENTRIES = 20;
const PENDING_CLARIFICATION_DRAFT_STORAGE_KEY =
  "lexora_chat_pending_clarification_draft_v1";

interface StoredPendingClarificationDraft {
  userId: string;
  runId: string;
  clarificationId: string;
  clarificationDraft: ChatClarificationDraft | null;
  composerDraftText: string;
}

function clearStoredPendingClarificationDraft() {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(PENDING_CLARIFICATION_DRAFT_STORAGE_KEY);
  } catch {
    // Ignore storage unavailability
  }
}

function pruneStoredPendingClarificationDraftForUser(userId: string) {
  if (typeof window === "undefined" || !userId) return;
  try {
    const raw = window.sessionStorage.getItem(
      PENDING_CLARIFICATION_DRAFT_STORAGE_KEY,
    );
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || parsed.userId !== userId) {
      clearStoredPendingClarificationDraft();
    }
  } catch {
    clearStoredPendingClarificationDraft();
  }
}

function readStoredPendingClarificationDraft(
  userId: string,
  runId: string,
  clarificationId: string,
): StoredPendingClarificationDraft | null {
  if (typeof window === "undefined" || !userId || !runId || !clarificationId) {
    return null;
  }
  try {
    const raw = window.sessionStorage.getItem(
      PENDING_CLARIFICATION_DRAFT_STORAGE_KEY,
    );
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || parsed.userId !== userId) {
      clearStoredPendingClarificationDraft();
      return null;
    }
    if (
      parsed.runId !== runId ||
      parsed.clarificationId !== clarificationId
    ) {
      return null;
    }
    const expectedKey = `${runId}:${clarificationId}`;
    let clarificationDraft: ChatClarificationDraft | null = null;
    const rawDraft = parsed.clarificationDraft;
    if (rawDraft && typeof rawDraft === "object" && !Array.isArray(rawDraft)) {
      const d = rawDraft as Record<string, unknown>;
      if (d.key === expectedKey) {
        clarificationDraft = {
          key: expectedKey,
          optionId: typeof d.optionId === "string" ? d.optionId : null,
          customText: typeof d.customText === "string" ? d.customText : "",
          dismissed: Boolean(d.dismissed),
        };
      }
    }
    const composerDraftText =
      typeof parsed.composerDraftText === "string"
        ? parsed.composerDraftText
        : "";
    return {
      userId,
      runId,
      clarificationId,
      clarificationDraft,
      composerDraftText,
    };
  } catch {
    clearStoredPendingClarificationDraft();
    return null;
  }
}

function writeStoredPendingClarificationDraft(
  entry: StoredPendingClarificationDraft | null,
) {
  if (typeof window === "undefined") return;
  if (!entry || !entry.userId || !entry.runId || !entry.clarificationId) {
    clearStoredPendingClarificationDraft();
    return;
  }
  const hasClarificationContent = Boolean(
    entry.clarificationDraft &&
      (entry.clarificationDraft.optionId ||
        entry.clarificationDraft.customText ||
        entry.clarificationDraft.dismissed),
  );
  if (!entry.composerDraftText && !hasClarificationContent) {
    clearStoredPendingClarificationDraft();
    return;
  }
  try {
    window.sessionStorage.setItem(
      PENDING_CLARIFICATION_DRAFT_STORAGE_KEY,
      JSON.stringify(entry),
    );
  } catch {
    // Ignore storage quota/privacy errors
  }
}

function clearStoredReaderConversations() {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(READER_CONV_STORAGE_KEY);
  } catch {
    // Ignore storage unavailability
  }
}

function readStoredReaderConversationMap(
  userId: string,
): Record<string, string> {
  if (typeof window === "undefined" || !userId) return {};
  try {
    const raw = window.sessionStorage.getItem(READER_CONV_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || parsed.userId !== userId) {
      clearStoredReaderConversations();
      return {};
    }
    const rawByDoc = parsed.byDoc;
    if (!rawByDoc || typeof rawByDoc !== "object" || Array.isArray(rawByDoc)) {
      clearStoredReaderConversations();
      return {};
    }
    const clean: Record<string, string> = {};
    for (const [docId, convId] of Object.entries(
      rawByDoc as Record<string, unknown>,
    )) {
      if (
        typeof docId === "string" &&
        docId.length > 0 &&
        typeof convId === "string" &&
        convId.length > 0
      ) {
        clean[docId] = convId;
      }
    }
    return clean;
  } catch {
    clearStoredReaderConversations();
    return {};
  }
}

function writeStoredReaderConversationMap(
  userId: string | null,
  byDoc: Record<string, string>,
) {
  if (typeof window === "undefined") return;
  const entries = Object.entries(byDoc).filter(([d, c]) => d && c);
  if (!userId || entries.length === 0) {
    clearStoredReaderConversations();
    return;
  }
  const trimmed = Object.fromEntries(entries.slice(-READER_CONV_MAX_ENTRIES));
  try {
    // Store ONLY opaque user/document/conversation IDs (no PDF or message content).
    window.sessionStorage.setItem(
      READER_CONV_STORAGE_KEY,
      JSON.stringify({ userId, byDoc: trimmed }),
    );
  } catch {
    // Ignore storage quota/privacy errors
  }
}

function clearStoredReaderReturn() {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(READER_RETURN_STORAGE_KEY);
  } catch {
    // Ignore storage unavailability
  }
}

function writeStoredReaderReturn(
  userId: string | null,
  anchor: ChatReaderReturnState | null,
) {
  if (typeof window === "undefined") return;
  if (!userId || !anchor) {
    clearStoredReaderReturn();
    return;
  }
  try {
    // Store ONLY lightweight navigation IDs (no PDF text/highlights/tokens).
    window.sessionStorage.setItem(
      READER_RETURN_STORAGE_KEY,
      JSON.stringify({
        userId,
        notebookId: anchor.notebookId,
        documentId: anchor.documentId,
        documentVersionId: anchor.documentVersionId,
        ...(anchor.documentTitle ? { documentTitle: anchor.documentTitle } : {}),
        pageNumber: anchor.pageNumber,
        zoom: anchor.zoom,
      }),
    );
  } catch {
    // Ignore storage quota/privacy errors
  }
}

function readStoredReaderReturn(userId: string): ChatReaderReturnState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(READER_RETURN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || parsed.userId !== userId) {
      clearStoredReaderReturn();
      return null;
    }
    if (
      typeof parsed.notebookId !== "string" ||
      !parsed.notebookId ||
      typeof parsed.documentId !== "string" ||
      !parsed.documentId ||
      typeof parsed.documentVersionId !== "string" ||
      !parsed.documentVersionId ||
      typeof parsed.pageNumber !== "number" ||
      !Number.isInteger(parsed.pageNumber) ||
      parsed.pageNumber < 1 ||
      typeof parsed.zoom !== "number" ||
      !Number.isFinite(parsed.zoom)
    ) {
      clearStoredReaderReturn();
      return null;
    }
    return {
      notebookId: parsed.notebookId,
      documentId: parsed.documentId,
      documentVersionId: parsed.documentVersionId,
      ...(typeof parsed.documentTitle === "string"
        ? { documentTitle: parsed.documentTitle }
        : {}),
      pageNumber: parsed.pageNumber,
      zoom: parsed.zoom,
      highlight: null,
    };
  } catch {
    clearStoredReaderReturn();
    return null;
  }
}

function createInitialSnapshot(): ChatStoreSnapshot {
  return {
    userId: null,
    capabilitiesStatus: "idle",
    capabilities: null,
    capabilityNotice: null,

    conversations: [],
    conversationsNextCursor: null,
    conversationsLoading: false,
    archivedFilter: false,
    historySearch: "",

    activeConversationId: null,
    activeConversation: null,
    messages: [],
    messagesNextCursor: null,
    messagesLoading: false,
    loadingOlderMessages: false,

    activeRun: null,
    runsById: {},
    runActivity: null,
    runActivityByRunId: {},
    progressLabel: null,
    streamingText: "",
    lastEventId: 0,
    submitting: false,
    cancelling: false,
    decidingActionId: null,
    submittingClarificationId: null,

    draftText: "",
    clarificationDraft: null,
    selectedModel: "lexora_ai",
    selectedReasoning: null,
    selectedMode: "standard",
    externalSearch: false,
    researchQuery: "",
    knowledgeScope: "auto",
    temporaryMode: false,
    requestedVisual: null,
    scope: { type: "none" },
    scopeLabel: null,
    quotes: [],
    attachments: [],

    pendingTurnRetry: null,
    pendingDecisionRetry: null,
    error: null,
    toast: null,

    resolvingCitationKey: null,
    verifiedCitation: null,
    revokedCitationKeys: [],

    memory: null,
    memoryLoading: false,
    memoryBusy: false,
    memoryError: null,

    evidence: [],
    evidenceLoading: false,
    evidenceBusy: false,
    studyResult: null,
    studyLoading: false,
    evidenceError: null,

    readerReturn: null,
    practiceStateByKey: {},
  };
}

function normalizeMessages(items: ChatMessage[] | undefined): ChatMessage[] {
  if (!Array.isArray(items)) return [];
  return items.map((m) => {
    const rawAttachments = (m as unknown as { attachments?: Array<{ id?: string }> }).attachments;
    const attachmentIds =
      Array.isArray(m.attachment_ids) && m.attachment_ids.length > 0
        ? m.attachment_ids
        : Array.isArray(rawAttachments)
          ? rawAttachments
              .map((a) => (typeof a?.id === "string" ? a.id : ""))
              .filter(Boolean)
          : [];
    return {
      ...m,
      blocks: Array.isArray(m.blocks) ? m.blocks : [],
      citations: Array.isArray(m.citations) ? m.citations : [],
      attachment_ids: attachmentIds,
      proposal: isValidChatProposal(m.proposal) ? m.proposal : null,
    };
  });
}

function cloneValidChatScope(raw: unknown): ChatScope | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const s = raw as Record<string, unknown>;
  switch (s.type) {
    case "none":
      return { type: "none" };
    case "owned_library":
      return { type: "owned_library" };
    case "library":
      return { type: "library" };
    case "document":
      if (
        typeof s.document_version_id === "string" &&
        s.document_version_id.trim().length > 0
      ) {
        return {
          type: "document",
          document_version_id: s.document_version_id,
        };
      }
      return null;
    case "page":
      if (
        typeof s.document_version_id === "string" &&
        s.document_version_id.trim().length > 0 &&
        typeof s.page_number === "number" &&
        Number.isInteger(s.page_number) &&
        s.page_number >= 1
      ) {
        return {
          type: "page",
          document_version_id: s.document_version_id,
          page_number: s.page_number,
        };
      }
      return null;
    case "selection":
      if (
        typeof s.document_version_id === "string" &&
        s.document_version_id.trim().length > 0 &&
        Array.isArray(s.selection) &&
        s.selection.length > 0
      ) {
        const items: QaSelectionItem[] = [];
        for (const rawItem of s.selection) {
          if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) {
            continue;
          }
          const entry = rawItem as Record<string, unknown>;
          if (
            typeof entry.block_id === "string" &&
            entry.block_id.trim().length > 0
          ) {
            items.push({
              block_id: entry.block_id,
              source_sentence_id:
                typeof entry.source_sentence_id === "string"
                  ? entry.source_sentence_id
                  : null,
            });
          }
        }
        if (items.length > 0) {
          return {
            type: "selection",
            document_version_id: s.document_version_id,
            selection: items,
          };
        }
      }
      return null;
    case "document_versions":
      if (
        Array.isArray(s.ids) &&
        s.ids.length > 0 &&
        s.ids.every((id) => typeof id === "string" && id.trim().length > 0)
      ) {
        return { type: "document_versions", ids: [...s.ids] };
      }
      return null;
    case "notebook":
      if (
        Array.isArray(s.ids) &&
        s.ids.length === 1 &&
        typeof s.ids[0] === "string" &&
        s.ids[0].trim().length > 0
      ) {
        return { type: "notebook", ids: [s.ids[0]] };
      }
      return null;
    default:
      return null;
  }
}

function extractLastUserScope(messages: ChatMessage[]): ChatScope | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg.role !== "user") continue;
    const valid = cloneValidChatScope(msg.scope);
    if (valid) return valid;
  }
  return null;
}

export const LOCAL_OUTGOING_MESSAGE_PREFIX = "local_outgoing_";

export function isLocalOutgoingMessage(
  message: Pick<ChatMessage, "id">,
): boolean {
  return message.id.startsWith(LOCAL_OUTGOING_MESSAGE_PREFIX);
}

interface PendingLocalOutgoing {
  localId: string;
  userId: string;
  conversationId: string;
  idempotencyKey: string;
  runId: string | null;
  runMessageId: string | null;
  userMessageId: string | null;
  knownServerMessageIds: Set<string>;
  message: ChatMessage;
}

function sameStringArray(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function matchesAuthoritativeMessages(
  serverMessages: ChatMessage[],
  pending: PendingLocalOutgoing,
): boolean {
  const expectedText = normalizeNfcTrim(pending.message.text);
  const expectedAttachments = pending.message.attachment_ids;
  const expectedParentId = pending.message.parent_message_id;

  for (const msg of serverMessages) {
    if (pending.runId && msg.run_id === pending.runId) {
      return true;
    }
    if (msg.role !== "user") continue;
    if (pending.userMessageId && msg.id === pending.userMessageId) {
      return true;
    }
    if (pending.runMessageId && msg.id === pending.runMessageId) {
      return true;
    }
    if (pending.knownServerMessageIds.has(msg.id)) {
      continue;
    }
    if (pending.runId && msg.run_id && msg.run_id !== pending.runId) {
      continue;
    }
    const sameText = normalizeNfcTrim(msg.text) === expectedText;
    const sameAttachments = sameStringArray(
      msg.attachment_ids,
      expectedAttachments,
    );
    const parentCompatible =
      expectedParentId === null ||
      msg.parent_message_id === null ||
      msg.parent_message_id === expectedParentId;
    if (sameText && sameAttachments && parentCompatible) {
      return true;
    }
  }
  return false;
}

type Listener = () => void;

export class ChatStoreController {
  private state: ChatStoreSnapshot = createInitialSnapshot();
  private listeners = new Set<Listener>();
  private csrfToken = "";
  private epoch = 0;
  private conversationEpoch = 0;
  private localOutgoingByConv = new Map<string, PendingLocalOutgoing>();

  private capabilitiesAbort: AbortController | null = null;
  private listAbort: AbortController | null = null;
  private messagesAbort: AbortController | null = null;
  private turnAbort: AbortController | null = null;
  private clarificationAbort: AbortController | null = null;
  private runWatchAbort: AbortController | null = null;
  private citationAbort: AbortController | null = null;
  private memoryAbort: AbortController | null = null;
  private evidenceAbort: AbortController | null = null;
  private attachmentAborts = new Map<string, AbortController>();

  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private submittingLock = false;
  private clarificationSubmittingLock = false;
  private pendingClarificationAttempt: {
    fingerprint: string;
    idempotencyKey: string;
  } | null = null;
  private scopeChangeVersion = 0;
  private unauthorizedHandler: (() => void) | null = null;
  private quotaChangedHandler: (() => void) | null = null;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): ChatStoreSnapshot => this.state;

  private setState(partial: Partial<ChatStoreSnapshot>) {
    this.state = { ...this.state, ...partial };
    for (const listener of this.listeners) {
      listener();
    }
  }

  setHandlers(handlers: {
    onUnauthorized?: (() => void) | null;
    onQuotaChanged?: (() => void) | null;
  }) {
    if (handlers.onUnauthorized !== undefined) {
      this.unauthorizedHandler = handlers.onUnauthorized;
    }
    if (handlers.onQuotaChanged !== undefined) {
      this.quotaChangedHandler = handlers.onQuotaChanged;
    }
  }

  bindSession(userId: string, csrfToken: string) {
    this.csrfToken = csrfToken;
    if (this.state.userId === userId) return;
    // Only restore same-user session anchors on cold load / page reload (never across accounts).
    const isColdLoad = this.state.userId === null;
    const restoredReaderReturn = isColdLoad
      ? readStoredReaderReturn(userId)
      : null;
    if (isColdLoad) {
      // Prune any stale other-user Reader conversation IDs while preserving same-user IDs.
      readStoredReaderConversationMap(userId);
      pruneStoredPendingClarificationDraftForUser(userId);
    }
    this.wipeAll({
      keepSessionReaderReturn: Boolean(restoredReaderReturn),
      keepSessionReaderConv: isColdLoad,
      keepSessionPendingDraft: isColdLoad,
    });
    this.setState({
      userId,
      ...(restoredReaderReturn ? { readerReturn: restoredReaderReturn } : {}),
    });
    void this.loadCapabilities();
  }

  wipeAll(
    options: {
      keepSessionReaderReturn?: boolean;
      keepSessionReaderConv?: boolean;
      keepSessionPendingDraft?: boolean;
    } = {},
  ) {
    if (!options.keepSessionReaderReturn) {
      clearStoredReaderReturn();
    }
    if (!options.keepSessionReaderConv) {
      clearStoredReaderConversations();
    }
    if (!options.keepSessionPendingDraft) {
      clearStoredPendingClarificationDraft();
    }
    this.epoch += 1;
    this.conversationEpoch += 1;
    this.localOutgoingByConv.clear();
    this.capabilitiesAbort?.abort();
    this.listAbort?.abort();
    this.messagesAbort?.abort();
    this.turnAbort?.abort();
    this.turnAbort = null;
    this.clarificationAbort?.abort();
    this.clarificationAbort = null;
    this.runWatchAbort?.abort();
    this.citationAbort?.abort();
    this.memoryAbort?.abort();
    this.evidenceAbort?.abort();
    for (const ctrl of this.attachmentAborts.values()) {
      ctrl.abort();
    }
    this.attachmentAborts.clear();
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    for (const att of this.state.attachments) {
      if (att.previewUrl) {
        try {
          URL.revokeObjectURL(att.previewUrl);
        } catch {
          // Ignore revoke errors
        }
      }
    }
    this.submittingLock = false;
    this.clarificationSubmittingLock = false;
    this.pendingClarificationAttempt = null;
    this.scopeChangeVersion = 0;
    this.state = createInitialSnapshot();
    for (const listener of this.listeners) {
      listener();
    }
  }

  private recordRun(run: ChatRun) {
    return {
      ...this.state.runsById,
      [run.run_id]: run,
    };
  }

  private localOutgoingKey(userId: string, conversationId: string): string {
    return `${userId}:${conversationId}`;
  }

  private setLocalOutgoing(entry: PendingLocalOutgoing) {
    this.localOutgoingByConv.set(
      this.localOutgoingKey(entry.userId, entry.conversationId),
      entry,
    );
  }

  private removeLocalOutgoingIfMatches(
    userId: string,
    conversationId: string,
    localId: string,
  ) {
    const key = this.localOutgoingKey(userId, conversationId);
    const existing = this.localOutgoingByConv.get(key);
    if (existing && existing.localId === localId) {
      this.localOutgoingByConv.delete(key);
    }
  }

  private dropUnacceptedLocalOutgoing(conversationId: string | null) {
    const userId = this.state.userId;
    if (!userId || !conversationId) return;
    const key = this.localOutgoingKey(userId, conversationId);
    const existing = this.localOutgoingByConv.get(key);
    if (existing && existing.runId === null) {
      this.localOutgoingByConv.delete(key);
    }
  }

  private deleteLocalOutgoing(conversationId: string | null) {
    const userId = this.state.userId;
    if (!userId || !conversationId) return;
    this.localOutgoingByConv.delete(
      this.localOutgoingKey(userId, conversationId),
    );
  }

  private deleteLocalOutgoingForRun(conversationId: string, runId: string) {
    const userId = this.state.userId;
    if (!userId) return;
    const key = this.localOutgoingKey(userId, conversationId);
    const existing = this.localOutgoingByConv.get(key);
    if (existing && existing.runId === runId) {
      this.localOutgoingByConv.delete(key);
    }
  }

  private mergeLocalOutgoingIntoMessages(
    messages: ChatMessage[],
    entry: PendingLocalOutgoing,
  ): ChatMessage[] {
    const serverOnly = messages.filter((m) => !isLocalOutgoingMessage(m));
    if (matchesAuthoritativeMessages(serverOnly, entry)) {
      this.removeLocalOutgoingIfMatches(
        entry.userId,
        entry.conversationId,
        entry.localId,
      );
      return serverOnly;
    }
    return [...serverOnly, entry.message];
  }

  private reconcileServerMessages(
    userId: string,
    conversationId: string,
    serverMessages: ChatMessage[],
    conversation: ChatConversation,
    options: { settledRunId?: string | null } = {},
  ): ChatMessage[] {
    const key = this.localOutgoingKey(userId, conversationId);
    const pending = this.localOutgoingByConv.get(key);
    if (!pending) return serverMessages;

    if (matchesAuthoritativeMessages(serverMessages, pending)) {
      this.localOutgoingByConv.delete(key);
      return serverMessages;
    }

    if (options.settledRunId && pending.runId === options.settledRunId) {
      this.localOutgoingByConv.delete(key);
      return serverMessages;
    }

    const runStillLive =
      pending.runId === null ||
      conversation.active_run_id === pending.runId ||
      (this.state.activeConversationId === conversationId &&
        this.state.activeRun?.run_id === pending.runId &&
        !isTerminalRunStatus(this.state.activeRun.status));

    if (runStillLive) {
      return [...serverMessages, pending.message];
    }

    this.localOutgoingByConv.delete(key);
    return serverMessages;
  }

  private handleAuthFailure(err: ApiError): boolean {
    if (err.status === 401) {
      this.wipeAll();
      this.unauthorizedHandler?.();
      return true;
    }
    return false;
  }

  /* ========================= Capabilities ========================= */

  async loadCapabilities(options: { silent?: boolean } = {}) {
    if (!this.state.userId) return;
    const ep = this.epoch;
    this.capabilitiesAbort?.abort();
    const controller = new AbortController();
    this.capabilitiesAbort = controller;

    if (!options.silent && this.state.capabilitiesStatus === "idle") {
      this.setState({ capabilitiesStatus: "loading" });
    }

    try {
      const caps = await fetchChatCapabilities(controller.signal);
      if (controller.signal.aborted || ep !== this.epoch) return;

      if (!caps.enabled) {
        this.setState({
          capabilities: caps,
          capabilitiesStatus: "disabled",
          capabilityNotice: null,
        });
        return;
      }

      // Reconcile existing selections against latest server capabilities.
      const notices: string[] = [];
      let nextModel = this.state.selectedModel;
      const matchedModel =
        caps.models.find((m) => m.id === nextModel) ?? caps.models[0] ?? null;
      if (matchedModel && matchedModel.id !== nextModel) {
        if (this.state.capabilities) {
          notices.push(
            `Mô hình đã chọn không còn khả dụng; đã chuyển về ${matchedModel.label}.`,
          );
        }
        nextModel = matchedModel.id;
      }

      let nextReasoning = this.state.selectedReasoning;
      const supportedReasoning = matchedModel?.reasoning ?? [];
      if (nextReasoning && !supportedReasoning.includes(nextReasoning)) {
        nextReasoning = null;
        if (this.state.capabilities) {
          notices.push("Mức suy luận trước đó không còn được hỗ trợ.");
        }
      }

      let nextMode = this.state.selectedMode;
      if (nextMode === "multi_agent" && !caps.features.multi_agent) {
        nextMode = "standard";
        notices.push("Chế độ nhiều agent đã tắt.");
      }
      if (nextMode === "analysis" && !caps.features.analysis) {
        nextMode = "standard";
        notices.push("Chế độ phân tích nâng cao đã tắt.");
      }

      let nextExternalSearch = this.state.externalSearch;
      if (nextExternalSearch && !caps.features.external_search) {
        nextExternalSearch = false;
        notices.push("Tìm nguồn ngoài hiện không khả dụng.");
      }

      let nextTemporary = this.state.temporaryMode;
      if (nextTemporary && !caps.features.temporary) {
        nextTemporary = false;
      }

      let nextVisual = this.state.requestedVisual;
      if (nextVisual && !caps.features.interactive) {
        nextVisual = null;
      }

      let nextKnowledgeScope = this.state.knowledgeScope;
      if (
        nextKnowledgeScope === "documents" &&
        (!caps.features.knowledge_scope ||
          nextMode !== "standard" ||
          nextExternalSearch ||
          this.state.scope.type === "none")
      ) {
        nextKnowledgeScope = "auto";
      }

      // If attachments or model image capability was revoked, clear pending images.
      let nextAttachments = this.state.attachments;
      if (
        (!caps.features.attachments || !matchedModel?.images) &&
        nextAttachments.length > 0
      ) {
        for (const att of nextAttachments) {
          if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
        }
        nextAttachments = [];
        notices.push("Quyền đính kèm ảnh không còn hiệu lực.");
      }

      this.setState({
        capabilities: caps,
        capabilitiesStatus: "ready",
        selectedModel: nextModel,
        selectedReasoning: nextReasoning,
        selectedMode: nextMode,
        externalSearch: nextExternalSearch,
        knowledgeScope: nextKnowledgeScope,
        temporaryMode: nextTemporary,
        requestedVisual: nextVisual,
        attachments: nextAttachments,
        capabilityNotice: notices.length ? notices.join(" ") : null,
      });

      // Kick off history list once capabilities confirm chat is enabled.
      if (this.state.conversations.length === 0 && !this.state.conversationsLoading) {
        void this.loadConversations({ reset: true });
      }
    } catch (err: unknown) {
      if (controller.signal.aborted || ep !== this.epoch) return;
      if (err instanceof ApiError) {
        if (this.handleAuthFailure(err)) return;
        if (err.status === 404 || err.status === 501 || err.status === 403) {
          this.setState({
            capabilities: null,
            capabilitiesStatus: "disabled",
          });
          return;
        }
      }
      // API not reachable yet (e.g. backend :8126 coming later) -> preserve Day 09 cleanly.
      this.setState({
        capabilities: null,
        capabilitiesStatus: "unavailable",
      });
    }
  }

  /* ========================= Conversations ========================= */

  async loadConversations(options: { reset?: boolean; archived?: boolean } = {}) {
    if (this.state.capabilitiesStatus !== "ready") return;
    const ep = this.epoch;
    const archived = options.archived ?? this.state.archivedFilter;
    const cursor = options.reset ? null : this.state.conversationsNextCursor;
    if (!options.reset && !cursor) return;

    this.listAbort?.abort();
    const controller = new AbortController();
    this.listAbort = controller;

    this.setState({
      conversationsLoading: true,
      archivedFilter: archived,
    });

    try {
      const res = await listChatConversations(
        { archived, limit: 30, cursor },
        controller.signal,
      );
      if (controller.signal.aborted || ep !== this.epoch) return;
      // Contract: temporary conversations never appear in history.
      const visibleItems = (res.items ?? []).filter((c) => !c.temporary);
      const merged = options.reset
        ? visibleItems
        : [
            ...this.state.conversations,
            ...visibleItems.filter(
              (item) => !this.state.conversations.some((c) => c.id === item.id),
            ),
          ];
      this.setState({
        conversations: merged,
        conversationsNextCursor: res.next_cursor ?? null,
        conversationsLoading: false,
      });
    } catch (err: unknown) {
      if (controller.signal.aborted || ep !== this.epoch) return;
      this.setState({ conversationsLoading: false });
      if (err instanceof ApiError) {
        if (this.handleAuthFailure(err)) return;
        this.setState({
          error: { code: err.code, status: err.status, message: err.message },
        });
      }
    }
  }

  setHistorySearch(value: string) {
    this.setState({ historySearch: value });
  }

  startNewConversation(
    options: { temporary?: boolean; preserveScope?: boolean } = {},
  ) {
    this.conversationEpoch += 1;
    this.stopRunWatch();
    this.messagesAbort?.abort();
    this.turnAbort?.abort();
    this.turnAbort = null;
    this.clarificationAbort?.abort();
    this.clarificationAbort = null;
    this.submittingLock = false;
    this.clarificationSubmittingLock = false;
    this.pendingClarificationAttempt = null;
    this.dropUnacceptedLocalOutgoing(this.state.activeConversationId);
    const canTemp = Boolean(this.state.capabilities?.features.temporary);
    const temporary = Boolean(options.temporary && canTemp);
    // Clear draft if switching out of a temporary conversation.
    const shouldClearDraft =
      this.state.activeConversation?.temporary || this.state.temporaryMode;
    // Never carry a prior conversation's scope into a new/temporary chat unless
    // explicitly preserving Reader context.
    const shouldClearScope =
      !options.preserveScope &&
      (this.state.activeConversationId !== null || shouldClearDraft);
    this.cleanupPendingAttachments(false);
    this.setState({
      activeConversationId: null,
      activeConversation: null,
      messages: [],
      messagesNextCursor: null,
      messagesLoading: false,
      activeRun: null,
      runActivity: null,
      runActivityByRunId: {},
      progressLabel: null,
      streamingText: "",
      lastEventId: 0,
      submitting: false,
      submittingClarificationId: null,
      temporaryMode: temporary,
      pendingTurnRetry: null,
      pendingDecisionRetry: null,
      error: null,
      verifiedCitation: null,
      quotes: [],
      ...(shouldClearScope
        ? { scope: { type: "none" }, scopeLabel: null, knowledgeScope: "auto" }
        : {}),
      ...(shouldClearDraft ? { draftText: "" } : {}),
    });
  }

  async openConversation(
    conversationId: string,
    options: { silentNotFound?: boolean } = {},
  ) {
    if (!conversationId) return;
    if (this.state.capabilitiesStatus !== "ready") {
      this.setState({ activeConversationId: conversationId });
      return;
    }
    const ep = this.epoch;
    const openUserId = this.state.userId;
    this.stopRunWatch();
    this.messagesAbort?.abort();
    // Abort any in-flight uploads targeting the prior conversation so images never cross-contaminate!
    this.abortInFlightAttachmentUploads();

    const wasTemporary = Boolean(this.state.activeConversation?.temporary);
    const switchingConversation =
      this.state.activeConversationId !== conversationId;
    if (switchingConversation) {
      this.conversationEpoch += 1;
      this.turnAbort?.abort();
      this.turnAbort = null;
      this.clarificationAbort?.abort();
      this.clarificationAbort = null;
      this.submittingLock = false;
      this.clarificationSubmittingLock = false;
      this.pendingClarificationAttempt = null;
      this.dropUnacceptedLocalOutgoing(this.state.activeConversationId);
    }
    const scopeVersionAtStart = this.scopeChangeVersion;
    const controller = new AbortController();
    this.messagesAbort = controller;

    this.setState({
      activeConversationId: conversationId,
      activeConversation: switchingConversation
        ? null
        : this.state.activeConversation,
      messagesLoading: true,
      messages: switchingConversation ? [] : this.state.messages,
      messagesNextCursor: null,
      activeRun: null,
      runActivity: switchingConversation ? null : this.state.runActivity,
      ...(switchingConversation
        ? {
            runActivityByRunId: {},
            submitting: false,
            submittingClarificationId: null,
          }
        : {}),
      progressLabel: null,
      streamingText: "",
      lastEventId: switchingConversation ? 0 : this.state.lastEventId,
      pendingTurnRetry: null,
      pendingDecisionRetry: null,
      error: null,
      verifiedCitation: null,
      temporaryMode: false,
      ...(switchingConversation
        ? { scope: { type: "none" }, scopeLabel: null, knowledgeScope: "auto" }
        : {}),
      ...(switchingConversation || wasTemporary ? { quotes: [] } : {}),
      ...(wasTemporary ? { draftText: "" } : {}),
    });

    try {
      const res = await fetchChatMessages(
        conversationId,
        { limit: 50 },
        controller.signal,
      );
      if (
        controller.signal.aborted ||
        ep !== this.epoch ||
        this.state.userId !== openUserId ||
        this.state.activeConversationId !== conversationId
      ) {
        return;
      }
      const normalized = normalizeMessages(res.items);
      const restoredScope = extractLastUserScope(normalized);
      const reconciledMessages = openUserId
        ? this.reconcileServerMessages(
            openUserId,
            res.conversation.id,
            normalized,
            res.conversation,
          )
        : normalized;
      const canRestoreScope =
        this.scopeChangeVersion === scopeVersionAtStart &&
        (switchingConversation ||
          (this.state.scope.type === "none" && restoredScope !== null));

      const serverActivity = parseServerActivityMap(
        res.activity,
        res.conversation.id,
      );
      const nextActivityByRunId = switchingConversation
        ? serverActivity
        : mergeRunActivityMaps(this.state.runActivityByRunId, serverActivity);

      this.upsertConversationInList(res.conversation);
      this.setState({
        activeConversationId: res.conversation.id,
        activeConversation: res.conversation,
        temporaryMode: Boolean(res.conversation.temporary),
        messages: reconciledMessages,
        messagesNextCursor: res.next_cursor ?? null,
        messagesLoading: false,
        runActivityByRunId: nextActivityByRunId,
        ...(canRestoreScope
          ? {
              scope: restoredScope ?? { type: "none" },
              scopeLabel: null,
            }
          : {}),
      });

      if (res.conversation.active_run_id) {
        void this.attachAndWatchRun(
          res.conversation.active_run_id,
          res.conversation.id,
        );
      }
      void this.hydrateQuickCheckChoices(
        res.conversation.id,
        reconciledMessages,
        controller.signal,
      );
    } catch (err: unknown) {
      if (controller.signal.aborted || ep !== this.epoch) return;
      this.setState({ messagesLoading: false });
      if (err instanceof ApiError) {
        if (this.handleAuthFailure(err)) return;
        if (err.status === 403 || err.status === 404) {
          this.deleteLocalOutgoing(conversationId);
          this.clearRememberedConversationById(conversationId);
          if (options.silentNotFound) {
            this.setState({
              activeConversationId: null,
              activeConversation: null,
              messages: [],
              verifiedCitation: null,
            });
            return;
          }
          this.setState({
            activeConversation: null,
            messages: [],
            verifiedCitation: null,
            error: {
              code: err.code,
              status: err.status,
              message:
                err.message ||
                "Cuộc trò chuyện không tồn tại hoặc không còn quyền truy cập.",
            },
          });
          return;
        }
        this.setState({
          error: { code: err.code, status: err.status, message: err.message },
        });
      }
    }
  }

  async loadOlderMessages() {
    const convId = this.state.activeConversationId;
    const cursor = this.state.messagesNextCursor;
    if (!convId || !cursor || this.state.loadingOlderMessages) return;

    const ep = this.epoch;
    const userId = this.state.userId;
    this.setState({ loadingOlderMessages: true });
    try {
      const res = await fetchChatMessages(convId, { limit: 50, cursor });
      if (
        ep !== this.epoch ||
        this.state.userId !== userId ||
        this.state.activeConversationId !== convId
      ) {
        return;
      }
      const existingIds = new Set(this.state.messages.map((m) => m.id));
      const older = normalizeMessages(res.items).filter(
        (m) => !existingIds.has(m.id),
      );
      const combined = [...older, ...this.state.messages];
      const pending = userId
        ? this.localOutgoingByConv.get(this.localOutgoingKey(userId, convId))
        : undefined;
      const nextMessages = pending
        ? this.mergeLocalOutgoingIntoMessages(combined, pending)
        : combined;
      const olderActivity = parseServerActivityMap(res.activity, convId);
      const nextActivityByRunId = mergeRunActivityMaps(
        this.state.runActivityByRunId,
        olderActivity,
      );
      this.setState({
        messages: nextMessages,
        messagesNextCursor: res.next_cursor ?? null,
        runActivityByRunId: nextActivityByRunId,
        loadingOlderMessages: false,
      });
      void this.hydrateQuickCheckChoices(convId, older);
    } catch (err: unknown) {
      if (ep !== this.epoch) return;
      this.setState({ loadingOlderMessages: false });
      if (err instanceof ApiError && !this.handleAuthFailure(err)) {
        this.setState({
          error: { code: err.code, status: err.status, message: err.message },
        });
      }
    }
  }

  private upsertConversationInList(conv: ChatConversation) {
    if (conv.temporary) return;
    const matchesArchiveFilter = Boolean(conv.archived) === this.state.archivedFilter;
    const existing = this.state.conversations;
    if (!matchesArchiveFilter) {
      this.setState({
        conversations: existing.filter((c) => c.id !== conv.id),
      });
      return;
    }
    const filtered = existing.filter((c) => c.id !== conv.id);
    const next = [conv, ...filtered].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.updated_at - a.updated_at;
    });
    this.setState({ conversations: next });
  }

  async updateConversationMeta(
    conversationId: string,
    patch: { title?: string; pinned?: boolean; archived?: boolean },
  ): Promise<boolean> {
    const target =
      this.state.activeConversation?.id === conversationId
        ? this.state.activeConversation
        : this.state.conversations.find((c) => c.id === conversationId);
    if (!target) return false;

    const ep = this.epoch;
    try {
      const updated = await patchChatConversation(
        conversationId,
        { revision: target.revision, ...patch },
        { csrfToken: this.csrfToken },
      );
      if (ep !== this.epoch) return false;
      this.upsertConversationInList(updated);
      if (this.state.activeConversation?.id === updated.id) {
        this.setState({ activeConversation: updated });
      }
      return true;
    } catch (err: unknown) {
      if (ep !== this.epoch) return false;
      if (err instanceof ApiError) {
        if (this.handleAuthFailure(err)) return false;
        if (err.status === 409 && err.code === "REVISION_CONFLICT") {
          // Refresh conversation state from server.
          try {
            const latest = await fetchChatConversation(conversationId);
            if (ep === this.epoch) {
              this.upsertConversationInList(latest);
              if (this.state.activeConversation?.id === latest.id) {
                this.setState({ activeConversation: latest });
              }
            }
          } catch {
            // Ignore secondary refresh error
          }
          this.setState({
            toast:
              err.message ||
              "Cuộc trò chuyện đã thay đổi từ phiên khác. Đã tải lại phiên bản mới nhất.",
          });
          return false;
        }
        this.setState({ toast: err.message });
      }
      return false;
    }
  }

  async removeConversation(conversationId: string): Promise<boolean> {
    const target =
      this.state.activeConversation?.id === conversationId
        ? this.state.activeConversation
        : this.state.conversations.find((c) => c.id === conversationId);
    if (!target) return false;

    const ep = this.epoch;
    try {
      await deleteChatConversation(
        conversationId,
        { revision: target.revision, confirmed: true },
        { csrfToken: this.csrfToken },
      );
      if (ep !== this.epoch) return false;
      this.deleteLocalOutgoing(conversationId);
      this.clearRememberedConversationById(conversationId);
      const nextList = this.state.conversations.filter(
        (c) => c.id !== conversationId,
      );
      if (this.state.activeConversationId === conversationId) {
        this.conversationEpoch += 1;
        this.stopRunWatch();
        this.turnAbort?.abort();
        this.turnAbort = null;
        this.clarificationAbort?.abort();
        this.clarificationAbort = null;
        this.submittingLock = false;
        this.clarificationSubmittingLock = false;
        this.pendingClarificationAttempt = null;
        this.setState({
          conversations: nextList,
          activeConversationId: null,
          activeConversation: null,
          messages: [],
          messagesNextCursor: null,
          activeRun: null,
          runActivity: null,
          runActivityByRunId: {},
          progressLabel: null,
          streamingText: "",
          submitting: false,
          submittingClarificationId: null,
          clarificationDraft: null,
          pendingTurnRetry: null,
          pendingDecisionRetry: null,
          verifiedCitation: null,
          quotes: [],
          scope: { type: "none" },
          scopeLabel: null,
          knowledgeScope: "auto",
        });
      } else {
        this.setState({ conversations: nextList });
      }
      this.setState({ toast: "Đã xóa cuộc trò chuyện." });
      return true;
    } catch (err: unknown) {
      if (ep !== this.epoch) return false;
      if (err instanceof ApiError) {
        if (this.handleAuthFailure(err)) return false;
        if (err.status === 409 && err.code === "REVISION_CONFLICT") {
          void this.loadConversations({ reset: true });
        }
        this.setState({ toast: err.message });
      }
      return false;
    }
  }

  /* ========================= Composer State ========================= */

  private persistPendingClarificationDraft(
    override: {
      clarificationDraft?: ChatClarificationDraft | null;
      draftText?: string;
    } = {},
  ) {
    const userId = this.state.userId;
    const run = this.state.activeRun;
    if (
      !userId ||
      !run ||
      run.status !== "awaiting_approval" ||
      run.approval ||
      !run.clarification
    ) {
      return;
    }
    const clarificationId = run.clarification.id;
    const expectedKey = `${run.run_id}:${clarificationId}`;
    const rawDraft =
      override.clarificationDraft !== undefined
        ? override.clarificationDraft
        : this.state.clarificationDraft;
    const clarificationDraft =
      rawDraft && rawDraft.key === expectedKey ? rawDraft : null;
    const composerDraftText =
      override.draftText !== undefined
        ? override.draftText
        : this.state.draftText;

    writeStoredPendingClarificationDraft({
      userId,
      runId: run.run_id,
      clarificationId,
      clarificationDraft,
      composerDraftText,
    });
  }

  private restorePendingClarificationDraft(run: ChatRun): {
    clarificationDraft?: ChatClarificationDraft;
    draftText?: string;
  } {
    const userId = this.state.userId;
    if (
      !userId ||
      run.status !== "awaiting_approval" ||
      run.approval ||
      !run.clarification
    ) {
      return {};
    }
    const stored = readStoredPendingClarificationDraft(
      userId,
      run.run_id,
      run.clarification.id,
    );
    if (!stored) return {};
    const patch: {
      clarificationDraft?: ChatClarificationDraft;
      draftText?: string;
    } = {};
    if (!this.state.clarificationDraft && stored.clarificationDraft) {
      patch.clarificationDraft = stored.clarificationDraft;
    }
    if (!this.state.draftText && stored.composerDraftText) {
      patch.draftText = stored.composerDraftText;
    }
    return patch;
  }

  setDraftText(text: string) {
    this.setState({ draftText: text });
    this.persistPendingClarificationDraft({ draftText: text });
  }

  setClarificationDraft(draft: ChatClarificationDraft | null) {
    this.setState({ clarificationDraft: draft });
    this.persistPendingClarificationDraft({ clarificationDraft: draft });
  }

  rememberReaderConversation(documentId: string, conversationId: string) {
    const userId = this.state.userId;
    if (!userId || !documentId || !conversationId) return;
    const map = readStoredReaderConversationMap(userId);
    if (map[documentId] === conversationId) return;
    delete map[documentId];
    map[documentId] = conversationId;
    writeStoredReaderConversationMap(userId, map);
  }

  clearReaderConversation(documentId: string) {
    const userId = this.state.userId;
    if (!userId || !documentId) return;
    const map = readStoredReaderConversationMap(userId);
    if (!(documentId in map)) return;
    delete map[documentId];
    writeStoredReaderConversationMap(userId, map);
  }

  private clearRememberedConversationById(conversationId: string) {
    const userId = this.state.userId;
    if (!userId || !conversationId) return;
    const map = readStoredReaderConversationMap(userId);
    let changed = false;
    for (const [docId, cid] of Object.entries(map)) {
      if (cid === conversationId) {
        delete map[docId];
        changed = true;
      }
    }
    if (changed) {
      writeStoredReaderConversationMap(userId, map);
    }
  }

  getRememberedReaderConversation(documentId: string): string | null {
    const userId = this.state.userId;
    if (!userId || !documentId) return null;
    const map = readStoredReaderConversationMap(userId);
    return map[documentId] ?? null;
  }

  setSelectedModel(modelId: string) {
    const caps = this.state.capabilities;
    const model = caps?.models.find((m) => m.id === modelId);
    if (!model) return;
    const nextReasoning =
      this.state.selectedReasoning &&
      model.reasoning.includes(this.state.selectedReasoning)
        ? this.state.selectedReasoning
        : null;
    this.setState({
      selectedModel: model.id,
      selectedReasoning: nextReasoning,
    });
  }

  setSelectedReasoning(level: string | null) {
    const model = this.state.capabilities?.models.find(
      (m) => m.id === this.state.selectedModel,
    );
    if (level && (!model || !model.reasoning.includes(level))) return;
    this.setState({ selectedReasoning: level });
  }

  setSelectedMode(mode: "standard" | "multi_agent" | "analysis") {
    const feats = this.state.capabilities?.features;
    if (mode === "multi_agent" && !feats?.multi_agent) return;
    if (mode === "analysis" && !feats?.analysis) return;
    // Retain draftText and scope; clear incompatible options when opting into multi_agent or analysis.
    this.setState({
      selectedMode: mode,
      error: null,
      ...(mode !== "standard" ? { knowledgeScope: "auto" } : {}),
      ...(mode === "multi_agent"
        ? {
            externalSearch: false,
            researchQuery: "",
            requestedVisual: null,
          }
        : {}),
    });
  }

  setExternalSearch(enabled: boolean) {
    if (enabled && !this.state.capabilities?.features.external_search) return;
    this.setState({
      externalSearch: enabled,
      ...(enabled ? { knowledgeScope: "auto" } : { researchQuery: "" }),
    });
  }

  setKnowledgeScope(knowledgeScope: ChatKnowledgeScope) {
    if (knowledgeScope === "documents") {
      if (
        !this.state.capabilities?.features.knowledge_scope ||
        this.state.scope.type === "none" ||
        this.state.selectedMode !== "standard"
      ) {
        return;
      }
      this.setState({
        knowledgeScope: "documents",
        externalSearch: false,
        researchQuery: "",
      });
      return;
    }
    this.setState({ knowledgeScope: "auto" });
  }

  setResearchQuery(query: string) {
    this.setState({ researchQuery: query });
  }

  setTemporaryMode(enabled: boolean) {
    if (enabled && !this.state.capabilities?.features.temporary) return;
    if (this.state.activeConversationId) {
      // Starting a temporary chat starts a fresh empty conversation.
      this.startNewConversation({ temporary: enabled });
      return;
    }
    this.setState({ temporaryMode: enabled });
  }

  setRequestedVisual(visual: ChatVisualRequest | null) {
    if (visual && !this.state.capabilities?.features.interactive) return;
    this.setState({ requestedVisual: visual });
  }

  setScope(scope: ChatScope, label?: string | null) {
    this.scopeChangeVersion += 1;
    this.setState({
      scope,
      scopeLabel: label ?? null,
      ...(scope.type === "none" && this.state.knowledgeScope === "documents"
        ? { knowledgeScope: "auto" }
        : {}),
    });
  }

  setReaderReturn(anchor: ChatReaderReturnState | null) {
    writeStoredReaderReturn(this.state.userId, anchor);
    this.setState({ readerReturn: anchor });
  }

  setPracticeItemState(key: string, patch: Partial<ChatPracticeItemState>) {
    const prev = this.state.practiceStateByKey[key] ?? {};
    this.setState({
      practiceStateByKey: {
        ...this.state.practiceStateByKey,
        [key]: { ...prev, ...patch },
      },
    });
    if (
      typeof patch.selectedChoice === "number" &&
      Number.isInteger(patch.selectedChoice) &&
      patch.selectedChoice >= 0
    ) {
      void this.persistQuickCheckChoice(key, patch.selectedChoice);
    }
  }

  private async hydrateQuickCheckChoices(
    conversationId: string,
    messages: ChatMessage[],
    signal?: AbortSignal,
  ) {
    if (this.state.capabilities?.features.quick_check_choices !== true) return;
    if (this.state.activeConversation?.temporary) return;

    const targetMessages = messages.filter(
      (m) =>
        m.role === "assistant" &&
        Array.isArray(m.blocks) &&
        m.blocks.some((b) => b.kind === "quick_check"),
    );
    if (!targetMessages.length) return;

    const ep = this.epoch;
    const userId = this.state.userId;

    const results = await Promise.all(
      targetMessages.map(async (msg) => {
        try {
          const res = await fetchChatQuickCheckChoices(
            conversationId,
            msg.id,
            signal,
          );
          return { msg, choices: res?.choices ?? null };
        } catch (err: unknown) {
          if (err instanceof ApiError) {
            this.handleAuthFailure(err);
          }
          return { msg, choices: null };
        }
      }),
    );

    if (
      signal?.aborted ||
      ep !== this.epoch ||
      this.state.userId !== userId ||
      this.state.activeConversationId !== conversationId
    ) {
      return;
    }

    const next = { ...this.state.practiceStateByKey };
    let changed = false;
    for (const { msg, choices } of results) {
      if (!choices || typeof choices !== "object" || Array.isArray(choices)) {
        continue;
      }
      const msgRev = msg.revision || 1;
      for (const [blockId, choice] of Object.entries(choices)) {
        if (
          typeof choice !== "number" ||
          !Number.isInteger(choice) ||
          choice < 0
        ) {
          continue;
        }
        if (
          !msg.blocks.some(
            (b) => b.block_id === blockId && b.kind === "quick_check",
          )
        ) {
          continue;
        }
        const key = `${msg.id}:${msgRev}:${blockId}`;
        const prev = next[key] ?? {};
        if (prev.selectedChoice !== choice) {
          next[key] = { ...prev, selectedChoice: choice };
          changed = true;
        }
      }
    }

    if (changed) {
      this.setState({ practiceStateByKey: next });
    }
  }

  private async persistQuickCheckChoice(key: string, choice: number) {
    if (this.state.capabilities?.features.quick_check_choices !== true) return;
    const convId = this.state.activeConversationId;
    if (!convId || this.state.activeConversation?.temporary) return;

    let matchedMessage: ChatMessage | null = null;
    let matchedBlockId: string | null = null;
    for (const msg of this.state.messages) {
      if (msg.role !== "assistant") continue;
      const prefix = `${msg.id}:${msg.revision || 1}:`;
      if (!key.startsWith(prefix)) continue;
      const blockId = key.slice(prefix.length);
      if (
        msg.blocks.some(
          (b) => b.block_id === blockId && b.kind === "quick_check",
        )
      ) {
        matchedMessage = msg;
        matchedBlockId = blockId;
        break;
      }
    }
    if (!matchedMessage || !matchedBlockId) return;

    const ep = this.epoch;
    const userId = this.state.userId;
    try {
      const res = await saveChatQuickCheckChoice(
        convId,
        matchedMessage.id,
        matchedBlockId,
        { choice },
        { csrfToken: this.csrfToken },
      );
      if (
        ep !== this.epoch ||
        this.state.userId !== userId ||
        this.state.activeConversationId !== convId
      ) {
        return;
      }
      if (
        typeof res.choice === "number" &&
        Number.isInteger(res.choice) &&
        res.choice >= 0
      ) {
        const current = this.state.practiceStateByKey[key] ?? {};
        if (current.selectedChoice !== res.choice) {
          this.setState({
            practiceStateByKey: {
              ...this.state.practiceStateByKey,
              [key]: { ...current, selectedChoice: res.choice },
            },
          });
        }
      }
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        this.handleAuthFailure(err);
      }
    }
  }

  resetPracticeItems(keys: string[]) {
    if (!keys.length) return;
    const next = { ...this.state.practiceStateByKey };
    let changed = false;
    for (const k of keys) {
      if (k in next) {
        delete next[k];
        changed = true;
      }
    }
    if (changed) {
      this.setState({ practiceStateByKey: next });
    }
  }

  clearError() {
    this.setState({ error: null });
  }

  setToast(toast: string | null) {
    this.setState({ toast });
  }

  /* ========================= Quotes / Annotations ========================= */

  addQuote(quote: Omit<ChatDraftQuote, "id">) {
    const id = `q_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    this.setState({
      quotes: [...this.state.quotes, { ...quote, id }],
    });
  }

  updateQuoteNote(quoteId: string, note: string) {
    const capped = Array.from(note).slice(0, ANNOTATION_MAX_NOTE_LENGTH).join("");
    const clean = capped.normalize("NFC").trim();
    this.setState({
      quotes: this.state.quotes.map((q) => {
        if (q.id !== quoteId) return q;
        const nextAnnotation: ChatAnnotation = { ...q.annotation };
        if (clean) nextAnnotation.note = clean;
        else delete nextAnnotation.note;
        return {
          ...q,
          note: capped,
          annotation: nextAnnotation,
        };
      }),
    });
  }

  removeQuote(quoteId: string) {
    this.setState({
      quotes: this.state.quotes.filter((q) => q.id !== quoteId),
    });
  }

  clearQuotes() {
    this.setState({ quotes: [] });
  }

  /* ========================= Attachments ========================= */

  private abortInFlightAttachmentUploads() {
    for (const [localId, ctrl] of this.attachmentAborts.entries()) {
      ctrl.abort();
      this.attachmentAborts.delete(localId);
    }
    const next: ChatPendingAttachment[] = [];
    for (const att of this.state.attachments) {
      if (att.status === "uploading") {
        if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
      } else {
        next.push(att);
      }
    }
    if (next.length !== this.state.attachments.length) {
      this.setState({ attachments: next });
    }
  }

  private cleanupPendingAttachments(deleteRemoteUnlinked: boolean) {
    for (const ctrl of this.attachmentAborts.values()) {
      ctrl.abort();
    }
    this.attachmentAborts.clear();
    const toDelete = this.state.attachments
      .filter((a) => a.attachmentId && a.status === "ready")
      .map((a) => a.attachmentId!);
    for (const att of this.state.attachments) {
      if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
    }
    this.setState({ attachments: [] });
    if (deleteRemoteUnlinked) {
      for (const attId of toDelete) {
        void deleteChatAttachment(attId, { csrfToken: this.csrfToken }).catch(
          () => {},
        );
      }
    }
  }

  async addImageFiles(files: File[]): Promise<string | null> {
    const caps = this.state.capabilities;
    const activeModel = caps?.models.find(
      (m) => m.id === this.state.selectedModel,
    );
    if (!caps?.features.attachments || !activeModel?.images) {
      return "Mô hình hoặc phiên hiện tại không hỗ trợ đính kèm ảnh.";
    }
    if (!files.length) return null;

    const limits = caps.limits;
    const currentReadyAndUploading = this.state.attachments.filter(
      (a) => a.status !== "error",
    );
    let runningCount = currentReadyAndUploading.length;
    let runningBytes = currentReadyAndUploading.reduce(
      (sum, a) => sum + a.size,
      0,
    );

    const errors: string[] = [];
    const targetConvKey = this.state.activeConversationId ?? "__draft__";
    const ep = this.epoch;

    for (const file of files) {
      if (!file.type.startsWith("image/")) {
        errors.push(`“${file.name}” không phải định dạng ảnh được hỗ trợ.`);
        continue;
      }
      if (runningCount >= limits.images) {
        errors.push(`Chỉ được đính kèm tối đa ${limits.images} ảnh mỗi lượt.`);
        break;
      }
      if (file.size > limits.image_bytes) {
        errors.push(
          `“${file.name}” vượt quá dung lượng tối đa ${(limits.image_bytes / (1024 * 1024)).toFixed(1)} MB.`,
        );
        continue;
      }
      if (runningBytes + file.size > limits.total_bytes) {
        errors.push(
          `Tổng dung lượng ảnh vượt giới hạn ${(limits.total_bytes / (1024 * 1024)).toFixed(1)} MB.`,
        );
        continue;
      }

      let width = 0;
      let height = 0;
      try {
        const dims = await measureImageDimensions(file);
        width = dims.width;
        height = dims.height;
      } catch {
        errors.push(`Không đọc được kích thước ảnh “${file.name}”.`);
        continue;
      }

      if (width * height > limits.pixels) {
        errors.push(
          `Ảnh “${file.name}” (${width}×${height}) vượt quá giới hạn ${(limits.pixels / 1_000_000).toFixed(1)} triệu pixel.`,
        );
        continue;
      }

      runningCount += 1;
      runningBytes += file.size;

      const localId = `att_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      const previewUrl = URL.createObjectURL(file);
      const pending: ChatPendingAttachment = {
        localId,
        attachmentId: null,
        filename: file.name || "pasted-image.png",
        mime: file.type,
        size: file.size,
        width,
        height,
        previewUrl,
        status: "uploading",
      };

      this.setState({ attachments: [...this.state.attachments, pending] });

      const controller = new AbortController();
      this.attachmentAborts.set(localId, controller);

      void uploadChatAttachment(file, {
        csrfToken: this.csrfToken,
        signal: controller.signal,
      })
        .then((uploaded: ChatAttachmentUploadResponse) => {
          this.attachmentAborts.delete(localId);
          const currentConvKey = this.state.activeConversationId ?? "__draft__";
          if (
            controller.signal.aborted ||
            ep !== this.epoch ||
            currentConvKey !== targetConvKey
          ) {
            // Conversation changed while uploading -> unlink server attachment cleanly!
            void deleteChatAttachment(uploaded.id, {
              csrfToken: this.csrfToken,
            }).catch(() => {});
            URL.revokeObjectURL(previewUrl);
            return;
          }
          this.setState({
            attachments: this.state.attachments.map((a) =>
              a.localId === localId
                ? {
                    ...a,
                    attachmentId: uploaded.id,
                    width: uploaded.width || a.width,
                    height: uploaded.height || a.height,
                    mime: uploaded.mime || a.mime,
                    size: uploaded.size || a.size,
                    status: "ready",
                  }
                : a,
            ),
          });
        })
        .catch((err: unknown) => {
          this.attachmentAborts.delete(localId);
          if (controller.signal.aborted || ep !== this.epoch) return;
          if (err instanceof ApiError && this.handleAuthFailure(err)) return;
          const msg =
            err instanceof Error ? err.message : "Tải ảnh lên thất bại.";
          this.setState({
            attachments: this.state.attachments.map((a) =>
              a.localId === localId
                ? { ...a, status: "error", error: msg }
                : a,
            ),
          });
        });
    }

    const combined = errors.length ? errors.join(" ") : null;
    if (combined) this.setState({ toast: combined });
    return combined;
  }

  async removeAttachment(localId: string) {
    const target = this.state.attachments.find((a) => a.localId === localId);
    if (!target) return;
    const ctrl = this.attachmentAborts.get(localId);
    if (ctrl) {
      ctrl.abort();
      this.attachmentAborts.delete(localId);
    }
    if (target.previewUrl) URL.revokeObjectURL(target.previewUrl);
    this.setState({
      attachments: this.state.attachments.filter((a) => a.localId !== localId),
    });
    if (target.attachmentId) {
      try {
        await deleteChatAttachment(target.attachmentId, {
          csrfToken: this.csrfToken,
        });
      } catch {
        // Unlink best effort
      }
    }
  }

  /* ========================= Send Turn / Branch / Regenerate ========================= */

  async sendTurn(options: {
    text?: string;
    parentMessageId?: string | null;
    overrideScope?: ChatScope;
    feedback?: CreateTurnFeedbackPayload;
    visual?: ChatVisualRequest;
    analysis?: ChatAnalysisPayload;
    confirmImages?: boolean;
    retryOverride?: ChatPendingTurnRetry;
    preserveDraft?: boolean;
  } = {}): Promise<ChatConversation | null> {
    if (this.submittingLock) return null;
    if (this.state.capabilitiesStatus !== "ready" || !this.state.capabilities) {
      return null;
    }

    const caps = this.state.capabilities;
    const ep = this.epoch;
    const convEp = this.conversationEpoch;

    // If retrying a network-failed turn, strictly reuse the EXACT Idempotency-Key and body!
    if (options.retryOverride) {
      if (
        this.state.activeConversationId !== options.retryOverride.conversationId
      ) {
        return null;
      }
      return this.dispatchTurnPayload(
        options.retryOverride.conversationId,
        options.retryOverride.payload,
        options.retryOverride.idempotencyKey,
        true,
      );
    }

    const hasFeedback = Boolean(options.feedback);
    const hasAnalysis = Boolean(options.analysis);
    const isMultiAgent =
      !hasFeedback && !hasAnalysis && this.state.selectedMode === "multi_agent";

    if (hasAnalysis && !caps.features.analysis) {
      this.setState({
        error: {
          code: "ANALYSIS_DISABLED",
          message: "Chế độ Phân tích dữ liệu hiện không khả dụng.",
        },
      });
      return null;
    }

    if (isMultiAgent && !caps.features.multi_agent) {
      this.setState({
        selectedMode: "standard",
        error: {
          code: "MULTI_AGENT_DISABLED",
          message: "Chế độ Nghiên cứu nhiều bước hiện không khả dụng.",
        },
      });
      return null;
    }

    const rawText = (options.text ?? this.state.draftText).trim();
    const scopeCandidate = options.overrideScope ?? this.state.scope;

    if (isMultiAgent) {
      if (scopeCandidate.type === "none") {
        this.setState({
          error: {
            code: "RESEARCH_SCOPE_REQUIRED",
            message:
              "Nghiên cứu nhiều bước yêu cầu chọn ít nhất một tài liệu PDF, notebook hoặc thư viện.",
          },
        });
        return null;
      }
      if (!rawText) {
        this.setState({
          error: {
            code: "RESEARCH_TEXT_REQUIRED",
            message: "Vui lòng nhập câu hỏi nghiên cứu.",
          },
        });
        return null;
      }
      if (this.state.attachments.length > 0 || this.state.quotes.length > 0) {
        this.setState({
          error: {
            code: "RESEARCH_INCOMPATIBLE_INPUT",
            message:
              "Nghiên cứu nhiều bước không hỗ trợ ảnh đính kèm hoặc đoạn trích. Hãy xóa chúng trước khi gửi.",
          },
        });
        return null;
      }
    }

    if (!hasFeedback && !hasAnalysis && !isMultiAgent) {
      if (this.state.attachments.some((a) => a.status === "uploading")) {
        this.setState({
          toast: "Đang tải ảnh đính kèm lên, vui lòng chờ giây lát…",
        });
        return null;
      }
      if (this.state.attachments.some((a) => a.status === "error")) {
        this.setState({
          error: {
            code: "INVALID_ATTACHMENTS",
            message:
              "Còn ảnh đính kèm lỗi. Hãy xóa ảnh không hợp lệ trước khi gửi.",
          },
        });
        return null;
      }
    }

    const readyAttachmentIds =
      hasFeedback || hasAnalysis || isMultiAgent
        ? []
        : this.state.attachments
            .filter((a) => a.status === "ready" && a.attachmentId)
            .map((a) => a.attachmentId!);

    const effectiveText = hasFeedback
      ? options.feedback!.text
      : hasAnalysis
        ? rawText || buildAnalysisShortLabel(options.analysis!, true)
        : rawText;

    // Allow image-only messages in standard mode (text may be empty when at least 1 uploaded image is attached).
    if (!effectiveText && readyAttachmentIds.length === 0) return null;

    if (countCodePoints(effectiveText) > caps.limits.text) {
      this.setState({
        error: {
          code: "TEXT_TOO_LONG",
          message: `Tin nhắn vượt quá giới hạn ${caps.limits.text.toLocaleString("vi-VN")} ký tự.`,
        },
      });
      return null;
    }

    const useExternalSearch =
      !hasFeedback &&
      !hasAnalysis &&
      !isMultiAgent &&
      Boolean(this.state.externalSearch && caps.features.external_search);
    const cleanResearchQuery = useExternalSearch
      ? this.state.researchQuery.normalize("NFC").trim()
      : "";
    if (useExternalSearch && !cleanResearchQuery) {
      this.setState({
        error: {
          code: "RESEARCH_QUERY_REQUIRED",
          message:
            "Vui lòng nhập từ khóa riêng gửi ra nguồn ngoài trước khi bật Tìm nguồn ngoài.",
        },
      });
      return null;
    }

    // Build strict annotations tied strictly to messages in the active conversation.
    // Feedback, Analysis, Multi-agent, and brand-new conversations send no annotations.
    const activeMessageIds = this.state.activeConversationId
      ? new Set(
          this.state.messages
            .filter((m) => !isLocalOutgoingMessage(m))
            .map((m) => m.id),
        )
      : null;
    const annotations: ChatAnnotation[] =
      hasFeedback || hasAnalysis || isMultiAgent || !activeMessageIds
        ? []
        : this.state.quotes
            .filter((q) => activeMessageIds.has(q.annotation.message_id))
            .map((q) => {
              const cleanNote = q.note
                ? Array.from(q.note.normalize("NFC").trim())
                    .slice(0, ANNOTATION_MAX_NOTE_LENGTH)
                    .join("")
                : "";
              const out: ChatAnnotation = {
                kind: "message_block",
                message_id: q.annotation.message_id,
                revision: q.annotation.revision,
                block_id: q.annotation.block_id,
              };
              if (q.annotation.start !== undefined) out.start = q.annotation.start;
              if (q.annotation.end !== undefined) out.end = q.annotation.end;
              if (q.annotation.value !== undefined) out.value = q.annotation.value;
              if (cleanNote) out.note = cleanNote;
              return out;
            });

    // Feedback & Analysis drafts MUST NOT send document scope or attachments (store keeps user's Reader scope intact).
    const scopeToUse: ChatScope =
      hasFeedback || hasAnalysis ? { type: "none" } : scopeCandidate;
    const visualToUse =
      hasFeedback || hasAnalysis || isMultiAgent
        ? undefined
        : (options.visual ?? this.state.requestedVisual ?? undefined);
    const modeToUse = hasAnalysis
      ? "analysis"
      : isMultiAgent
        ? "multi_agent"
        : "standard";
    const useKnowledgeScopeDocuments =
      modeToUse === "standard" &&
      !hasFeedback &&
      !useExternalSearch &&
      Boolean(caps.features.knowledge_scope) &&
      this.state.knowledgeScope === "documents" &&
      scopeToUse.type !== "none";

    this.submittingLock = true;
    this.setState({ submitting: true, error: null, pendingTurnRetry: null });

    let conversation = this.state.activeConversation;
    let conversationId = this.state.activeConversationId;

    // Create conversation first if none active yet (draft stays invisible in history until first turn!).
    if (!conversationId) {
      try {
        conversation = await createChatConversation(
          { temporary: this.state.temporaryMode && caps.features.temporary },
          { csrfToken: this.csrfToken },
        );
        if (
          ep !== this.epoch ||
          convEp !== this.conversationEpoch ||
          this.state.activeConversationId !== null
        ) {
          return null;
        }
        conversationId = conversation.id;
        this.setState({
          activeConversationId: conversation.id,
          activeConversation: conversation,
        });
      } catch (err: unknown) {
        if (ep !== this.epoch || convEp !== this.conversationEpoch) {
          return null;
        }
        this.submittingLock = false;
        this.setState({ submitting: false });
        if (err instanceof ApiError) {
          if (this.handleAuthFailure(err)) return null;
          this.setState({
            error: { code: err.code, status: err.status, message: err.message },
          });
        } else {
          this.setState({
            error: {
              code: "NETWORK_ERROR",
              message: "Không thể khởi tạo cuộc trò chuyện. Kiểm tra mạng và thử lại.",
              retryable: true,
            },
          });
        }
        return null;
      }
    }

    const parentMessageId =
      options.parentMessageId !== undefined
        ? options.parentMessageId
        : (conversation?.last_message_id ?? null);

    const payload: CreateChatTurnPayload = {
      text: effectiveText,
      parent_message_id: parentMessageId,
      scope: scopeToUse,
      model: this.state.selectedModel,
      reasoning: hasAnalysis ? null : this.state.selectedReasoning,
      mode: modeToUse,
      annotations,
      attachment_ids: readyAttachmentIds,
      external_search: useExternalSearch,
      ...(useExternalSearch ? { research_query: cleanResearchQuery } : {}),
      ...(useKnowledgeScopeDocuments
        ? { knowledge_scope: "documents" as const }
        : {}),
      ...(options.feedback ? { feedback: options.feedback } : {}),
      ...(options.analysis ? { analysis: options.analysis } : {}),
      ...(options.confirmImages && readyAttachmentIds.length > 0
        ? { confirm_images: true }
        : {}),
      ...(visualToUse && caps.features.interactive
        ? { visual: visualToUse }
        : {}),
    };

    const idempotencyKey = generateChatIdempotencyKey(
      hasAnalysis ? "analysis" : "turn",
    );
    this.submittingLock = false;
    return this.dispatchTurnPayload(
      conversationId,
      payload,
      idempotencyKey,
      Boolean(options.preserveDraft || hasAnalysis),
    );
  }

  async submitProposal(
    message: ChatMessage,
    proposal: ChatMessageProposal,
    locale: "vi" | "en" = "vi",
  ): Promise<ChatConversation | null> {
    if (this.submittingLock) return null;
    if (this.state.capabilitiesStatus !== "ready" || !this.state.capabilities) {
      return null;
    }

    const conversationId = this.state.activeConversationId;
    if (!conversationId) return null;

    const currentMessage = this.state.messages.find(
      (m) => m.id === message.id && m.revision === message.revision,
    );
    if (!currentMessage) return null;

    const eligible = isMessageProposalEligible({
      message: currentMessage,
      messages: this.state.messages,
      conversation: this.state.activeConversation,
      capabilities: this.state.capabilities,
      activeRun: this.state.activeRun,
      submitting: this.state.submitting,
      hasPendingRetry: Boolean(
        this.state.pendingTurnRetry || this.state.pendingDecisionRetry,
      ),
    });
    if (!eligible || currentMessage.proposal?.kind !== proposal.kind) {
      return null;
    }

    const payload = buildProposalTurnPayload(
      currentMessage,
      currentMessage.proposal,
      locale === "vi",
    );
    const idempotencyKey = generateChatIdempotencyKey("proposal");
    return this.dispatchTurnPayload(
      conversationId,
      payload,
      idempotencyKey,
      true,
    );
  }

  private async dispatchTurnPayload(
    conversationId: string,
    payload: CreateChatTurnPayload,
    idempotencyKey: string,
    preserveDraft: boolean,
  ): Promise<ChatConversation | null> {
    if (this.submittingLock) return null;
    const dispatchUserId = this.state.userId;
    if (!dispatchUserId || this.state.activeConversationId !== conversationId) {
      if (this.state.submitting) {
        this.setState({ submitting: false });
      }
      return null;
    }

    const ep = this.epoch;
    const convEp = this.conversationEpoch;
    this.submittingLock = true;

    // Immediately append a local outgoing user bubble keyed by idempotencyKey
    // so the user sees their sent turn right away before terminal/approval refresh.
    const localId = `${LOCAL_OUTGOING_MESSAGE_PREFIX}${idempotencyKey}`;
    const knownServerMessageIds = new Set(
      this.state.messages
        .filter((m) => !isLocalOutgoingMessage(m))
        .map((m) => m.id),
    );
    const clonedScope = cloneValidChatScope(payload.scope) ?? { type: "none" };
    const localMessage: ChatMessage = {
      id: localId,
      role: "user",
      parent_message_id: payload.parent_message_id ?? null,
      run_id: null,
      revision: 1,
      text: payload.text,
      blocks: [],
      citations: [],
      attachment_ids: Array.isArray(payload.attachment_ids)
        ? [...payload.attachment_ids]
        : [],
      scope: clonedScope,
      created_at: Math.floor(Date.now() / 1000),
      proposal: null,
    };
    const pendingEntry: PendingLocalOutgoing = {
      localId,
      userId: dispatchUserId,
      conversationId,
      idempotencyKey,
      runId: null,
      runMessageId: null,
      userMessageId: null,
      knownServerMessageIds,
      message: localMessage,
    };
    this.setLocalOutgoing(pendingEntry);

    this.setState({
      submitting: true,
      error: null,
      messages: this.mergeLocalOutgoingIntoMessages(
        this.state.messages,
        pendingEntry,
      ),
    });

    this.turnAbort?.abort();
    const controller = new AbortController();
    this.turnAbort = controller;

    try {
      const run = await createChatTurn(conversationId, payload, {
        idempotencyKey,
        csrfToken: this.csrfToken,
        signal: controller.signal,
      });
      if (
        controller.signal.aborted ||
        ep !== this.epoch ||
        convEp !== this.conversationEpoch ||
        this.state.userId !== dispatchUserId ||
        this.state.activeConversationId !== conversationId ||
        (run.conversation_id && run.conversation_id !== conversationId)
      ) {
        this.removeLocalOutgoingIfMatches(
          dispatchUserId,
          conversationId,
          localId,
        );
        if (this.turnAbort === controller) {
          this.turnAbort = null;
          this.submittingLock = false;
        }
        return null;
      }

      const rawUserMessageId = (
        run as ChatRun & { user_message_id?: string | null }
      ).user_message_id;
      const acceptedUserMessageId =
        typeof rawUserMessageId === "string" &&
        rawUserMessageId.trim().length > 0
          ? rawUserMessageId
          : null;
      const acceptedLocalMessage: ChatMessage = {
        ...pendingEntry.message,
        run_id: run.run_id,
      };
      const acceptedEntry: PendingLocalOutgoing = {
        ...pendingEntry,
        runId: run.run_id,
        runMessageId: run.message_id ?? null,
        userMessageId: acceptedUserMessageId,
        message: acceptedLocalMessage,
      };
      this.setLocalOutgoing(acceptedEntry);

      // Clear draft, quotes, requested visual & local attachment previews (now linked server-side).
      // Also reset multi_agent back to standard (explicit opt-in for one turn only!).
      if (!preserveDraft) {
        for (const att of this.state.attachments) {
          if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
        }
        this.setState({
          draftText: "",
          quotes: [],
          attachments: [],
          requestedVisual: null,
          researchQuery: "",
          ...(payload.mode === "multi_agent"
            ? { selectedMode: "standard" }
            : {}),
        });
      } else if (payload.mode === "multi_agent") {
        this.setState({ selectedMode: "standard" });
      }

      const initialActivity: ChatRunActivity | null =
        !isTerminalRunStatus(run.status) && run.status !== "awaiting_approval"
          ? createEmptyRunActivity(run.run_id, run.conversation_id, run.status, {
              liveStartedAtMs: Date.now(),
            })
          : null;

      this.setState({
        messages: this.mergeLocalOutgoingIntoMessages(
          this.state.messages,
          acceptedEntry,
        ),
        activeRun: run,
        runsById: this.recordRun(run),
        runActivity: initialActivity,
        ...(initialActivity
          ? {
              runActivityByRunId: {
                ...this.state.runActivityByRunId,
                [run.run_id]: initialActivity,
              },
            }
          : {}),
        pendingTurnRetry: null,
        submitting: false,
        progressLabel:
          run.status === "awaiting_approval"
            ? run.clarification && !run.approval
              ? "Chờ bạn làm rõ yêu cầu"
              : "Tạm dừng chờ bạn xác nhận"
            : null,
        streamingText: "",
        lastEventId: 0,
      });

      if (this.turnAbort === controller) {
        this.turnAbort = null;
        this.submittingLock = false;
      }

      if (isTerminalRunStatus(run.status) || run.status === "awaiting_approval") {
        await this.refreshConversationAfterRun(conversationId, {
          settledRunId: isTerminalRunStatus(run.status) ? run.run_id : null,
        });
      } else {
        void this.watchRun(run);
      }
      return this.state.activeConversation;
    } catch (err: unknown) {
      if (this.turnAbort === controller) {
        this.turnAbort = null;
        this.submittingLock = false;
      }
      this.removeLocalOutgoingIfMatches(dispatchUserId, conversationId, localId);

      if (
        controller.signal.aborted ||
        ep !== this.epoch ||
        convEp !== this.conversationEpoch ||
        this.state.userId !== dispatchUserId
      ) {
        return null;
      }

      const nextMessages =
        this.state.activeConversationId === conversationId
          ? this.state.messages.filter((m) => m.id !== localId)
          : this.state.messages;
      this.setState({ submitting: false, messages: nextMessages });

      if (err instanceof ApiError) {
        if (this.handleAuthFailure(err)) return null;
        const retryable = err.status >= 500 || err.status === 503;
        if (this.state.activeConversationId === conversationId) {
          this.setState({
            error: {
              code: err.code,
              status: err.status,
              message: err.message,
              retryable,
            },
            pendingTurnRetry: retryable
              ? { conversationId, idempotencyKey, payload }
              : null,
          });
        }
        if (err.status === 429) {
          this.quotaChangedHandler?.();
        }
      } else {
        // Network error / lost ACK -> keep EXACT Idempotency-Key & payload!
        if (this.state.activeConversationId === conversationId) {
          this.setState({
            pendingTurnRetry: { conversationId, idempotencyKey, payload },
            error: {
              code: "NETWORK_INTERRUPTED",
              message:
                "Mất kết nối sau khi gửi. Hệ thống giữ nguyên khóa yêu cầu cũ — bấm «Thử lại an toàn» để tránh gửi trùng.",
              retryable: true,
            },
          });
        }
      }
      return null;
    }
  }

  /* ========================= Run Watch (Live SSE + Authoritative GET Recovery) ========================= */

  stopLiveWatch() {
    this.stopRunWatch();
  }

  private stopRunWatch() {
    this.runWatchAbort?.abort();
    this.runWatchAbort = null;
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private clearClarificationDraftIfStale(run: ChatRun) {
    const activeClarificationKey =
      run.status === "awaiting_approval" && !run.approval && run.clarification
        ? `${run.run_id}:${run.clarification.id}`
        : null;
    if (activeClarificationKey === null) {
      clearStoredPendingClarificationDraft();
    }
    const draft = this.state.clarificationDraft;
    if (!draft || !draft.key.startsWith(`${run.run_id}:`)) return undefined;
    if (draft.key !== activeClarificationKey) {
      clearStoredPendingClarificationDraft();
      return null;
    }
    return undefined;
  }

  async reconcileActiveRun() {
    const conv = this.state.activeConversation;
    if (!conv?.active_run_id) return;
    if (
      this.state.activeRun?.run_id === conv.active_run_id &&
      (this.state.activeRun.status === "awaiting_approval" ||
        isTerminalRunStatus(this.state.activeRun.status))
    ) {
      return;
    }
    await this.attachAndWatchRun(conv.active_run_id, conv.id);
  }

  private async attachAndWatchRun(runId: string, conversationId: string) {
    const ep = this.epoch;
    try {
      const run = await fetchChatRun(runId);
      if (ep !== this.epoch || this.state.activeConversationId !== conversationId) {
        return;
      }
      const nextDraft = this.clearClarificationDraftIfStale(run);
      const restoredDraft =
        nextDraft === null ? {} : this.restorePendingClarificationDraft(run);
      this.setState({
        activeRun: run,
        runsById: this.recordRun(run),
        ...(nextDraft === null ? { clarificationDraft: null } : restoredDraft),
        progressLabel:
          run.status === "awaiting_approval"
            ? run.clarification && !run.approval
              ? "Chờ bạn làm rõ yêu cầu"
              : "Tạm dừng chờ bạn xác nhận"
            : null,
      });
      if (isTerminalRunStatus(run.status)) {
        await this.refreshConversationAfterRun(conversationId, {
          settledRunId: run.run_id,
        });
      } else if (run.status !== "awaiting_approval") {
        void this.watchRun(run);
      }
    } catch (err: unknown) {
      if (ep !== this.epoch || this.state.activeConversationId !== conversationId) {
        return;
      }
      if (err instanceof ApiError) {
        if (this.handleAuthFailure(err)) return;
        this.setState({
          error: { code: err.code, status: err.status, message: err.message },
        });
      }
    }
  }

  private async watchRun(initialRun: ChatRun) {
    this.stopRunWatch();
    const ep = this.epoch;
    const runId = initialRun.run_id;
    const convId = initialRun.conversation_id;
    const controller = new AbortController();
    this.runWatchAbort = controller;

    const existingActivity =
      this.state.runActivity?.runId === runId
        ? this.state.runActivity
        : this.state.runActivityByRunId[runId] ?? null;
    let currentActivity: ChatRunActivity = existingActivity
      ? {
          ...existingActivity,
          liveStartedAtMs: existingActivity.liveStartedAtMs ?? Date.now(),
          status: initialRun.status,
          currentType:
            existingActivity.currentType === "approval.required" ||
            existingActivity.currentType === "clarification.required"
              ? null
              : existingActivity.currentType,
        }
      : createEmptyRunActivity(runId, convId, initialRun.status, {
          liveStartedAtMs: Date.now(),
        });

    let lastEventId =
      this.state.activeRun?.run_id === runId ? this.state.lastEventId : 0;
    const seenEventIds = new Set<number>(currentActivity.seenEventIds);
    for (const id of seenEventIds) {
      if (id > lastEventId) lastEventId = id;
    }

    this.setState({
      runActivity: currentActivity,
      runActivityByRunId: {
        ...this.state.runActivityByRunId,
        [runId]: currentActivity,
      },
      lastEventId,
      streamingText: "",
    });

    const handleEvent = (ev: ChatRunEvent) => {
      if (controller.signal.aborted || ep !== this.epoch) return;
      if (this.state.activeConversationId !== convId) return;
      if (ev.run_id !== runId) return;
      if (ev.conversation_id && ev.conversation_id !== convId) return;
      if (ev.event_id <= lastEventId || seenEventIds.has(ev.event_id)) return;

      lastEventId = ev.event_id;
      seenEventIds.add(ev.event_id);

      const updatedActivity = applyAllowlistedRunEvent(currentActivity, ev);
      if (!updatedActivity) {
        // Ignored event (usage.updated, conversation.updated, or unknown): advance cursor only.
        this.setState({ lastEventId });
        return;
      }

      currentActivity = updatedActivity;
      const nextLabel = updatedActivity.currentType
        ? getActivityEventLabel(updatedActivity.currentType, true)
        : null;
      this.setState({
        lastEventId,
        runActivity: currentActivity,
        runActivityByRunId: {
          ...this.state.runActivityByRunId,
          [runId]: currentActivity,
        },
        ...(nextLabel !== null ? { progressLabel: nextLabel } : {}),
        streamingText: "",
      });
    };

    const tick = async () => {
      if (controller.signal.aborted || ep !== this.epoch) return;
      if (this.state.activeConversationId !== convId) return;

      if (typeof document !== "undefined" && document.hidden) {
        this.pollTimer = setTimeout(() => void tick(), 4000);
        return;
      }

      let hadStreamError = false;

      // 1. Live SSE stream GET /runs/{id}/events?after=lastEventId&live=true (GET-only resume)
      try {
        const batch = await readChatRunEventBatch(runId, {
          after: lastEventId,
          live: true,
          signal: controller.signal,
          onEvent: handleEvent,
        });
        lastEventId = Math.max(lastEventId, batch.lastEventId);
      } catch (err: unknown) {
        if (controller.signal.aborted || ep !== this.epoch) return;
        if (err instanceof ApiError && this.handleAuthFailure(err)) return;
        hadStreamError = true;
        // Network drop / SSE unavailable: recover via authoritative GET /runs/{id}.
      }

      if (
        controller.signal.aborted ||
        ep !== this.epoch ||
        this.state.activeConversationId !== convId
      ) {
        return;
      }

      // 2. Authoritative status check via GET /runs/{id}
      try {
        const latest = await fetchChatRun(runId, controller.signal);
        if (
          controller.signal.aborted ||
          ep !== this.epoch ||
          this.state.activeConversationId !== convId
        ) {
          return;
        }
        if (latest.run_id !== runId || latest.conversation_id !== convId) return;

        const isSettled =
          isTerminalRunStatus(latest.status) ||
          latest.status === "awaiting_approval";
        currentActivity = {
          ...currentActivity,
          status: latest.status,
        };

        const nextDraft = this.clearClarificationDraftIfStale(latest);
        this.setState({
          activeRun: latest,
          runsById: this.recordRun(latest),
          ...(nextDraft === null ? { clarificationDraft: null } : {}),
          runActivity: currentActivity,
          runActivityByRunId: {
            ...this.state.runActivityByRunId,
            [runId]: currentActivity,
          },
          lastEventId,
          ...(latest.status === "awaiting_approval"
            ? {
                progressLabel:
                  latest.clarification && !latest.approval
                    ? "Chờ bạn làm rõ yêu cầu"
                    : "Tạm dừng chờ bạn xác nhận",
              }
            : isTerminalRunStatus(latest.status)
              ? { progressLabel: null }
              : {}),
        });

        if (isSettled) {
          this.stopRunWatch();
          await this.refreshConversationAfterRun(convId, {
            settledRunId: isTerminalRunStatus(latest.status)
              ? latest.run_id
              : null,
          });
          return;
        }
      } catch (err: unknown) {
        if (controller.signal.aborted || ep !== this.epoch) return;
        if (err instanceof ApiError) {
          if (this.handleAuthFailure(err)) return;
          if (err.status === 403 || err.status === 404) {
            this.stopRunWatch();
            this.deleteLocalOutgoingForRun(convId, runId);
            this.setState({
              activeRun: null,
              runActivity: null,
              progressLabel: null,
              messages: this.state.messages.filter(
                (m) => !isLocalOutgoingMessage(m),
              ),
              error: {
                code: err.code,
                status: err.status,
                message: err.message,
              },
            });
            return;
          }
        }
        hadStreamError = true;
      }

      if (
        !controller.signal.aborted &&
        ep === this.epoch &&
        this.state.activeConversationId === convId
      ) {
        const delay =
          typeof document !== "undefined" && document.hidden
            ? 4500
            : hadStreamError
              ? 1000
              : 250;
        this.pollTimer = setTimeout(() => void tick(), delay);
      }
    };

    void tick();
  }

  private async refreshConversationAfterRun(
    conversationId: string,
    options: { settledRunId?: string | null } = {},
  ) {
    const ep = this.epoch;
    const userId = this.state.userId;
    try {
      const res = await fetchChatMessages(conversationId, { limit: 50 });
      if (ep !== this.epoch || !userId || this.state.userId !== userId) return;
      this.upsertConversationInList(res.conversation);
      const normalized = normalizeMessages(res.items);
      const reconciledMessages = this.reconcileServerMessages(
        userId,
        conversationId,
        normalized,
        res.conversation,
        { settledRunId: options.settledRunId ?? null },
      );
      if (this.state.activeConversationId === conversationId) {
        const serverActivity = parseServerActivityMap(
          res.activity,
          conversationId,
        );
        const nextActivityByRunId = mergeRunActivityMaps(
          this.state.runActivityByRunId,
          serverActivity,
        );
        const nextRunActivity =
          this.state.runActivity &&
          nextActivityByRunId[this.state.runActivity.runId]
            ? nextActivityByRunId[this.state.runActivity.runId]
            : this.state.runActivity;
        this.setState({
          activeConversation: res.conversation,
          messages: reconciledMessages,
          messagesNextCursor: res.next_cursor ?? null,
          runActivity: nextRunActivity,
          runActivityByRunId: nextActivityByRunId,
          streamingText: "",
        });
      }
      this.quotaChangedHandler?.();
    } catch (err: unknown) {
      if (err instanceof ApiError) this.handleAuthFailure(err);
    }
  }

  async refreshActiveRun() {
    const run = this.state.activeRun;
    if (!run) return;
    const ep = this.epoch;
    try {
      const latest = await fetchChatRun(run.run_id);
      if (
        ep !== this.epoch ||
        this.state.activeConversationId !== latest.conversation_id
      ) {
        return;
      }
      const nextDraft = this.clearClarificationDraftIfStale(latest);
      this.setState({
        activeRun: latest,
        runsById: this.recordRun(latest),
        ...(nextDraft === null ? { clarificationDraft: null } : {}),
      });
      if (isTerminalRunStatus(latest.status) || latest.status === "awaiting_approval") {
        await this.refreshConversationAfterRun(latest.conversation_id, {
          settledRunId: isTerminalRunStatus(latest.status)
            ? latest.run_id
            : null,
        });
      } else {
        void this.watchRun(latest);
      }
    } catch (err: unknown) {
      if (err instanceof ApiError && !this.handleAuthFailure(err)) {
        this.setState({ toast: err.message });
      }
    }
  }

  async cancelActiveRun() {
    const run = this.state.activeRun;
    if (!run || this.state.cancelling) return;
    const ep = this.epoch;
    this.stopRunWatch();
    this.clarificationAbort?.abort();
    this.clarificationAbort = null;
    this.clarificationSubmittingLock = false;
    this.pendingClarificationAttempt = null;
    this.setState({ cancelling: true, submittingClarificationId: null });
    try {
      const updated = await cancelChatRun(run.run_id, {
        csrfToken: this.csrfToken,
      });
      if (ep !== this.epoch) return;
      const finishedActivity =
        this.state.runActivity?.runId === updated.run_id
          ? {
              ...this.state.runActivity,
              status: updated.status,
            }
          : this.state.runActivity;
      const nextDraft = this.clearClarificationDraftIfStale(updated);
      this.setState({
        activeRun: updated,
        runsById: this.recordRun(updated),
        runActivity: finishedActivity,
        ...(nextDraft === null ? { clarificationDraft: null } : {}),
        ...(finishedActivity
          ? {
              runActivityByRunId: {
                ...this.state.runActivityByRunId,
                [updated.run_id]: finishedActivity,
              },
            }
          : {}),
        cancelling: false,
      });
      if (isTerminalRunStatus(updated.status)) {
        this.stopRunWatch();
        await this.refreshConversationAfterRun(updated.conversation_id, {
          settledRunId: updated.run_id,
        });
      } else if (updated.status !== "awaiting_approval") {
        void this.watchRun(updated);
      }
    } catch (err: unknown) {
      if (ep !== this.epoch) return;
      this.setState({ cancelling: false });
      if (err instanceof ApiError && !this.handleAuthFailure(err)) {
        this.setState({ toast: err.message });
      }
      if (!isTerminalRunStatus(run.status) && run.status !== "awaiting_approval") {
        void this.refreshActiveRun();
      }
    }
  }

  /* ========================= Approval Decisions ========================= */

  async reviseResearchQuery(runId: string, actionId: string, revision: number, query: string) {
    if (this.state.decidingActionId || this.state.activeRun?.run_id !== runId) return;
    const ep = this.epoch;
    this.setState({ decidingActionId: actionId, error: null });
    try {
      const updated = await reviseChatResearchQuery(
        runId,
        { action_id: actionId, revision, query },
        { idempotencyKey: generateChatIdempotencyKey("query"), csrfToken: this.csrfToken },
      );
      if (ep !== this.epoch || this.state.activeRun?.run_id !== runId) return;
      this.setState({ activeRun: updated, runsById: this.recordRun(updated) });
    } catch (err: unknown) {
      if (ep !== this.epoch) return;
      if (err instanceof ApiError && this.handleAuthFailure(err)) return;
      if (!(err instanceof ApiError) || err.status === 409) {
        await this.refreshActiveRun();
      }
      if (ep !== this.epoch) return;
      this.setState({
        error: err instanceof ApiError
          ? { code: err.code, status: err.status, message: err.message }
          : { code: "NETWORK_INTERRUPTED", message: "Hãy kiểm tra lại từ khóa trước khi duyệt." },
      });
    } finally {
      if (this.state.decidingActionId === actionId) this.setState({ decidingActionId: null });
    }
  }

  async submitApprovalDecision(
    runId: string,
    actionId: string,
    revision: number,
    decision: "approve" | "reject",
    retryOverride?: ChatPendingDecisionRetry,
  ) {
    if (this.state.decidingActionId) return;
    const ep = this.epoch;
    const key =
      retryOverride?.idempotencyKey || generateChatIdempotencyKey("decision");
    this.setState({
      decidingActionId: actionId,
      error: null,
      pendingDecisionRetry: null,
    });

    try {
      const updated = await decideChatRunAction(
        runId,
        { action_id: actionId, revision, decision },
        { idempotencyKey: key, csrfToken: this.csrfToken },
      );
      if (ep !== this.epoch) return;
      this.setState({
        activeRun: updated,
        runsById: this.recordRun(updated),
        decidingActionId: null,
        pendingDecisionRetry: null,
        ...(updated.ticket_id
          ? { toast: `Đã gửi góp ý · Mã ticket: ${updated.ticket_id}` }
          : decision === "reject"
            ? { toast: "Đã từ chối thao tác — không có lệnh nào được gửi." }
            : {}),
      });
      if (isTerminalRunStatus(updated.status)) {
        await this.refreshConversationAfterRun(updated.conversation_id, {
          settledRunId: updated.run_id,
        });
      } else if (updated.status !== "awaiting_approval") {
        void this.watchRun(updated);
      }
    } catch (err: unknown) {
      if (ep !== this.epoch) return;
      this.setState({ decidingActionId: null });
      if (err instanceof ApiError) {
        if (this.handleAuthFailure(err)) return;
        if (err.status === 409 && err.code === "REVISION_CONFLICT") {
          void this.refreshActiveRun();
          this.setState({
            toast: "Trạng thái yêu cầu đã thay đổi. Đang tải lại lượt chạy.",
          });
          return;
        }
        this.setState({
          error: { code: err.code, status: err.status, message: err.message },
        });
      } else {
        // Lost network after approve -> allow re-reading existing run first!
        this.setState({
          pendingDecisionRetry: {
            runId,
            actionId,
            revision,
            decision,
            idempotencyKey: key,
          },
          error: {
            code: "NETWORK_INTERRUPTED",
            message:
              "Mất kết nối sau khi gửi quyết định. Hãy kiểm tra lại trạng thái lượt chạy cũ trước khi thử lại.",
            retryable: true,
          },
        });
      }
    }
  }

  /* ========================= Clarification Response ========================= */

  async submitClarification(
    runId: string,
    clarificationId: string,
    kind: ChatClarificationKind,
    value: string | null,
  ): Promise<boolean> {
    if (
      this.clarificationSubmittingLock ||
      this.state.submittingClarificationId ||
      this.state.cancelling
    ) {
      return false;
    }
    if (
      this.state.activeRun?.run_id !== runId ||
      this.state.activeRun?.clarification?.id !== clarificationId
    ) {
      return false;
    }

    const ep = this.epoch;
    const convEp = this.conversationEpoch;
    const normalizedValue =
      kind === "skip"
        ? null
        : typeof value === "string"
          ? value.normalize("NFC").trim()
          : null;

    if (kind !== "skip" && !normalizedValue) {
      return false;
    }

    const fingerprint = JSON.stringify([
      runId,
      clarificationId,
      kind,
      normalizedValue,
    ]);
    const idempotencyKey =
      this.pendingClarificationAttempt &&
      this.pendingClarificationAttempt.fingerprint === fingerprint
        ? this.pendingClarificationAttempt.idempotencyKey
        : generateChatIdempotencyKey("clarify");
    this.pendingClarificationAttempt = { fingerprint, idempotencyKey };

    this.clarificationAbort?.abort();
    const controller = new AbortController();
    this.clarificationAbort = controller;
    this.clarificationSubmittingLock = true;

    this.setState({
      submittingClarificationId: clarificationId,
      error: null,
    });

    try {
      const updated = await submitChatRunClarification(
        runId,
        {
          clarification_id: clarificationId,
          kind,
          value: normalizedValue,
        },
        {
          idempotencyKey,
          csrfToken: this.csrfToken,
          signal: controller.signal,
        },
      );
      if (this.clarificationAbort === controller) {
        this.clarificationAbort = null;
        this.clarificationSubmittingLock = false;
      }
      if (
        controller.signal.aborted ||
        ep !== this.epoch ||
        convEp !== this.conversationEpoch
      ) {
        if (this.state.submittingClarificationId === clarificationId) {
          this.setState({ submittingClarificationId: null });
        }
        return false;
      }

      this.pendingClarificationAttempt = null;
      const nextDraft = this.clearClarificationDraftIfStale(updated);

      this.setState({
        activeRun: updated,
        runsById: this.recordRun(updated),
        submittingClarificationId: null,
        ...(nextDraft === null ? { clarificationDraft: null } : {}),
        error: null,
        progressLabel:
          updated.status === "awaiting_approval"
            ? updated.clarification && !updated.approval
              ? "Chờ bạn làm rõ yêu cầu"
              : "Tạm dừng chờ bạn xác nhận"
            : null,
      });

      if (isTerminalRunStatus(updated.status)) {
        await this.refreshConversationAfterRun(updated.conversation_id, {
          settledRunId: updated.run_id,
        });
      } else if (updated.status !== "awaiting_approval") {
        void this.watchRun(updated);
      }
      return true;
    } catch (err: unknown) {
      if (this.clarificationAbort === controller) {
        this.clarificationAbort = null;
        this.clarificationSubmittingLock = false;
      }
      if (
        controller.signal.aborted ||
        ep !== this.epoch ||
        convEp !== this.conversationEpoch
      ) {
        if (this.state.submittingClarificationId === clarificationId) {
          this.setState({ submittingClarificationId: null });
        }
        return false;
      }
      this.setState({ submittingClarificationId: null });
      if (err instanceof ApiError) {
        if (this.handleAuthFailure(err)) return false;
        if (err.status === 409) {
          this.pendingClarificationAttempt = null;
          void this.refreshActiveRun();
          this.setState({
            toast:
              err.message ||
              "Trạng thái câu hỏi làm rõ đã thay đổi. Đang tải lại lượt chạy.",
          });
          return false;
        }
        if (err.status < 500) {
          this.pendingClarificationAttempt = null;
        }
        this.setState({
          error: { code: err.code, status: err.status, message: err.message },
        });
      } else {
        // Keep pendingClarificationAttempt so retrying the exact same answer reuses Idempotency-Key.
        this.setState({
          error: {
            code: "NETWORK_INTERRUPTED",
            message:
              "Mất kết nối khi gửi câu trả lời làm rõ. Kiểm tra mạng và thử lại.",
            retryable: true,
          },
        });
      }
      return false;
    }
  }

  /* ========================= Citations (Re-authorized) ========================= */

  async resolveCitation(
    messageId: string,
    citationId: string,
  ): Promise<QaResolvedCitationHit | null> {
    const ep = this.epoch;
    const key = `${messageId}:${citationId}`;
    this.citationAbort?.abort();
    const controller = new AbortController();
    this.citationAbort = controller;

    this.setState({ resolvingCitationKey: key, error: null });

    try {
      const hit = await resolveChatCitation(
        messageId,
        citationId,
        controller.signal,
      );
      if (controller.signal.aborted || ep !== this.epoch) return null;
      this.setState({
        resolvingCitationKey: null,
        verifiedCitation: { messageId, citationId, hit },
      });
      return hit;
    } catch (err: unknown) {
      if (controller.signal.aborted || ep !== this.epoch) return null;
      this.setState({ resolvingCitationKey: null });
      if (err instanceof ApiError) {
        if (this.handleAuthFailure(err)) return null;
        if (
          err.status === 403 ||
          err.status === 404 ||
          (err.status === 409 && err.code === "SOURCE_CHANGED")
        ) {
          // Security contract: clear stale citation & never display stale source after revoke/SOURCE_CHANGED.
          const revoked = new Set(this.state.revokedCitationKeys);
          revoked.add(key);
          this.setState({
            verifiedCitation: null,
            revokedCitationKeys: [...revoked],
            messages: this.state.messages.map((m) =>
              m.id === messageId
                ? {
                    ...m,
                    citations: m.citations.filter((c) => c.id !== citationId),
                  }
                : m,
            ),
            error: {
              code: err.code,
              status: err.status,
              message:
                err.code === "SOURCE_CHANGED"
                  ? "Tài liệu nguồn đã thay đổi phiên bản. Đã xóa trích dẫn cũ để tránh hiển thị sai nguồn."
                  : err.message ||
                    "Quyền truy cập nguồn này đã bị thu hồi. Nội dung liên quan đã được xóa.",
            },
          });
          return null;
        }
        this.setState({
          error: { code: err.code, status: err.status, message: err.message },
        });
      } else {
        this.setState({
          error: {
            code: "NETWORK_ERROR",
            message: "Không thể xác minh nguồn trích dẫn do lỗi mạng.",
          },
        });
      }
      return null;
    }
  }

  clearVerifiedCitation() {
    this.setState({ verifiedCitation: null });
  }

  /* ========================= Memory ========================= */

  async loadMemory() {
    if (!this.state.capabilities?.features.memory) return;
    const ep = this.epoch;
    this.memoryAbort?.abort();
    const controller = new AbortController();
    this.memoryAbort = controller;

    this.setState({ memoryLoading: true, memoryError: null });
    try {
      const mem = await fetchChatMemory(controller.signal);
      if (controller.signal.aborted || ep !== this.epoch) return;
      this.setState({ memory: mem, memoryLoading: false });
    } catch (err: unknown) {
      if (controller.signal.aborted || ep !== this.epoch) return;
      this.setState({ memoryLoading: false });
      if (err instanceof ApiError && !this.handleAuthFailure(err)) {
        this.setState({ memoryError: err.message });
      }
    }
  }

  async toggleMemoryEnabled(enabled: boolean) {
    const mem = this.state.memory;
    if (!mem || this.state.memoryBusy) return;
    const ep = this.epoch;
    this.setState({ memoryBusy: true, memoryError: null });
    try {
      const updated = await patchChatPreferences(
        { revision: mem.revision, enabled },
        { csrfToken: this.csrfToken },
      );
      if (ep !== this.epoch) return;
      this.setState({ memory: updated, memoryBusy: false });
    } catch (err: unknown) {
      if (ep !== this.epoch) return;
      this.setState({ memoryBusy: false });
      await this.handleMemoryError(err);
    }
  }

  async addMemoryItem(rawText: string): Promise<boolean> {
    const mem = this.state.memory;
    if (!mem || this.state.memoryBusy) return false;
    if (!mem.enabled) {
      this.setState({
        memoryError: "Hãy bật bộ nhớ hội thoại trước khi lưu mục ghi nhớ mới.",
      });
      return false;
    }
    const clean = normalizeNfcTrim(rawText);
    if (!clean) {
      this.setState({ memoryError: "Vui lòng nhập nội dung cần ghi nhớ." });
      return false;
    }
    const cpLen = countCodePoints(clean);
    if (cpLen > mem.item_limit) {
      this.setState({
        memoryError: `Mỗi mục ghi nhớ tối đa ${mem.item_limit} ký tự NFC (hiện có ${cpLen}).`,
      });
      return false;
    }
    if (mem.used_chars + cpLen > mem.limit_chars) {
      this.setState({
        memoryError: `Vượt tổng dung lượng bộ nhớ (${mem.used_chars + cpLen}/${mem.limit_chars} ký tự NFC). Hãy xóa bớt mục cũ.`,
      });
      return false;
    }

    const ep = this.epoch;
    this.setState({ memoryBusy: true, memoryError: null });
    try {
      const updated = await createChatMemoryItem(
        { revision: mem.revision, text: clean },
        { csrfToken: this.csrfToken },
      );
      if (ep !== this.epoch) return false;
      this.setState({ memory: updated, memoryBusy: false });
      return true;
    } catch (err: unknown) {
      if (ep !== this.epoch) return false;
      this.setState({ memoryBusy: false });
      await this.handleMemoryError(err);
      return false;
    }
  }

  async editMemoryItem(itemId: string, rawText: string): Promise<boolean> {
    const mem = this.state.memory;
    if (!mem || this.state.memoryBusy) return false;
    if (!mem.enabled) {
      this.setState({
        memoryError: "Hãy bật bộ nhớ hội thoại trước khi sửa mục ghi nhớ.",
      });
      return false;
    }
    const clean = normalizeNfcTrim(rawText);
    if (!clean) {
      this.setState({ memoryError: "Nội dung ghi nhớ không được để trống." });
      return false;
    }
    const cpLen = countCodePoints(clean);
    if (cpLen > mem.item_limit) {
      this.setState({
        memoryError: `Mỗi mục ghi nhớ tối đa ${mem.item_limit} ký tự NFC (hiện có ${cpLen}).`,
      });
      return false;
    }
    const existing = mem.items.find((it) => it.id === itemId);
    const oldLen = existing ? countCodePoints(normalizeNfcTrim(existing.text)) : 0;
    const projectedUsed = Math.max(0, mem.used_chars - oldLen) + cpLen;
    if (projectedUsed > mem.limit_chars) {
      this.setState({
        memoryError: `Vượt tổng dung lượng bộ nhớ (${projectedUsed}/${mem.limit_chars} ký tự NFC). Hãy rút gọn hoặc xóa bớt mục cũ.`,
      });
      return false;
    }
    const ep = this.epoch;
    this.setState({ memoryBusy: true, memoryError: null });
    try {
      const updated = await patchChatMemoryItem(
        itemId,
        { revision: mem.revision, text: clean },
        { csrfToken: this.csrfToken },
      );
      if (ep !== this.epoch) return false;
      this.setState({ memory: updated, memoryBusy: false });
      return true;
    } catch (err: unknown) {
      if (ep !== this.epoch) return false;
      this.setState({ memoryBusy: false });
      await this.handleMemoryError(err);
      return false;
    }
  }

  async removeMemoryItem(itemId: string) {
    const mem = this.state.memory;
    if (!mem || this.state.memoryBusy) return;
    const ep = this.epoch;
    this.setState({ memoryBusy: true, memoryError: null });
    try {
      const updated = await deleteChatMemoryItem(
        itemId,
        { revision: mem.revision },
        { csrfToken: this.csrfToken },
      );
      if (ep !== this.epoch) return;
      this.setState({ memory: updated, memoryBusy: false });
    } catch (err: unknown) {
      if (ep !== this.epoch) return;
      this.setState({ memoryBusy: false });
      await this.handleMemoryError(err);
    }
  }

  async wipeAllMemory() {
    const mem = this.state.memory;
    if (!mem || this.state.memoryBusy) return;
    const ep = this.epoch;
    this.setState({ memoryBusy: true, memoryError: null });
    try {
      const updated = await clearAllChatMemory(
        { revision: mem.revision, confirmed: true },
        { csrfToken: this.csrfToken },
      );
      if (ep !== this.epoch) return;
      this.setState({ memory: updated, memoryBusy: false });
    } catch (err: unknown) {
      if (ep !== this.epoch) return;
      this.setState({ memoryBusy: false });
      await this.handleMemoryError(err);
    }
  }

  private async handleMemoryError(err: unknown) {
    if (err instanceof ApiError) {
      if (this.handleAuthFailure(err)) return;
      if (err.status === 409 && err.code === "REVISION_CONFLICT") {
        this.setState({
          memoryError:
            err.message || "Bộ nhớ vừa thay đổi. Đang tải lại bản mới nhất…",
        });
        await this.loadMemory();
        return;
      }
      if (err.code === "MEMORY_CAPACITY_EXCEEDED") {
        this.setState({
          memoryError:
            err.message ||
            "Bộ nhớ đã đầy. Hãy xóa bớt mục cũ trước khi thêm mới.",
        });
        return;
      }
      this.setState({ memoryError: err.message });
    }
  }

  /* ========================= Evidence & Study ========================= */

  async loadEvidence() {
    if (!this.state.capabilities?.features.evidence) return;
    const ep = this.epoch;
    this.evidenceAbort?.abort();
    const controller = new AbortController();
    this.evidenceAbort = controller;

    this.setState({ evidenceLoading: true, evidenceError: null });
    try {
      const res = await fetchChatEvidence(controller.signal);
      if (controller.signal.aborted || ep !== this.epoch) return;
      this.setState({ evidence: res.items ?? [], evidenceLoading: false });
    } catch (err: unknown) {
      if (controller.signal.aborted || ep !== this.epoch) return;
      this.setState({ evidenceLoading: false });
      if (err instanceof ApiError && !this.handleAuthFailure(err)) {
        this.setState({ evidenceError: err.message });
      }
    }
  }

  async addEvidence(messageId: string, citationId: string): Promise<boolean> {
    if (!this.state.capabilities?.features.evidence || this.state.evidenceBusy) {
      return false;
    }
    const ep = this.epoch;
    this.setState({ evidenceBusy: true, evidenceError: null });
    try {
      const item = await saveChatEvidence(
        { message_id: messageId, citation_id: citationId },
        { csrfToken: this.csrfToken },
      );
      if (ep !== this.epoch) return false;
      const next = [
        item,
        ...this.state.evidence.filter((e) => e.id !== item.id),
      ];
      this.setState({
        evidence: next,
        evidenceBusy: false,
        toast: "Đã lưu chứng cứ vào kho ôn tập.",
      });
      return true;
    } catch (err: unknown) {
      if (ep !== this.epoch) return false;
      this.setState({ evidenceBusy: false });
      if (err instanceof ApiError && !this.handleAuthFailure(err)) {
        this.setState({ evidenceError: err.message, toast: err.message });
      }
      return false;
    }
  }

  async removeEvidence(evidenceId: string) {
    if (this.state.evidenceBusy) return;
    const ep = this.epoch;
    this.setState({ evidenceBusy: true, evidenceError: null });
    try {
      await deleteChatEvidence(evidenceId, { csrfToken: this.csrfToken });
      if (ep !== this.epoch) return;
      this.setState({
        evidence: this.state.evidence.filter((e) => e.id !== evidenceId),
        evidenceBusy: false,
      });
    } catch (err: unknown) {
      if (ep !== this.epoch) return;
      this.setState({ evidenceBusy: false });
      if (err instanceof ApiError && !this.handleAuthFailure(err)) {
        this.setState({ evidenceError: err.message });
      }
    }
  }

  async createStudyPack(ids: string[]) {
    if (!ids.length || this.state.studyLoading) return;
    const ep = this.epoch;
    this.setState({ studyLoading: true, evidenceError: null });
    try {
      const study = await generateChatStudy(
        { ids },
        { csrfToken: this.csrfToken },
      );
      if (ep !== this.epoch) return;
      this.setState({ studyResult: study, studyLoading: false });
    } catch (err: unknown) {
      if (ep !== this.epoch) return;
      this.setState({ studyLoading: false });
      if (err instanceof ApiError && !this.handleAuthFailure(err)) {
        this.setState({ evidenceError: err.message });
      }
    }
  }

  /* ========================= Helpers for Reader Scope Sync ========================= */

  syncReaderSelectionScope(
    documentVersionId: string,
    selection: QaSelectionItem[],
    label?: string,
  ) {
    if (selection.length > 0) {
      this.setScope(
        { type: "selection", document_version_id: documentVersionId, selection },
        label ?? `${selection.length} đoạn đã chọn`,
      );
    }
  }
}

let singletonStore: ChatStoreController | null = null;

export function getChatStore(): ChatStoreController {
  if (!singletonStore) {
    singletonStore = new ChatStoreController();
  }
  return singletonStore;
}
