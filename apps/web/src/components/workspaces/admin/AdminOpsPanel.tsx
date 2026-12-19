"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Badge,
  Button,
  ConfirmDialog,
  ErrorState,
  LoadingState,
  Toast,
} from "@/components/ui";
import { apiFetch } from "@/lib/api";
import { useLocale, type Locale } from "@/lib/i18n";
import { formatTimestamp } from "@/lib/utils";

type RecordValue = Record<string, unknown>;
interface OpsData {
  updated_at: number;
  summary?: RecordValue;
  breakdown?: RecordValue[];
  pricing?: { message: string };
  ingestion?: {
    counts: RecordValue;
    oldest_queued_age_seconds: number | null;
    heartbeat: { status: string; last_seen_at: number | null };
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
  user_charged_tokens: "Token tính vào gói",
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
  user_charged_tokens: "Tokens charged to plan",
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
function copy(text: string, locale: Locale) {
  return locale === "vi" ? text : (EN_COPY[text] ?? text);
}
function label(key: string, locale: Locale) {
  return locale === "vi" ? (LABELS[key] ?? key) : (EN_LABELS[key] ?? key);
}

function cell(value: unknown, locale: Locale) {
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
function Card({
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
export function AdminOpsPanel({
  view,
  csrfToken,
}: {
  view: string;
  csrfToken: string;
}) {
  const { locale } = useLocale();
  const [data, setData] = useState<OpsData | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [days, setDays] = useState("30");
  const [actor, setActor] = useState("");
  const [action, setAction] = useState("");
  const [decision, setDecision] = useState("");
  const [offset, setOffset] = useState(0);
  const [toast, setToast] = useState("");
  const [confirm, setConfirm] = useState<{
    alias: string;
    enabled: boolean;
  } | null>(null);
  const load = useCallback(
    async (signal?: AbortSignal) => {
      setBusy(true);
      try {
        const params = new URLSearchParams({
          from_ts: String(Math.floor(Date.now() / 1000) - Number(days) * 86400),
          limit: "25",
          offset: String(offset),
        });
        if (actor) params.set("actor_user_id", actor);
        if (action) params.set("action", action);
        if (decision) params.set("decision", decision);
        const res = await apiFetch<OpsData>(`/api/admin/${view}?${params}`, {
          signal,
        });
        if (signal?.aborted) return;
        setData(res);
        setError("");
      } catch (e) {
        if (!signal?.aborted) {
          setData(null);
          setError(
            e instanceof Error
              ? e.message
              : copy("Không thể tải dữ liệu vận hành.", locale),
          );
        }
      } finally {
        if (!signal?.aborted) setBusy(false);
      }
    },
    [view, days, actor, action, decision, offset, locale],
  );
  useEffect(() => {
    const c = new AbortController();
    const timer = setTimeout(() => void load(c.signal), 0);
    return () => {
      clearTimeout(timer);
      c.abort();
    };
  }, [load]);
  const configure = async () => {
    if (!confirm) return;
    setBusy(true);
    try {
      await apiFetch("/api/admin/provider-keys/configure", {
        method: "POST",
        body: JSON.stringify({ ...confirm, confirmed: true }),
        csrfToken,
      });
      setConfirm(null);
      setToast(copy("Đã cập nhật tham chiếu khóa và ghi kiểm toán.", locale));
      await load();
    } catch (e) {
      setToast(e instanceof Error ? e.message : "Không thể cập nhật khóa.");
    } finally {
      setBusy(false);
    }
  };
  const evaluate = async (fixtureId: string) => {
    setBusy(true);
    try {
      await apiFetch("/api/admin/mlops/evaluations", {
        method: "POST",
        body: JSON.stringify({ fixture_id: fixtureId, confirmed: true }),
        csrfToken,
      });
      setToast(
        copy(
          "Đã lưu lần chạy fixture mô phỏng. Không gọi API trả phí.",
          locale,
        ),
      );
      await load();
    } catch (e) {
      setToast(e instanceof Error ? e.message : "Không thể chạy đánh giá.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-surface p-3 text-xs">
        <label className="grid gap-1 text-ink-muted">
          {copy("Khoảng đo", locale)}
          <select
            className="rounded-lg border border-border bg-surface p-2 text-ink"
            value={days}
            onChange={(e) => {
              setDays(e.target.value);
              setOffset(0);
            }}
          >
            <option value="1">{copy("24 giờ qua", locale)}</option>
            <option value="7">{copy("7 ngày qua", locale)}</option>
            <option value="30">{copy("30 ngày qua", locale)}</option>
            <option value="365">{copy("365 ngày qua", locale)}</option>
          </select>
        </label>
        <Button variant="secondary" disabled={busy} onClick={() => void load()}>
          {copy("Làm mới dữ liệu", locale)}
        </Button>
        <span className="text-ink-muted">
          {data
            ? `${locale === "vi" ? "Cập nhật" : "Updated"}: ${formatTimestamp(data.updated_at, locale)}`
            : copy("Đang đọc dữ liệu máy chủ…", locale)}
        </span>
      </div>
      {error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !data ? (
        <LoadingState />
      ) : (
        <>
          {view === "finops" ? (
            <>
              <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                {Object.entries(data.summary ?? {}).map(([k, v]) => (
                  <div
                    className="rounded-xl border border-border bg-surface p-4"
                    key={k}
                  >
                    <p className="text-xs text-ink-muted">{label(k, locale)}</p>
                    <p className="mt-2 font-mono text-xl font-semibold text-primary">
                      {cell(v, locale)}
                    </p>
                    <p className="mt-1 text-[11px] text-ink-muted">
                      {k.includes("count") || k.includes("operations")
                        ? locale === "vi"
                          ? "lượt"
                          : "calls"
                        : "token"}
                    </p>
                  </div>
                ))}
              </div>
              <p className="rounded-xl border border-border bg-surface-muted p-3 text-sm text-ink-secondary">
                {locale === "vi"
                  ? "Chưa có dữ liệu giá. Usage mô phỏng và usage thật được tách riêng; số token không phải hóa đơn tiền."
                  : "No pricing data. Simulated and real usage are separated; token counts are not a monetary invoice."}
              </p>
              <Card title={copy("Phân rã theo mô hình, gói và kỳ", locale)}>
                <OpsTable rows={data.breakdown ?? []} />
              </Card>
            </>
          ) : null}
          {view === "monitoring" ? (
            <>
              <div className="grid gap-4 xl:grid-cols-3">
                {(["ingestion", "translation"] as const).map((kind) => (
                  <Card
                    key={kind}
                    title={copy(
                      kind === "ingestion" ? "Trích xuất PDF" : "Dịch PDF",
                      locale,
                    )}
                  >
                    <div className="space-y-2 p-4 text-xs">
                      {Object.entries(data[kind]?.counts ?? {}).map(
                        ([k, v]) => (
                          <div key={k} className="flex justify-between gap-2">
                            <span>{label(k, locale)}</span>
                            <strong className="font-mono">
                              {cell(v, locale)}
                            </strong>
                          </div>
                        ),
                      )}
                      <p className="border-t border-border pt-2">
                        {locale === "vi"
                          ? "Tuổi job chờ lâu nhất:"
                          : "Oldest queued job age:"}{" "}
                        {data[kind]?.oldest_queued_age_seconds == null
                          ? copy("Chưa có job chờ", locale)
                          : `${data[kind]?.oldest_queued_age_seconds} ${locale === "vi" ? "giây" : "seconds"}`}
                      </p>
                      <p>
                        Worker heartbeat:{" "}
                        {data[kind]?.heartbeat?.last_seen_at
                          ? formatTimestamp(
                              data[kind]?.heartbeat.last_seen_at,
                              locale,
                            )
                          : copy("Chưa biết", locale)}
                      </p>
                    </div>
                  </Card>
                ))}
                <Card title={copy("Gateway · độ trễ", locale)}>
                  <div className="space-y-2 p-4 text-xs">
                    {Object.entries(data.gateway?.counts ?? {}).map(
                      ([k, v]) => (
                        <p key={k}>
                          {label(k, locale)}: {cell(v, locale)}
                        </p>
                      ),
                    )}
                    {Object.entries(data.gateway?.latency ?? {}).map(
                      ([k, v]) => (
                        <p key={k}>
                          {label(k, locale)}: {cell(v, locale)}
                        </p>
                      ),
                    )}
                    <p>{copy("Khoảng đo theo bộ lọc phía trên.", locale)}</p>
                  </div>
                </Card>
              </div>
              <Card title={copy("Job và operation · chỉ siêu dữ liệu", locale)}>
                <OpsTable rows={data.jobs ?? []} />
              </Card>
              <p className="text-sm text-ink-secondary">
                {copy("Phiên hiện hoạt", locale)}:{" "}
                {data.sessions?.active_count ?? copy("Chưa biết", locale)}.{" "}
                {locale === "vi"
                  ? "Nhật ký bên dưới là lịch sử sự kiện."
                  : "The log below shows historical access events."}
              </p>
              <Card title={copy("Lịch sử truy cập", locale)}>
                <div className="flex flex-wrap gap-2 p-3">
                  <input
                    aria-label={copy("Lọc tài khoản truy cập", locale)}
                    placeholder={copy("ID tài khoản", locale)}
                    className="min-w-0 rounded-lg border border-border bg-surface p-2 text-xs"
                    value={actor}
                    onChange={(e) => {
                      setActor(e.target.value);
                      setOffset(0);
                    }}
                  />
                  <input
                    aria-label={copy("Lọc hành động truy cập", locale)}
                    placeholder={copy("Hành động", locale)}
                    className="min-w-0 rounded-lg border border-border bg-surface p-2 text-xs"
                    value={action}
                    onChange={(e) => {
                      setAction(e.target.value);
                      setOffset(0);
                    }}
                  />
                  <select
                    aria-label={copy("Lọc kết quả truy cập", locale)}
                    className="rounded-lg border border-border bg-surface p-2 text-xs"
                    value={decision}
                    onChange={(e) => {
                      setDecision(e.target.value);
                      setOffset(0);
                    }}
                  >
                    <option value="">
                      {copy("Cho phép và từ chối", locale)}
                    </option>
                    <option value="allow">{copy("Cho phép", locale)}</option>
                    <option value="deny">{copy("Từ chối", locale)}</option>
                  </select>
                </div>
                <OpsTable rows={data.access?.logs ?? []} />
                <div className="flex items-center justify-end gap-3 p-3 text-xs">
                  <span>
                    {data.access?.total ?? 0}{" "}
                    {locale === "vi" ? "sự kiện" : "events"}
                  </span>
                  <Button
                    variant="secondary"
                    disabled={offset === 0}
                    onClick={() => setOffset(Math.max(0, offset - 25))}
                  >
                    {copy("Trước", locale)}
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={offset + 25 >= (data.access?.total ?? 0)}
                    onClick={() => setOffset(offset + 25)}
                  >
                    {copy("Sau", locale)}
                  </Button>
                </div>
              </Card>
            </>
          ) : null}
          {view === "mlops" ? (
            <>
              <Card title={copy("Metadata và mapping mô hình", locale)}>
                <OpsTable rows={data.models ?? []} />
              </Card>
              <Card title={copy("Phiên bản prompt dịch", locale)}>
                <OpsTable rows={data.prompt_versions ?? []} />
              </Card>
              <Card title={copy("Fixture đánh giá có thể truy vết", locale)}>
                <OpsTable rows={data.evaluation_fixtures ?? []} />
                <div className="flex flex-wrap gap-2 p-4">
                  {data.evaluation_fixtures?.map((f) => (
                    <Button
                      key={String(f.id)}
                      disabled={busy}
                      onClick={() => void evaluate(String(f.id))}
                    >
                      {locale === "vi" ? "Chạy fixture" : "Run fixture"}{" "}
                      {String(f.id)} (mock)
                    </Button>
                  ))}
                </div>
                <p className="px-4 pb-4 text-xs text-ink-muted">
                  {locale === "vi"
                    ? "Đánh giá contract bằng fixture mô phỏng, không thay thế đánh giá chất lượng bản dịch thật. Không tự chuyển mô hình."
                    : "Simulated fixtures verify the transport contract, not real translation quality. Models are never switched automatically."}
                </p>
              </Card>
              <Card title={copy("Lịch sử lần chạy đánh giá", locale)}>
                <OpsTable rows={data.evaluation_runs ?? []} />
              </Card>
            </>
          ) : null}
          {view === "provider-keys" ? (
            <>
              <p className="rounded-xl border border-border bg-surface-muted p-4 text-sm text-ink-secondary">
                {locale === "vi"
                  ? (data.instructions ??
                    "Khóa được quản lý phía máy chủ. Chưa hỗ trợ xoay khóa tự động.")
                  : "Configure luna-primary or luna-secondary on the server using LEXORA_SERVER_LUNA_API_KEY or LEXORA_SERVER_LUNA_API_KEY_NEXT, then restart the worker. Only pre-provisioned aliases can be selected here. Automatic rotation is not supported."}
              </p>
              <p className="text-xs text-ink-muted">
                {locale === "vi" ? "Chế độ provider:" : "Provider mode:"}{" "}
                <Badge>{data.provider_mode ?? copy("Chưa biết", locale)}</Badge>{" "}
                ·{" "}
                {locale === "vi"
                  ? "Không kiểm tra API có phí khi mở màn này."
                  : "Opening this screen makes no paid API calls."}
              </p>
              <div className="grid gap-4 lg:grid-cols-2">
                {data.keys?.map((key) => (
                  <Card title={key.alias} key={key.alias}>
                    <div className="space-y-3 p-4 text-sm">
                      <dl className="grid grid-cols-2 gap-2">
                        <dt className="text-ink-muted">
                          {copy("Provider / môi trường", locale)}
                        </dt>
                        <dd>
                          {key.provider} / {key.environment}
                        </dd>
                        <dt className="text-ink-muted">
                          {copy("Cấu hình", locale)}
                        </dt>
                        <dd>
                          {key.configured
                            ? copy("Đã cấu hình", locale)
                            : copy("Thiếu credential server", locale)}
                        </dd>
                        <dt className="text-ink-muted">
                          {copy("Trạng thái", locale)}
                        </dt>
                        <dd>{key.status}</dd>
                        <dt className="text-ink-muted">
                          {copy("Alias đang dùng", locale)}
                        </dt>
                        <dd>{copy(key.active ? "Có" : "Không", locale)}</dd>
                        <dt className="text-ink-muted">
                          {copy("Kiểm tra gần nhất", locale)}
                        </dt>
                        <dd>
                          {key.last_checked_at
                            ? formatTimestamp(key.last_checked_at, locale)
                            : copy("Chưa kiểm tra", locale)}
                        </dd>
                      </dl>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="secondary"
                          disabled={busy}
                          onClick={() =>
                            setConfirm({
                              alias: key.alias,
                              enabled: !key.enabled,
                            })
                          }
                        >
                          {copy(key.enabled ? "Tắt khóa" : "Bật khóa", locale)}
                        </Button>
                        {!key.active ? (
                          <Button
                            disabled={busy || !key.configured}
                            onClick={() =>
                              setConfirm({ alias: key.alias, enabled: true })
                            }
                          >
                            {copy("Chọn alias này", locale)}
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            </>
          ) : null}
        </>
      )}
      <ConfirmDialog
        open={!!confirm}
        title={copy("Xác nhận cấu hình tham chiếu khóa", locale)}
        description={
          locale === "vi"
            ? `Alias ${confirm?.alias}: ${confirm?.enabled ? "bật và chọn cho yêu cầu mới" : "tắt để chặn yêu cầu mới"}. Thao tác được ghi audit; đối soát yêu cầu đang xử lý vẫn tiếp tục.`
            : `Alias ${confirm?.alias}: ${confirm?.enabled ? "enable for new requests" : "disable new requests"}. This action is audited; in-flight usage reconciliation continues.`
        }
        confirmLabel={copy("Xác nhận", locale)}
        cancelLabel={copy("Hủy", locale)}
        busy={busy}
        onConfirm={() => void configure()}
        onClose={() => setConfirm(null)}
      />
      <Toast message={toast} onClose={() => setToast("")} />
    </div>
  );
}
