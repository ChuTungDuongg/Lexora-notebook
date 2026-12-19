"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  History,
  Info,
  KeyRound,
  RefreshCw,
  Terminal,
} from "lucide-react";
import {
  Badge,
  Button,
  ConfirmDialog,
  ErrorState,
  LoadingState,
  Toast,
} from "@/components/ui";
import { apiFetch } from "@/lib/api";
import { useLocale } from "@/lib/i18n";
import { formatTimestamp } from "@/lib/utils";

import { type OpsData, copy, label, cell, Card, OpsTable } from "./OpsPresentation";
import {
  CategoryBreakdownCard,
  DonutQuotaCard,
  SegmentedBarCard,
  TickBarMetric,
  VerticalPillBarCard,
} from "./OpsCharts";
export { OpsTable } from "./OpsPresentation";

const CHART_COLORS = ["#2563EB", "#10B981", "#8B5CF6", "#F59E0B", "#EC4899", "#06B6D4"];

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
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
  const [copiedEnv, setCopiedEnv] = useState("");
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
  const viewTitle =
    view === "monitoring"
      ? "Monitoring"
      : view === "mlops"
        ? "MLOps"
        : view === "provider-keys"
          ? "API Keys"
          : view;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-2xl font-bold tracking-tight text-ink">
            {viewTitle}
          </h1>
          {data ? (
            <span className="text-xs text-ink-muted">
              {locale === "vi" ? "Cập nhật" : "Updated"}:{" "}
              {formatTimestamp(data.updated_at, locale)}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          {view !== "provider-keys" ? (
            <label className="inline-flex h-10 items-center gap-2 rounded-xl border border-border bg-surface px-3 text-xs font-medium text-ink shadow-2xs">
              <Calendar className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
              <select
                aria-label={copy("Khoảng đo", locale)}
                className="bg-transparent text-xs font-medium text-ink outline-none"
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
          ) : null}
          <button
            type="button"
            disabled={busy}
            onClick={() => void load()}
            aria-label={copy("Làm mới dữ liệu", locale)}
            title={copy("Làm mới dữ liệu", locale)}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-border bg-surface px-3.5 text-xs font-medium text-ink-secondary shadow-2xs transition-colors hover:border-primary/40 hover:text-primary disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            {view === "provider-keys" ? (
              <span>{locale === "vi" ? "Làm mới" : "Refresh"}</span>
            ) : null}
          </button>
        </div>
      </div>
      {error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !data ? (
        <LoadingState />
      ) : (
        <>
          {view === "finops" ? (
            <>
              {(() => {
                const summary = data.summary ?? {};
                const rows = data.breakdown ?? [];
                const settled = num(summary.plan_charged_tokens ?? summary.settled_tokens ?? summary.total_settled_tokens ?? summary.total_tokens);
                const reserved = num(summary.held_tokens ?? summary.reserved_tokens ?? summary.active_reserved_tokens);
                const subsidy = num(summary.subsidized_tokens ?? summary.subsidy_tokens ?? summary.free_subsidy_tokens);
                const simulated = num(summary.simulated_tokens);
                const realTokens = num(summary.real_tokens);
                const totalTokens = settled + reserved + subsidy;
                const opsCount = num(summary.operation_count ?? summary.operations ?? summary.call_count);
                const unknownCount = num(summary.unknown_count ?? summary.unknown_operations);
                const categoryItems = rows.slice(0, 6).map((r, i) => ({
                  label: String(r.model ?? r.model_id ?? r.plan_code ?? r.period ?? `Item ${i + 1}`),
                  value: num(r.plan_charged_tokens ?? r.settled_tokens ?? r.total_tokens ?? r.tokens ?? r.operations ?? r.count),
                  color: CHART_COLORS[i % CHART_COLORS.length],
                }));
                return (
                  <>
                    {/* Row 1: 3 Simple Executive Cards */}
                    <div className="grid gap-4 md:grid-cols-3">
                      <TickBarMetric
                        title={locale === "vi" ? "Tổng token tiêu thụ" : "Total token volume"}
                        valueLabel={totalTokens.toLocaleString("vi-VN")}
                        sublabel={
                          locale === "vi"
                            ? `Mô phỏng: ${simulated.toLocaleString("vi-VN")} · Thật: ${realTokens.toLocaleString("vi-VN")}`
                            : `Mock: ${simulated} · Real: ${realTokens}`
                        }
                        ratio={totalTokens > 0 ? Math.min(1, settled / Math.max(1, totalTokens)) : 0}
                        accentColor="#2563EB"
                        ticks={18}
                      />
                      <TickBarMetric
                        title={locale === "vi" ? "Tổng lượt gọi AI" : "Total AI operations"}
                        valueLabel={opsCount.toLocaleString("vi-VN")}
                        sublabel={locale === "vi" ? "lượt trong kỳ" : "ops in window"}
                        ratio={Math.min(1, opsCount / 20)}
                        accentColor="#10B981"
                        ticks={18}
                      />
                      <TickBarMetric
                        title={locale === "vi" ? "Đối soát sổ Token" : "Ledger integrity"}
                        valueLabel={
                          unknownCount === 0
                            ? locale === "vi"
                              ? "Ổn định"
                              : "Healthy"
                            : `${unknownCount} UNKNOWN`
                        }
                        sublabel={
                          unknownCount === 0
                            ? locale === "vi"
                              ? "0 lỗi chờ đối soát"
                              : "0 pending issues"
                            : locale === "vi"
                              ? "Cần kiểm tra"
                              : "Needs review"
                        }
                        ratio={unknownCount === 0 ? 1 : 0.25}
                        accentColor={unknownCount === 0 ? "#10B981" : "#EF4444"}
                        ticks={18}
                      />
                    </div>

                    {/* Row 2: 2 Clean Visual Charts Side-by-Side */}
                    <div className="grid items-stretch gap-4 lg:grid-cols-12">
                      <div className="lg:col-span-6">
                        <DonutQuotaCard
                          title={locale === "vi" ? "Cơ cấu token trong kỳ" : "Token composition"}
                          centerValue={totalTokens.toLocaleString("vi-VN")}
                          centerLabel="token"
                          footerNote={locale === "vi" ? "Không phải hóa đơn tiền" : "Tokens only"}
                          segments={
                            totalTokens > 0
                              ? [
                                  { label: locale === "vi" ? "Tính vào gói" : "Plan-charged", value: settled, color: "#2563EB" },
                                  { label: locale === "vi" ? "Lexora hỗ trợ" : "Free subsidy", value: subsidy, color: "#10B981" },
                                  { label: locale === "vi" ? "Đang tạm giữ" : "Held", value: reserved, color: "#F59E0B" },
                                ]
                              : [
                                  { label: locale === "vi" ? "Tính vào gói" : "Plan-charged", value: 0, color: "#2563EB" },
                                  { label: locale === "vi" ? "Lexora hỗ trợ" : "Free subsidy", value: 0, color: "#10B981" },
                                  { label: locale === "vi" ? "Đang tạm giữ" : "Held", value: 0, color: "#F59E0B" },
                                ]
                          }
                        />
                      </div>
                      <div className="lg:col-span-6">
                        <div className="h-full [&>div]:h-full">
                          <VerticalPillBarCard
                            title={locale === "vi" ? "Phân bổ theo mô hình & gói" : "Breakdown by model & plan"}
                            subtitle={
                              locale === "vi"
                                ? "Tự động cập nhật sau mỗi lượt dịch hoặc hỏi đáp AI"
                                : "Updates live after each translation or Q&A operation"
                            }
                            items={categoryItems}
                            unit="token"
                            emptyText={
                              locale === "vi"
                                ? "Chưa phát sinh lượt dịch trong kỳ — thử dịch 1 PDF ở màn User để xem cột biểu đồ cập nhật trực tiếp."
                                : "No usage yet in this window — translate a PDF in User workspace to see live bars."
                            }
                          />
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 rounded-xl border border-border bg-surface px-4 py-2.5 text-[11px] text-ink-secondary">
                      <span className="font-semibold text-ink">
                        {locale === "vi" ? "Chú thích màu:" : "Color legend:"}
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                        <span>{locale === "vi" ? "Xanh lá: Hoàn tất / Đã chốt" : "Green: Completed / Settled"}</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-full bg-primary" />
                        <span>{locale === "vi" ? "Xanh dương: Đang xử lý / Đang giữ" : "Blue: Running / Held"}</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-full bg-violet-500" />
                        <span>{locale === "vi" ? "Tím: Đã hoàn giữ chỗ (không trừ user)" : "Purple: Released (refunded)"}</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-full bg-rose-500" />
                        <span>{locale === "vi" ? "Đỏ: Lỗi / UNKNOWN cần đối soát" : "Red: Failed / UNKNOWN"}</span>
                      </span>
                    </div>
                  </>
                );
              })()}
              <Card title={copy("Bảng phân rã theo mô hình, gói và kỳ", locale)}>
                <OpsTable rows={data.breakdown ?? []} />
              </Card>
            </>
          ) : null}
          {view === "monitoring" ? (
            <>
              {(() => {
                const ing = data.ingestion?.counts ?? {};
                const tr = data.translation?.counts ?? {};
                const gw = data.gateway?.counts ?? {};
                const ingTotal = Object.values(ing).reduce<number>((s, v) => s + num(v), 0);
                const ingDone = num(ing.completed);
                const trTotal = Object.values(tr).reduce<number>((s, v) => s + num(v), 0);
                const trDone = num(tr.completed);
                const gwTotal = Object.values(gw).reduce<number>((s, v) => s + num(v), 0);
                const gwSettled = num(gw.settled);
                const unknownOrFailed =
                  num(ing.failed) + num(tr.failed) + num(tr.unknown) + num(gw.failed) + num(gw.unknown);
                const activeCount =
                  num(ing.running) + num(ing.queued) + num(tr.running) + num(tr.queued) + num(gw.reserved);
                const completedAll = ingDone + trDone + gwSettled;
                const jobs = data.jobs ?? [];
                const statusBuckets = jobs.reduce<Record<string, number>>((acc, row) => {
                  const key = String(row.status ?? "other");
                  acc[key] = (acc[key] ?? 0) + 1;
                  return acc;
                }, {});
                const statusLabelsVi: Record<string, string> = {
                  completed: "Hoàn tất (completed)",
                  settled: "Đã chốt token (settled)",
                  running: "Đang xử lý (running)",
                  queued: "Đang chờ (queued)",
                  held: "Đang giữ token (held)",
                  released: "Đã hoàn giữ chỗ (released)",
                  unknown: "Chờ đối soát (unknown)",
                  failed: "Thất bại (failed)",
                };
                const statusColor = (k: string) =>
                  k === "completed" || k === "settled"
                    ? "#10B981"
                    : k === "unknown" || k === "failed"
                      ? "#EF4444"
                      : k === "released"
                        ? "#8B5CF6"
                        : "#2563EB";
                const statusItems = Object.entries(statusBuckets).map(([k, v]) => ({
                  label: locale === "vi" ? (statusLabelsVi[k] ?? label(k, locale)) : label(k, locale),
                  value: v,
                  color: statusColor(k),
                }));
                return (
                  <>
                    <div className="grid gap-3 md:grid-cols-3">
                      <TickBarMetric
                        title={copy("Tỷ lệ hoàn tất Trích xuất PDF", locale)}
                        valueLabel={
                          ingTotal > 0 ? `${Math.round((ingDone / ingTotal) * 100)}%` : "0%"
                        }
                        sublabel={`${ingDone}/${ingTotal}`}
                        ratio={ingTotal > 0 ? ingDone / ingTotal : 0}
                        accentColor="#2563EB"
                      />
                      <TickBarMetric
                        title={copy("Tỷ lệ hoàn tất Dịch PDF", locale)}
                        valueLabel={
                          trTotal > 0 ? `${Math.round((trDone / trTotal) * 100)}%` : "0%"
                        }
                        sublabel={`${trDone}/${trTotal}`}
                        ratio={trTotal > 0 ? trDone / trTotal : 0}
                        accentColor="#10B981"
                      />
                      <TickBarMetric
                        title={copy("Tỷ lệ chốt Gateway", locale)}
                        valueLabel={
                          gwTotal > 0 ? `${Math.round((gwSettled / gwTotal) * 100)}%` : "0%"
                        }
                        sublabel={`${gwSettled}/${gwTotal}`}
                        ratio={gwTotal > 0 ? gwSettled / gwTotal : 0}
                        accentColor="#6366F1"
                      />
                    </div>
                    <div className="grid gap-4 lg:grid-cols-12">
                      <div className="lg:col-span-7">
                        <SegmentedBarCard
                          title={copy("Tổng quan trạng thái job & operation", locale)}
                          unit="jobs"
                          segments={[
                            { label: copy("Hoàn tất / Đã chốt", locale), value: completedAll, color: "#10B981" },
                            { label: copy("Đang xử lý / Chờ", locale), value: activeCount, color: "#2563EB" },
                            { label: copy("Lỗi / UNKNOWN", locale), value: unknownOrFailed, color: "#EF4444" },
                          ]}
                        />
                      </div>
                      <div className="lg:col-span-5">
                        <CategoryBreakdownCard
                          title={copy("Phân bổ theo trạng thái job", locale)}
                          items={statusItems}
                          unit="jobs"
                        />
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 rounded-xl border border-border bg-surface px-4 py-2.5 text-[11px] text-ink-secondary">
                      <span className="font-semibold text-ink">
                        {locale === "vi" ? "Chú thích màu:" : "Color legend:"}
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                        <span>{locale === "vi" ? "Xanh lá: Hoàn tất / Đã chốt" : "Green: Completed / Settled"}</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-full bg-primary" />
                        <span>{locale === "vi" ? "Xanh dương: Đang xử lý / Đang giữ" : "Blue: Running / Held"}</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-full bg-violet-500" />
                        <span>{locale === "vi" ? "Tím: Đã hoàn giữ chỗ (không trừ user)" : "Purple: Released (refunded)"}</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-full bg-rose-500" />
                        <span>{locale === "vi" ? "Đỏ: Lỗi / UNKNOWN cần đối soát" : "Red: Failed / UNKNOWN"}</span>
                      </span>
                    </div>
                  </>
                );
              })()}
              <div className="grid gap-4 xl:grid-cols-3">
                {(["ingestion", "translation"] as const).map((kind) => {
                  const sec = data[kind];
                  const counts = sec?.counts ?? {};
                  const done = num(counts.completed);
                  const issues = num(counts.failed) + num(counts.unknown);
                  const hbStatus = sec?.heartbeat?.status ?? "no_data";
                  return (
                    <div
                      key={kind}
                      className="flex flex-col justify-between rounded-2xl border border-border bg-surface p-5 shadow-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="text-sm font-semibold text-ink">
                          {copy(
                            kind === "ingestion" ? "Worker Trích xuất PDF" : "Worker Dịch PDF",
                            locale,
                          )}
                        </h2>
                        <Badge
                          tone={
                            hbStatus === "alive"
                              ? "default"
                              : hbStatus === "stale"
                                ? "warning"
                                : "muted"
                          }
                        >
                          {hbStatus === "alive"
                            ? locale === "vi"
                              ? "● Trực tuyến (alive)"
                              : "● Online (alive)"
                            : hbStatus}
                        </Badge>
                      </div>

                      <div className="mt-4 grid grid-cols-2 gap-3">
                        <div className="rounded-xl border border-border bg-canvas/50 p-3">
                          <p className="text-[11px] text-ink-muted">
                            {locale === "vi" ? "Hoàn tất" : "Completed"}
                          </p>
                          <p className="mt-1 font-mono text-2xl font-bold text-emerald-600">
                            {done}
                          </p>
                        </div>
                        <div className="rounded-xl border border-border bg-canvas/50 p-3">
                          <p className="text-[11px] text-ink-muted">
                            {locale === "vi" ? "Lỗi / UNKNOWN" : "Failed / UNKNOWN"}
                          </p>
                          <p
                            className={`mt-1 font-mono text-2xl font-bold ${
                              issues > 0 ? "text-rose-600" : "text-ink"
                            }`}
                          >
                            {issues}
                          </p>
                        </div>
                      </div>

                      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-[11px] text-ink-muted">
                        <span>
                          {locale === "vi" ? "Hàng chờ:" : "Queue:"}{" "}
                          <strong className="font-medium text-ink">
                            {sec?.oldest_queued_age_seconds == null
                              ? copy("Không có job chờ", locale)
                              : `${sec.oldest_queued_age_seconds}s`}
                          </strong>
                        </span>
                        <span className="font-mono">
                          {sec?.heartbeat?.last_seen_at
                            ? formatTimestamp(sec.heartbeat.last_seen_at, locale)
                            : copy("Chưa có nhịp", locale)}
                        </span>
                      </div>
                    </div>
                  );
                })}

                <div className="flex flex-col justify-between rounded-2xl border border-border bg-surface p-5 shadow-xs">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-ink">
                      {locale === "vi" ? "AI Gateway & Độ trễ" : "AI Gateway & Latency"}
                    </h2>
                    <Badge tone="muted">
                      {num(data.gateway?.latency?.sample_count)}{" "}
                      {locale === "vi" ? "mẫu đo" : "samples"}
                    </Badge>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-3">
                    <div className="rounded-xl border border-border bg-canvas/50 p-3">
                      <p className="text-[11px] text-ink-muted">
                        {locale === "vi" ? "Đã chốt (settled)" : "Settled"}
                      </p>
                      <p className="mt-1 font-mono text-2xl font-bold text-emerald-600">
                        {num(data.gateway?.counts?.settled)}
                      </p>
                    </div>
                    <div className="rounded-xl border border-border bg-canvas/50 p-3">
                      <p className="text-[11px] text-ink-muted">
                        {locale === "vi" ? "Đang giữ / UNKNOWN" : "Held / UNKNOWN"}
                      </p>
                      <p
                        className={`mt-1 font-mono text-2xl font-bold ${
                          num(data.gateway?.counts?.unknown) > 0
                            ? "text-rose-600"
                            : "text-primary"
                        }`}
                      >
                        {num(data.gateway?.counts?.held) +
                          num(data.gateway?.counts?.unknown)}
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-[11px] text-ink-muted">
                    <span>p50 / p95 / p99</span>
                    <span className="font-mono font-semibold text-ink">
                      {data.gateway?.latency?.p50_ms != null
                        ? `${cell(data.gateway.latency.p50_ms, locale)} / ${cell(data.gateway.latency.p95_ms, locale)} / ${cell(data.gateway.latency.p99_ms, locale)} ms`
                        : locale === "vi"
                          ? "Chưa có mẫu đo"
                          : "No samples yet"}
                    </span>
                  </div>
                </div>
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
              {(() => {
                const models = data.models ?? [];
                const runs = data.evaluation_runs ?? [];
                const fixtures = data.evaluation_fixtures ?? [];
                const passedRuns = runs.filter(
                  (r) => String(r.status ?? "").toLowerCase() === "passed" || String(r.status ?? "").toLowerCase() === "completed",
                ).length;
                const providerCounts = models.reduce<Record<string, number>>((acc, m) => {
                  const key = String(m.provider ?? "other");
                  acc[key] = (acc[key] ?? 0) + 1;
                  return acc;
                }, {});
                const providerItems = Object.entries(providerCounts).map(([k, v], i) => ({
                  label: k,
                  value: v,
                  color: CHART_COLORS[i % CHART_COLORS.length],
                }));
                return (
                  <div className="grid gap-4 lg:grid-cols-12">
                    <div className="lg:col-span-4">
                      <TickBarMetric
                        title={copy("Tỷ lệ đạt fixture đánh giá", locale)}
                        valueLabel={
                          runs.length > 0 ? `${Math.round((passedRuns / runs.length) * 100)}%` : "0%"
                        }
                        sublabel={`${passedRuns}/${runs.length} runs`}
                        ratio={runs.length > 0 ? passedRuns / runs.length : 0}
                        accentColor="#2563EB"
                      />
                    </div>
                    <div className="lg:col-span-4">
                      <SegmentedBarCard
                        title={copy("Tài nguyên MLOps", locale)}
                        segments={[
                          { label: copy("Mô hình", locale), value: models.length, color: "#2563EB" },
                          { label: copy("Fixture", locale), value: fixtures.length, color: "#6366F1" },
                          { label: copy("Lần chạy", locale), value: runs.length, color: "#10B981" },
                        ]}
                      />
                    </div>
                    <div className="lg:col-span-4">
                      <CategoryBreakdownCard
                        title={copy("Phân bổ mô hình theo provider", locale)}
                        items={providerItems}
                        unit="models"
                      />
                    </div>
                  </div>
                );
              })()}
              {/* Clean Model Cards (zero wide raw table) */}
              <div className="grid gap-4 md:grid-cols-3">
                {(data.models ?? []).map((m, idx) => {
                  const enabled = Boolean(m.enabled_by_policy);
                  return (
                    <div
                      key={String(m.id ?? idx)}
                      className="flex flex-col justify-between rounded-2xl border border-border bg-surface p-5 shadow-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-base font-semibold text-ink">
                            {String(m.label ?? m.id ?? "Model")}
                          </p>
                          <p className="mt-0.5 font-mono text-xs text-primary">
                            {String(m.mapping ?? m.configured_model_id ?? "—")}
                          </p>
                        </div>
                        <Badge tone={enabled ? "default" : "muted"}>
                          {enabled
                            ? locale === "vi"
                              ? "Đang bật"
                              : "Enabled"
                            : locale === "vi"
                              ? "Đã tắt"
                              : "Disabled"}
                        </Badge>
                      </div>
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-ink-muted">
                        <span>
                          {locale === "vi" ? "Chế độ:" : "Mode"}{" "}
                          <strong className="font-mono text-ink">
                            {String(m.provider_mode ?? "mock")}
                          </strong>
                        </span>
                        <span>
                          Bucket:{" "}
                          <strong className="font-mono text-ink">
                            {m.sub_bucket ? String(m.sub_bucket) : "total"}
                          </strong>
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Compact Prompt Versions + Evaluation Fixtures Side-by-Side */}
              <div className="grid gap-4 lg:grid-cols-12">
                <div className="rounded-2xl border border-border bg-surface p-5 shadow-xs lg:col-span-4">
                  <h2 className="text-sm font-semibold text-ink">
                    {copy("Phiên bản prompt dịch", locale)}
                  </h2>
                  <div className="mt-3 space-y-2.5">
                    {(data.prompt_versions ?? []).map((pv, i) => (
                      <div
                        key={String(pv.version ?? i)}
                        className="rounded-xl border border-border bg-canvas/50 p-3 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-ink">
                            {String(pv.version ?? "—")}
                          </span>
                          <Badge tone="muted">
                            {String(pv.source_language ?? "en").toUpperCase()} →{" "}
                            {String(pv.target_language ?? "vi").toUpperCase()}
                          </Badge>
                        </div>
                        <p className="mt-1 text-[11px] text-ink-muted">
                          {locale === "vi" ? "Ngữ cảnh:" : "Context:"}{" "}
                          {String(pv.context ?? "general")}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-2xl border border-border bg-surface p-5 shadow-xs lg:col-span-8">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-ink">
                        {locale === "vi"
                          ? "Bộ kiểm tra độ chuẩn bản dịch (Evaluation)"
                          : "Translation Contract Verification"}
                      </h2>
                      <p className="mt-0.5 text-xs text-ink-muted">
                        {locale === "vi"
                          ? "Chạy thử 1 bộ câu mẫu để đảm bảo AI trả về đúng định dạng, không lệch câu gốc và không mất số liệu trước khi phát hành prompt/mô hình."
                          : "Run a sample test suite to verify formatting, block ID mapping, and number/unit preservation before releasing changes."}
                      </p>
                    </div>
                    <Badge tone="muted">
                      {locale === "vi" ? "Chế độ thử nghiệm (0đ)" : "Mock check (0 cost)"}
                    </Badge>
                  </div>
                  <div className="mt-4 space-y-3">
                    {(data.evaluation_fixtures ?? []).map((f) => {
                      const checkLabelsVi: Record<string, string> = {
                        exact_ids: "Khớp đúng ID từng đoạn",
                        separate_repeated_blocks: "Tách riêng 2 câu trùng chữ",
                        numbers_units_negation: "Giữ nguyên số, đơn vị & phủ định",
                        context_expected: "Đúng nghĩa theo ngành",
                        missing_id_rejected: "Chặn bản dịch thiếu đoạn",
                        duplicate_id_rejected: "Chặn lỗi lặp ID đoạn",
                      };
                      const checksList = Array.isArray(f.checks)
                        ? f.checks.map(String)
                        : [];
                      return (
                        <div
                          key={String(f.id)}
                          className="rounded-xl border border-border bg-canvas/50 p-4 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <span className="font-semibold text-ink">
                                {locale === "vi"
                                  ? "Bộ kiểm tra chuẩn dịch song ngữ"
                                  : "Bilingual translation check"}
                              </span>
                              <span className="ml-2 font-mono text-[11px] text-ink-muted">
                                ({String(f.id)} · v{String(f.version ?? "1.0")})
                              </span>
                            </div>
                            <Button
                              disabled={busy}
                              onClick={() => void evaluate(String(f.id))}
                              className="!min-h-8 !px-3.5 !text-xs"
                            >
                              {locale === "vi"
                                ? "Chạy kiểm tra ngay"
                                : "Run check now"}
                            </Button>
                          </div>
                          {checksList.length > 0 ? (
                            <div className="mt-3 flex flex-wrap gap-1.5">
                              {checksList.map((chk) => (
                                <span
                                  key={chk}
                                  className="rounded-full bg-primary-soft px-2.5 py-1 text-[11px] font-medium text-primary"
                                >
                                  ✓ {locale === "vi" ? (checkLabelsVi[chk] ?? chk) : chk}
                                </span>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                  <p className="mt-3 text-[11px] text-ink-muted">
                    {locale === "vi"
                      ? "Lưu ý: Bài kiểm tra này chạy ở chế độ mô phỏng (không tốn phí API) để xác minh cấu trúc hệ thống, chưa đánh giá chất lượng ngôn ngữ của LLM thật."
                      : "Note: Runs in mock mode (zero API cost) to verify system contracts; does not measure real LLM linguistic quality."}
                  </p>
                </div>
              </div>

              {/* Clean Evaluation Run History (Zero Raw JSON Blobs) */}
              <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
                <div className="flex items-center justify-between border-b border-border px-5 py-3.5 text-sm font-semibold text-ink">
                  <span>{copy("Lịch sử lần chạy đánh giá", locale)}</span>
                  <span className="font-mono text-xs text-ink-muted">
                    {(data.evaluation_runs ?? []).length}{" "}
                    {locale === "vi" ? "lần chạy" : "runs"}
                  </span>
                </div>
                {(data.evaluation_runs ?? []).length === 0 ? (
                  <p className="p-6 text-center text-xs text-ink-muted">
                    {locale === "vi"
                      ? "Chưa có lần chạy đánh giá nào."
                      : "No evaluation runs recorded yet."}
                  </p>
                ) : (
                  <div className="divide-y divide-border">
                    {(data.evaluation_runs ?? []).map((run, idx) => {
                      const passed =
                        String(run.status ?? "").toLowerCase() === "passed" ||
                        String(run.status ?? "").toLowerCase() === "completed";
                      return (
                        <div
                          key={String(run.id ?? idx)}
                          className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-mono font-semibold text-ink">
                              {String(run.fixture_id ?? run.id ?? "fixture")}
                            </p>
                            <p className="mt-0.5 text-[11px] text-ink-muted">
                              {String(run.model_id ?? "lexora-ai")} · prompt{" "}
                              {String(run.prompt_version ?? "v1")} ·{" "}
                              {String(run.provider_mode ?? "mock")}
                            </p>
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="font-mono text-[11px] text-ink-muted">
                              {run.created_at
                                ? formatTimestamp(Number(run.created_at), locale)
                                : "—"}
                            </span>
                            <Badge tone={passed ? "default" : "warning"}>
                              {passed
                                ? locale === "vi"
                                  ? "Đạt"
                                  : "Passed"
                                : locale === "vi"
                                  ? "Chưa đạt"
                                  : "Failed"}
                            </Badge>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          ) : null}
          {view === "provider-keys" ? (
            <div className="space-y-6">
              {/* Soft Blue Provider Mode Callout Banner */}
              <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-primary/20 bg-primary-soft/65 px-4 py-3 text-xs">
                <span className="inline-flex items-center gap-2 font-semibold text-primary">
                  <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    {data.provider_mode === "mock"
                      ? locale === "vi"
                        ? "Chế độ mô phỏng"
                        : "Mock mode"
                      : `${locale === "vi" ? "Chế độ" : "Mode"}: ${data.provider_mode ?? "mock"}`}
                  </span>
                </span>
                <span className="hidden h-4 w-px bg-primary/20 sm:inline-block" />
                <span className="text-ink-secondary">
                  {locale === "vi"
                    ? "Không có yêu cầu có phí nào được gửi đến Luna. Giá trị khóa bí mật không bao giờ hiển thị trên trình duyệt."
                    : "No paid requests are sent to Luna. Secret key values are never exposed to the browser."}
                </span>
              </div>

              {/* Luna Keys Header + Audit Link */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <h2 className="text-lg font-bold tracking-tight text-ink">
                      {locale === "vi" ? "Khóa của Luna" : "Luna Provider Keys"}
                    </h2>
                    <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-surface-muted px-1.5 font-mono text-xs font-semibold text-ink-secondary">
                      {(data.keys ?? []).length}
                    </span>
                  </div>
                  <a
                    href="?view=audit-logs"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary no-underline hover:underline"
                  >
                    <History className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{locale === "vi" ? "Nhật ký thay đổi" : "Change log"}</span>
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                </div>

                {/* Crisp 4-Column Keys Table */}
                <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-border bg-surface-muted/60 text-[11px] font-semibold text-ink-muted">
                          <th className="px-5 py-3">{locale === "vi" ? "Tên khóa" : "Key alias"}</th>
                          <th className="px-5 py-3">{locale === "vi" ? "Cấu hình máy chủ" : "Server config"}</th>
                          <th className="px-5 py-3">{locale === "vi" ? "Kiểm tra gần nhất" : "Last checked"}</th>
                          <th className="px-5 py-3 text-right">{locale === "vi" ? "Bật khóa" : "Enabled"}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {(data.keys ?? []).map((key) => (
                          <tr key={key.alias} className="transition-colors hover:bg-canvas/50">
                            <td className="px-5 py-4">
                              <div className="flex items-center gap-3">
                                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-canvas text-ink-secondary">
                                  <KeyRound className="h-4 w-4" aria-hidden="true" />
                                </span>
                                <div>
                                  <div className="flex items-center gap-2">
                                    <span className="font-mono text-sm font-semibold text-ink">
                                      {key.alias}
                                    </span>
                                    {key.active ? (
                                      <Badge>{locale === "vi" ? "Đang chọn" : "Active"}</Badge>
                                    ) : null}
                                  </div>
                                  <p className="mt-0.5 text-[11px] text-ink-muted">
                                    {key.provider} · {key.environment}
                                  </p>
                                </div>
                              </div>
                            </td>
                            <td className="px-5 py-4">
                              {key.configured ? (
                                <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
                                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                                  <span>{copy("Đã cấu hình", locale)}</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-400">
                                  <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                                  <span>{locale === "vi" ? "Thiếu khóa" : "Missing key"}</span>
                                </span>
                              )}
                            </td>
                            <td className="px-5 py-4 text-ink-secondary">
                              {key.last_checked_at
                                ? formatTimestamp(key.last_checked_at, locale)
                                : copy("Chưa kiểm tra", locale)}
                            </td>
                            <td className="px-5 py-4">
                              <div className="flex items-center justify-end gap-3">
                                {!key.active && key.configured ? (
                                  <Button
                                    variant="secondary"
                                    disabled={busy}
                                    onClick={() =>
                                      setConfirm({ alias: key.alias, enabled: true })
                                    }
                                    className="!min-h-8 !px-2.5 !text-[11px]"
                                  >
                                    {copy("Chọn alias này", locale)}
                                  </Button>
                                ) : null}
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={key.enabled}
                                  aria-label={
                                    key.enabled
                                      ? `${copy("Tắt khóa", locale)} ${key.alias}`
                                      : `${copy("Bật khóa", locale)} ${key.alias}`
                                  }
                                  disabled={busy}
                                  onClick={() =>
                                    setConfirm({
                                      alias: key.alias,
                                      enabled: !key.enabled,
                                    })
                                  }
                                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:opacity-50 ${
                                    key.enabled ? "bg-primary" : "bg-border"
                                  }`}
                                >
                                  <span
                                    className={`inline-block h-4.5 w-4.5 rounded-full bg-white shadow-xs transition-transform ${
                                      key.enabled ? "translate-x-5.5" : "translate-x-1"
                                    }`}
                                  />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              {/* Collapsible Configuration Instructions Card with Copy Buttons */}
              <details
                open
                className="group rounded-2xl border border-border bg-surface p-5 shadow-xs"
              >
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-bold text-ink [&::-webkit-details-marker]:hidden">
                  <span className="inline-flex items-center gap-2.5">
                    <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-border bg-canvas text-ink-secondary">
                      <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                    <span>{locale === "vi" ? "Hướng dẫn cấu hình" : "Server configuration guide"}</span>
                  </span>
                  <span className="text-xs font-normal text-ink-muted">
                    {locale === "vi" ? "Biến môi trường máy chủ" : "Server env vars"}
                  </span>
                </summary>
                <div className="mt-4 space-y-3 border-t border-border pt-4 text-xs">
                  <p className="text-ink-secondary">
                    {locale === "vi"
                      ? "Đặt biến môi trường tương ứng trên máy chủ trước khi bật chế độ Luna thật:"
                      : "Set the corresponding environment variables on the server before enabling live Luna mode:"}
                  </p>
                  <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-canvas/60">
                    {[
                      {
                        label: locale === "vi" ? "Khóa chính" : "Primary key",
                        env: "LEXORA_SERVER_LUNA_API_KEY",
                      },
                      {
                        label: locale === "vi" ? "Khóa dự phòng" : "Backup key",
                        env: "LEXORA_SERVER_LUNA_API_KEY_NEXT",
                      },
                    ].map((row) => (
                      <div
                        key={row.env}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                      >
                        <div className="flex flex-wrap items-center gap-3">
                          <span className="w-28 font-medium text-ink-muted">
                            {row.label}
                          </span>
                          <span className="hidden h-4 w-px bg-border sm:inline-block" />
                          <code className="font-mono text-xs font-semibold text-ink">
                            {row.env}
                          </code>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(row.env);
                            setCopiedEnv(row.env);
                            setTimeout(() => setCopiedEnv(""), 1800);
                          }}
                          aria-label={`Copy ${row.env}`}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-surface hover:text-primary"
                        >
                          {copiedEnv === row.env ? (
                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    ))}
                  </div>
                  <p className="text-[11px] text-ink-muted">
                    {locale === "vi"
                      ? "Khởi động lại worker sau khi thay đổi cấu hình. Chưa hỗ trợ xoay khóa tự động."
                      : "Restart workers after updating server configuration. Automatic rotation is not yet supported."}
                  </p>
                </div>
              </details>
            </div>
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
