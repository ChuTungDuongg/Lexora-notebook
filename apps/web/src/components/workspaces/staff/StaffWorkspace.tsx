"use client";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, DataTable, EmptyState, ErrorState, LoadingState, Toast } from "@/components/ui";
import { apiFetch, AuthMeResponse } from "@/lib/api";
import { WorkspaceShell } from "../WorkspaceShell";
interface Grant {
    id: string;
    scope: string;
    expires_at: number;
}
interface Task {
    id: string;
    status: string;
}
interface Data {
    active_grants: Grant[];
    sections: Record<string, Task[]>;
}
const names: Record<string, string> = { support_tickets: "Yêu cầu hỗ trợ", ops_queue: "Hàng đợi tác vụ", ops_alerts: "Cảnh báo vận hành", eval_samples: "Kết quả đánh giá mẫu" };
export function StaffWorkspace({ session, logout }: {
    session: AuthMeResponse;
    logout: () => Promise<void>;
}) {
    const [data, setData] = useState<Data | null>(null), [error, setError] = useState(""), [toast, setToast] = useState(""), [busy, setBusy] = useState(false), [acks, setAcks] = useState<string[]>([]);
    const load = useCallback(async () => { try {
        setData(await apiFetch<Data>("/api/staff/workspace"));
        setError("");
    }
    catch (e) {
        setData(null);
        setError(e instanceof Error ? e.message : "Không thể kiểm tra quyền vận hành.");
    } }, []);
    useEffect(() => { const initial = setTimeout(() => void load(), 0); const timer = setInterval(() => void load(), 30000); return () => { clearTimeout(initial); clearInterval(timer); }; }, [load]);
    useEffect(() => {
        if (!data?.active_grants.length) return;
        const deadline = Math.min(...data.active_grants.map(g => g.expires_at)) * 1000;
        const timer = setTimeout(() => {
            setData(null);
            void load();
        }, Math.min(Math.max(0, deadline - Date.now()), 2147483647));
        return () => clearTimeout(timer);
    }, [data, load]);
    async function ack(id: string) { setBusy(true); try {
        await apiFetch(`/api/staff/alerts/${encodeURIComponent(id)}/ack`, { method: "POST", csrfToken: session.csrf_token });
        setAcks(a => [...a, id]);
        setToast("Đã xác nhận cảnh báo và ghi nhật ký kiểm toán.");
    }
    catch (e) {
        setData(null);
        setError(e instanceof Error ? e.message : "Quyền truy cập đã thay đổi.");
    }
    finally {
        setBusy(false);
    } }
    if (error)
        return <WorkspaceShell title="Quyền vận hành bị từ chối" session={session} logout={logout} items={[]} selected="" onSelect={() => { }}><ErrorState message={error} onRetry={() => void load()}/></WorkspaceShell>;
    if (!data)
        return <LoadingState />;
    return <WorkspaceShell title="Không gian vận hành" session={session} logout={logout} items={["Công việc được giao"]} selected="Công việc được giao" onSelect={() => { }}><section className="lx-hero"><Badge>PHẠM VI ĐƯỢC CẤP</Badge><h2>Công việc được giao</h2><p>Chỉ hiển thị thông tin thuộc quyền truy cập còn hiệu lực của bạn.</p></section><section className="lx-card"><div className="lx-header" style={{ marginBottom: 14 }}><h2>Quyền và thời hạn</h2><Button variant="secondary" onClick={() => void load()}>Kiểm tra lại quyền</Button></div><div className="lx-grants-grid">{data.active_grants.map(g => <div className="lx-grant-item" key={g.id}><Badge>{names[g.scope] || g.scope}</Badge><span>Hết hạn: <time dateTime={new Date(g.expires_at * 1000).toISOString()}>{new Date(g.expires_at * 1000).toLocaleString("vi-VN")}</time></span></div>)}</div></section>{Object.entries(data.sections).map(([scope, rows]) => <section key={scope}><div className="lx-section-meta"><Badge>Dữ liệu mẫu P0</Badge>{scope === "support_tickets" && <Badge tone="muted">Không hiển thị nội dung PDF riêng tư</Badge>}</div><DataTable caption={names[scope] || scope} rows={rows} rowKey={r => r.id} columns={[{ key: "id", label: "Mã công việc", render: r => r.id }, { key: "status", label: "Trạng thái", render: r => acks.includes(r.id) ? "Đã xác nhận" : r.status }, ...(scope === "ops_alerts" ? [{ key: "action", label: "Thao tác", render: (r: Task) => <Button disabled={busy || acks.includes(r.id)} onClick={() => void ack(r.id)}>{acks.includes(r.id) ? "Đã xác nhận" : "Xác nhận cảnh báo"}</Button> }] : [])]}/></section>)}{!Object.keys(data.sections).length && <EmptyState message="Chưa có công việc thuộc phạm vi được cấp."/>}<Toast message={toast} onClose={() => setToast("")}/></WorkspaceShell>;
}
