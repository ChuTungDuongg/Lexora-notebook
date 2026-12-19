import type {
  QaResolvedCitationHit,
  RetrievalHit,
  RetrievalSpan,
  TranslationBlock,
  TranslationSentence,
  VisionJobResponse,
  VisionRegionItem,
} from "./api";
import type { Locale } from "./i18n";

export type TranslationContextPreset =
  | "general"
  | "information_retrieval"
  | "product_safety"
  | "custom";

export const MAX_CUSTOM_CONTEXT_LENGTH = 80;

export const TRANSLATION_CONTEXT_PRESETS: Array<{
  value: Exclude<TranslationContextPreset, "custom">;
  vi: string;
  en: string;
}> = [
  { value: "general", vi: "Tổng quát", en: "General" },
  {
    value: "information_retrieval",
    vi: "Truy xuất thông tin",
    en: "Information retrieval",
  },
  {
    value: "product_safety",
    vi: "An toàn sản phẩm",
    en: "Product safety",
  },
];

export function isPresetContext(
  value: string | null | undefined,
): value is Exclude<TranslationContextPreset, "custom"> {
  return (
    value === "general" ||
    value === "information_retrieval" ||
    value === "product_safety"
  );
}

export function normalizeContextInput(raw: string): string {
  return raw.normalize("NFC").trim().replace(/\s+/g, " ");
}

export function validateContextInput(
  raw: string,
  locale: Locale,
): { valid: boolean; value: string; error: string } {
  const normalized = normalizeContextInput(raw);
  if (!normalized) {
    return {
      valid: false,
      value: "",
      error:
        locale === "vi"
          ? "Vui lòng nhập tên ngành cần dịch (tối đa 80 ký tự)."
          : "Please enter a domain name (up to 80 characters).",
    };
  }
  if (normalized.length > MAX_CUSTOM_CONTEXT_LENGTH) {
    return {
      valid: false,
      value: normalized,
      error:
        locale === "vi"
          ? `Tên ngành không vượt quá ${MAX_CUSTOM_CONTEXT_LENGTH} ký tự.`
          : `Domain name must be ${MAX_CUSTOM_CONTEXT_LENGTH} characters or fewer.`,
    };
  }
  if (/[\u0000-\u001F\u007F-\u009F]/u.test(normalized)) {
    return {
      valid: false,
      value: normalized,
      error:
        locale === "vi"
          ? "Tên ngành chứa ký tự điều khiển không hợp lệ."
          : "Domain name contains unsupported control characters.",
    };
  }
  return { valid: true, value: normalized, error: "" };
}

export function formatContextLabel(
  value: string | null | undefined,
  locale: Locale,
): string {
  if (!value) return locale === "vi" ? "Tổng quát" : "General";
  const lower = value.toLowerCase();
  const preset = TRANSLATION_CONTEXT_PRESETS.find((p) => p.value === lower);
  if (preset) return locale === "vi" ? preset.vi : preset.en;
  return value;
}

export function formatFallbackNotice(
  requestedContext: string | null | undefined,
  effectiveContext: string | null | undefined,
  fallbackReason: string | null | undefined,
  glossaryVersion: string | null | undefined,
  locale: Locale,
): string | null {
  if (!fallbackReason) return null;
  const req = formatContextLabel(requestedContext, locale);
  const eff = formatContextLabel(effectiveContext, locale);
  const gloss = glossaryVersion ? ` (${glossaryVersion})` : "";
  if (fallbackReason === "GLOSSARY_UNAVAILABLE") {
    return locale === "vi"
      ? `Chưa có bộ từ điển chuyên ngành cho “${req}”. Hệ thống dùng ngữ cảnh ${eff}${gloss}.`
      : `No domain glossary is registered for “${req}”. Falling back to ${eff}${gloss}.`;
  }
  return locale === "vi"
    ? `Ngữ cảnh yêu cầu “${req}” đang dùng ${eff}${gloss} (${fallbackReason}).`
    : `Requested context “${req}” uses ${eff}${gloss} (${fallbackReason}).`;
}

