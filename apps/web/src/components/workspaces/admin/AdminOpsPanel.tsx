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
import { useLocale } from "@/lib/i18n";
import { formatTimestamp } from "@/lib/utils";

import { type OpsData, copy, label, cell, Card, OpsTable } from "./OpsPresentation";
import {
  CategoryBreakdownCard,
  SegmentedBarCard,
  TickBarMetric,
  TrendLineChartCard,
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
              {(() => {
                const summary = data.summary ?? {};
                const rows = data.breakdown ?? [];
                const settled = num(summary.plan_charged_tokens ?? summary.settled_tokens ?? summary.total_settled_tokens ?? summary.total_tokens);
                const reserved = num(summary.held_tokens ?? summary.reserved_tokens ?? summary.active_reserved_tokens);
                const subsidy = num(summary.subsidized_tokens ?? summary.subsidy_tokens ?? summary.free_subsidy_tokens);
                const simulated = num(summary.simulated_tokens);
                const realTokens = num(summary.real_tokens);
                const opsCount = num(summary.operation_count ?? summary.operations ?? summary.call_count);
                const unknownCount = num(summary.unknown_count ?? summary.unknown_operations);
                const topCards = [
                  {
                    label: locale === "vi" ? "Token tính vào gói" : "Plan-charged tokens",
                    value: settled,
                    unit: "token",
                    color: "#2563EB",
                  },
                  {
                    label: locale === "vi" ? "Token mô phỏng" : "Simulated tokens",
                    value: simulated,
                    unit: "token",
                    color: "#6366F1",
                  },
                  {
                    label: locale === "vi" ? "Số thao tác AI" : "AI operations",
                    value: opsCount,
                    unit: locale === "vi" ? "lượt" : "ops",
                    color: "#10B981",
                  },
                  {
                    label: locale === "vi" ? "Chờ đối soát UNKNOWN" : "Pending UNKNOWN",
                    value: unknownCount,
                    unit: locale === "vi" ? "lượt" : "ops",
                    color: unknownCount > 0 ? "#EF4444" : "#64748B",
                  },
                ];
                const categoryItems = rows.slice(0, 6).map((r, i) => ({
                  label: String(r.model ?? r.model_id ?? r.plan_code ?? r.period ?? `Item ${i + 1}`),
                  value: num(r.plan_charged_tokens ?? r.settled_tokens ?? r.total_tokens ?? r.tokens ?? r.operations ?? r.count),
                  color: CHART_COLORS[i % CHART_COLORS.length],
                }));
                const trendLabels = rows.slice(0, 10).map((r, i) =>
                  String(r.period ?? r.model ?? r.plan_code ?? `#${i + 1}`).slice(0, 14),
                );
                const trendSettled = rows.slice(0, 10).map((r) =>
                  num(r.plan_charged_tokens ?? r.settled_tokens ?? r.total_tokens ?? r.tokens),
                );
                const trendCalls = rows.slice(0, 10).map((r) =>
                  num(r.operations ?? r.call_count ?? r.count),
                );
                return (
                  <>
                    <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
                      {topCards.map((c) => (
                        <div
                          key={c.label}
                          className="rounded-2xl border border-border bg-surface p-4 shadow-xs"
                        >
                          <p className="text-xs font-medium text-ink-muted">{c.label}</p>
                          <p
                            className="mt-2 font-mono text-2xl font-semibold"
                            style={{ color: c.color }}
                          >
                            {c.value.toLocaleString("vi-VN")}
                          </p>
                          <p className="mt-1 text-[11px] text-ink-muted">{c.unit}</p>
                        </div>
                      ))}
                    </div>

                    <div className="grid gap-4 lg:grid-cols-12">
                      <div className="space-y-4 lg:col-span-7">
                        <TrendLineChartCard
                          title={copy("Xu hướng token & lượt gọi theo phân rã", locale)}
                          subtitle={copy("Số liệu thực từ sổ token trong khoảng đo", locale)}
                          labels={trendLabels}
                          unit="tokens / calls"
                          series={[
                            {
                              id: "tokens",
                              label: copy("Token đã chốt", locale),
                              color: "#2563EB",
                              values: trendSettled,
                            },
                            {
                              id: "calls",
                              label: copy("Số lượt gọi", locale),
                              color: "#10B981",
                              values: trendCalls,
                            },
                          ]}
                        />
                        <VerticalPillBarCard
                          title={copy("So sánh token theo mô hình / gói", locale)}
                          items={categoryItems}
                          unit="token"
                        />
                      </div>
                      <div className="space-y-4 lg:col-span-5">
                        <SegmentedBarCard
                          title={copy("Tỷ trọng trạng thái token", locale)}
                          unit="token"
                          segments={[
                            { label: copy("Đã chốt", locale), value: settled, color: "#2563EB" },
                            { label: copy("Mô phỏng / Thật", locale), value: simulated + realTokens, color: "#6366F1" },
                            { label: copy("Hỗ trợ / Giữ", locale), value: subsidy + reserved, color: "#10B981" },
                          ]}
                        />
                        <CategoryBreakdownCard
                          title={copy("Phân bổ theo mô hình & gói", locale)}
                          items={categoryItems}
                          unit="token"
                        />
                      </div>
                    </div>

                    <details className="rounded-2xl border border-border bg-surface p-4 text-xs shadow-xs">
                      <summary className="cursor-pointer font-semibold text-ink-secondary hover:text-ink">
                        {locale === "vi"
                          ? `Xem đầy đủ chỉ số sổ token (${Object.keys(summary).length})`
                          : `Show all ledger counters (${Object.keys(summary).length})`}
                      </summary>
                      <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-5">
                        {Object.entries(summary).map(([k, v]) => (
                          <div
                            className="rounded-xl border border-border bg-canvas/50 p-3"
                            key={k}
                          >
                            <p className="truncate text-[11px] text-ink-muted">
                              {label(k, locale)}
                            </p>
                            <p className="mt-1 font-mono text-sm font-semibold text-ink">
                              {cell(v, locale)}
                            </p>
                          </div>
                        ))}
                      </div>
                    </details>
                  </>
                );
              })()}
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
                const statusItems = Object.entries(statusBuckets).map(([k, v], i) => ({
                  label: label(k, locale),
                  value: v,
                  color:
                    k === "completed" || k === "settled"
                      ? "#10B981"
                      : k === "unknown" || k === "failed"
                        ? "#EF4444"
                        : CHART_COLORS[i % CHART_COLORS.length],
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
                  </>
                );
              })()}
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
                        Worker heartbeat: <Badge tone={data[kind]?.heartbeat?.status === "alive" ? "default" : data[kind]?.heartbeat?.status === "stale" ? "warning" : "muted"}>{data[kind]?.heartbeat?.status ?? "no_data"}</Badge>{" "}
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
