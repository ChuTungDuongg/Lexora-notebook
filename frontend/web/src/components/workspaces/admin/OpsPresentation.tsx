"use client";
import { useLocale, type Locale } from "@/lib/i18n";
import { formatTimestamp } from "@/lib/utils";
export type RecordValue = Record<string, unknown>;
export interface OpsData {
  updated_at: number;
  summary?: RecordValue;
  breakdown?: RecordValue[];
  service_breakdown?: RecordValue[];
  service_by_plan?: RecordValue[];
  pricing?: { message: string };
  ingestion?: {
    counts: RecordValue;
    oldest_queued_age_seconds: number | null;
    heartbeat: { status: "alive" | "stale" | "unknown" | "no_data"; last_seen_at: number | null; instances?: {worker_id:string; status:string; last_seen_at:number; interval_seconds:number; stale_after_seconds:number}[] };
  };
  translation?: OpsData["ingestion"];
  gateway?: { counts: RecordValue; latency: RecordValue };
  jobs?: RecordValue[];
  access?: { logs: RecordValue[]; total: number };
  sessions?: { active_count: number; label: string };
  models?: RecordValue[];
  prompt_versions?: RecordValue[];
  evaluation_fixtures?: RecordValue[];
  evaluation_runs?: RecordValue[];
  keys?: {
    provider: string;
    environment: string;
    alias: string;
    configured: boolean;
    enabled: boolean;
    active: boolean;
    last_checked_at: number | null;
    status: string;
  }[];
  instructions?: string;
  provider_mode?: string;
}
const LABELS: Record<string, string> = {
  reserved_tokens: "Đã nhận giữ ngân sách",
  subsidy_reserved_tokens: "Hỗ trợ đang giữ",
  subsidy_recorded_tokens: "Hỗ trợ đã ghi sổ",
  usage_overrun_tokens: "Usage vượt dự toán",
  held_tokens: "Đang giữ",
  settled_tokens: "Đã chốt",
  released_tokens: "Đã trả dư",
  subsidized_tokens: "Lexora hỗ trợ",
  provider_tokens: "Token provider",
  provider_input_tokens: "Token vào (provider)",
  provider_output_tokens: "Token ra (provider)",
  user_charged_tokens: "Token tính vào gói",
  page_count: "Số trang",
  region_count: "Số vùng",
  cache_hits: "Lượt trúng cache",
  estimated_cost: "Chi phí dự kiến",
  pricing_status: "Trạng thái đơn giá",
  vision_ocr: "OCR ảnh",
  table_extraction: "Đọc bảng",
  figure_understanding: "Phân tích hình",
  unknown_operations: "Chờ đối soát UNKNOWN",
  call_count: "Số lần gọi",
  mock_provider_tokens: "Token mô phỏng",
  real_provider_tokens: "Token thật",
  model_id: "Mô hình",
  plan_code: "Gói",
  billing_period: "Kỳ",
  is_simulated: "Mô phỏng",
  operation_count: "Số thao tác",
  id: "ID",
  kind: "Loại",
  status: "Trạng thái",
  created_at: "Tạo lúc",
  updated_at: "Cập nhật",
  error_code: "Mã lỗi",
  actor_user_id: "Tài khoản",
  actor_role: "Vai trò",
  action: "Hành động",
  resource: "Tài nguyên",
  decision: "Kết quả",
  reason: "Lý do",
};

