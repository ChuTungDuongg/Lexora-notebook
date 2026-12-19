"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  KeyRound,
  Search,
  ShieldAlert,
  ShieldCheck,
  Users,
} from "lucide-react";
import {
  Badge,
  Button,
  ConfirmDialog,
  ErrorState,
  LoadingState,
  Toast,
} from "@/components/ui";
import {
  AuthMeResponse,
  ResourceGrantItem,
  apiFetch,
} from "@/lib/api";
import { useLocale } from "@/lib/i18n";
import { cn, formatTimestamp } from "@/lib/utils";
import { OpsShell } from "../shared/OpsShell";

type Row = Record<string, string | number | null | undefined>;

interface AdminTelemetry {
  total_users: number;
  active_users: number;
  total_notebooks: number;
  total_documents: number;
  total_versions: number;
  active_staff_grants: number;
  total_releases: number;
  audit_total: number;
  audit_denials: number;
}

interface AdminData {
  overview: {
    status: string;
    service_mode: string;
    plans: Row[];
    telemetry?: AdminTelemetry;
  };
  users: Row[];
  grants: Row[];
  resourceGrants: ResourceGrantItem[];
  models: Row[];
  releases: Row[];
  logs: Row[];
}

const VIEWS = [
  "Tổng quan",
  "Người dùng",
  "Nhân viên và quyền",
  "Mô hình AI",
  "Gói và hạn mức",
  "Phiên bản Desktop",
  "Nhật ký kiểm toán",
] as const;

const LABELS: Record<string, string> = {
  active: "Đang hiệu lực",
  expired: "Đã hết hạn",
  revoked: "Đã thu hồi",
  published: "Đã công bố",
  draft: "Bản nháp",
  staff: "Nhân viên",
  admin: "Quản trị viên",
  user: "Người dùng",
  allow: "Cho phép",
  deny: "Từ chối",
  suspended: "Tạm đình chỉ",
  disabled: "Vô hiệu hóa",
  stable: "Ổn định",
  beta: "Thử nghiệm",
  internal: "Nội bộ",
  free: "Free",
  plus: "Plus",
  pro: "Pro",
  ultra: "Ultra",
};

export function displayScope(scope: string): string {
  return (
    ({
      support_tickets: "Yêu cầu hỗ trợ",
      ops_queue: "Hàng đợi tác vụ",
      ops_alerts: "Cảnh báo vận hành",
      eval_samples: "Đánh giá mẫu",
    } as Record<string, string>)[scope] || scope
  );
}

function toneForStatus(value: unknown) {
  const s = String(value ?? "");
  if (s === "expired" || s === "suspended") return "warning" as const;
  if (s === "revoked" || s === "deny" || s === "disabled") return "danger" as const;
  if (s === "draft") return "muted" as const;
  return "default" as const;
}

function displayLabel(value: unknown): string {
  return LABELS[String(value)] || String(value ?? "—");
}

