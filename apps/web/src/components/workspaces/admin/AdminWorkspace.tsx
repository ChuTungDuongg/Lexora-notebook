"use client";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, DataTable, ErrorState, LoadingState, Toast } from "@/components/ui";
import { apiFetch, AuthMeResponse } from "@/lib/api";
import { WorkspaceShell } from "../WorkspaceShell";
type Row = Record<string, string | number | null>;
interface AdminData {
    overview: {
        status: string;
        service_mode: string;
        plans: Row[];
    };
    users: Row[];
    grants: Row[];
    models: Row[];
    releases: Row[];
    logs: Row[];
}
const views = ["Tổng quan", "Người dùng", "Nhân viên và quyền", "Mô hình AI", "Gói và hạn mức", "Phiên bản Desktop", "Nhật ký kiểm toán"];
const labels: Record<string, string> = { active: "Đang hiệu lực", expired: "Đã hết hạn", revoked: "Đã thu hồi", published: "Đã công bố", draft: "Bản nháp", staff: "Nhân viên", admin: "Quản trị viên", user: "Người dùng", allow: "Cho phép", deny: "Từ chối", suspended: "Tạm đình chỉ", disabled: "Vô hiệu hóa", stable: "Ổn định", beta: "Thử nghiệm", internal: "Nội bộ", free: "Free", plus: "Plus", pro: "Pro", ultra: "Ultra" };
const formatTimestamp = (value: unknown) => {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "number") return new Date(value * 1000).toLocaleString("vi-VN");
  const parsed = Date.parse(String(value));
  return Number.isNaN(parsed) ? String(value) : new Date(parsed).toLocaleString("vi-VN");
};
const toneForStatus = (value: unknown) => {
  const s = String(value ?? "");
  if (s === "expired" || s === "suspended") return "warning" as const;
  if (s === "revoked" || s === "deny" || s === "disabled") return "danger" as const;
  if (s === "draft") return "muted" as const;
  return "default" as const;
};
const display = (value: unknown) => labels[String(value)] || String(value ?? "—");
export function AdminWorkspace({ session, logout }: {
    session: AuthMeResponse;
    logout: () => Promise<void>;
}) {
    const [view, setView] = useState(views[0]), [data, setData] = useState<AdminData | null>(null), [error, setError] = useState(""), [toast, setToast] = useState(""), [busy, setBusy] = useState<string | null>(null);
    const load = useCallback(async () => { try {
        const [overview, users, grants, models, releases, logs] = await Promise.all([apiFetch<AdminData["overview"]>("/api/admin/overview"), apiFetch<{
                users: Row[];
            }>("/api/admin/users"), apiFetch<{
                grants: Row[];
            }>("/api/admin/staff-grants"), apiFetch<{
                models: Row[];
            }>("/api/admin/models"), apiFetch<{
                releases: Row[];
            }>("/api/admin/releases"), apiFetch<{
                logs: Row[];
            }>("/api/admin/audit-logs")]);
        setError("");
        setData({ overview, users: users.users, grants: grants.grants, models: models.models, releases: releases.releases, logs: logs.logs });
    }
    catch (e) {
        setData(null);
        setError(e instanceof Error ? e.message : "Không thể tải bảng quản trị.");
    } }, []);
    useEffect(() => { const timer = setTimeout(() => void load(), 0); return () => clearTimeout(timer); }, [load]);
    async function revoke(id: string) { setBusy(id); try {
        await apiFetch(`/api/admin/staff-grants/${encodeURIComponent(id)}/revoke`, { method: "POST", csrfToken: session.csrf_token });
        setToast("Đã thu hồi quyền. Các yêu cầu tiếp theo sẽ áp dụng quyền mới.");
        await load();
    }
    catch (e) {
        setToast(e instanceof Error ? e.message : "Không thể thu hồi quyền.");
    }
    finally {
        setBusy(null);
    } }
    const table = (caption: string, rows: Row[], columns: [
        string,
        string
    ][]) => <DataTable<Row> caption={caption} rows={rows} rowKey={r => String(r.id || r.code || r.name)} columns={columns.map(([key, label]) => ({ key, label, render: r => key === "expires_at" || key === "created_at" || key === "published_at" ? formatTimestamp(r[key]) : key === "status" || key === "decision" ? <Badge tone={toneForStatus(r[key])}>{display(r[key])}</Badge> : display(r[key]) }))}/>;
    if (error)
        return <ErrorState message={error} onRetry={() => void load()}/>;
    if (!data)
        return <LoadingState />;
    return <WorkspaceShell title="Quản trị hệ thống" session={session} logout={logout} items={views} selected={view} onSelect={setView}>
 {view === views[0] && <><section className="lx-hero"><Badge>ĐIỀU HÀNH DỊCH VỤ</Badge><h2>Toàn cảnh Lexora</h2><p>Theo dõi hệ thống, kiểm soát quyền và tra cứu lịch sử thay đổi.</p></section><div className="lx-grid"><section className="lx-card"><h2>Trạng thái dịch vụ</h2><Badge>{data.overview.status === "ok" ? "Hoạt động bình thường" : "Cần kiểm tra"}</Badge><p>Chế độ: {data.overview.service_mode === "demo" ? "Demo" : "Production"}</p></section><section className="lx-card"><h2>Chỉ số mẫu P0</h2><Badge>Dữ liệu mẫu P0</Badge><p>2 tài liệu mẫu · 1 tác vụ mẫu</p><p>Chưa kết nối hệ thống đo lường thực tế.</p></section></div></>}
 {view === views[1] && table("Người dùng", data.users, [["display_name", "Họ tên"], ["email", "Email"], ["role", "Vai trò"], ["status", "Trạng thái"], ["plan_code", "Gói"]])}
 {view === views[2] && <DataTable caption="Nhân viên và quyền truy cập" rows={data.grants} rowKey={r => String(r.id)} columns={[{ key: "user", label: "Nhân viên", render: r => String(data.users.find(u => u.id === r.user_id)?.display_name || r.user_id) }, { key: "scope", label: "Phạm vi", render: r => displayScope(String(r.scope)) }, { key: "expires_at", label: "Hết hạn", render: r => new Date(Number(r.expires_at) * 1000).toLocaleString("vi-VN") }, { key: "status", label: "Trạng thái", render: r => <Badge tone={toneForStatus(r.status)}>{display(r.status)}</Badge> }, { key: "action", label: "Thao tác", render: r => <Button variant="secondary" disabled={r.status !== "active" || busy !== null} onClick={() => void revoke(String(r.id))}>{busy === r.id ? "Đang thu hồi…" : "Thu hồi quyền"}</Button> }]}/>}
 {view === views[3] && table("Ánh xạ mô hình AI", data.models, [["name", "Tên hiển thị"], ["model", "Mã mô hình"]])}
 {view === views[4] && <><Badge>Hạn mức đề xuất P0 · Theo tầm nhìn sản phẩm</Badge>{table("Gói và hạn mức mỗi tháng", data.overview.plans, [["name", "Gói"], ["tokens", "Tổng token"], ["pro_tokens", "Lexora AI Pro"], ["ultra_tokens", "Lexora AI Ultra"]])}</>}
 {view === views[5] && table("Toàn bộ bản phát hành Desktop", data.releases, [["version", "Phiên bản"], ["os", "Hệ điều hành"], ["arch", "Kiến trúc"], ["channel", "Kênh"], ["status", "Trạng thái"], ["published_at", "Công bố"]])}
 {view === views[6] && table("Nhật ký kiểm toán gần đây", data.logs, [["created_at", "Thời điểm"], ["actor_user_id", "Người thực hiện"], ["action", "Hành động"], ["resource", "Tài nguyên"], ["decision", "Quyết định"], ["reason", "Lý do"]])}
 <Toast message={toast} onClose={() => setToast("")}/></WorkspaceShell>;
}
export function displayScope(scope: string) { return ({ support_tickets: "Yêu cầu hỗ trợ", ops_queue: "Hàng đợi tác vụ", ops_alerts: "Cảnh báo vận hành", eval_samples: "Đánh giá mẫu" } as Record<string, string>)[scope] || scope; }
