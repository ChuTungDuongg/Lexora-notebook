import type {
  ChatCapabilitiesResponse,
  ChatConversation,
  ChatMessage,
  ChatRunEvent,
} from "./chat-api";

/**
 * Public synthetic fixture from LEXORA-CHAT-v1 revision 1 (chat-v1-fixture.json).
 * Strictly for isolated UI component tests and verification — NEVER injected into
 * production API responses or used to claim model quality.
 */
export const CHAT_V1_PUBLIC_FIXTURE: {
  conversation: ChatConversation;
  items: ChatMessage[];
  next_cursor: string | null;
  events: ChatRunEvent[];
  error: { detail: { code: string; message: string } };
  capabilities: ChatCapabilitiesResponse;
} = {
  conversation: {
    id: "c_demo",
    title: "Cách đọc biểu đồ",
    title_source: "fallback",
    title_version: 1,
    revision: 2,
    pinned: false,
    archived: false,
    temporary: false,
    updated_at: 1797000000,
    last_message_id: "m_demo",
    active_run_id: null,
  },
  items: [
    {
      id: "m_demo",
      role: "assistant",
      run_id: "r_demo",
      parent_message_id: "u_demo",
      revision: 1,
      text: "Đọc tên hai trục trước.",
      scope: {
        type: "none",
      },
      blocks: [
        {
          block_id: "b1",
          kind: "text",
          schema_version: 1,
          text: "Đọc tên hai trục trước.",
          fallback: "Đọc tên hai trục trước.",
          citation_ids: [],
        },
      ],
      citations: [],
      attachment_ids: [],
      created_at: 1797000000,
    },
  ],
  next_cursor: null,
  events: [
    {
      event_id: 1,
      run_id: "r_demo",
      type: "run.started",
    },
    {
      event_id: 2,
      run_id: "r_demo",
      type: "run.completed",
    },
  ],
  error: {
    detail: {
      code: "REVISION_CONFLICT",
      message: "Hãy tải lại cuộc trò chuyện.",
    },
  },
  capabilities: {
    enabled: true,
    is_simulated: true,
    models: [
      {
        id: "lexora_ai",
        label: "Lexora AI",
        reasoning: [],
        images: true,
      },
    ],
    features: {
      memory: true,
      attachments: true,
      external_search: false,
      feedback: true,
      interactive: true,
      evidence: true,
      analysis: false,
      temporary: true,
      multi_agent: false,
      read_link: false,
    },
    limits: {
      text: 8000,
      images: 4,
      image_bytes: 8388608,
      total_bytes: 20971520,
      pixels: 16000000,
    },
    disabled_reasons: {},
  },
};