export function AdminWorkspace({
  session,
  logout,
}: {
  session: AuthMeResponse;
  logout: () => Promise<void>;
}) {
  const { locale } = useLocale();
  const [view, setView] = useState<string>(VIEWS[0]);
  const [data, setData] = useState<AdminData | null>(null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<number>(0);

  // Table filter & pagination states
  const [searchQuery, setSearchQuery] = useState("");
  const [decisionFilter, setDecisionFilter] = useState<"all" | "deny" | "allow">("all");
  const [pageIndex, setPageIndex] = useState(1);
  const pageSize = 8;

  // Confirmation modal target
  const [confirmAction, setConfirmAction] = useState<{
    kind: "staff_grant" | "resource_grant" | "user_sessions";
    id: string;
    label: string;
  } | null>(null);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const [overview, users, grants, resourceGrants, models, releases, logs] =
        await Promise.all([
          apiFetch<AdminData["overview"]>("/api/admin/overview"),
          apiFetch<{ users: Row[] }>("/api/admin/users"),
          apiFetch<{ grants: Row[] }>("/api/admin/staff-grants"),
          apiFetch<{ grants: ResourceGrantItem[] }>("/api/admin/resource-grants").catch(() => ({
            grants: [],
          })),
          apiFetch<{ models: Row[] }>("/api/admin/models"),
          apiFetch<{ releases: Row[] }>("/api/admin/releases"),
          apiFetch<{ logs: Row[] }>("/api/admin/audit-logs"),
        ]);
      setError("");
      setData({
        overview,
        users: users.users,
        grants: grants.grants,
        resourceGrants: resourceGrants.grants,
        models: models.models,
        releases: releases.releases,
        logs: logs.logs,
      });
      setLastUpdated(Math.floor(Date.now() / 1000));
    } catch (err: unknown) {
      setData(null);
      setError(err instanceof Error ? err.message : "Không thể tải bảng quản trị.");
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(timer);
  }, [load]);

  const executeConfirmedAction = async () => {
    if (!confirmAction) return;
    setBusyId(confirmAction.id);
    try {
      if (confirmAction.kind === "staff_grant") {
        await apiFetch(`/api/admin/staff-grants/${encodeURIComponent(confirmAction.id)}/revoke`, {
          method: "POST",
          csrfToken: session.csrf_token,
        });
        setToast("Đã thu hồi quyền nhân viên. Yêu cầu tiếp theo sẽ áp dụng ngay.");
      } else if (confirmAction.kind === "resource_grant") {
        await apiFetch(
          `/api/admin/resource-grants/${encodeURIComponent(confirmAction.id)}/revoke`,
          { method: "POST", csrfToken: session.csrf_token },
        );
        setToast("Đã thu hồi quyền đọc tài nguyên. Phiên hiện tại của người được cấp sẽ bị chặn.");
      } else {
        await apiFetch(
          `/api/admin/users/${encodeURIComponent(confirmAction.id)}/revoke-sessions`,
          { method: "POST", csrfToken: session.csrf_token },
        );
        setToast("Đã nâng permission_version và thu hồi toàn bộ phiên đang hoạt động của tài khoản.");
      }
      setConfirmAction(null);
      await load();
    } catch (err: unknown) {
      setToast(err instanceof Error ? err.message : "Không thể thực hiện thao tác.");
    } finally {
      setBusyId(null);
    }
  };

  // Computed real operational telemetry
  const stats = useMemo(() => {
    if (!data) return null;
    const totalUsers = data.overview.telemetry?.total_users ?? data.users.length;
    const activeUsers =
      data.overview.telemetry?.active_users ??
      data.users.filter((u) => u.status === "active").length;
    const activeGrants = data.grants.filter((g) => g.status === "active").length;
    const expiredGrants = data.grants.filter((g) => g.status === "expired").length;
    const revokedGrants = data.grants.filter((g) => g.status === "revoked").length;
    const denyLogs = data.logs.filter((l) => l.decision === "deny");
    const allowLogs = data.logs.filter((l) => l.decision === "allow");

    // Reason breakdown from real audit logs
    const reasonCounts = new Map<string, number>();
    for (const entry of denyLogs) {
      const r = String(entry.reason || "unknown");
      reasonCounts.set(r, (reasonCounts.get(r) ?? 0) + 1);
    }
    const topDenialReasons = [...reasonCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);

    const stableCount = data.releases.filter((r) => r.channel === "stable").length;
    const betaCount = data.releases.filter((r) => r.channel === "beta").length;
    const internalCount = data.releases.filter((r) => r.channel === "internal").length;

    return {
      totalUsers,
      activeUsers,
      totalNotebooks: data.overview.telemetry?.total_notebooks ?? 0,
      totalDocuments: data.overview.telemetry?.total_documents ?? 0,
      totalVersions: data.overview.telemetry?.total_versions ?? 0,
      activeGrants,
      expiredGrants,
      revokedGrants,
      totalGrants: Math.max(1, data.grants.length),
      denyCount: denyLogs.length,
      allowCount: allowLogs.length,
      totalAudit: Math.max(1, data.logs.length),
      topDenialReasons,
      stableCount,
      betaCount,
      internalCount,
    };
  }, [data]);

  const filteredLogs = useMemo(() => {
    if (!data) return [];
    const q = searchQuery.trim().toLowerCase();
    return data.logs.filter((log) => {
      if (decisionFilter !== "all" && log.decision !== decisionFilter) return false;
      if (!q) return true;
      return (
        String(log.action ?? "").toLowerCase().includes(q) ||
        String(log.resource ?? "").toLowerCase().includes(q) ||
        String(log.reason ?? "").toLowerCase().includes(q) ||
        String(log.actor_user_id ?? "").toLowerCase().includes(q)
      );
    });
  }, [data, decisionFilter, searchQuery]);

  const totalLogPages = Math.max(1, Math.ceil(filteredLogs.length / pageSize));
  const safePage = Math.min(pageIndex, totalLogPages);
  const pagedLogs = filteredLogs.slice((safePage - 1) * pageSize, safePage * pageSize);

  const filteredUsers = useMemo(() => {
    if (!data) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return data.users;
    return data.users.filter(
      (u) =>
        String(u.display_name ?? "").toLowerCase().includes(q) ||
        String(u.email ?? "").toLowerCase().includes(q) ||
        String(u.role ?? "").toLowerCase().includes(q),
    );
  }, [data, searchQuery]);

  if (error) {
    return (
      <div className="min-h-dvh bg-canvas p-6">
        <ErrorState message={error} onRetry={() => void load()} />
      </div>
    );
  }

  if (!data || !stats) {
    return (
      <div className="min-h-dvh bg-canvas p-6">
        <LoadingState />
      </div>
    );
  }

  const tabs = VIEWS.map((label) => ({
    id: label,
    label,
    badge:
      label === "Nhật ký kiểm toán"
        ? stats.denyCount
        : label === "Nhân viên và quyền"
          ? stats.activeGrants
          : undefined,
  }));

  return (
    <OpsShell
      workspaceLabel={locale === "vi" ? "Quản trị" : "Admin"}
      session={session}
      tabs={tabs}
      activeTab={view}
      onSelectTab={(next) => {
        setView(next);
        setSearchQuery("");
        setPageIndex(1);
      }}
      onRefresh={() => void load()}
      refreshing={refreshing}
      logout={logout}
      subtoolbarLeft={
        <>
          <span className="inline-flex items-center gap-1.5 font-medium text-ink">
            <Activity className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            <span>
              {data.overview.status === "ok"
                ? "Hệ thống hoạt động bình thường"
                : "Cần kiểm tra dịch vụ"}
            </span>
          </span>
          <span className="text-border-strong">|</span>
          <span>
            Chế độ:{" "}
            <strong className="text-ink">
              {data.overview.service_mode === "demo" ? "Demo (P0)" : "Production"}
            </strong>
          </span>
          <span className="hidden text-border-strong sm:inline">|</span>
          <span className="hidden sm:inline">
            Cập nhật: {formatTimestamp(lastUpdated, locale)}
          </span>
        </>
      }
    >
      {/* OVERVIEW — Sypher-inspired hairline operational quadrant dashboard */}
      {view === "Tổng quan" ? (
        <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-4">
            <div>
              <h1 className="text-lg font-semibold tracking-tight text-ink">Toàn cảnh Lexora</h1>
              <p className="text-xs text-ink-muted">
                Số liệu vận hành thực tế từ cơ sở dữ liệu · Không hiển thị nội dung PDF riêng tư của người dùng
              </p>
            </div>
            <Badge>
              <ShieldCheck className="mr-1 h-3 w-3" aria-hidden="true" />
              Resource Isolation Active
            </Badge>
          </div>

          <div className="grid grid-cols-1 divide-y divide-border xl:grid-cols-12 xl:divide-x xl:divide-y-0">
            {/* LEFT 6 COLUMNS: KPI Strip + Audit Breakdown + Releases */}
            <div className="divide-y divide-border xl:col-span-6">
              {/* Top 3-metric KPI row */}
              <div className="grid grid-cols-1 divide-y divide-border sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                <div className="p-5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                    Tài khoản hoạt động
                  </p>
                  <div className="mt-1.5 flex items-baseline gap-2">
                    <span className="font-mono text-2xl font-semibold text-ink">
                      {stats.activeUsers}/{stats.totalUsers}
                    </span>
                    <Users className="h-4 w-4 text-primary" aria-hidden="true" />
                  </div>
                  <div className="mt-3 flex h-2 w-full gap-0.5 overflow-hidden rounded-full bg-canvas-subtle">
                    <div
                      className="h-full bg-primary"
                      style={{
                        width: `${Math.round((stats.activeUsers / Math.max(1, stats.totalUsers)) * 100)}%`,
                      }}
                    />
                  </div>
                  <p className="mt-1.5 text-[11px] text-ink-muted">
                    User / Staff / Admin thực tế
                  </p>
                </div>

                <div className="p-5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                    Tài nguyên cô lập
                  </p>
                  <div className="mt-1.5 flex items-baseline gap-2">
                    <span className="font-mono text-2xl font-semibold text-ink">
                      {stats.totalNotebooks}
                    </span>
                    <span className="text-xs text-ink-secondary">notebooks</span>
                  </div>
                  <p className="mt-2 font-mono text-xs text-primary">
                    {stats.totalDocuments} PDF · {stats.totalVersions} phiên bản
                  </p>
                  <p className="mt-1 text-[11px] text-ink-muted">Chỉ thống kê siêu dữ liệu</p>
                </div>

                <div className="p-5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                    Từ chối truy cập
                  </p>
                  <div className="mt-1.5 flex items-baseline gap-2">
                    <span className="font-mono text-2xl font-semibold text-danger">
                      {stats.denyCount}
                    </span>
                    <ShieldAlert className="h-4 w-4 text-danger" aria-hidden="true" />
                  </div>
                  <p className="mt-2 font-mono text-xs text-ink-secondary">
                    / {data.logs.length} sự kiện kiểm toán
                  </p>
                  <p className="mt-1 text-[11px] text-ink-muted">Ghi nhận ở máy chủ</p>
                </div>
              </div>

              {/* Middle: Real Audit Decision Ratio & Denial Reason Breakdown */}
              <div className="p-5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-ink">
                    Phân bổ sự kiện kiểm toán (Dữ liệu thật)
                  </h2>
                  <span className="font-mono text-xs text-ink-muted">
                    {stats.allowCount} cho phép · {stats.denyCount} từ chối
                  </span>
                </div>
                <div className="mt-3 flex h-2.5 w-full overflow-hidden rounded-full bg-canvas-subtle">
                  <div
                    className="h-full bg-primary transition-all"
                    style={{
                      width: `${Math.round((stats.allowCount / stats.totalAudit) * 100)}%`,
                    }}
                  />
                  <div
                    className="h-full bg-danger transition-all"
                    style={{
                      width: `${Math.round((stats.denyCount / stats.totalAudit) * 100)}%`,
                    }}
                  />
                </div>
                <div className="mt-4 space-y-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                    Lý do từ chối ghi nhận gần nhất
                  </p>
                  {stats.topDenialReasons.length > 0 ? (
                    <div className="space-y-2">
                      {stats.topDenialReasons.map(([reason, count]) => (
                        <div key={reason} className="flex items-center justify-between gap-3 text-xs">
                          <span className="truncate font-mono text-ink-secondary">{reason}</span>
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 w-24 overflow-hidden rounded-full bg-canvas-subtle">
                              <div
                                className="h-full rounded-full bg-danger"
                                style={{
                                  width: `${Math.round((count / Math.max(1, stats.denyCount)) * 100)}%`,
                                }}
                              />
                            </div>
                            <span className="w-6 text-right font-mono font-semibold text-ink">
                              {count}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-ink-muted">
                      Chưa ghi nhận sự kiện từ chối truy cập nào trong phiên kiểm toán gần đây.
                    </p>
                  )}
                </div>
              </div>

              {/* Bottom 2-column split: Releases by Channel + P0 Plans Summary */}
              <div className="grid grid-cols-1 divide-y divide-border sm:grid-cols-2 sm:divide-x sm:divide-y-0">
                <div className="p-5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                    Kênh phát hành Desktop (U02)
                  </h3>
                  <dl className="mt-3 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <dt className="flex items-center gap-2 text-ink-secondary">
                        <span className="h-2 w-2 rounded-full bg-primary" />
                        Stable
                      </dt>
                      <dd className="font-mono font-semibold text-ink">{stats.stableCount}</dd>
                    </div>
                    <div className="flex items-center justify-between">
                      <dt className="flex items-center gap-2 text-ink-secondary">
                        <span className="h-2 w-2 rounded-full bg-secondary" />
                        Beta
                      </dt>
                      <dd className="font-mono font-semibold text-ink">{stats.betaCount}</dd>
                    </div>
                    <div className="flex items-center justify-between">
                      <dt className="flex items-center gap-2 text-ink-secondary">
                        <span className="h-2 w-2 rounded-full bg-border-strong" />
                        Internal
                      </dt>
                      <dd className="font-mono font-semibold text-ink">{stats.internalCount}</dd>
                    </div>
                  </dl>
                </div>

                <div className="p-5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                      Gói hạn mức đề xuất
                    </h3>
                    <Badge tone="muted">Dữ liệu mẫu P0</Badge>
                  </div>
                  <dl className="mt-3 space-y-1.5 text-xs">
                    {data.overview.plans.map((p) => (
                      <div key={String(p.code)} className="flex items-center justify-between">
                        <dt className="font-medium text-ink-secondary">{String(p.name)}</dt>
                        <dd className="font-mono text-ink">
                          {Number(p.tokens).toLocaleString("vi-VN")} tok
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              </div>
            </div>

            {/* RIGHT 6 COLUMNS: Staff Grant Health + Live Inline-Filtered Audit Table */}
            <div className="flex flex-col divide-y divide-border xl:col-span-6">
              {/* Segmented Staff Grants Bar (Sypher Invoices-inspired strip) */}
              <div className="p-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-ink">Quyền nhân viên & Ủy quyền</h2>
                  <button
                    type="button"
                    onClick={() => setView("Nhân viên và quyền")}
                    className="text-xs font-medium text-primary hover:underline"
                  >
                    Quản lý quyền →
                  </button>
                </div>
                <div className="mt-3 grid grid-cols-3 divide-x divide-border">
                  <div className="pr-3">
                    <p className="text-[10.5px] font-semibold uppercase text-ink-muted">
                      Hiệu lực
                    </p>
                    <p className="mt-1 font-mono text-xl font-semibold text-primary">
                      {stats.activeGrants}
                    </p>
                  </div>
                  <div className="px-3">
                    <p className="text-[10.5px] font-semibold uppercase text-ink-muted">Hết hạn</p>
                    <p className="mt-1 font-mono text-xl font-semibold text-warning">
                      {stats.expiredGrants}
                    </p>
                  </div>
                  <div className="pl-3">
                    <p className="text-[10.5px] font-semibold uppercase text-ink-muted">
                      Thu hồi
                    </p>
                    <p className="mt-1 font-mono text-xl font-semibold text-danger">
                      {stats.revokedGrants}
                    </p>
                  </div>
                </div>
                <div className="mt-3 flex h-2 w-full gap-1 overflow-hidden rounded-full bg-canvas-subtle">
                  <div
                    className="h-full bg-primary"
                    style={{ width: `${(stats.activeGrants / stats.totalGrants) * 100}%` }}
                  />
                  <div
                    className="h-full bg-warning"
                    style={{ width: `${(stats.expiredGrants / stats.totalGrants) * 100}%` }}
                  />
                  <div
                    className="h-full bg-danger"
                    style={{ width: `${(stats.revokedGrants / stats.totalGrants) * 100}%` }}
                  />
                </div>
              </div>

              {/* Recent Audit Log Table with Inline Filter & Pagination */}
              <div className="flex flex-1 flex-col p-5">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-1 rounded-lg border border-border bg-surface-muted p-0.5 text-xs">
                    {(
                      [
                        ["all", "Tất cả"],
                        ["deny", "Từ chối"],
                        ["allow", "Cho phép"],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => {
                          setDecisionFilter(key);
                          setPageIndex(1);
                        }}
                        className={cn(
                          "rounded-md px-2.5 py-1 font-medium transition-colors",
                          decisionFilter === key
                            ? "bg-surface text-primary shadow-xs"
                            : "text-ink-muted hover:text-ink",
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <div className="relative min-w-[180px] flex-1 max-w-xs">
                    <Search
                      className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      aria-label="Lọc nhật ký kiểm toán"
                      placeholder="Tìm action, resource, reason…"
                      value={searchQuery}
                      onChange={(e) => {
                        setSearchQuery(e.target.value);
                        setPageIndex(1);
                      }}
                      className="h-8 w-full rounded-lg border border-border bg-surface-muted pl-8 pr-2.5 text-xs text-ink focus:border-primary focus:bg-surface focus:outline-none"
                    />
                  </div>
                </div>

                <div className="mt-3 flex-1 overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <caption className="sr-only">Sự kiện kiểm toán gần đây</caption>
                    <thead>
                      <tr className="border-b border-border text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                        <th scope="col" className="py-2 pr-3">Thời điểm</th>
                        <th scope="col" className="py-2 pr-3">Actor</th>
                        <th scope="col" className="py-2 pr-3">Tài nguyên</th>
                        <th scope="col" className="py-2 pr-3">Kết quả</th>
                        <th scope="col" className="py-2">Lý do</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/80">
                      {pagedLogs.map((log) => (
                        <tr key={String(log.id)} className="hover:bg-canvas/60">
                          <td className="whitespace-nowrap py-2.5 pr-3 text-ink-muted">
                            {formatTimestamp(log.created_at, locale)}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-[11px] text-ink-secondary">
                            {String(log.actor_user_id || "guest")}
                          </td>
                          <td className="max-w-[180px] truncate py-2.5 pr-3 font-mono text-[11px] text-ink">
                            {String(log.resource)}
                          </td>
                          <td className="py-2.5 pr-3">
                            <Badge tone={toneForStatus(log.decision)}>
                              {displayLabel(log.decision)}
                            </Badge>
                          </td>
                          <td className="max-w-[160px] truncate py-2.5 font-mono text-[11px] text-ink-secondary">
                            {String(log.reason)}
                          </td>
                        </tr>
                      ))}
                      {!pagedLogs.length ? (
                        <tr>
                          <td colSpan={5} className="py-8 text-center text-ink-muted">
                            Không có bản ghi phù hợp.
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>

                {/* Pagination Footer */}
                <div className="mt-3 flex items-center justify-between border-t border-border pt-3 text-xs text-ink-muted">
                  <span>{filteredLogs.length} sự kiện</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safePage <= 1}
                      onClick={() => setPageIndex((p) => Math.max(1, p - 1))}
                      aria-label="Trang trước"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border hover:bg-canvas disabled:opacity-40"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <span className="px-1.5 font-mono text-ink">
                      {safePage} / {totalLogPages}
                    </span>
                    <button
                      type="button"
                      disabled={safePage >= totalLogPages}
                      onClick={() => setPageIndex((p) => Math.min(totalLogPages, p + 1))}
                      aria-label="Trang sau"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border hover:bg-canvas disabled:opacity-40"
                    >
                      <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* USERS TABLE */}
      {view === "Người dùng" ? (
        <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
            <div>
              <h1 className="text-base font-semibold text-ink">Người dùng hệ thống</h1>
              <p className="text-xs text-ink-muted">
                Quản lý danh tính và thu hồi phiên đang hoạt động khi cần thiết
              </p>
            </div>
            <div className="relative min-w-[220px]">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Tìm người dùng"
                placeholder="Tìm theo tên, email, vai trò…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-9 w-full rounded-xl border border-border bg-surface-muted pl-8 pr-3 text-xs text-ink focus:border-primary focus:bg-surface focus:outline-none"
              />
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <caption className="sr-only">Người dùng</caption>
              <thead>
                <tr className="border-b border-border bg-surface-muted text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  <th scope="col" className="px-5 py-3">Họ tên</th>
                  <th scope="col" className="px-5 py-3">Email</th>
                  <th scope="col" className="px-5 py-3">Vai trò</th>
                  <th scope="col" className="px-5 py-3">Trạng thái</th>
                  <th scope="col" className="px-5 py-3">Gói</th>
                  <th scope="col" className="px-5 py-3 text-right">Thao tác phiên</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredUsers.map((u) => (
                  <tr key={String(u.id)} className="hover:bg-canvas/60">
                    <td className="px-5 py-3 font-semibold text-ink">
                      {String(u.display_name)}
                    </td>
                    <td className="px-5 py-3 font-mono text-ink-secondary">{String(u.email)}</td>
                    <td className="px-5 py-3">{displayLabel(u.role)}</td>
                    <td className="px-5 py-3">
                      <Badge tone={toneForStatus(u.status)}>{displayLabel(u.status)}</Badge>
                    </td>
                    <td className="px-5 py-3">{displayLabel(u.plan_code)}</td>
                    <td className="px-5 py-3 text-right">
                      <Button
                        variant="secondary"
                        disabled={String(u.id) === session.user.id || busyId !== null}
                        onClick={() =>
                          setConfirmAction({
                            kind: "user_sessions",
                            id: String(u.id),
                            label: String(u.display_name),
                          })
                        }
                        className="!min-h-8 !px-3 !py-1 !text-xs"
                      >
                        Thu hồi phiên
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {/* STAFF & RESOURCE GRANTS */}
      {view === "Nhân viên và quyền" ? (
        <div className="space-y-5">
          <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <div>
                <h1 className="text-base font-semibold text-ink">Nhân viên và quyền truy cập</h1>
                <p className="text-xs text-ink-muted">
                  Mọi quyền nhân viên đều giới hạn phạm vi và thời hạn; thu hồi có hiệu lực ngay lập tức
                </p>
              </div>
              <Badge>
                <KeyRound className="mr-1 h-3 w-3" aria-hidden="true" />
                {stats.activeGrants} đang hiệu lực
              </Badge>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <caption className="sr-only">Nhân viên và quyền truy cập</caption>
                <thead>
                  <tr className="border-b border-border bg-surface-muted text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                    <th scope="col" className="px-5 py-3">Nhân viên</th>
                    <th scope="col" className="px-5 py-3">Phạm vi</th>
                    <th scope="col" className="px-5 py-3">Hết hạn</th>
                    <th scope="col" className="px-5 py-3">Trạng thái</th>
                    <th scope="col" className="px-5 py-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {data.grants.map((g) => {
                    const userName = String(
                      data.users.find((u) => u.id === g.user_id)?.display_name || g.user_id,
                    );
                    return (
                      <tr key={String(g.id)} className="hover:bg-canvas/60">
                        <td className="px-5 py-3 font-semibold text-ink">{userName}</td>
                        <td className="px-5 py-3">{displayScope(String(g.scope))}</td>
                        <td className="px-5 py-3 font-mono text-ink-secondary">
                          {formatTimestamp(g.expires_at, locale)}
                        </td>
                        <td className="px-5 py-3">
                          <Badge tone={toneForStatus(g.status)}>{displayLabel(g.status)}</Badge>
                        </td>
                        <td className="px-5 py-3 text-right">
                          <Button
                            variant="secondary"
                            disabled={g.status !== "active" || busyId !== null}
                            onClick={() =>
                              setConfirmAction({
                                kind: "staff_grant",
                                id: String(g.id),
                                label: `${userName} (${displayScope(String(g.scope))})`,
                              })
                            }
                            className="!min-h-8 !px-3 !py-1 !text-xs"
                          >
                            {busyId === g.id ? "Đang thu hồi…" : "Thu hồi quyền"}
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Resource-level Access Grants (if any exist) */}
          <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
            <div className="border-b border-border px-5 py-3.5">
              <h2 className="text-sm font-semibold text-ink">
                Quyền đọc tài nguyên tạm thời (Resource Grants)
              </h2>
              <p className="text-xs text-ink-muted">
                Theo dõi và thu hồi tức thời các quyền đọc tài nguyên giữa các tài khoản (không hiển thị nội dung PDF)
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <caption className="sr-only">Quyền đọc tài nguyên</caption>
                <thead>
                  <tr className="border-b border-border bg-surface-muted text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                    <th scope="col" className="px-5 py-3">Mã quyền</th>
                    <th scope="col" className="px-5 py-3">Loại</th>
                    <th scope="col" className="px-5 py-3">Tài nguyên</th>
                    <th scope="col" className="px-5 py-3">Người được cấp</th>
                    <th scope="col" className="px-5 py-3">Trạng thái</th>
                    <th scope="col" className="px-5 py-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {data.resourceGrants.map((rg) => (
                    <tr key={rg.id} className="hover:bg-canvas/60">
                      <td className="px-5 py-3 font-mono text-ink-secondary">{rg.id}</td>
                      <td className="px-5 py-3">{rg.resource_type}</td>
                      <td className="px-5 py-3 font-mono text-ink">{rg.resource_id}</td>
                      <td className="px-5 py-3 font-mono text-ink-secondary">{rg.grantee_user_id}</td>
                      <td className="px-5 py-3">
                        <Badge tone={toneForStatus(rg.status)}>{displayLabel(rg.status)}</Badge>
                      </td>
                      <td className="px-5 py-3 text-right">
                        <Button
                          variant="secondary"
                          disabled={rg.status !== "active" || busyId !== null}
                          onClick={() =>
                            setConfirmAction({
                              kind: "resource_grant",
                              id: rg.id,
                              label: `${rg.grantee_user_id} → ${rg.resource_id}`,
                            })
                          }
                          className="!min-h-8 !px-3 !py-1 !text-xs"
                        >
                          Thu hồi quyền đọc
                        </Button>
                      </td>
                    </tr>
                  ))}
                  {!data.resourceGrants.length ? (
                    <tr>
                      <td colSpan={6} className="px-5 py-6 text-center text-ink-muted">
                        Không có quyền chia sẻ tài nguyên nào đang mở — thư viện các người dùng được cô lập hoàn toàn.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}

      {/* AI MODELS */}
      {view === "Mô hình AI" ? (
        <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
          <div className="border-b border-border px-5 py-4">
            <h1 className="text-base font-semibold text-ink">Ánh xạ mô hình AI</h1>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <caption className="sr-only">Ánh xạ mô hình AI</caption>
              <thead>
                <tr className="border-b border-border bg-surface-muted text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  <th scope="col" className="px-5 py-3">Tên hiển thị</th>
                  <th scope="col" className="px-5 py-3">Mã mô hình</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.models.map((m) => (
                  <tr key={String(m.name)}>
                    <td className="px-5 py-3 font-semibold text-ink">{String(m.name)}</td>
                    <td className="px-5 py-3 font-mono text-primary">{String(m.model)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {/* PLANS & QUOTAS */}
      {view === "Gói và hạn mức" ? (
        <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
          <div className="flex items-center justify-between border-b border-border px-5 py-4">
            <h1 className="text-base font-semibold text-ink">Gói và hạn mức mỗi tháng</h1>
            <Badge tone="muted">Hạn mức đề xuất P0 · Theo tầm nhìn sản phẩm</Badge>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <caption className="sr-only">Gói và hạn mức mỗi tháng</caption>
              <thead>
                <tr className="border-b border-border bg-surface-muted text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  <th scope="col" className="px-5 py-3">Gói</th>
                  <th scope="col" className="px-5 py-3">Tổng token</th>
                  <th scope="col" className="px-5 py-3">Lexora AI Pro</th>
                  <th scope="col" className="px-5 py-3">Lexora AI Ultra</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.overview.plans.map((p) => (
                  <tr key={String(p.code)}>
                    <td className="px-5 py-3 font-semibold text-ink">{String(p.name)}</td>
                    <td className="px-5 py-3 font-mono text-ink-secondary">
                      {Number(p.tokens).toLocaleString("vi-VN")}
                    </td>
                    <td className="px-5 py-3 font-mono text-ink-secondary">
                      {Number(p.pro_tokens).toLocaleString("vi-VN")}
                    </td>
                    <td className="px-5 py-3 font-mono text-ink-secondary">
                      {Number(p.ultra_tokens).toLocaleString("vi-VN")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {/* DESKTOP RELEASES */}
      {view === "Phiên bản Desktop" ? (
        <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
          <div className="border-b border-border px-5 py-4">
            <h1 className="text-base font-semibold text-ink">Toàn bộ bản phát hành Desktop</h1>
            <p className="text-xs text-ink-muted">
              Nguồn dữ liệu của API chỉ đọc U02 (/v1/releases/latest)
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <caption className="sr-only">Toàn bộ bản phát hành Desktop</caption>
              <thead>
                <tr className="border-b border-border bg-surface-muted text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  <th scope="col" className="px-5 py-3">Phiên bản</th>
                  <th scope="col" className="px-5 py-3">Hệ điều hành</th>
                  <th scope="col" className="px-5 py-3">Kiến trúc</th>
                  <th scope="col" className="px-5 py-3">Kênh</th>
                  <th scope="col" className="px-5 py-3">Trạng thái</th>
                  <th scope="col" className="px-5 py-3">Công bố</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.releases.map((r) => (
                  <tr key={String(r.id)} className="hover:bg-canvas/60">
                    <td className="px-5 py-3 font-mono font-semibold text-ink">
                      {String(r.version)}
                    </td>
                    <td className="px-5 py-3">{String(r.os)}</td>
                    <td className="px-5 py-3 font-mono">{String(r.arch)}</td>
                    <td className="px-5 py-3">{displayLabel(r.channel)}</td>
                    <td className="px-5 py-3">
                      <Badge tone={toneForStatus(r.status)}>{displayLabel(r.status)}</Badge>
                    </td>
                    <td className="px-5 py-3 font-mono text-ink-muted">
                      {formatTimestamp(r.published_at, locale)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {/* AUDIT LOGS FULL VIEW */}
      {view === "Nhật ký kiểm toán" ? (
        <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
            <div>
              <h1 className="text-base font-semibold text-ink">Nhật ký kiểm toán gần đây</h1>
              <p className="text-xs text-ink-muted">
                Ghi nhận đầy đủ mọi lần từ chối quyền tài nguyên, thu hồi phiên và thay đổi phân quyền
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 rounded-lg border border-border bg-surface-muted p-0.5 text-xs">
                {(
                  [
                    ["all", "Tất cả"],
                    ["deny", "Từ chối"],
                    ["allow", "Cho phép"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setDecisionFilter(key);
                      setPageIndex(1);
                    }}
                    className={cn(
                      "rounded-md px-2.5 py-1 font-medium transition-colors",
                      decisionFilter === key
                        ? "bg-surface text-primary shadow-xs"
                        : "text-ink-muted hover:text-ink",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="relative min-w-[200px]">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  aria-label="Tìm trong nhật ký kiểm toán"
                  placeholder="Tìm lý do, hành động, actor…"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setPageIndex(1);
                  }}
                  className="h-8 w-full rounded-lg border border-border bg-surface-muted pl-8 pr-3 text-xs text-ink focus:border-primary focus:bg-surface focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <caption className="sr-only">Nhật ký kiểm toán gần đây</caption>
              <thead>
                <tr className="border-b border-border bg-surface-muted text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  <th scope="col" className="px-5 py-3">Thời điểm</th>
                  <th scope="col" className="px-5 py-3">Người thực hiện</th>
                  <th scope="col" className="px-5 py-3">Hành động</th>
                  <th scope="col" className="px-5 py-3">Tài nguyên</th>
                  <th scope="col" className="px-5 py-3">Quyết định</th>
                  <th scope="col" className="px-5 py-3">Lý do</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {pagedLogs.map((log) => (
                  <tr key={String(log.id)} className="hover:bg-canvas/60">
                    <td className="whitespace-nowrap px-5 py-3 font-mono text-ink-muted">
                      {formatTimestamp(log.created_at, locale)}
                    </td>
                    <td className="px-5 py-3 font-mono text-ink-secondary">
                      {String(log.actor_user_id || "guest")}
                    </td>
                    <td className="px-5 py-3 font-mono text-ink">{String(log.action)}</td>
                    <td className="max-w-[260px] truncate px-5 py-3 font-mono text-ink-secondary">
                      {String(log.resource)}
                    </td>
                    <td className="px-5 py-3">
                      <Badge tone={toneForStatus(log.decision)}>
                        {displayLabel(log.decision)}
                      </Badge>
                    </td>
                    <td className="px-5 py-3 font-mono text-ink-secondary">{String(log.reason)}</td>
                  </tr>
                ))}
                {!pagedLogs.length ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-8 text-center text-ink-muted">
                      Chưa có sự kiện kiểm toán phù hợp.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between border-t border-border px-5 py-3 text-xs text-ink-muted">
            <span>{filteredLogs.length} bản ghi</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPageIndex((p) => Math.max(1, p - 1))}
                aria-label="Trang trước"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border hover:bg-canvas disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <span className="px-2 font-mono text-ink">
                {safePage} / {totalLogPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalLogPages}
                onClick={() => setPageIndex((p) => Math.min(totalLogPages, p + 1))}
                aria-label="Trang sau"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border hover:bg-canvas disabled:opacity-40"
              >
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Confirmation Dialog for Permission-Impacting Operations */}
      <ConfirmDialog
        open={!!confirmAction}
        title={
          confirmAction?.kind === "user_sessions"
            ? "Xác nhận thu hồi toàn bộ phiên"
            : "Xác nhận thu hồi quyền truy cập"
        }
        description={
          confirmAction?.kind === "user_sessions"
            ? `Tài khoản "${confirmAction.label}" sẽ bị tăng permission_version và vô hiệu hóa mọi phiên đăng nhập hiện tại ngay lập tức.`
            : `Bạn sắp thu hồi quyền "${confirmAction?.label}". Người dùng sẽ bị chặn trên các yêu cầu tiếp theo và thao tác sẽ được ghi vào nhật ký kiểm toán.`
        }
        confirmLabel={busyId ? "Đang xử lý…" : "Xác nhận thu hồi"}
        cancelLabel="Hủy"
        destructive
        busy={busyId !== null}
        onConfirm={() => void executeConfirmedAction()}
        onClose={() => setConfirmAction(null)}
      />

      <Toast message={toast} onClose={() => setToast("")} />
    </OpsShell>
  );
}
