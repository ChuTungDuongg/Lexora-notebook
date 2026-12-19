import {
  ApiError,
  type ExtractedBlockItem,
  type QaAnswerResponse,
  type QaAnswerStatus,
  type QaBillingStatus,
  type QaResolvedCitationHit,
  type QaScope,
  type QaSelectionItem,
} from "./api";
import type { Locale } from "./i18n";
import type { PdfHighlightTarget } from "./translation-context";

export const QA_MAX_PROMPT_LENGTH = 500;
export const QA_MAX_SELECTION_ITEMS = 20;
export const QA_DEFAULT_MODEL = "lexora_ai" as const;
export const QA_DEFAULT_CONTEXT = "general" as const;

export interface QaSelectionEntry {
  block_id: string;
  source_sentence_id: string | null;
  page_number: number;
  preview: string;
  kind: "sentence" | "block" | "cell";
}

export interface QaTurn {
  answer_id: string;
  document_version_id: string;
  prompt: string;
  scope: QaScope;
  page_number?: number;
  selection_count?: number;
  idempotency_key: string;
  created_at: number;
  response: QaAnswerResponse;
}

export interface QaPendingRetry {
  document_version_id: string;
  prompt: string;
  scope: QaScope;
  page_number?: number;
  selection?: QaSelectionItem[];
  idempotency_key: string;
  answer_id?: string | null;
  fingerprint: string;
}

export interface QaErrorState {
  kind:
    | "quota"
    | "index_not_ready"
    | "needs_ocr"
    | "source_changed"
    | "idempotency_conflict"
    | "validation"
    | "provider"
    | "network"
    | "denied"
    | "generic";
  code?: string;
  message: string;
  retryable?: boolean;
}

export interface QaVerifiedCitationState {
  answer_id: string;
  citation_id: string;
  hit: QaResolvedCitationHit;
}

export interface QaReadingReturnAnchor {
  documentVersionId: string;
  pageNumber: number;
  highlight: PdfHighlightTarget | null;
}

