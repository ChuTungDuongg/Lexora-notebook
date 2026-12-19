import type { VisionJobStatus, VisionPurpose } from "./api";
import type { Locale } from "./i18n";

export const VISION_PURPOSES: VisionPurpose[] = [
  "vision_ocr",
  "table_extraction",
  "figure_understanding",
];

export function isVisionPurpose(value: string): value is VisionPurpose {
  return (
    value === "vision_ocr" ||
    value === "table_extraction" ||
    value === "figure_understanding"
  );
}

export function visionPurposeLabel(
  purpose: string,
  locale: Locale,
): string {
  const vi = locale === "vi";
  switch (purpose) {
    case "vision_ocr":
      return vi ? "OCR ảnh" : "Image OCR";
    case "table_extraction":
      return vi ? "Đọc bảng" : "Table extraction";
    case "figure_understanding":
      return vi ? "Phân tích hình" : "Figure understanding";
    case "translate":
      return vi ? "Dịch PDF song ngữ" : "PDF Translation";
    case "qa":
      return vi ? "Hỏi đáp AI" : "AI Q&A";
    default:
      return purpose;
  }
}

export function visionStatusMeta(
  status: VisionJobStatus | string | null | undefined,
  locale: Locale,
): {
  label: string;
  tone: "default" | "warning" | "danger" | "muted";
} {
  const vi = locale === "vi";
  switch (status) {
    case "held":
      return {
        label: vi ? "Đang tạm giữ token" : "Tokens held",
        tone: "warning",
      };
    case "dispatched":
      return {
        label: vi ? "Đang xử lý ảnh" : "Processing image",
        tone: "warning",
      };
    case "unknown":
      return {
        label: vi ? "Chờ đối soát (UNKNOWN)" : "Pending reconciliation",
        tone: "warning",
      };
    case "needs_review":
      return {
        label: vi ? "Cần kiểm tra" : "Needs review",
        tone: "warning",
      };
    case "completed":
      return {
        label: vi ? "Hoàn tất" : "Completed",
        tone: "default",
      };
    case "failed":
      return {
        label: vi ? "Thất bại" : "Failed",
        tone: "danger",
      };
    case "cancelled":
      return {
        label: vi ? "Đã hủy" : "Cancelled",
        tone: "muted",
      };
    default:
      return {
        label: vi ? "Chưa xử lý" : "Not processed",
        tone: "muted",
      };
  }
}

/**
 * Strictly distinguishes unpriced (null/undefined) from numeric zero (0)
 * and never invents currency conversions when pricing is missing.
 */
export function formatEstimatedCost(
  estimatedCost: number | null | undefined,
  pricingStatus: string | null | undefined,
  locale: Locale,
): string {
  const vi = locale === "vi";
  if (
    estimatedCost === null ||
    estimatedCost === undefined ||
    Number.isNaN(estimatedCost) ||
    pricingStatus === "unpriced" ||
    pricingStatus === "missing" ||
    pricingStatus === "unavailable"
  ) {
    return vi ? "Chưa có giá" : "Unpriced";
  }
  if (estimatedCost === 0) {
    return "0";
  }
  return estimatedCost.toLocaleString(vi ? "vi-VN" : "en-US", {
    maximumFractionDigits: 6,
  });
}

export function formatPricingStatus(
  pricingStatus: string | null | undefined,
  locale: Locale,
): string {
  const vi = locale === "vi";
  switch (pricingStatus) {
    case "unpriced":
    case "missing":
    case "unavailable":
    case null:
    case undefined:
      return vi ? "Chưa cấu hình đơn giá" : "Unpriced";
    case "priced":
      return vi ? "Đã cấu hình giá" : "Priced";
    case "partial":
      return vi ? "Thiếu một phần đơn giá" : "Partially priced";
    case "zero":
      return vi ? "Miễn phí (0)" : "Zero cost (0)";
    default:
      return pricingStatus;
  }
}
