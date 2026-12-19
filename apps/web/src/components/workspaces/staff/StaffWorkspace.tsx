"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Lock,
  Search,
  ShieldCheck,
} from "lucide-react";
import { Badge, Button, EmptyState, ErrorState, LoadingState, Toast } from "@/components/ui";
import { AuthMeResponse, apiFetch } from "@/lib/api";
import { useLocale } from "@/lib/i18n";
import { cn, formatTimestamp } from "@/lib/utils";
import { StaffTaskDetails } from "./StaffTaskDetails";
import { OpsShell } from "../shared/OpsShell";

interface Grant {
  id: string;
  scope: string;
  expires_at: number;
}

interface TaskItem {
  id: string;
  status: string;
  is_sample_data?: boolean;
}

interface StaffData {
  active_grants: Grant[];
  sections: Record<string, TaskItem[]>;
}

const SCOPE_NAMES: Record<string, string> = {
  support_tickets: "Yêu cầu hỗ trợ",
  ops_queue: "Hàng đợi tác vụ",
  ops_alerts: "Cảnh báo vận hành",
  eval_samples: "Kết quả đánh giá mẫu",
};

export function StaffWorkspace({
  session,
  logout,
}: {
  session: AuthMeResponse;
  logout: () => Promise<void>;
}) {
  const { locale } = useLocale();
  const [data, setData] = useState<StaffData | null>(null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState("");
  const [busy, setBusy] = useState(false);
  const [selectedTask,setSelectedTask]=useState<{scope:string;id:string}|null>(null);
  const [acks, setAcks] = useState<string[]>([]);
  const [activeScope, setActiveScope] = useState<string>("all");
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const next = await apiFetch<StaffData>("/api/staff/workspace");
      setData(next);
      setError("");
    } catch (err: unknown) {
      setData(null);
      setError(err instanceof Error ? err.message : "Không thể kiểm tra quyền vận hành.");
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const initial = setTimeout(() => {
      void load();
    }, 0);
    const timer = setInterval(() => void load(), 30000);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
    };
  }, [load]);

  useEffect(() => {
    if (!data?.active_grants.length) return;
    const deadline = Math.min(...data.active_grants.map((g) => g.expires_at)) * 1000;
    const timer = setTimeout(() => {
      setData(null);
      void load();
    }, Math.min(Math.max(0, deadline - Date.now()), 2147483647));
    return () => clearTimeout(timer);
  }, [data, load]);

  async function ack(id: string) {
    setBusy(true);
    try {
      await apiFetch(`/api/staff/alerts/${encodeURIComponent(id)}/ack`, {
        method: "POST",
        csrfToken: session.csrf_token,
      });
      setAcks((prev) => [...prev, id]);
      setToast("Đã xác nhận cảnh báo và ghi nhật ký kiểm toán.");
    } catch (err: unknown) {
      setData(null);
      setError(err instanceof Error ? err.message : "Quyền truy cập đã thay đổi.");
    } finally {
      setBusy(false);
    }
  }

  const scopeKeys = useMemo(() => (data ? Object.keys(data.sections) : []), [data]);

  const totalTasks = useMemo(() => {
    if (!data) return 0;
    return Object.values(data.sections).reduce((sum, list) => sum + list.length, 0);
  }, [data]);

  const nearestExpiry = useMemo(() => {
    if (!data?.active_grants.length) return null;
    return Math.min(...data.active_grants.map((g) => g.expires_at));
  }, [data]);

  const visibleEntries = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return Object.entries(data.sections)
      .sort(([a],[b]) => Number(b === "ops_alerts")-Number(a === "ops_alerts"))
      .filter(([scope]) => activeScope === "all" || scope === activeScope)
      .map(([scope, rows]) => ({
        scope,
        rows: q
          ? rows.filter(
              (r) =>
                r.id.toLowerCase().includes(q) ||
                r.status.toLowerCase().includes(q) ||
                (SCOPE_NAMES[scope] || scope).toLowerCase().includes(q),
            )
          : rows,
      }));
  }, [data, activeScope, search]);

  if (error) {
    return (
      <OpsShell
        workspaceLabel={locale === "vi" ? "Vận hành" : "Staff"}
        session={session}
        tabs={[]}
        activeTab=""
        onSelectTab={() => {}}
        onRefresh={() => void load()}
        refreshing={refreshing}
        logout={logout}
        subtoolbarLeft={
          <span className="inline-flex items-center gap-1.5 font-medium text-danger">
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Quyền vận hành không hiệu lực</span>
          </span>
        }
      >
        <div className="mx-auto max-w-2xl rounded-2xl border border-danger/30 bg-surface p-6">
          <h1 className="mb-3 text-lg font-semibold text-ink">Quyền vận hành bị từ chối</h1>
          <ErrorState message={error} onRetry={() => void load()} />
        </div>
      </OpsShell>
    );
  }

  if (!data) {
    return (
      <div className="min-h-dvh bg-canvas p-6">
        <LoadingState />
      </div>
    );
  }

  const tabs = [
    { id: "all", label: "Tất cả công việc", badge: totalTasks },
    ...scopeKeys.map((scope) => ({
      id: scope,
      label: SCOPE_NAMES[scope] || scope,
      badge: data.sections[scope]?.length ?? 0,
    })),
  ];

  return (
    <OpsShell
      workspaceLabel={locale === "vi" ? "Vận hành" : "Staff"}
      session={session}
      tabs={tabs}
      activeTab={activeScope}
      onSelectTab={setActiveScope}
      onRefresh={() => void load()}
      refreshing={refreshing}
      logout={logout}
      subtoolbarLeft={
        <>
          <span className="inline-flex items-center gap-1.5 font-medium text-ink">
            <ShieldCheck className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            <span>{data.active_grants.length} phạm vi quyền đang hiệu lực</span>
          </span>
          {nearestExpiry ? (
            <>
              <span className="text-border-strong">|</span>
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3 w-3" aria-hidden="true" />
                Hết hạn sớm nhất:{" "}
                <strong className="font-mono text-ink">
                  {formatTimestamp(nearestExpiry, locale)}
                </strong>
              </span>
            </>
          ) : null}
          <span className="hidden text-border-strong md:inline">|</span>
          <span className="hidden items-center gap-1 md:inline-flex">
            <Lock className="h-3 w-3 text-primary" aria-hidden="true" />
            Không hiển thị nội dung PDF riêng tư của người dùng
          </span>
        </>
      }
    >
      <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
        {/* Top Summary Strip */}
        <div className="grid grid-cols-1 divide-y divide-border border-b border-border lg:grid-cols-12 lg:divide-x lg:divide-y-0">
          <div className="p-5 lg:col-span-5">
            <h1 className="text-lg font-semibold tracking-tight text-ink">Công việc được giao</h1>
            <p className="mt-1 text-xs text-ink-secondary">
              Chỉ hiển thị hạng mục thuộc phạm vi công việc đã được máy chủ cấp quyền và còn thời hạn.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Badge tone="muted">Dữ liệu mẫu P0</Badge>
              <Button
                variant="secondary"
                onClick={() => void load()}
                className="!min-h-8 !px-3 !py-1 !text-xs"
              >
                Kiểm tra lại quyền
              </Button>
            </div>
          </div>

          <div className="p-5 lg:col-span-7">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
              Quyền và thời hạn hiện tại
            </p>
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {data.active_grants.map((grant) => (
                <div
                  key={grant.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-border bg-surface-muted px-3 py-2 text-xs"
                >
                  <Badge>{SCOPE_NAMES[grant.scope] || grant.scope}</Badge>
                  <time
                    dateTime={new Date(grant.expires_at * 1000).toISOString()}
                    className="font-mono text-[11px] text-ink-muted"
                  >
                    {formatTimestamp(grant.expires_at, locale)}
                  </time>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Inline Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface-muted/60 px-5 py-3">
          <p className="text-xs font-medium text-ink-secondary">
            {totalTasks} hạng mục thuộc phạm vi cho phép · {acks.length} đã xác nhận
          </p>
          <div className="relative min-w-[200px]">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Tìm mã công việc"
              placeholder="Tìm mã phiếu hoặc trạng thái…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-8 w-full rounded-lg border border-border bg-surface pl-8 pr-3 text-xs text-ink focus:border-primary focus:outline-none"
            />
          </div>
        </div>

        {/* Scoped Operational Tables */}
        <div className="divide-y divide-border">
          {visibleEntries.map(({ scope, rows }) => (
            <section key={scope} className="p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-ink">
                    {SCOPE_NAMES[scope] || scope}
                  </h2>
                  <Badge tone="muted">{rows.length}</Badge>
                </div>
                {scope === "support_tickets" ? (
                  <Badge tone="muted">Không hiển thị nội dung PDF riêng tư</Badge>
                ) : null}
              </div>

              <div className="overflow-x-auto rounded-xl border border-border">
                <table className="w-full border-collapse text-left text-xs">
                  <caption className="sr-only">{SCOPE_NAMES[scope] || scope}</caption>
                  <thead>
                    <tr className="border-b border-border bg-surface-muted text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                      <th scope="col" className="px-4 py-2.5">Mã công việc</th>
                      <th scope="col" className="px-4 py-2.5">Phạm vi</th>
                      <th scope="col" className="px-4 py-2.5">Trạng thái</th>
                      {scope === "ops_alerts" ? (
                        <th scope="col" className="px-4 py-2.5 text-right">Thao tác</th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {rows.map((row) => {
                      const isAcked = acks.includes(row.id);
                      return (
                        <tr key={row.id} className="hover:bg-canvas/60">
                          <td className="px-4 py-3 font-mono font-semibold text-ink"><button className="min-h-9 text-primary underline underline-offset-4" onClick={()=>setSelectedTask({scope,id:row.id})} aria-label={`${locale === "vi" ? "Mở công việc" : "Open task"} ${row.id}`}>{row.id}</button></td>
                          <td className="px-4 py-3 text-ink-secondary">
                            {SCOPE_NAMES[scope] || scope}
                          </td>
                          <td className="px-4 py-3">
                            <Badge tone={isAcked ? "default" : "warning"}>
                              {isAcked ? (
                                <span className="inline-flex items-center gap-1">
                                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                  Đã xác nhận
                                </span>
                              ) : (
                                row.status
                              )}
                            </Badge>
                          </td>
                          {scope === "ops_alerts" ? (
                            <td className="px-4 py-3 text-right">
                              <Button
                                disabled={busy || isAcked}
                                onClick={() => void ack(row.id)}
                                className={cn("!min-h-8 !px-3 !py-1 !text-xs")}
                              >
                                {isAcked ? "Đã xác nhận" : "Xác nhận cảnh báo"}
                              </Button>
                            </td>
                          ) : null}
                        </tr>
                      );
                    })}
                    {!rows.length ? (
                      <tr>
                        <td
                          colSpan={scope === "ops_alerts" ? 4 : 3}
                          className="px-4 py-6 text-center text-ink-muted"
                        >
                          Không có mục nào khớp bộ lọc.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </section>
          ))}

          {!scopeKeys.length ? (
            <EmptyState message="Chưa có công việc thuộc phạm vi được cấp." />
          ) : null}
        </div>
      </div>

      {selectedTask && data.sections[selectedTask.scope]?.some(row=>row.id===selectedTask.id) ? <StaffTaskDetails id={selectedTask.id} scope={selectedTask.scope} scopeLabel={SCOPE_NAMES[selectedTask.scope]} status={data.sections[selectedTask.scope]?.find(row=>row.id===selectedTask.id)?.status ?? ""} busy={busy} acknowledged={acks.includes(selectedTask.id)} onAck={()=>void ack(selectedTask.id)} onClose={()=>setSelectedTask(null)}/> : null}
      <Toast message={toast} onClose={() => setToast("")} />
    </OpsShell>
  );
}