export function formatTranslationWarning(code: string, locale: Locale): string {
  switch (code) {
    case "QUANTITY_MISMATCH":
      return locale === "vi"
        ? "Kiểm tra số liệu / đơn vị"
        : "Check numbers / units";
    case "NEGATION_MISMATCH":
      return locale === "vi"
        ? "Kiểm tra ý phủ định"
        : "Check negation";
    case "SYMBOL_MISMATCH":
      return locale === "vi"
        ? "Kiểm tra ký hiệu / công thức"
        : "Check symbols / formulas";
    case "RECALL_CONTEXT":
      return locale === "vi"
        ? "Kiểm tra nghĩa thuật ngữ “recall”"
        : "Check “recall” domain meaning";
    default:
      return code;
  }
}

export type NormalizedRect = [number, number, number, number];

export function normalizeRect(
  rect: number[] | null | undefined,
): NormalizedRect | null {
  if (!Array.isArray(rect) || rect.length !== 4) return null;
  const [rawX0, rawY0, rawX1, rawY1] = rect;
  if (
    !Number.isFinite(rawX0) ||
    !Number.isFinite(rawY0) ||
    !Number.isFinite(rawX1) ||
    !Number.isFinite(rawY1)
  ) {
    return null;
  }
  const x0 = Math.max(0, Math.min(1, rawX0));
  const y0 = Math.max(0, Math.min(1, rawY0));
  const x1 = Math.max(0, Math.min(1, rawX1));
  const y1 = Math.max(0, Math.min(1, rawY1));
  if (x1 <= x0 || y1 <= y0) return null;
  return [x0, y0, x1, y1];
}

export function normalizeValidRects(
  rects: number[][] | null | undefined,
): NormalizedRect[] {
  if (!Array.isArray(rects)) return [];
  const valid: NormalizedRect[] = [];
  for (const r of rects) {
    const normalized = normalizeRect(r);
    if (normalized) valid.push(normalized);
  }
  return valid;
}

export type PdfHighlightPrecision = "sentence" | "block" | "region" | "page";

export interface PdfHighlightSpan {
  block_id: string;
  source_sentence_id: string | null;
  page_number: number;
  precision: PdfHighlightPrecision;
  rects: NormalizedRect[];
}

export interface PdfHighlightTarget {
  id: string;
  document_version_id: string;
  block_id: string;
  source_sentence_id: string | null;
  page_number: number;
  precision: PdfHighlightPrecision;
  spans: PdfHighlightSpan[];
  source: "translation" | "retrieval" | "citation" | "vision";
  nonce: number;
}

export interface ReadingAnchor {
  pageNumber: number;
  /** Normalized vertical offset within pageNumber: 0 (top) to 1 (bottom) */
  pageRatio: number;
  blockId?: string | null;
  origin: "pdf" | "translation" | "nav" | "highlight";
  seq: number;
}

export function highlightFromSentence(
  sentence: TranslationSentence,
  block: TranslationBlock,
  nonce: number,
): PdfHighlightTarget {
  const blockRect = normalizeRect(block.bbox);
  const sentenceRects = normalizeValidRects(sentence.rects);
  const precision: "sentence" | "block" =
    sentence.precision === "block" || sentenceRects.length === 0
      ? "block"
      : "sentence";
  const rects =
    precision === "sentence"
      ? sentenceRects
      : sentenceRects.length > 0
        ? sentenceRects
        : blockRect
          ? [blockRect]
          : [];
  return {
    id: `${sentence.document_version_id}:${sentence.block_id}:${sentence.source_sentence_id}`,
    document_version_id: sentence.document_version_id,
    block_id: sentence.block_id,
    source_sentence_id: sentence.source_sentence_id,
    page_number: sentence.page_number,
    precision,
    spans:
      rects.length > 0
        ? [
            {
              block_id: sentence.block_id,
              source_sentence_id: sentence.source_sentence_id,
              page_number: sentence.page_number,
              precision,
              rects,
            },
          ]
        : [],
    source: "translation",
    nonce,
  };
}