const EN_LABELS: Record<string, string> = {
  reserved_tokens: "Accepted reservations",
  subsidy_reserved_tokens: "Reserved subsidy",
  subsidy_recorded_tokens: "Recorded subsidy",
  usage_overrun_tokens: "Usage above estimate",
  held_tokens: "Held",
  settled_tokens: "Settled",
  released_tokens: "Released",
  subsidized_tokens: "Lexora subsidy",
  provider_tokens: "Provider tokens",
  provider_input_tokens: "Provider input tokens",
  provider_output_tokens: "Provider output tokens",
  user_charged_tokens: "Tokens charged to plan",
  page_count: "Pages",
  region_count: "Regions",
  cache_hits: "Cache hits",
  estimated_cost: "Estimated cost",
  pricing_status: "Pricing status",
  vision_ocr: "Image OCR",
  table_extraction: "Table extraction",
  figure_understanding: "Figure understanding",
  unknown_operations: "UNKNOWN reconciliation",
  call_count: "Provider calls",
  mock_provider_tokens: "Simulated tokens",
  real_provider_tokens: "Real tokens",
  model_id: "Model",
  plan_code: "Plan",
  billing_period: "Billing period",
  is_simulated: "Simulated",
  operation_count: "Operations",
  id: "ID",
  kind: "Kind",
  status: "Status",
  created_at: "Created",
  updated_at: "Updated",
  error_code: "Error code",
  actor_user_id: "Account",
  actor_role: "Role",
  action: "Action",
  resource: "Resource",
  decision: "Decision",
  reason: "Reason",
  queued: "Queued",
  waiting_ingestion: "Waiting for extraction",
  running: "Running",
  paused: "Paused",
  cancel_requested: "Cancellation pending",
  cancelled: "Cancelled",
  completed: "Completed",
  partial: "Partially completed",
  failed: "Failed",
  unknown: "Unknown",
  held: "Held",
  dispatched: "Dispatched",
  settled: "Settled",
  released: "Released",
  name: "Name",
  label: "Label",
  mapping: "Provider mapping",
  provider_mode: "Provider mode",
  configured_model_id: "Configured model",
  availability: "Availability",
  sub_bucket: "Model allowance",
  version: "Version",
  description: "Description",
  supported_contexts: "Supported contexts",
  input: "Input",
  expected: "Expected",
  checks: "Checks",
  actual: "Actual",
  fixture_id: "Fixture",
  fixture_version: "Fixture version",
  prompt_version: "Prompt version",
  sample_count: "Samples",
  p50_ms: "p50 (ms)",
  p95_ms: "p95 (ms)",
  p99_ms: "p99 (ms)",
  unit: "Unit",
  timestamp_resolution: "Timestamp resolution",
  method: "Method",
};
const EN_COPY: Record<string, string> = {
  "Chưa có dữ liệu": "No data",
  Có: "Yes",
  Không: "No",
  "Chưa có dữ liệu trong khoảng đo.": "No data in this window.",
  "Khoảng đo": "Measurement window",
  "24 giờ qua": "Last 24 hours",
  "7 ngày qua": "Last 7 days",
  "30 ngày qua": "Last 30 days",
  "365 ngày qua": "Last 365 days",
  "Làm mới dữ liệu": "Refresh data",
  "Đang đọc dữ liệu máy chủ…": "Loading server data…",
  "Phân rã theo mô hình, gói và kỳ": "Breakdown by model, plan and period",
  "Trích xuất PDF": "PDF extraction",
  "Dịch PDF": "PDF translation",
  "Chưa có job chờ": "No queued jobs",
  "Chưa biết": "Unknown",
  "Gateway · độ trễ": "Gateway latency",
  "Khoảng đo theo bộ lọc phía trên.":
    "Measurement window follows the filter above.",
  "Job và operation · chỉ siêu dữ liệu": "Jobs and operations · metadata only",
  "Phiên hiện hoạt": "Active sessions",
  "Lịch sử truy cập": "Access history",
  "Lọc tài khoản truy cập": "Filter account",
  "ID tài khoản": "Account ID",
  "Lọc hành động truy cập": "Filter action",
  "Hành động": "Action",
  "Lọc kết quả truy cập": "Filter decision",
  "Cho phép và từ chối": "Allow and deny",
  "Cho phép": "Allow",
  "Từ chối": "Deny",
  Trước: "Previous",
  Sau: "Next",
  "Metadata và mapping mô hình": "Model metadata and mapping",
  "Phiên bản prompt dịch": "Translation prompt versions",
  "Fixture đánh giá có thể truy vết": "Traceable evaluation fixtures",
  "Lịch sử lần chạy đánh giá": "Evaluation run history",
  "Provider / môi trường": "Provider / environment",
  "Cấu hình": "Configuration",
  "Đã cấu hình": "Configured",
  "Thiếu credential server": "Server credential missing",
  "Trạng thái": "Status",
  "Alias đang dùng": "Active alias",
  "Kiểm tra gần nhất": "Last checked",
  "Chưa kiểm tra": "Not checked",
  "Tắt khóa": "Disable key",
  "Bật khóa": "Enable key",
  "Chọn alias này": "Select this alias",
  "Xác nhận cấu hình tham chiếu khóa": "Confirm key reference configuration",
  "Xác nhận": "Confirm",
  Hủy: "Cancel",
  "Đã cập nhật tham chiếu khóa và ghi kiểm toán.":
    "Key reference updated and audited.",
  "Không thể cập nhật khóa.": "Could not update key reference.",
  "Đã lưu lần chạy fixture mô phỏng. Không gọi API trả phí.":
    "Simulated fixture run saved. No paid API call.",
  "Không thể chạy đánh giá.": "Could not run evaluation.",
  "Không thể tải dữ liệu vận hành.": "Could not load operational data.",
};
export function copy(text: string, locale: Locale) {
  return locale === "vi" ? text : (EN_COPY[text] ?? text);
}
export function label(key: string, locale: Locale) {
  return locale === "vi" ? (LABELS[key] ?? key) : (EN_LABELS[key] ?? key);
}

export function cell(value: unknown, locale: Locale) {
  if (value === null || value === undefined)
    return copy("Chưa có dữ liệu", locale);
  if (typeof value === "boolean") return copy(value ? "Có" : "Không", locale);
  if (typeof value === "number")
    return value.toLocaleString(locale === "vi" ? "vi-VN" : "en-US");
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}
export function OpsTable({
  rows,
  columns,
  caption,
}: {
  rows: RecordValue[];
  columns?: string[];
  caption?: string;
}) {
  const { locale } = useLocale();
  if (!rows.length)
    return (
      <p className="p-4 text-sm text-ink-muted">
        {copy("Chưa có dữ liệu trong khoảng đo.", locale)}
      </p>
    );
  const keys = columns ?? Object.keys(rows[0]);
  return (
    <div className="max-w-full overflow-x-auto">
      <table className="w-full text-left text-xs">
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <thead>
          <tr className="border-b border-border bg-surface-muted">
            {keys.map((k) => (
              <th
                key={k}
                scope="col"
                className="whitespace-nowrap px-4 py-3 font-semibold text-ink-muted"
              >
                {label(k, locale)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr
              key={String(row.id ?? index)}
              className="border-b border-border last:border-0"
            >
              {keys.map((k) => (
                <td
                  key={k}
                  className="max-w-80 break-words px-4 py-3 align-top text-ink-secondary"
                >
                  {k.endsWith("_at") && typeof row[k] === "number"
                    ? formatTimestamp(row[k] as number, locale)
                    : cell(row[k], locale)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function Card({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="min-w-0 overflow-hidden rounded-2xl border border-border bg-surface">
      <h2 className="border-b border-border px-4 py-3 text-sm font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}
