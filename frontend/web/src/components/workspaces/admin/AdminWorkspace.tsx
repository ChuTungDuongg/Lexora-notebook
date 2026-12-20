"use client";
import { workspaceText } from "@/lib/workspace-copy";
import { useLocale } from "@/lib/i18n";

import { useCallback, useEffect, useState } from "react";
import {
  Badge,
  Button,
  ConfirmDialog,
  ErrorState,
  LoadingState,
  Toast,
} from "@/components/ui";
import { AuthMeResponse, apiFetch } from "@/lib/api";
import { formatTimestamp } from "@/lib/utils";
import { AdminShell, ADMIN_VIEWS } from "./AdminShell";
import { AdminOpsPanel, OpsTable } from "./AdminOpsPanel";
import { FinOpsWorkspace, type FinOpsTabId } from "./FinOpsWorkspace";
import {
  CategoryBreakdownCard,
  SegmentedBarCard,
  TickBarMetric,
  VerticalPillBarCard,
} from "./OpsCharts";

type Row = Record<string, unknown>;
type AdminData = {
  telemetry?: Record<string, number | Row[]>;
  status?: string;
  service_mode?: string;
  plans?: Row[];
  users?: Row[];
  grants?: Row[];
  models?: Row[];
  releases?: Row[];
  logs?: Row[];
  items?: Row[];
};
const FINOPS_VIEWS: FinOpsTabId[] = [
  "finops",
  "finops-explorer",
  "finops-quota",
  "finops-budgets",
  "finops-ledger",
];
const OPS = [...FINOPS_VIEWS, "mlops", "monitoring", "provider-keys"];
const TELEMETRY: Record<string, string> = {
  total_users: "Tổng tài khoản",
  active_users: "Tài khoản hoạt động",
  total_notebooks: "Notebook",
  total_documents: "Tài liệu PDF",
  total_versions: "Phiên bản tài liệu",
  active_staff_grants: "Quyền nhân viên hiệu lực",
  total_releases: "Phiên bản Desktop",
  audit_total: "Sự kiện kiểm toán",
  audit_denials: "Sự kiện từ chối",
  recent_denials: "Từ chối truy cập gần đây",
};
const COLUMNS: Record<string, string[]> = {
  users: ["display_name", "email", "role", "status", "plan_code"],
  "staff-grants": ["user_id", "scope", "expires_at", "status"],
  "resource-grants": [
    "grantee_user_id",
    "resource_type",
    "resource_id",
    "expires_at",
    "revoked_at",
  ],
  models: ["name", "provider", "model_id", "enabled", "minimum_plan"],
  releases: ["version", "os", "arch", "channel", "status", "download_url"],
  "audit-logs": [
    "created_at",
    "actor_user_id",
    "action",
    "resource",
    "decision",
    "reason",
  ],
  feedback: ["ticket_id", "category", "text", "status", "created_at"],
};
const COLUMN_TITLES: Record<string,string>={display_name:"Họ tên",email:"Email",role:"Vai trò",status:"Trạng thái",plan_code:"Gói",user_id:"Tài khoản",scope:"Phạm vi",expires_at:"Hết hạn",grantee_user_id:"Tài khoản nhận quyền",resource_type:"Loại tài nguyên",resource_id:"Tài nguyên",revoked_at:"Thu hồi lúc",ticket_id:"Mã ticket",category:"Phân loại",text:"Nội dung góp ý",created_at:"Thời gian"};
export function displayScope(scope: string): string {
  return (
    (
      {
        support_tickets: "Yêu cầu hỗ trợ",
        ops_queue: "Hàng đợi tác vụ",
        ops_alerts: "Cảnh báo vận hành",
        eval_samples: "Đánh giá mẫu",
      } as Record<string, string>
    )[scope] || scope
  );
}