export function generateQaIdempotencyKey(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return `qa_${crypto.randomUUID().replace(/-/g, "")}`;
  }
  return `qa_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

export function qaSelectionKey(item: QaSelectionItem): string {
  return `${item.block_id}::${item.source_sentence_id ?? ""}`;
}

export function buildQaRequestFingerprint(params: {
  document_version_id: string;
  prompt: string;
  scope: QaScope;
  page_number?: number;
  selection?: QaSelectionItem[];
}): string {
  const normalizedPrompt = params.prompt.trim();
  if (params.scope === "page") {
    return `${params.document_version_id}|page:${params.page_number ?? ""}|${normalizedPrompt}`;
  }
  if (params.scope === "selection") {
    const sel = (params.selection ?? [])
      .map((item) => qaSelectionKey(item))
      .join(",");
    return `${params.document_version_id}|selection:${sel}|${normalizedPrompt}`;
  }
  return `${params.document_version_id}|document|${normalizedPrompt}`;
}

/**
 * Formats a nullable token value from QaUsageSummary.
 * Strictly renders "—" for null/undefined instead of fabricating 0.
 */
export function formatQaTokenValue(
  value: number | null | undefined,
  locale: Locale,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "—";
  }
  return Math.trunc(value).toLocaleString(locale === "vi" ? "vi-VN" : "en-US");
}

export function qaBillingStatusMeta(
  status: QaBillingStatus,
  locale: Locale,
): { label: string; tone: "default" | "warning" | "danger" | "muted" } {
  const vi = locale === "vi";
  switch (status) {
    case "no_charge":
      return {
        label: vi ? "Không trừ token" : "No charge",
        tone: "muted",
      };
    case "held":
      return {
        label: vi ? "Đang giữ token" : "Tokens held",
        tone: "warning",
      };
    case "dispatched":
      return {
        label: vi ? "Đang xử lý AI" : "Dispatched",
        tone: "warning",
      };
    case "unknown":
      return {
        label: vi ? "Đang đối soát" : "Reconciling",
        tone: "warning",
      };
    case "settled":
      return {
        label: vi ? "Đã quyết toán" : "Settled",
        tone: "default",
      };
    case "released":
      return {
        label: vi ? "Đã hoàn giữ chỗ" : "Released",
        tone: "muted",
      };
  }
}

export function qaAnswerStatusMeta(
  status: QaAnswerStatus,
  locale: Locale,
): { label: string; tone: "default" | "warning" | "danger" | "muted" } {
  const vi = locale === "vi";
  switch (status) {
    case "answered":
      return {
        label: vi ? "Đã xác minh nguồn" : "Grounded answer",
        tone: "default",
      };
    case "insufficient_evidence":
      return {
        label: vi ? "Thiếu căn cứ" : "Insufficient evidence",
        tone: "warning",
      };
    case "pending":
      return {
        label: vi ? "Đang xử lý…" : "Pending…",
        tone: "warning",
      };
    case "provider_error":
      return {
        label: vi ? "Lỗi dịch vụ AI" : "Provider error",
        tone: "danger",
      };
    case "cancelled":
      return {
        label: vi ? "Đã hủy" : "Cancelled",
        tone: "muted",
      };
  }
}

export function qaScopeSummary(
  scope: QaScope,
  locale: Locale,
  options: { pageNumber?: number; selectionCount?: number } = {},
): string {
  const vi = locale === "vi";
  if (scope === "page") {
    return vi
      ? `Trang ${options.pageNumber ?? 1}`
      : `Page ${options.pageNumber ?? 1}`;
  }
  if (scope === "selection") {
    const count = options.selectionCount ?? 0;
    return vi
      ? `${count} đoạn/ô đã chọn`
      : `${count} selected spans`;
  }
  return vi ? "Toàn bộ PDF" : "Full PDF";
}

export function classifyQaApiError(
  err: ApiError,
  locale: Locale,
): QaErrorState {
  const vi = locale === "vi";
  const code = (err.code || "").toUpperCase();

  if (err.status === 401 || err.status === 403 || err.status === 404) {
    return {
      kind: "denied",
      code: err.code,
      message:
        err.message ||
        (vi
          ? "Quyền truy cập tài liệu không còn hiệu lực. Nội dung hỏi đáp đã được xóa."
          : "Document access is no longer valid. Q&A content has been cleared."),
      retryable: false,
    };
  }

  if (err.status === 409) {
    if (code === "INDEX_NOT_READY") {
      return {
        kind: "index_not_ready",
        code: err.code,
        message:
          err.message ||
          (vi
            ? "Chỉ mục tài liệu chưa lập xong nên chưa thể hỏi đáp. Đây là lỗi lập chỉ mục, không phải thiếu căn cứ — vui lòng chờ xử lý hoàn tất rồi thử lại."
            : "Document indexing is not ready yet. This is an indexing state, not insufficient evidence — please retry once processing finishes."),
        retryable: false,
      };
    }
    if (code === "NEEDS_OCR") {
      return {
        kind: "needs_ocr",
        code: err.code,
        message:
          err.message ||
          (vi
            ? "Phạm vi này thiếu lớp chữ (cần OCR). Hệ thống không tự gọi OCR/Vision khi hỏi; bạn có thể mở bảng Luna Vision để xem và xác nhận xử lý nếu muốn."
            : "This scope lacks a text layer (OCR needed). Vision/OCR is never called automatically during Q&A; open Luna Vision if you wish to process it."),
        retryable: false,
      };
    }
    if (code === "SOURCE_CHANGED") {
      return {
        kind: "source_changed",
        code: err.code,
        message:
          err.message ||
          (vi
            ? "Nguồn tài liệu đã thay đổi. Vui lòng kiểm tra lại phiên bản hoặc phạm vi đang chọn trước khi hỏi tiếp."
            : "Document source has changed. Please review the active version or selection before asking again."),
        retryable: false,
      };
    }
    if (code === "IDEMPOTENCY_CONFLICT") {
      return {
        kind: "idempotency_conflict",
        code: err.code,
        message:
          err.message ||
          (vi
            ? "Khóa yêu cầu trùng với lượt trước nhưng nội dung hoặc phạm vi đã đổi. Hãy gửi lại như một lượt hỏi mới."
            : "Idempotency key conflicted with a different prompt or scope. Please submit as a new question."),
        retryable: false,
      };
    }
  }

  if (err.status === 422) {
    return {
      kind: "validation",
      code: err.code,
      message:
        err.message ||
        (vi
          ? "Câu hỏi hoặc phạm vi chọn chưa hợp lệ (kiểm tra độ dài 1–500 ký tự và tối đa 20 đoạn/ô)."
          : "Invalid question or selection (check 1–500 characters and 1–20 selected spans)."),
      retryable: false,
    };
  }

  if (err.status === 429 || code === "TOKEN_QUOTA_EXCEEDED") {
    return {
      kind: "quota",
      code: err.code,
      message:
        err.message ||
        (vi
          ? "Đã hết hạn mức token trong kỳ này. Bản gốc PDF vẫn đọc được bình thường."
          : "Token quota exhausted for this period. The original PDF remains readable."),
      retryable: false,
    };
  }

  if (err.status === 503 || err.status >= 500) {
    return {
      kind: "provider",
      code: err.code,
      message:
        err.message ||
        (vi
          ? "Dịch vụ AI tạm thời không sẵn sàng (lỗi hệ thống/provider, không phải thiếu căn cứ). Bạn có thể thử lại an toàn bằng cùng khóa yêu cầu."
          : "AI provider temporarily unavailable (provider/system error, not insufficient evidence). You may safely retry with the same idempotency key."),
      retryable: true,
    };
  }

  return {
    kind: "generic",
    code: err.code,
    message: err.message,
    retryable: false,
  };
}

export interface PageBlockRowGroup {
  rowKey: string;
  pageNumber: number;
  yCenter: number;
  blocks: ExtractedBlockItem[];
  isTableRow: boolean;
}

/**
 * Groups extracted blocks on a page into horizontal row bands so table rows
 * (e.g. Market Days April row with 6 cells/spans) can be selected cell-by-cell
 * OR as a complete row sending every server-issued block_id in the row.
 */
export function groupPageBlocksByRow(
  pageNumber: number,
  blocks: ExtractedBlockItem[],
): PageBlockRowGroup[] {
  const rows: PageBlockRowGroup[] = [];
  const Y_TOLERANCE = 0.018;

  for (const block of blocks) {
    const bbox = block.normalized_bbox;
    const hasNorm =
      Array.isArray(bbox) &&
      bbox.length === 4 &&
      Number.isFinite(bbox[1]) &&
      Number.isFinite(bbox[3]);
    const yCenter = hasNorm ? (bbox[1] + bbox[3]) / 2 : -1;

    if (hasNorm) {
      const existing = rows.find(
        (r) => r.yCenter >= 0 && Math.abs(r.yCenter - yCenter) <= Y_TOLERANCE,
      );
      if (existing) {
        existing.blocks.push(block);
        existing.isTableRow = existing.blocks.length >= 2;
        continue;
      }
    }

    rows.push({
      rowKey: `p${pageNumber}-r${rows.length}-${block.id}`,
      pageNumber,
      yCenter,
      blocks: [block],
      isTableRow: false,
    });
  }

  for (const row of rows) {
    if (row.blocks.length > 1) {
      row.blocks.sort((a, b) => {
        const ax = Array.isArray(a.normalized_bbox) ? (a.normalized_bbox[0] ?? 0) : 0;
        const bx = Array.isArray(b.normalized_bbox) ? (b.normalized_bbox[0] ?? 0) : 0;
        return ax - bx;
      });
    }
  }

  return rows;
}