export function highlightFromBlock(
  block: TranslationBlock,
  documentVersionId: string,
  nonce: number,
): PdfHighlightTarget {
  const rect = normalizeRect(block.bbox);
  return {
    id: `${documentVersionId}:${block.block_id}`,
    document_version_id: documentVersionId,
    block_id: block.block_id,
    source_sentence_id: null,
    page_number: block.page_number,
    precision: "block",
    spans: rect
      ? [
          {
            block_id: block.block_id,
            source_sentence_id: null,
            page_number: block.page_number,
            precision: "block",
            rects: [rect],
          },
        ]
      : [],
    source: "translation",
    nonce,
  };
}

function normalizeSpanPrecision(
  value: string | null | undefined,
): PdfHighlightPrecision {
  if (
    value === "sentence" ||
    value === "block" ||
    value === "region" ||
    value === "page"
  ) {
    return value;
  }
  return "block";
}

export function highlightFromRetrievalHit(
  hit: RetrievalHit,
  nonce: number,
  source: "retrieval" | "citation" = "retrieval",
): PdfHighlightTarget {
  const spans: PdfHighlightSpan[] = [];
  for (const span of hit.spans ?? []) {
    const precision = normalizeSpanPrecision(span.precision);
    const rects = normalizeValidRects(span.rects);
    if (precision === "page" || rects.length > 0) {
      spans.push({
        block_id: span.block_id,
        source_sentence_id: span.source_sentence_id ?? null,
        page_number: span.page_number,
        precision,
        rects: precision === "page" ? [] : rects,
      });
    }
  }
  const primary: RetrievalSpan | undefined = hit.spans?.[0];
  const primaryPrecision: PdfHighlightPrecision =
    spans[0]?.precision ?? normalizeSpanPrecision(primary?.precision);
  return {
    id: `${source}:${hit.document_version_id}:${primary?.block_id ?? "p" + hit.page_number}:${primary?.source_sentence_id ?? "block"}`,
    document_version_id: hit.document_version_id,
    block_id: primary?.block_id ?? "",
    source_sentence_id: primary?.source_sentence_id ?? null,
    page_number: primary?.page_number ?? hit.page_number,
    precision: primaryPrecision,
    spans,
    source,
    nonce,
  };
}

export function highlightFromQaCitation(
  hit: QaResolvedCitationHit,
  nonce: number,
): PdfHighlightTarget {
  const base = highlightFromRetrievalHit(hit, nonce, "citation");
  return {
    ...base,
    id: `qa-citation:${hit.id}:${hit.document_version_id}:${base.block_id || "p" + base.page_number}:${base.source_sentence_id ?? "null"}`,
  };
}

export function highlightFromVisionRegion(
  region: VisionRegionItem,
  documentVersionId: string,
  nonce: number,
): PdfHighlightTarget {
  const rect = normalizeRect(region.crop_rect);
  const precision: "region" | "page" = rect ? "region" : "page";
  return {
    id: `vision-region:${documentVersionId}:${region.region_id}`,
    document_version_id: documentVersionId,
    block_id: region.region_id,
    source_sentence_id: null,
    page_number: region.page_number,
    precision,
    spans: [
      {
        block_id: region.region_id,
        source_sentence_id: null,
        page_number: region.page_number,
        precision,
        rects: rect ? [rect] : [],
      },
    ],
    source: "vision",
    nonce,
  };
}

export function highlightFromVisionJob(
  job: VisionJobResponse,
  nonce: number,
): PdfHighlightTarget {
  const rect = normalizeRect(job.crop_rect);
  const precision: "region" | "page" =
    job.precision === "region" && rect ? "region" : "page";
  return {
    id: `vision-job:${job.document_version_id}:${job.id}`,
    document_version_id: job.document_version_id,
    block_id: job.id,
    source_sentence_id: null,
    page_number: job.page_number,
    precision,
    spans: [
      {
        block_id: job.id,
        source_sentence_id: null,
        page_number: job.page_number,
        precision,
        rects: precision === "region" && rect ? [rect] : [],
      },
    ],
    source: "vision",
    nonce,
  };
}