export function AdminWorkspace({
  session,
  logout,
}: {
  session: AuthMeResponse;
  logout: () => Promise<void>;
}) {
  const { locale } = useLocale();
  const t = (text: string) => workspaceText(locale, text);
  const [view, setView] = useState("");
  const [data, setData] = useState<AdminData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState(0);
  const [search, setSearch] = useState("");
  const [decision, setDecision] = useState("");
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState("");
  const [confirm, setConfirm] = useState<{
    id: string;
    kind: string;
    label: string;
  } | null>(null);
  const [editingModel, setEditingModel] = useState<{
    name: string;
    model: string;
    provider: string;
  } | null>(null);
  useEffect(() => {
    const read = () => {
      const next = new URLSearchParams(window.location.search).get("view");
      setView(ADMIN_VIEWS.some((v) => v.id === next) ? next! : "overview");
      setSearch("");
      setPage(0);
    };
    const timer = setTimeout(read, 0);
    window.addEventListener("popstate", read);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("popstate", read);
    };
  }, []);
  const select = (next: string) => {
    window.history.pushState(null, "", `/admin?view=${next}`);
    setView(next);
    setSearch("");
    setPage(0);
  };
  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!view) return;
      if (OPS.includes(view)) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setError("");
      setData(null);
      try {
        const res = await apiFetch<AdminData>(
          `/api/admin/${view === "plans" ? "overview" : view}`,
          { signal },
        );
        if (!signal?.aborted) {
          setData(res);
          setLastUpdated(Math.floor(Date.now() / 1000));
        }
      } catch (e) {
        if (!signal?.aborted)
          setError(
            e instanceof Error ? e.message : "Không thể tải bảng quản trị.",
          );
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [view],
  );
  useEffect(() => {
    const c = new AbortController();
    const timer = setTimeout(() => void load(c.signal), 0);
    return () => {
      clearTimeout(timer);
      c.abort();
    };
  }, [load, revision]);
  const execute = async () => {
    if (!confirm) return;
    setBusy(true);
    try {
      const path =
        confirm.kind === "users"
          ? `/api/admin/users/${encodeURIComponent(confirm.id)}/revoke-sessions`
          : `/api/admin/${confirm.kind}/${encodeURIComponent(confirm.id)}/revoke`;
      await apiFetch(path, { method: "POST", csrfToken: session.csrf_token });
      setToast(
        "Đã thu hồi. Quyền được áp dụng ngay và thao tác đã ghi kiểm toán.",
      );
      setConfirm(null);
      await load();
    } catch (e) {
      setToast(e instanceof Error ? e.message : "Không thể thu hồi quyền.");
    } finally {
      setBusy(false);
    }
  };
  const saveModelMapping = async () => {
    if (!editingModel) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ models: Row[] }>("/api/admin/models/mapping", {
        method: "POST",
        body: JSON.stringify(editingModel),
        csrfToken: session.csrf_token,
      });
      setData((prev) => (prev ? { ...prev, models: res.models } : prev));
      setToast(
        locale === "vi"
          ? `Đã cập nhật ánh xạ ${editingModel.name} → ${editingModel.model} và ghi kiểm toán.`
          : `Updated mapping ${editingModel.name} → ${editingModel.model} (audited).`,
      );
      setEditingModel(null);
    } catch (e) {
      setToast(
        e instanceof Error
          ? e.message
          : locale === "vi"
            ? "Không thể cập nhật ánh xạ mô hình."
            : "Failed to update model mapping.",
      );
    } finally {
      setBusy(false);
    }
  };
  const key =
    view === "resource-grants" || view === "staff-grants"
      ? "grants"
      : view === "audit-logs"
        ? "logs"
        : view === "feedback"
          ? "items"
          : view;
  const rows = (data?.[key as keyof AdminData] as Row[] | undefined) ?? [];
  const filtered = Array.isArray(rows)
    ? rows.filter(
        (row) =>
          (!decision || row.decision === decision) &&
          (!search ||
            Object.values(row).some((v) =>
              String(v ?? "")
                .toLocaleLowerCase()
                .includes(search.toLocaleLowerCase()),
            )),
      )
    : [];
  const paged = filtered.slice(page * 20, (page + 1) * 20);
  return (
    <AdminShell
      session={session}
      view={view}
      onSelect={select}
      onRefresh={() => setRevision((v) => v + 1)}
      refreshing={loading}
      logout={logout}
    >
      {FINOPS_VIEWS.includes(view as FinOpsTabId) ? (
        <FinOpsWorkspace
          key={`${view}-${revision}`}
          tab={view as FinOpsTabId}
          onNavigate={select}
        />
      ) : OPS.includes(view) ? (
        <AdminOpsPanel
          key={`${view}-${revision}`}
          view={view}
          csrfToken={session.csrf_token}
        />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : loading || !data ? (
        <LoadingState />
      ) : (
        <>
          {view === "overview" ? (
            <>
              <div className="flex flex-wrap gap-3 text-xs text-ink-muted">
                <Badge>
                  {data.status === "ok"
                    ? t("API hoạt động")
                    : (data.status ?? t("Chưa biết"))}
                </Badge>
                <span>{locale === "vi" ? "Chế độ" : "Mode"}: {data.service_mode}</span>
                <span>{locale === "vi" ? "Cập nhật" : "Updated"}: {formatTimestamp(lastUpdated, locale)}</span>
              </div>
              {(() => {
                const tel = data.telemetry ?? {};
                const n = (k: string) => (typeof tel[k] === "number" ? (tel[k] as number) : 0);
                const totalUsers = n("total_users");
                const activeUsers = n("active_users");
                const auditTotal = n("audit_total");
                const auditDenials = n("audit_denials");
                const auditAllows = Math.max(0, auditTotal - auditDenials);
                const resourceItems = [
                  { label: t("Tài khoản"), value: totalUsers, color: "#2563EB" },
                  { label: t("Notebook"), value: n("total_notebooks"), color: "#6366F1" },
                  { label: t("Tài liệu PDF"), value: n("total_documents"), color: "#0EA5E9" },
                  { label: t("Phiên bản"), value: n("total_versions"), color: "#10B981" },
                  { label: t("Quyền NV"), value: n("active_staff_grants"), color: "#F59E0B" },
                ];
                return (
                  <div className="grid gap-4 lg:grid-cols-12">
                    <div className="space-y-4 lg:col-span-5">
                      <TickBarMetric
                        title={t("Tỷ lệ tài khoản đang hoạt động")}
                        valueLabel={
                          totalUsers > 0 ? `${Math.round((activeUsers / totalUsers) * 100)}%` : "0%"
                        }
                        sublabel={`${activeUsers}/${totalUsers}`}
                        ratio={totalUsers > 0 ? activeUsers / totalUsers : 0}
                        accentColor="#2563EB"
                      />
                      <SegmentedBarCard
                        title={t("Tỷ lệ kiểm toán truy cập")}
                        unit="events"
                        segments={[
                          { label: t("Cho phép"), value: auditAllows, color: "#10B981" },
                          { label: t("Từ chối"), value: auditDenials, color: "#EF4444" },
                        ]}
                      />
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2 lg:col-span-7">
                      <VerticalPillBarCard
                        title={t("Phân bổ thực thể hệ thống")}
                        items={resourceItems}
                      />
                      <CategoryBreakdownCard
                        title={t("Tỷ trọng tài nguyên")}
                        items={resourceItems}
                      />
                    </div>
                  </div>
                );
              })()}
              <div className="grid grid-cols-2 gap-4 xl:grid-cols-3">
                {(() => {
                  const tel = data.telemetry ?? {};
                  const numericEntries = Object.entries(tel).filter(
                    ([, value]) => typeof value === "number",
                  ) as [string, number][];
                  const maxVal = Math.max(1, ...numericEntries.map(([, v]) => v));
                  const totalUsers = typeof tel.total_users === "number" ? tel.total_users : 0;
                  const auditTotal = typeof tel.audit_total === "number" ? tel.audit_total : 0;
                  const palette: Record<string, string> = {
                    total_users: "#2563EB",
                    active_users: "#10B981",
                    total_notebooks: "#6366F1",
                    total_documents: "#0EA5E9",
                    total_versions: "#14B8A6",
                    active_staff_grants: "#F59E0B",
                    total_releases: "#8B5CF6",
                    audit_total: "#2563EB",
                    audit_denials: "#EF4444",
                  };
                  return numericEntries.map(([k, v]) => {
                    const color = palette[k] ?? "#2563EB";
                    const ratio =
                      k === "active_users" && totalUsers > 0
                        ? v / totalUsers
                        : k === "audit_denials" && auditTotal > 0
                          ? v / auditTotal
                          : v / maxVal;
                    const pct = Math.max(0, Math.min(100, Math.round(ratio * 100)));
                    const r = 18;
                    const circ = 2 * Math.PI * r;
                    const dash = (pct / 100) * circ;
                    return (
                      <section
                        key={k}
                        className="flex items-center justify-between gap-4 rounded-2xl border border-border bg-surface p-5 shadow-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium text-ink-muted">
                            {t(TELEMETRY[k] ?? k)}
                          </p>
                          <p
                            className="mt-2 font-mono text-3xl font-semibold"
                            style={{ color }}
                          >
                            {v.toLocaleString("vi-VN")}
                          </p>
                          <div className="mt-3 h-1.5 w-full max-w-[140px] overflow-hidden rounded-full bg-border/60">
                            <div
                              className="h-full rounded-full transition-all"
                              style={{ width: `${Math.max(6, pct)}%`, backgroundColor: color }}
                            />
                          </div>
                        </div>
                        <div className="relative h-12 w-12 shrink-0" aria-hidden="true">
                          <svg viewBox="0 0 44 44" className="h-full w-full -rotate-90">
                            <circle
                              cx="22"
                              cy="22"
                              r={r}
                              fill="none"
                              stroke="var(--color-border)"
                              strokeWidth="4.5"
                              opacity="0.5"
                            />
                            <circle
                              cx="22"
                              cy="22"
                              r={r}
                              fill="none"
                              stroke={color}
                              strokeWidth="4.5"
                              strokeDasharray={`${dash} ${circ}`}
                              strokeLinecap="round"
                            />
                          </svg>
                          <span className="absolute inset-0 flex items-center justify-center font-mono text-[10px] font-semibold text-ink-secondary">
                            {pct}%
                          </span>
                        </div>
                      </section>
                    );
                  });
                })()}
              </div>
              <p className="text-sm text-ink-muted">
                Số liệu đếm từ cơ sở dữ liệu. Mở FinOps và Monitoring để xem
                khoảng đo và chi tiết vận hành.
              </p>
            </>
          ) : null}
          {view === "plans" ? (
            <section className="overflow-hidden rounded-2xl border border-border bg-surface">
              <p className="border-b border-border p-4 text-sm text-ink-muted">
                {t("Cấu hình gói hiện có; thanh toán chưa được kích hoạt.")}
              </p>
              <OpsTable rows={data.plans ?? []} />
            </section>
          ) : null}
          {view === "models" ? (
            <div className="space-y-5">
              <div className="rounded-2xl border border-primary/20 bg-primary-soft/60 px-4 py-3 text-xs text-ink-secondary">
                {locale === "vi"
                  ? "Ánh xạ tên mô hình trong Lexora sang mã mô hình thực tế của nhà cung cấp (OpenAI / Luna). Khi có model mới ra mắt, Admin đổi mã tại đây mà không cần sửa code — mọi thay đổi đều được ghi nhật ký kiểm toán."
                  : "Map Lexora model slots to live provider model IDs (e.g. OpenAI). Update mappings here whenever a new model launches without code deploys; every change is audited."}
              </div>

              <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
                <div className="divide-y divide-border">
                  {(data.models ?? []).map((m) => {
                    const slotName = String(m.name ?? "");
                    const curModel = String(m.model ?? "");
                    const curProvider = String(m.provider ?? "OpenAI");
                    const minPlan = String(m.minimum_plan ?? "Free");
                    const isEditing = editingModel?.name === slotName;
                    return (
                      <div key={slotName} className="p-5">
                        <div className="flex flex-wrap items-center justify-between gap-4">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2">
                              <span className="text-base font-semibold text-ink">
                                {slotName}
                              </span>
                              <Badge>{minPlan}</Badge>
                              <Badge tone="muted">{curProvider}</Badge>
                            </div>
                            <p className="text-xs text-ink-muted">
                              {locale === "vi" ? "Đang ánh xạ sang:" : "Mapped to:"}{" "}
                              <code className="rounded bg-canvas px-1.5 py-0.5 font-mono font-semibold text-primary">
                                {curModel}
                              </code>
                              {m.updated_at ? (
                                <span className="ml-2 font-mono text-[11px]">
                                  · {formatTimestamp(Number(m.updated_at), locale)}
                                </span>
                              ) : null}
                            </p>
                          </div>

                          {!isEditing ? (
                            <Button
                              variant="secondary"
                              onClick={() =>
                                setEditingModel({
                                  name: slotName,
                                  model: curModel,
                                  provider: curProvider,
                                })
                              }
                            >
                              {locale === "vi" ? "Đổi ánh xạ" : "Edit mapping"}
                            </Button>
                          ) : null}
                        </div>

                        {isEditing && editingModel ? (
                          <div className="mt-4 space-y-3 rounded-xl border border-primary/30 bg-canvas/60 p-4 text-xs">
                            <div className="grid gap-3 sm:grid-cols-2">
                              <label className="grid gap-1 font-medium text-ink-muted">
                                <span>{locale === "vi" ? "Nhà cung cấp (Provider)" : "Provider"}</span>
                                <select
                                  value={editingModel.provider}
                                  onChange={(e) =>
                                    setEditingModel({
                                      ...editingModel,
                                      provider: e.target.value,
                                    })
                                  }
                                  className="h-9 rounded-lg border border-border bg-surface px-2.5 text-xs text-ink outline-none focus:border-primary"
                                >
                                  <option value="OpenAI">OpenAI</option>
                                  <option value="Luna">Luna</option>
                                  <option value="VinAI">VinAI (Offline)</option>
                                  <option value="Custom">Custom / Self-hosted</option>
                                </select>
                              </label>
                              <label className="grid gap-1 font-medium text-ink-muted">
                                <span>
                                  {locale === "vi"
                                    ? "Mã mô hình mới (nhập tự do hoặc chọn gợi ý)"
                                    : "Target model ID (custom or preset)"}
                                </span>
                                <input
                                  value={editingModel.model}
                                  onChange={(e) =>
                                    setEditingModel({
                                      ...editingModel,
                                      model: e.target.value,
                                    })
                                  }
                                  placeholder="vd: gpt-6.3-nova, gpt-5.4..."
                                  className="h-9 rounded-lg border border-border bg-surface px-3 font-mono text-xs text-ink outline-none focus:border-primary"
                                />
                              </label>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[11px] text-ink-muted">
                                {locale === "vi" ? "Gợi ý nhanh:" : "Quick presets:"}
                              </span>
                              {[
                                "gpt-6-luna",
                                "gpt-6.1-terra",
                                "gpt-6.2-sol",
                                "gpt-5.4",
                                "gpt-5.4-mini",
                                "gpt-4.1",
                              ].map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() =>
                                    setEditingModel({
                                      ...editingModel,
                                      model: preset,
                                    })
                                  }
                                  className="rounded-md border border-border bg-surface px-2 py-0.5 font-mono text-[11px] text-ink-secondary transition-colors hover:border-primary/50 hover:text-primary"
                                >
                                  {preset}
                                </button>
                              ))}
                            </div>

                            <div className="flex items-center justify-end gap-2 pt-1">
                              <Button
                                variant="secondary"
                                disabled={busy}
                                onClick={() => setEditingModel(null)}
                              >
                                {locale === "vi" ? "Hủy" : "Cancel"}
                              </Button>
                              <Button
                                disabled={busy || !editingModel.model.trim()}
                                onClick={() => void saveModelMapping()}
                              >
                                {locale === "vi" ? "Lưu ánh xạ" : "Save mapping"}
                              </Button>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : null}
          {view !== "overview" && view !== "plans" && view !== "models" ? (
            <section className="overflow-hidden rounded-2xl border border-border bg-surface">
              <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
                <input
                  aria-label={
                    view === "users"
                      ? t("Tìm người dùng")
                      : view === "audit-logs"
                        ? t("Tìm trong nhật ký kiểm toán")
                        : t("Tìm trong bảng")
                  }
                  placeholder={t("Tìm tài khoản, trạng thái, hành động…")}
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(0);
                  }}
                  className="min-w-0 flex-1 rounded-lg border border-border bg-surface-muted px-3 py-2 text-sm"
                />
                {view === "audit-logs" ? (
                  <select
                    aria-label={t("Kết quả kiểm toán")}
                    value={decision}
                    onChange={(e) => {
                      setDecision(e.target.value);
                      setPage(0);
                    }}
                    className="rounded-lg border border-border bg-surface p-2 text-sm"
                  >
                    <option value="">{t("Tất cả kết quả")}</option>
                    <option value="allow">{t("Cho phép")}</option>
                    <option value="deny">{t("Từ chối")}</option>
                  </select>
                ) : null}
                <span className="text-xs text-ink-muted">
                  {filtered.length} {locale === "vi" ? "bản ghi" : "records"}
                </span>
              </div>
              {view === "users" ||
              view === "staff-grants" ||
              view === "resource-grants" ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <caption className="sr-only">
                      {t(ADMIN_VIEWS.find((v) => v.id === view)?.label ?? "")}
                    </caption>
                    <thead>
                      <tr className="border-b border-border bg-surface-muted">
                        {(COLUMNS[view] ?? []).map((k) => (
                          <th key={k} className="whitespace-nowrap px-4 py-3">
                            {t(COLUMN_TITLES[k] ?? k)}
                          </th>
                        ))}
                        <th className="px-4 py-3">{t("Thao tác")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {paged.map((row, index) => (
                        <tr
                          key={String(row.id ?? index)}
                          className="border-b border-border last:border-0"
                        >
                          {(COLUMNS[view] ?? []).map((k) => (
                            <td
                              key={k}
                              className="max-w-64 break-words px-4 py-3 text-ink-secondary"
                            >
                              {k.endsWith("_at")
                                ? formatTimestamp(row[k] as number, "vi")
                                : k === "scope"
                                  ? t(displayScope(String(row[k])))
                                  : String(row[k] ?? "—")}
                            </td>
                          ))}
                          <td className="px-4 py-3">
                            <Button
                              variant="secondary"
                              disabled={
                                busy ||
                                row.id === session.user.id ||
                                (view !== "users" &&
                                  (row.status === "revoked" ||
                                    row.status === "expired" ||
                                    !!row.revoked_at))
                              }
                              onClick={() =>
                                setConfirm({
                                  id: String(row.id),
                                  kind: view,
                                  label: String(
                                    row.display_name ??
                                      row.user_id ??
                                      row.grantee_user_id ??
                                      row.id,
                                  ),
                                })
                              }
                            >
                              {view === "users"
                                ? t("Thu hồi phiên")
                                : t("Thu hồi quyền")}
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!paged.length ? (
                    <p className="p-6 text-center text-sm text-ink-muted">
                      {t("Chưa có bản ghi phù hợp.")}
                    </p>
                  ) : null}
                </div>
              ) : (
                <OpsTable
                  rows={paged}
                  caption={t(ADMIN_VIEWS.find((v) => v.id === view)?.label ?? "")}
                  columns={view === "models" ? undefined : COLUMNS[view]}
                />
              )}
              <div className="flex items-center justify-end gap-3 p-3 text-xs">
                <span>
                  {t("Trang")} {page + 1} /{" "}
                  {Math.max(1, Math.ceil(filtered.length / 20))}
                </span>
                <Button
                  variant="secondary"
                  disabled={page === 0}
                  onClick={() => setPage(page - 1)}
                >
                  {t("Trước")}
                </Button>
                <Button
                  variant="secondary"
                  disabled={(page + 1) * 20 >= filtered.length}
                  onClick={() => setPage(page + 1)}
                >
                  {t("Sau")}
                </Button>
              </div>
            </section>
          ) : null}
        </>
      )}
      <ConfirmDialog
        open={!!confirm}
        title={
          confirm?.kind === "users"
            ? t("Xác nhận thu hồi toàn bộ phiên")
            : t("Xác nhận thu hồi quyền truy cập")
        }
        description={`Thu hồi quyền hoặc phiên của “${confirm?.label}”. Thao tác có hiệu lực ngay trên yêu cầu tiếp theo và được ghi vào nhật ký kiểm toán.`}
        confirmLabel={busy ? t("Đang xử lý…") : t("Xác nhận thu hồi")}
        cancelLabel={t("Hủy")}
        destructive
        busy={busy}
        onConfirm={() => void execute()}
        onClose={() => setConfirm(null)}
      />
      <Toast message={toast} onClose={() => setToast("")} />
    </AdminShell>
  );
}
