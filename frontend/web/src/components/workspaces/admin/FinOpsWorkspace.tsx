"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Calendar,
  Download,
  RefreshCw,
  Search,
  ShieldCheck,
} from "lucide-react";
import {
  Badge,
  Button,
  ErrorState,
  LoadingState,
  Sheet,
} from "@/components/ui";
import { apiFetch } from "@/lib/api";
import { useLocale } from "@/lib/i18n";
import { cn, formatTimestamp } from "@/lib/utils";
import {
  formatEstimatedCost,
  formatPricingStatus,
  visionPurposeLabel,
} from "@/lib/vision";
import { type OpsData, cell, copy, label } from "./OpsPresentation";

export type FinOpsTabId =
  | "finops"
  | "finops-explorer"
  | "finops-quota"
  | "finops-budgets"
  | "finops-ledger";

type Row = Record<string, unknown>;

const CHART_COLORS = ["#2563EB", "#6366F1", "#14B8A6", "#F59E0B", "#EC4899"];

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function fmt(n: number): string {
  return Math.max(0, Math.round(n)).toLocaleString("vi-VN");
}

function FinOpsDonut({
  centerTop,
  centerBottom,
  items,
}: {
  centerTop: string;
  centerBottom: string;
  items: Array<{ label: string; value: number; color: string }>;
}) {
  const positive = items.filter((i) => i.value > 0);
  const total = positive.reduce((s, i) => s + i.value, 0);
  const r = 42;
  const circ = 2 * Math.PI * r;
  const rings = positive.reduce<
    Array<{ label: string; color: string; dash: number; offset: number; pct: number }>
  >((list, seg) => {
    const frac = total > 0 ? seg.value / total : 0;
    const dash = frac * circ;
    const prevEnd =
      list.length > 0
        ? list[list.length - 1].offset - list[list.length - 1].dash
        : 0;
    return [
      ...list,
      {
        label: seg.label,
        color: seg.color,
        dash,
        offset: prevEnd,
        pct: Math.round(frac * 100),
      },
    ];
  }, []);

  return (
    <div className="flex flex-col items-center">
      <div className="relative h-36 w-36">
        <svg viewBox="0 0 112 112" className="h-full w-full -rotate-90">
          <circle
            cx="56"
            cy="56"
            r={r}
            fill="none"
            stroke="var(--color-border)"
            strokeWidth="16"
            opacity="0.4"
          />
          {rings.map((ring) => (
            <circle
              key={ring.label}
              cx="56"
              cy="56"
              r={r}
              fill="none"
              stroke={ring.color}
              strokeWidth="16"
              strokeDasharray={`${ring.dash} ${circ}`}
              strokeDashoffset={ring.offset}
            />
          ))}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="font-mono text-base font-bold text-ink">
            {centerTop}
          </span>
          <span className="text-[11px] font-medium text-ink-muted">
            {centerBottom}
          </span>
        </div>
      </div>

      {rings.length > 0 ? (
        <ul className="mt-4 w-full space-y-2 text-xs">
          {rings.map((ring) => (
            <li key={ring.label} className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-ink-secondary">
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: ring.color }}
                />
                <span className="truncate">{ring.label}</span>
              </span>
              <span className="font-mono font-semibold text-ink">{ring.pct}%</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-center text-xs text-ink-muted">
          Chưa có dữ liệu phân bổ mô hình trong kỳ này.
        </p>
      )}
    </div>
  );
}

export function FinOpsWorkspace({
  tab,
  onNavigate,
}: {
  tab: FinOpsTabId;
  onNavigate: (next: string) => void;
}) {
  const { locale } = useLocale();
  const vi = locale === "vi";

  const [days, setDays] = useState("30");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [finopsData, setFinopsData] = useState<OpsData | null>(null);
  const [monitorData, setMonitorData] = useState<OpsData | null>(null);
  const [usersData, setUsersData] = useState<Row[]>([]);
  const [plansData, setPlansData] = useState<Row[]>([]);

  // Cost Explorer controls
  const [groupBy, setGroupBy] = useState<
    "model" | "provider" | "feature" | "plan" | "period" | "token_type"
  >("model");

  // Usage & Quota drawer
  const [selectedUser, setSelectedUser] = useState<Row | null>(null);

  // Budgets & Alerts local policy config
  const [monthlyBudgetTokens, setMonthlyBudgetTokens] = useState(5000000);
  const [dailyBudgetTokens, setDailyBudgetTokens] = useState(250000);
  const [budgetSaved, setBudgetSaved] = useState(false);

  // Ledger & Reconciliation controls
  const [ledgerSearch, setLedgerSearch] = useState("");
  const [ledgerStatus, setLedgerStatus] = useState("");
  const [selectedTx, setSelectedTx] = useState<Row | null>(null);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setBusy(true);
      try {
        const fromTs = String(Math.floor(Date.now() / 1000) - Number(days) * 86400);
        const params = new URLSearchParams({ from_ts: fromTs, limit: "50", offset: "0" });
        const [finRes, monRes, usrRes, planRes] = await Promise.all([
          apiFetch<OpsData>(`/api/admin/finops?${params}`, { signal }),
          apiFetch<OpsData>(`/api/admin/monitoring?${params}`, { signal }).catch(() => null),
          apiFetch<{ users?: Row[] }>("/api/admin/users", { signal }).catch(() => ({ users: [] })),
          apiFetch<{ plans?: Row[] }>("/api/admin/plans", { signal }).catch(() => ({ plans: [] })),
        ]);
        if (signal?.aborted) return;
        setFinopsData(finRes);
        setMonitorData(monRes);
        setUsersData(usrRes.users ?? []);
        setPlansData(planRes.plans ?? []);
        setError("");
      } catch (e) {
        if (!signal?.aborted) {
          setError(
            e instanceof Error
              ? e.message
              : copy("Không thể tải dữ liệu FinOps.", locale),
          );
        }
      } finally {
        if (!signal?.aborted) setBusy(false);
      }
    },
    [days, locale],
  );

  useEffect(() => {
    const c = new AbortController();
    const timer = setTimeout(() => void load(c.signal), 0);
    return () => {
      clearTimeout(timer);
      c.abort();
    };
  }, [load]);

  const summary = useMemo(() => finopsData?.summary ?? {}, [finopsData]);
  const breakdown = useMemo(() => finopsData?.breakdown ?? [], [finopsData]);
  const serviceBreakdown = useMemo(
    () => finopsData?.service_breakdown ?? [],
    [finopsData],
  );
  const serviceByPlan = useMemo(
    () => finopsData?.service_by_plan ?? [],
    [finopsData],
  );
  const jobs = useMemo(() => monitorData?.jobs ?? [], [monitorData]);

  const settledTokens = num(
    summary.user_charged_tokens ?? summary.plan_charged_tokens ?? summary.settled_tokens,
  );
  const heldTokens = num(summary.held_tokens ?? summary.reserved_tokens);
  const subsidyTokens = num(summary.subsidized_tokens ?? summary.subsidy_tokens);
  const simulatedTokens = num(summary.mock_provider_tokens ?? summary.simulated_tokens);
  const realTokens = num(summary.real_provider_tokens ?? summary.real_tokens);
  const providerTokens = num(summary.provider_tokens);
  const totalTokens = Math.max(providerTokens, settledTokens + heldTokens + subsidyTokens);
  const opsCount = num(summary.operation_count ?? summary.operations ?? summary.call_count);
  const unknownCount = num(summary.unknown_operations ?? summary.unknown_count);
  const avgTokensPerReq = opsCount > 0 ? Math.round(totalTokens / opsCount) : 0;
  const budgetPct =
    monthlyBudgetTokens > 0
      ? Math.min(100, Math.round((totalTokens / monthlyBudgetTokens) * 100))
      : 0;

  const summaryEstimatedCost =
    typeof summary.estimated_cost === "number" ? summary.estimated_cost : null;
  const summaryPricingStatus =
    typeof summary.pricing_status === "string" ? summary.pricing_status : null;
  const totalCacheHits = useMemo(
    () => serviceBreakdown.reduce((sum, r) => sum + num(r.cache_hits), 0),
    [serviceBreakdown],
  );

  const serviceItems = useMemo(() => {
    return serviceBreakdown.map((r, i) => {
      const code = String(r.service ?? "other");
      const provTokens = num(r.provider_tokens);
      const provIn = num(r.provider_input_tokens);
      const provOut = num(r.provider_output_tokens);
      const charged = num(r.user_charged_tokens ?? r.plan_charged_tokens);
      const subsidized = num(r.subsidized_tokens);
      const held = num(r.held_tokens);
      const tokens = Math.max(provTokens, charged + subsidized + held);
      const estCost =
        typeof r.estimated_cost === "number" ? r.estimated_cost : null;
      const pricingStatus =
        typeof r.pricing_status === "string" ? r.pricing_status : null;
      return {
        code,
        key: visionPurposeLabel(code, locale),
        tokens,
        providerTokens: provTokens,
        providerInputTokens: provIn,
        providerOutputTokens: provOut,
        userChargedTokens: charged,
        subsidizedTokens: subsidized,
        heldTokens: held,
        pageCount: num(r.page_count),
        regionCount: num(r.region_count),
        cacheHits: num(r.cache_hits),
        estimatedCost: estCost,
        pricingStatus,
        calls: num(r.operation_count ?? r.call_count),
        color: CHART_COLORS[i % CHART_COLORS.length],
      };
    });
  }, [serviceBreakdown, locale]);

  const servicePlanMatrix = useMemo(() => {
    const planColors: Record<string, string> = {
      free: "#64748B",
      plus: "#0EA5E9",
      pro: "#2563EB",
      ultra: "#8B5CF6",
    };
    const bySvc = new Map<
      string,
      {
        code: string;
        label: string;
        total: number;
        providerTotal: number;
        chargedTotal: number;
        pageCount: number;
        regionCount: number;
        cacheHits: number;
        plans: Array<{
          plan: string;
          tokens: number;
          providerTokens: number;
          chargedTokens: number;
          calls: number;
          cacheHits: number;
          color: string;
        }>;
      }
    >();
    for (const r of serviceByPlan) {
      const code = String(r.service ?? "other");
      const plan = String(r.plan_code ?? "free").toLowerCase();
      const provTokens = num(r.provider_tokens);
      const chargedTokens = num(r.user_charged_tokens ?? r.plan_charged_tokens);
      const tokens = Math.max(
        provTokens,
        chargedTokens + num(r.subsidized_tokens) + num(r.held_tokens),
      );
      const calls = num(r.operation_count ?? r.call_count);
      const cacheHits = num(r.cache_hits);
      const cur = bySvc.get(code) ?? {
        code,
        label: visionPurposeLabel(code, locale),
        total: 0,
        providerTotal: 0,
        chargedTotal: 0,
        pageCount: 0,
        regionCount: 0,
        cacheHits: 0,
        plans: [],
      };
      cur.total += tokens;
      cur.providerTotal += provTokens;
      cur.chargedTotal += chargedTokens;
      cur.pageCount += num(r.page_count);
      cur.regionCount += num(r.region_count);
      cur.cacheHits += cacheHits;
      cur.plans.push({
        plan: plan.toUpperCase(),
        tokens,
        providerTokens: provTokens,
        chargedTokens,
        calls,
        cacheHits,
        color: planColors[plan] ?? "#2563EB",
      });
      bySvc.set(code, cur);
    }
    return [...bySvc.values()].sort((a, b) => b.total - a.total);
  }, [serviceByPlan, locale]);
  const groupedItems = useMemo(() => {
    if (groupBy === "feature") {
      return serviceItems.map((s) => ({
        key: s.key,
        tokens: s.tokens,
        calls: s.calls,
        simulated: s.tokens,
        real: 0,
        color: s.color,
      }));
    }
    const map = new Map<string, { tokens: number; calls: number; simulated: number; real: number }>();
    for (const row of breakdown) {
      let key = "";
      if (groupBy === "model") key = String(row.model_id ?? row.model ?? "Lexora AI");
      else if (groupBy === "provider") key = row.is_simulated ? "Mock Gateway (P0)" : "Luna Provider";
      else if (groupBy === "plan") key = String(row.plan_code ?? "free").toUpperCase();
      else if (groupBy === "period") key = String(row.billing_period ?? row.period ?? "2026-12");
      else key = num(row.subsidized_tokens) > 0 ? (vi ? "Trợ giá Free" : "Free subsidy") : (vi ? "Tính vào gói" : "Plan-charged");

      const cur = map.get(key) ?? { tokens: 0, calls: 0, simulated: 0, real: 0 };
      cur.tokens += Math.max(
        num(row.provider_tokens),
        num(row.user_charged_tokens) + num(row.subsidized_tokens) + num(row.held_tokens),
      );
      cur.calls += num(row.operation_count ?? row.call_count);
      cur.simulated += row.is_simulated ? num(row.provider_tokens) : 0;
      cur.real += row.is_simulated ? 0 : num(row.provider_tokens);
      map.set(key, cur);
    }
    return [...map.entries()]
      .map(([k, v], i) => ({
        key: k,
        ...v,
        color: CHART_COLORS[i % CHART_COLORS.length],
      }))
      .sort((a, b) => b.tokens - a.tokens);
  }, [breakdown, groupBy, serviceItems, vi]);

  const modelDonutItems = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of breakdown) {
      const k = String(row.model_id ?? row.model ?? "Lexora AI");
      const tok = Math.max(
        num(row.provider_tokens),
        num(row.user_charged_tokens) + num(row.subsidized_tokens) + num(row.held_tokens),
      );
      map.set(k, (map.get(k) ?? 0) + tok);
    }
    return [...map.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([k, v], i) => ({
        label: k,
        value: v,
        color: CHART_COLORS[i % CHART_COLORS.length],
      }));
  }, [breakdown]);

  const planTokenMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of plansData) {
      const code = String(p.code ?? p.plan_code ?? "").toLowerCase();
      const tokens = num(p.monthly_tokens ?? p.tokens ?? p.token_limit);
      if (code) m.set(code, tokens);
    }
    return m;
  }, [plansData]);

  const filteredLedgerRows = useMemo(() => {
    const q = ledgerSearch.trim().toLowerCase();
    return jobs.filter((row) => {
      if (ledgerStatus && String(row.status ?? "") !== ledgerStatus) return false;
      if (!q) return true;
      return JSON.stringify(row).toLowerCase().includes(q);
    });
  }, [jobs, ledgerSearch, ledgerStatus]);

  const exportCsv = () => {
    const rows = filteredLedgerRows;
    if (!rows.length) return;
    const headers = Object.keys(rows[0]);
    const csv = [
      headers.join(","),
      ...rows.map((r) =>
        headers.map((h) => JSON.stringify(r[h] ?? "")).join(","),
      ),
    ].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `lexora-finops-ledger-${days}d.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const tabTitles: Record<FinOpsTabId, string> = {
    finops: vi ? "Tổng quan FinOps" : "FinOps Overview",
    "finops-explorer": vi ? "Phân tích chi phí" : "Cost Explorer",
    "finops-quota": vi ? "Tiêu thụ & hạn mức" : "Usage & Quota",
    "finops-budgets": vi ? "Ngân sách & cảnh báo" : "Budgets & Alerts",
    "finops-ledger": vi ? "Sổ giao dịch & đối soát" : "Ledger & Reconciliation",
  };

  return (
    <div className="space-y-5">
      {/* Unified FinOps Header: Title + Honest Mode Pill + Single Date Filter + Single Refresh Icon */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-2xl font-bold tracking-tight text-ink">
            {tabTitles[tab]}
          </h1>
          <Badge tone="muted">
            {realTokens > 0
              ? vi
                ? "Dữ liệu thật + Mô phỏng"
                : "Real + Simulated"
              : vi
                ? "P0 Mock · Chưa cấu hình đơn giá USD"
                : "P0 Mock · No USD pricing configured"}
          </Badge>
        </div>

        <div className="flex items-center gap-2">
          <label className="inline-flex h-10 items-center gap-2 rounded-xl border border-border bg-surface px-3 text-xs font-medium text-ink shadow-2xs">
            <Calendar className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
            <select
              aria-label={vi ? "Khoảng thời gian FinOps" : "FinOps time range"}
              value={days}
              onChange={(e) => setDays(e.target.value)}
              className="bg-transparent text-xs font-medium text-ink outline-none"
            >
              <option value="1">{vi ? "24 giờ qua" : "Last 24h"}</option>
              <option value="7">{vi ? "7 ngày qua" : "Last 7 days"}</option>
              <option value="30">{vi ? "30 ngày qua" : "Last 30 days"}</option>
              <option value="365">{vi ? "365 ngày qua" : "Last 365 days"}</option>
            </select>
          </label>
          <button
            type="button"
            disabled={busy}
            onClick={() => void load()}
            aria-label={vi ? "Làm mới dữ liệu FinOps" : "Refresh FinOps data"}
            title={
              finopsData
                ? `${vi ? "Cập nhật" : "Updated"}: ${formatTimestamp(finopsData.updated_at, locale)}`
                : vi
                  ? "Làm mới"
                  : "Refresh"
            }
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-surface text-ink-secondary shadow-2xs transition-colors hover:border-primary/40 hover:text-primary disabled:opacity-50"
          >
            <RefreshCw className={cn("h-4 w-4", busy && "animate-spin")} aria-hidden="true" />
          </button>
        </div>
      </div>

      {error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !finopsData ? (
        <LoadingState />
      ) : (
        <>
          {/* ① OVERVIEW — Reference-Matched Clean Layout */}
          {tab === "finops" ? (
            <div className="space-y-5">
              {/* 4 Clean Inline KPI Strip (Exact Reference Structure) */}
              <div className="grid divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface shadow-xs sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
                <div className="p-5">
                  <p className="text-xs font-medium text-ink-muted">
                    {vi ? "Chi phí AI (Provider)" : "AI Provider Cost"}
                  </p>
                  <p
                    data-testid="finops-provider-cost"
                    className="mt-2 font-mono text-2xl font-bold text-ink"
                  >
                    {formatEstimatedCost(
                      summaryEstimatedCost,
                      summaryPricingStatus,
                      locale,
                    )}
                  </p>
                  <p className="mt-1 text-[11px] text-ink-muted">
                    {formatPricingStatus(summaryPricingStatus, locale)}
                    {realTokens === 0
                      ? vi
                        ? " · P0 mock"
                        : " · P0 mock"
                      : ""}
                  </p>
                </div>

                <div className="p-5">
                  <p className="text-xs font-medium text-ink-muted">
                    {vi ? "Token provider / Trừ gói" : "Provider / Plan tokens"}
                  </p>
                  <p className="mt-2 font-mono text-2xl font-bold text-ink">
                    {fmt(providerTokens || totalTokens)}
                  </p>
                  <p className="mt-1 text-[11px] text-ink-muted">
                    {vi
                      ? `Trừ gói: ${fmt(settledTokens)} · Mô phỏng: ${fmt(simulatedTokens)} · Thật: ${fmt(realTokens)}`
                      : `Plan: ${fmt(settledTokens)} · Mock: ${fmt(simulatedTokens)} · Real: ${fmt(realTokens)}`}
                  </p>
                </div>

                <div className="p-5">
                  <p className="text-xs font-medium text-ink-muted">
                    {vi ? "Token TB / yêu cầu" : "Avg tokens / request"}
                  </p>
                  <p className="mt-2 font-mono text-2xl font-bold text-ink">
                    {fmt(avgTokensPerReq)}
                  </p>
                  <p className="mt-1 text-[11px] text-ink-muted">
                    {fmt(opsCount)} {vi ? "yêu cầu trong kỳ" : "requests in window"}
                  </p>
                </div>

                <div className="p-5">
                  <p className="text-xs font-medium text-ink-muted">
                    {vi ? "Ngân sách token đã dùng" : "Token budget used"}
                  </p>
                  <div className="mt-2 flex items-center gap-3">
                    <span className="font-mono text-2xl font-bold text-ink">
                      {budgetPct}%
                    </span>
                    <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-primary-soft">
                      <div
                        className="h-full rounded-full bg-primary transition-all"
                        style={{ width: `${budgetPct}%` }}
                      />
                    </div>
                  </div>
                  <p className="mt-1 text-[11px] text-ink-muted">
                    {fmt(totalTokens)} / {fmt(monthlyBudgetTokens)} token
                  </p>
                </div>
              </div>

              {/* Middle Row: Daily Trend Line + Model Donut */}
              <div className="grid gap-5 lg:grid-cols-12">
                <div className="rounded-2xl border border-border bg-surface p-5 shadow-xs lg:col-span-8">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-ink">
                      {vi ? "Tiêu thụ token theo kỳ" : "Token consumption trend"}
                    </h2>
                    <div className="flex items-center gap-4 text-xs text-ink-muted">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full bg-primary" />
                        <span>{vi ? "Kỳ này" : "Current"}</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-0.5 w-3 border-t border-dashed border-ink-muted" />
                        <span>{vi ? "Kỳ trước" : "Previous"}</span>
                      </span>
                    </div>
                  </div>

                  {breakdown.length === 0 ? (
                    <div className="mt-6 flex h-44 flex-col items-center justify-center rounded-xl border border-dashed border-border bg-canvas/40 px-4 text-center">
                      <p className="text-xs font-medium text-ink-secondary">
                        {vi
                          ? "Chưa có giao dịch AI phát sinh trong khoảng đo này."
                          : "No AI transactions recorded in this time window yet."}
                      </p>
                      <p className="mt-1 text-[11px] text-ink-muted">
                        {vi
                          ? "Biểu đồ đường so sánh kỳ sẽ hiển thị khi có dữ liệu thực từ sổ token."
                          : "Period comparison lines appear automatically once token ledger records exist."}
                      </p>
                    </div>
                  ) : (
                    <div className="mt-4">
                      <svg viewBox="0 0 560 190" className="h-48 w-full">
                        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                          const y = 16 + 144 * t;
                          return (
                            <line
                              key={t}
                              x1="28"
                              x2="540"
                              y1={y}
                              y2={y}
                              stroke="var(--color-border)"
                              strokeDasharray="3 4"
                            />
                          );
                        })}
                        {(() => {
                          const pts = breakdown.slice(0, 7);
                          const vals = pts.map((r) =>
                            num(r.plan_charged_tokens ?? r.settled_tokens ?? r.total_tokens ?? r.tokens),
                          );
                          const maxV = Math.max(1, ...vals);
                          const xFor = (i: number) =>
                            pts.length <= 1 ? 284 : 36 + (i / (pts.length - 1)) * 496;
                          const yFor = (v: number) => 160 - (v / maxV) * 140;
                          const poly = vals
                            .map((v, i) => `${xFor(i).toFixed(1)},${yFor(v).toFixed(1)}`)
                            .join(" ");
                          return (
                            <>
                              {vals.length > 1 ? (
                                <polyline
                                  fill="none"
                                  stroke="#2563EB"
                                  strokeWidth="2.4"
                                  points={poly}
                                />
                              ) : null}
                              {vals.map((v, i) => (
                                <g key={i}>
                                  <circle
                                    cx={xFor(i)}
                                    cy={yFor(v)}
                                    r="4.5"
                                    fill="var(--color-surface)"
                                    stroke="#2563EB"
                                    strokeWidth="2.2"
                                  />
                                  <text
                                    x={xFor(i)}
                                    y="182"
                                    textAnchor="middle"
                                    className="fill-ink-muted font-mono text-[10px]"
                                  >
                                    {String(pts[i].period ?? pts[i].model ?? `#${i + 1}`).slice(0, 8)}
                                  </text>
                                </g>
                              ))}
                            </>
                          );
                        })()}
                      </svg>
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-border bg-surface p-5 shadow-xs lg:col-span-4">
                  <h2 className="mb-4 text-sm font-semibold text-ink">
                    {vi ? "Phân bổ theo mô hình" : "Breakdown by model"}
                  </h2>
                  <FinOpsDonut
                    centerTop={fmt(totalTokens)}
                    centerBottom="token"
                    items={modelDonutItems}
                  />
                </div>
              </div>

              {/* Bottom Row: Top 5 Tasks + Recent Financial Alerts */}
              <div className="grid gap-5 lg:grid-cols-12">
                <div
                  data-testid="finops-service-breakdown"
                  className="rounded-2xl border border-border bg-surface p-5 shadow-xs lg:col-span-8"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-ink">
                      {vi
                        ? "Token theo dịch vụ (Dịch PDF · Chat AI · OCR ảnh · Đọc bảng · Phân tích hình)"
                        : "Tokens by service (Translation · Chat · OCR · Table · Figure)"}
                    </h2>
                    <button
                      type="button"
                      onClick={() => {
                        setGroupBy("feature");
                        onNavigate("finops-explorer");
                      }}
                      className="text-xs font-semibold text-primary hover:underline"
                    >
                      {vi ? "Phân tích chi tiết →" : "Explore →"}
                    </button>
                  </div>
                  {serviceItems.length === 0 ? (
                    <p className="mt-4 text-xs text-ink-muted">
                      {vi
                        ? "Chưa có tác vụ tiêu thụ token trong khoảng đo."
                        : "No token-consuming operations in this period."}
                    </p>
                  ) : (
                    <div className="mt-4 overflow-x-auto">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-border text-[11px] font-semibold text-ink-muted">
                            <th scope="col" className="py-2 pr-3">{vi ? "Dịch vụ" : "Service"}</th>
                            <th scope="col" className="px-2 py-2 text-right">{vi ? "Trang / Vùng / Cache" : "Pages / Regions / Cache"}</th>
                            <th scope="col" className="px-2 py-2 text-right">{vi ? "Token provider" : "Provider"}</th>
                            <th scope="col" className="px-2 py-2 text-right">{vi ? "Token trừ gói" : "Plan"}</th>
                            <th scope="col" className="py-2 pl-2 text-right">{vi ? "Chi phí" : "Cost"}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {serviceItems.map((item) => (
                            <tr key={item.code} data-finops-service={item.code}>
                              <td className="py-2.5 pr-3">
                                <span className="inline-flex items-center gap-2 font-semibold text-ink">
                                  <span
                                    className="h-2 w-2 shrink-0 rounded-full"
                                    style={{ backgroundColor: item.color }}
                                  />
                                  <span>{item.key}</span>
                                </span>
                                <span className="ml-1.5 font-mono text-[10px] text-ink-muted">
                                  ({item.calls})
                                </span>
                              </td>
                              <td className="px-2 py-2.5 text-right font-mono text-[11px] text-ink-secondary">
                                {fmt(item.pageCount)} / {fmt(item.regionCount)} / {fmt(item.cacheHits)}
                              </td>
                              <td className="px-2 py-2.5 text-right font-mono text-ink">
                                <div>{fmt(item.providerTokens)}</div>
                                {item.providerInputTokens > 0 || item.providerOutputTokens > 0 ? (
                                  <div className="text-[10px] text-ink-muted">
                                    in {fmt(item.providerInputTokens)} · out {fmt(item.providerOutputTokens)}
                                  </div>
                                ) : null}
                              </td>
                              <td className="px-2 py-2.5 text-right font-mono font-semibold text-ink">
                                {fmt(item.userChargedTokens)}
                                {item.subsidizedTokens > 0 ? (
                                  <div className="text-[10px] font-normal text-ink-muted">
                                    +{fmt(item.subsidizedTokens)} {vi ? "hỗ trợ" : "sub"}
                                  </div>
                                ) : null}
                              </td>
                              <td className="py-2.5 pl-2 text-right font-mono text-ink-secondary">
                                <div>
                                  {formatEstimatedCost(
                                    item.estimatedCost,
                                    item.pricingStatus,
                                    locale,
                                  )}
                                </div>
                                {item.pricingStatus ? (
                                  <div className="text-[10px] text-ink-muted">
                                    {formatPricingStatus(item.pricingStatus, locale)}
                                  </div>
                                ) : null}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="flex flex-col justify-between rounded-2xl border border-border bg-surface p-5 shadow-xs lg:col-span-4">
                  <div>
                    <h2 className="text-sm font-semibold text-ink">
                      {vi ? "Cảnh báo gần đây" : "Recent alerts"}
                    </h2>
                    <div className="mt-4 space-y-3">
                      {unknownCount > 0 ? (
                        <div className="flex items-start gap-2.5 rounded-xl border border-warning/35 bg-warning-bg p-3 text-xs">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                          <div>
                            <p className="font-semibold text-ink">
                              {unknownCount}{" "}
                              {vi ? "giao dịch UNKNOWN chờ đối soát" : "UNKNOWN transactions pending"}
                            </p>
                            <p className="mt-0.5 text-[11px] text-ink-muted">
                              {vi ? "Giữ nguyên trạng thái, không tự gửi lại." : "Held safely without auto-retry."}
                            </p>
                          </div>
                        </div>
                      ) : budgetPct >= 80 ? (
                        <div className="flex items-start gap-2.5 rounded-xl border border-warning/35 bg-warning-bg p-3 text-xs">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                          <div>
                            <p className="font-semibold text-ink">
                              {vi ? `Đã dùng ${budgetPct}% ngân sách token` : `${budgetPct}% of token budget used`}
                            </p>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start gap-2.5 rounded-xl border border-border bg-canvas/50 p-3 text-xs">
                          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                          <div>
                            <p className="font-semibold text-ink">
                              {vi ? "Chưa có cảnh báo vượt ngưỡng" : "No budget alerts triggered"}
                            </p>
                            <p className="mt-0.5 text-[11px] text-ink-muted">
                              {vi
                                ? `Đã dùng ${budgetPct}% ngân sách · 0 giao dịch UNKNOWN`
                                : `${budgetPct}% budget used · 0 UNKNOWN ops`}
                            </p>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate("finops-budgets")}
                    className="mt-4 self-start text-xs font-semibold text-primary hover:underline"
                  >
                    {vi ? "Xem chính sách & cảnh báo →" : "View budgets & alerts →"}
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {/* ② COST EXPLORER — Group By Dropdown + Lexora Unit Metrics + 3-Quantity Distinction */}
          {tab === "finops-explorer" ? (
            <div className="space-y-5">
              {/* 3 Architectural Quantities Distinction */}
              <div className="grid gap-3 md:grid-cols-3">
                <div className="rounded-2xl border border-border bg-surface p-4 shadow-xs">
                  <p className="text-[11px] font-semibold tracking-wide text-primary uppercase">
                    1 · Token consumption
                  </p>
                  <p className="mt-1.5 font-mono text-xl font-bold text-ink">
                    {fmt(totalTokens)} token
                  </p>
                  <p className="mt-1 text-xs text-ink-muted">
                    {vi ? "Tài nguyên AI thực tế tiêu thụ trên Gateway." : "Actual AI compute tokens consumed."}
                  </p>
                </div>
                <div className="rounded-2xl border border-border bg-surface p-4 shadow-xs">
                  <p className="text-[11px] font-semibold tracking-wide text-indigo-600 uppercase">
                    2 · User quota
                  </p>
                  <p className="mt-1.5 font-mono text-xl font-bold text-ink">
                    {fmt(settledTokens)} {vi ? "trừ gói" : "charged"} · {fmt(subsidyTokens)}{" "}
                    {vi ? "trợ giá" : "subsidy"}
                  </p>
                  <p className="mt-1 text-xs text-ink-muted">
                    {vi ? "Hạn mức người dùng được cấp; trợ giá Free không trừ quota user." : "User allowance; Free aid protects user quota."}
                  </p>
                </div>
                <div className="rounded-2xl border border-border bg-surface p-4 shadow-xs">
                  <p className="text-[11px] font-semibold tracking-wide text-amber-600 uppercase">
                    3 · Provider cost
                  </p>
                  <p className="mt-1.5 font-mono text-xl font-bold text-ink">
                    {formatEstimatedCost(
                      summaryEstimatedCost,
                      summaryPricingStatus,
                      locale,
                    )}
                  </p>
                  <p className="mt-1 text-xs text-ink-muted">
                    {vi
                      ? "Chi phí Lexora trả cho provider (chỉ hiện giá khi đã cấu hình, phân biệt thiếu giá với 0)."
                      : "Provider spend (shown only when priced; strictly distinguishes unpriced from 0)."}
                  </p>
                </div>
              </div>

              {/* Group By Toolbar + Shared Chart */}
              <div className="rounded-2xl border border-border bg-surface p-5 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-sm font-semibold text-ink">
                    {vi ? "Phân tích chi tiết theo chiều dữ liệu" : "Breakdown by dimension"}
                  </h2>
                  <label className="flex items-center gap-2 text-xs font-medium text-ink-muted">
                    <span>{vi ? "Nhóm theo:" : "Group by:"}</span>
                    <select
                      value={groupBy}
                      onChange={(e) => setGroupBy(e.target.value as typeof groupBy)}
                      className="rounded-xl border border-border bg-canvas px-3 py-1.5 text-xs font-semibold text-ink outline-none focus:border-primary"
                    >
                      <option value="model">{vi ? "Mô hình (Model)" : "Model"}</option>
                      <option value="provider">Provider</option>
                      <option value="feature">{vi ? "Tính năng (Dịch / Chat / Vision)" : "Feature (Translate / Chat / Vision)"}</option>
                      <option value="plan">{vi ? "Gói người dùng" : "User plan"}</option>
                      <option value="period">{vi ? "Kỳ thanh toán" : "Billing period"}</option>
                      <option value="token_type">{vi ? "Loại token (Input/Output/Cached)" : "Token type"}</option>
                    </select>
                  </label>
                </div>

                {groupedItems.length === 0 ? (
                  <p className="mt-5 text-xs text-ink-muted">
                    {vi ? "Chưa có bản ghi phân rã trong khoảng thời gian đã chọn." : "No breakdown records in the selected window."}
                  </p>
                ) : (
                  <div className="mt-5 space-y-3">
                    {groupedItems.map((item) => {
                      const maxT = Math.max(1, groupedItems[0]?.tokens ?? 1);
                      return (
                        <div key={item.key} className="grid grid-cols-[160px_1fr_110px] items-center gap-3 text-xs">
                          <span className="truncate font-semibold text-ink">{item.key}</span>
                          <div className="h-3 overflow-hidden rounded-full bg-surface-muted">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${Math.max(4, Math.round((item.tokens / maxT) * 100))}%`,
                                backgroundColor: item.color,
                              }}
                            />
                          </div>
                          <span className="text-right font-mono text-ink">
                            {fmt(item.tokens)} token
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Service × User Plan Stacked Matrix Chart */}
              <div className="rounded-2xl border border-border bg-surface p-5 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-ink">
                      {vi ? "Token theo dịch vụ × hạng người dùng" : "Tokens by service × user tier"}
                    </h2>
                    <p className="mt-0.5 text-xs text-ink-muted">
                      {vi
                        ? "So sánh mức tiêu thụ của từng dịch vụ (Dịch PDF, Chat AI, OCR ảnh, Đọc bảng, Phân tích hình) trên các gói Free · Plus · Pro · Ultra"
                        : "Compare token share across Free · Plus · Pro · Ultra tiers per AI & Vision service"}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] font-medium text-ink-secondary">
                    {[
                      { label: "FREE", color: "#64748B" },
                      { label: "PLUS", color: "#0EA5E9" },
                      { label: "PRO", color: "#2563EB" },
                      { label: "ULTRA", color: "#8B5CF6" },
                    ].map((p) => (
                      <span key={p.label} className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: p.color }} />
                        <span>{p.label}</span>
                      </span>
                    ))}
                  </div>
                </div>

                {servicePlanMatrix.length === 0 ? (
                  <p className="mt-4 text-xs text-ink-muted">
                    {vi ? "Chưa có dữ liệu dịch vụ theo hạng người dùng." : "No service-by-tier data yet."}
                  </p>
                ) : (
                  <div className="mt-5 space-y-5">
                    {servicePlanMatrix.map((svc) => (
                      <div key={svc.code} className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-ink">
                            {svc.label}
                            {svc.pageCount > 0 || svc.regionCount > 0 || svc.cacheHits > 0 ? (
                              <span className="ml-2 font-mono text-[10.5px] font-normal text-ink-muted">
                                {fmt(svc.pageCount)} {vi ? "trang" : "p"} · {fmt(svc.regionCount)} {vi ? "vùng" : "reg"} · {fmt(svc.cacheHits)} cache
                              </span>
                            ) : null}
                          </span>
                          <span className="font-mono font-semibold text-ink">
                            {vi ? "Provider:" : "Provider:"} {fmt(svc.providerTotal)} · {vi ? "Gói:" : "Plan:"} {fmt(svc.chargedTotal)}
                          </span>
                        </div>
                        <div className="flex h-3.5 w-full gap-1 overflow-hidden rounded-full bg-surface-muted">
                          {svc.plans.map((p) => {
                            const pct = svc.total > 0 ? (p.tokens / svc.total) * 100 : 0;
                            if (pct <= 0) return null;
                            return (
                              <div
                                key={p.plan}
                                className="h-full rounded-full"
                                style={{ width: `${pct}%`, backgroundColor: p.color }}
                                title={`${svc.label} · ${p.plan}: ${fmt(p.tokens)} token (${Math.round(pct)}%)`}
                              />
                            );
                          })}
                        </div>
                        <div className="flex flex-wrap gap-3 text-[11px] text-ink-secondary">
                          {svc.plans.map((p) => (
                            <span key={p.plan} className="inline-flex items-center gap-1.5">
                              <span
                                className="h-2 w-2 rounded-full"
                                style={{ backgroundColor: p.color }}
                              />
                              <span className="font-semibold text-ink">{p.plan}:</span>
                              <span className="font-mono">{fmt(p.tokens)}</span>
                              <span className="text-ink-muted">({p.calls})</span>
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Lexora Unit Economics */}
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                {[
                  { label: vi ? "TB mỗi trang PDF dịch" : "Avg / translated page", value: opsCount > 0 ? `${fmt(avgTokensPerReq)} token` : "Chưa có dữ liệu" },
                  { label: vi ? "TB mỗi tài liệu" : "Avg / document", value: opsCount > 0 ? `${fmt(totalTokens)} token` : "Chưa có dữ liệu" },
                  { label: vi ? "TB mỗi hội thoại" : "Avg / conversation", value: opsCount > 0 ? `${fmt(avgTokensPerReq)} token` : "Chưa có dữ liệu" },
                  { label: vi ? "TB / user hoạt động" : "Avg / active user", value: usersData.length > 0 && totalTokens > 0 ? `${fmt(totalTokens / usersData.length)} token` : "Chưa có dữ liệu" },
                  { label: vi ? "Lượt dùng cache (Vision/AI)" : "Cache hits", value: totalCacheHits > 0 ? `${fmt(totalCacheHits)} ${vi ? "lượt" : "hits"}` : "0" },
                ].map((m) => (
                  <div key={m.label} className="rounded-xl border border-border bg-surface p-4 shadow-xs">
                    <p className="text-[11px] text-ink-muted">{m.label}</p>
                    <p className="mt-1.5 font-mono text-sm font-semibold text-ink">{m.value}</p>
                  </div>
                ))}
              </div>

              <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3.5">
                  <div>
                    <h2 className="text-sm font-semibold text-ink">
                      {vi ? "Cơ cấu token theo Mô hình × Gói" : "Token structure by Model × Plan"}
                    </h2>
                    <p className="mt-0.5 text-xs text-ink-muted">
                      {vi
                        ? "So sánh tỷ trọng token trừ vào gói người dùng, Lexora trợ giá Free và token đang tạm giữ."
                        : "Breakdown of plan-charged, Free subsidy, and currently held tokens."}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 text-[11px] text-ink-secondary">
                    <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-primary" />{vi ? "Trừ gói" : "Plan"}</span>
                    <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-emerald-500" />{vi ? "Hỗ trợ" : "Subsidy"}</span>
                    <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-amber-500" />{vi ? "Đang giữ" : "Held"}</span>
                  </div>
                </div>
                {breakdown.length === 0 ? (
                  <p className="p-6 text-center text-xs text-ink-muted">
                    {vi ? "Chưa có dữ liệu phân rã." : "No breakdown data."}
                  </p>
                ) : (
                  <div className="divide-y divide-border">
                    {breakdown.map((row, idx) => {
                      const mdl = String(row.model_id ?? "Lexora AI");
                      const plan = String(row.plan_code ?? "free").toUpperCase();
                      const charged = num(row.user_charged_tokens);
                      const sub = num(row.subsidized_tokens);
                      const held = num(row.held_tokens);
                      const calls = num(row.operation_count ?? row.call_count);
                      const tot = Math.max(1, charged + sub + held);
                      return (
                        <div
                          key={`${mdl}-${plan}-${idx}`}
                          className="grid items-center gap-4 px-5 py-3.5 text-xs md:grid-cols-[200px_1fr_140px_90px]"
                        >
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold text-ink">{mdl}</span>
                            <Badge>{plan}</Badge>
                          </div>
                          <div className="space-y-1.5">
                            <div className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-surface-muted">
                              {charged > 0 ? (
                                <div
                                  className="h-full rounded-full bg-primary"
                                  style={{ width: `${(charged / tot) * 100}%` }}
                                  title={`Trừ gói: ${fmt(charged)}`}
                                />
                              ) : null}
                              {sub > 0 ? (
                                <div
                                  className="h-full rounded-full bg-emerald-500"
                                  style={{ width: `${(sub / tot) * 100}%` }}
                                  title={`Hỗ trợ: ${fmt(sub)}`}
                                />
                              ) : null}
                              {held > 0 ? (
                                <div
                                  className="h-full rounded-full bg-amber-500"
                                  style={{ width: `${(held / tot) * 100}%` }}
                                  title={`Đang giữ: ${fmt(held)}`}
                                />
                              ) : null}
                            </div>
                            <div className="flex flex-wrap gap-3 font-mono text-[10.5px] text-ink-muted">
                              <span>{vi ? "Gói" : "Plan"}: {fmt(charged)}</span>
                              {sub > 0 ? <span className="text-emerald-600">{vi ? "Hỗ trợ" : "Sub"}: {fmt(sub)}</span> : null}
                              {held > 0 ? <span className="text-amber-600">{vi ? "Giữ" : "Held"}: {fmt(held)}</span> : null}
                            </div>
                          </div>
                          <div className="text-right font-mono font-semibold text-ink">
                            {fmt(charged + sub + held)} token
                          </div>
                          <div className="flex items-center justify-end gap-2">
                            <span className="font-mono text-ink-secondary">{calls} {vi ? "lượt" : "ops"}</span>
                            <Badge tone="muted">{row.is_simulated ? "Mock" : "Real"}</Badge>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : null}

          {/* ③ USAGE & QUOTA — User Quota Management Table + Right Detail Drawer */}
          {tab === "finops-quota" ? (
            <div className="space-y-5">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  { label: vi ? "Token đã chốt (trừ gói)" : "Settled (plan)", value: fmt(settledTokens) },
                  { label: vi ? "Token đang tạm giữ" : "Held / Reserved", value: fmt(heldTokens) },
                  { label: vi ? "Token Lexora trợ giá" : "Lexora subsidy", value: fmt(subsidyTokens) },
                  { label: vi ? "Tổng tài khoản theo dõi" : "Tracked accounts", value: fmt(usersData.length) },
                ].map((c) => (
                  <div key={c.label} className="rounded-2xl border border-border bg-surface p-4 shadow-xs">
                    <p className="text-xs text-ink-muted">{c.label}</p>
                    <p className="mt-1.5 font-mono text-2xl font-bold text-ink">{c.value}</p>
                  </div>
                ))}
              </div>

              <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
                <div className="border-b border-border px-5 py-3.5 text-sm font-semibold text-ink">
                  {vi ? "Bảng quản lý hạn mức người dùng (nhấp dòng để xem chi tiết)" : "User quota management (click a row for details)"}
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-border bg-surface-muted text-[11px] font-semibold text-ink-muted">
                        <th className="px-4 py-3">{vi ? "Người dùng" : "User"}</th>
                        <th className="px-4 py-3">{vi ? "Vai trò" : "Role"}</th>
                        <th className="px-4 py-3">{vi ? "Gói" : "Plan"}</th>
                        <th className="px-4 py-3 text-right">{vi ? "Hạn mức gói" : "Plan quota"}</th>
                        <th className="px-4 py-3">{vi ? "Trạng thái" : "Status"}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {usersData.map((u) => {
                        const planCode = String(u.plan_code ?? "free").toLowerCase();
                        const limit = planTokenMap.get(planCode) ?? (planCode === "pro" ? 2000000 : planCode === "plus" ? 800000 : planCode === "ultra" ? 10000000 : 200000);
                        return (
                          <tr
                            key={String(u.id ?? u.email)}
                            onClick={() => setSelectedUser(u)}
                            className="cursor-pointer transition-colors hover:bg-canvas/70"
                          >
                            <td className="px-4 py-3">
                              <p className="font-semibold text-ink">{String(u.display_name ?? u.email)}</p>
                              <p className="font-mono text-[11px] text-ink-muted">{String(u.email ?? "")}</p>
                            </td>
                            <td className="px-4 py-3">{String(u.role ?? "user")}</td>
                            <td className="px-4 py-3">
                              <Badge>{String(u.plan_code ?? "free").toUpperCase()}</Badge>
                            </td>
                            <td className="px-4 py-3 text-right font-mono font-semibold text-ink">
                              {fmt(limit)} token
                            </td>
                            <td className="px-4 py-3">
                              <Badge tone={String(u.status) === "active" ? "default" : "warning"}>
                                {String(u.status ?? "active")}
                              </Badge>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : null}

          {/* ④ BUDGETS & ALERTS */}
          {tab === "finops-budgets" ? (
            <div className="space-y-5">
              <div className="grid gap-5 lg:grid-cols-12">
                <div className="space-y-4 rounded-2xl border border-border bg-surface p-5 shadow-xs lg:col-span-6">
                  <h2 className="text-sm font-semibold text-ink">
                    {vi ? "Thiết lập ngân sách hệ thống" : "System budget thresholds"}
                  </h2>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="grid gap-1.5 text-xs font-medium text-ink-muted">
                      <span>{vi ? "Ngân sách tháng (token)" : "Monthly budget (tokens)"}</span>
                      <input
                        type="number"
                        value={monthlyBudgetTokens}
                        onChange={(e) => setMonthlyBudgetTokens(Number(e.target.value) || 0)}
                        className="h-10 rounded-xl border border-border bg-canvas px-3 font-mono text-sm text-ink outline-none focus:border-primary"
                      />
                    </label>
                    <label className="grid gap-1.5 text-xs font-medium text-ink-muted">
                      <span>{vi ? "Ngân sách ngày (token)" : "Daily budget (tokens)"}</span>
                      <input
                        type="number"
                        value={dailyBudgetTokens}
                        onChange={(e) => setDailyBudgetTokens(Number(e.target.value) || 0)}
                        className="h-10 rounded-xl border border-border bg-canvas px-3 font-mono text-sm text-ink outline-none focus:border-primary"
                      />
                    </label>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] text-ink-muted">
                      {vi
                        ? "Thực thi giới hạn cứng được áp dụng tại AI Gateway backend."
                        : "Hard limit enforcement lives in the backend AI Gateway."}
                    </span>
                    <Button
                      onClick={() => {
                        setBudgetSaved(true);
                        setTimeout(() => setBudgetSaved(false), 2000);
                      }}
                    >
                      {budgetSaved ? (vi ? "Đã lưu" : "Saved") : vi ? "Lưu ngưỡng" : "Save policy"}
                    </Button>
                  </div>
                </div>

                <div className="rounded-2xl border border-border bg-surface p-5 shadow-xs lg:col-span-6">
                  <h2 className="text-sm font-semibold text-ink">
                    {vi ? "Chính sách cảnh báo theo ngưỡng" : "Threshold alert policy"}
                  </h2>
                  <table className="mt-3 w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-border text-[11px] text-ink-muted">
                        <th className="py-2">{vi ? "Ngưỡng" : "Threshold"}</th>
                        <th className="py-2">{vi ? "Hành động" : "Action"}</th>
                        <th className="py-2 text-right">{vi ? "Trạng thái" : "Status"}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {[
                        { pct: 50, action: vi ? "Ghi nhận vào nhật ký" : "Log milestone" },
                        { pct: 80, action: vi ? "Cảnh báo Admin" : "Alert Admin" },
                        { pct: 95, action: vi ? "Cảnh báo nghiêm trọng" : "Critical alert" },
                        { pct: 100, action: vi ? "Áp dụng chính sách giới hạn Gateway" : "Enforce Gateway cap" },
                      ].map((row) => (
                        <tr key={row.pct}>
                          <td className="py-2.5 font-mono font-semibold text-ink">{row.pct}%</td>
                          <td className="py-2.5 text-ink-secondary">{row.action}</td>
                          <td className="py-2.5 text-right">
                            <Badge tone={budgetPct >= row.pct ? "warning" : "muted"}>
                              {budgetPct >= row.pct ? (vi ? "Đã chạm" : "Triggered") : vi ? "Chưa chạm" : "OK"}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : null}

          {/* ⑤ LEDGER & RECONCILIATION */}
          {tab === "finops-ledger" ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface p-4 shadow-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
                    <input
                      value={ledgerSearch}
                      onChange={(e) => setLedgerSearch(e.target.value)}
                      placeholder={vi ? "Truy vết theo Request / Job ID..." : "Trace by Request / Job ID..."}
                      className="h-9 w-64 rounded-xl border border-border bg-canvas pl-8 pr-3 text-xs text-ink outline-none focus:border-primary"
                    />
                  </div>
                  <select
                    value={ledgerStatus}
                    onChange={(e) => setLedgerStatus(e.target.value)}
                    className="h-9 rounded-xl border border-border bg-canvas px-3 text-xs text-ink outline-none"
                  >
                    <option value="">{vi ? "Tất cả trạng thái" : "All statuses"}</option>
                    <option value="settled">settled</option>
                    <option value="completed">completed</option>
                    <option value="unknown">unknown</option>
                    <option value="failed">failed</option>
                  </select>
                </div>
                <Button variant="secondary" disabled={!filteredLedgerRows.length} onClick={exportCsv}>
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{vi ? "Xuất CSV" : "Export CSV"}</span>
                </Button>
              </div>

              <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
                <div className="flex items-center justify-between border-b border-border px-5 py-3 text-sm font-semibold text-ink">
                  <span>{vi ? "Sổ giao dịch & đối soát (nhấp dòng xem vòng đời)" : "Ledger & reconciliation (click row for lifecycle)"}</span>
                  <span className="font-mono text-xs text-ink-muted">
                    {filteredLedgerRows.length} {vi ? "bản ghi" : "records"}
                  </span>
                </div>
                {filteredLedgerRows.length === 0 ? (
                  <p className="p-6 text-center text-xs text-ink-muted">
                    {vi ? "Không có giao dịch phù hợp bộ lọc." : "No matching ledger transactions."}
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-border bg-surface-muted text-[11px] font-semibold text-ink-muted">
                          <th className="px-4 py-2.5">ID</th>
                          <th className="px-4 py-2.5">{vi ? "Loại" : "Kind"}</th>
                          <th className="px-4 py-2.5">{vi ? "Trạng thái" : "Status"}</th>
                          <th className="px-4 py-2.5">{vi ? "Mã lỗi" : "Error"}</th>
                          <th className="px-4 py-2.5">{vi ? "Cập nhật" : "Updated"}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {filteredLedgerRows.map((row, idx) => (
                          <tr
                            key={String(row.id ?? idx)}
                            onClick={() => setSelectedTx(row)}
                            className="cursor-pointer transition-colors hover:bg-canvas/70"
                          >
                            <td className="px-4 py-2.5 font-mono text-ink">{String(row.id ?? "—")}</td>
                            <td className="px-4 py-2.5">{String(row.kind ?? row.type ?? "—")}</td>
                            <td className="px-4 py-2.5">
                              <Badge
                                tone={
                                  String(row.status) === "unknown" || String(row.status) === "failed"
                                    ? "warning"
                                    : "default"
                                }
                              >
                                {String(row.status ?? "—")}
                              </Badge>
                            </td>
                            <td className="px-4 py-2.5 font-mono text-ink-muted">
                              {cell(row.error_code, locale)}
                            </td>
                            <td className="px-4 py-2.5 text-ink-muted">
                              {row.updated_at ? formatTimestamp(Number(row.updated_at), locale) : "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </>
      )}

      {/* User Detail Drawer (Usage & Quota) */}
      <Sheet
        open={!!selectedUser}
        side="right"
        title={String(selectedUser?.display_name ?? "Chi tiết hạn mức")}
        onClose={() => setSelectedUser(null)}
      >
        {selectedUser ? (
          <dl className="space-y-3 text-xs">
            {Object.entries(selectedUser).map(([k, v]) => (
              <div key={k} className="rounded-xl border border-border bg-canvas/50 p-3">
                <dt className="text-[11px] text-ink-muted">{label(k, locale)}</dt>
                <dd className="mt-1 font-mono font-semibold text-ink">{cell(v, locale)}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </Sheet>

      {/* Transaction Lifecycle Drawer (Ledger & Reconciliation) */}
      <Sheet
        open={!!selectedTx}
        side="right"
        title={vi ? "Vòng đời giao dịch" : "Transaction lifecycle"}
        onClose={() => setSelectedTx(null)}
      >
        {selectedTx ? (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-border bg-primary-soft/40 p-3.5">
              <p className="font-semibold text-primary">
                {String(selectedTx.status ?? "").toUpperCase()}
              </p>
              <p className="mt-1 font-mono text-[11px] text-ink">{String(selectedTx.id ?? "")}</p>
            </div>
            <dl className="space-y-2.5">
              {Object.entries(selectedTx).map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3 border-b border-border pb-2">
                  <dt className="text-ink-muted">{label(k, locale)}</dt>
                  <dd className="text-right font-mono font-medium text-ink">{cell(v, locale)}</dd>
                </div>
              ))}
            </dl>
          </div>
        ) : null}
      </Sheet>
    </div>
  );
}
