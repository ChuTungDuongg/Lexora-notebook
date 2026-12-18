"use client";
import { useEffect, useState } from "react";
import { BookOpen, FileText, Plus, LockKeyhole, ArrowUpRight } from "lucide-react";
import { Badge, Button, Dialog, EmptyState, ErrorState, Input, LoadingState, Select, Tabs } from "@/components/ui";
import { apiFetch, AuthMeResponse } from "@/lib/api";
import { WorkspaceShell } from "../WorkspaceShell";
import { ReleaseCheck } from "./ReleaseCheck";
interface DocumentItem {
    id: string;
    title: string;
    category: string;
    pages: number;
    is_sample_data: boolean;
}
interface Data {
    documents: DocumentItem[];
    models: {
        name: string;
        enabled: boolean;
    }[];
    plan: {
        name: string;
        tokens: number;
        used_tokens: number;
    };
}
export function UserWorkspace({ session, logout }: {
    session: AuthMeResponse;
    logout: () => Promise<void>;
}) {
    const [view, setView] = useState("Thư viện"), [data, setData] = useState<Data | null>(null), [error, setError] = useState("");
    const [search, setSearch] = useState(""), [filter, setFilter] = useState("Tất cả"), [add, setAdd] = useState(false), [release, setRelease] = useState(false), [doc, setDoc] = useState<DocumentItem | null>(null), [tab, setTab] = useState("Trình đọc PDF"), [question, setQuestion] = useState(""), [answer, setAnswer] = useState(""), [model, setModel] = useState("Lexora AI");
    useEffect(() => { let active = true; apiFetch<Data>("/api/user/workspace").then(d => { if (active)
        setData(d); }).catch(e => { if (active)
        setError(e.message); }); return () => { active = false; }; }, []);
    if (error)
        return <ErrorState message={error}/>;
    if (!data)
        return <LoadingState />;
    const docs = data.documents.filter(d => d.title.toLowerCase().includes(search.toLowerCase()) && (filter === "Tất cả" || d.category === filter));
    return <WorkspaceShell title={view} session={session} logout={logout} items={["Thư viện", "Tài khoản", "Lexora Desktop"]} selected={view} onSelect={setView}>
 {view === "Thư viện" && <><section className="lx-hero"><Badge>KHÔNG GIAN NGHIÊN CỨU CÁ NHÂN</Badge><h2>Một nơi để đọc, hỏi và hiểu.</h2><p>Tiếp tục khám phá tài liệu, đối chiếu bản dịch và kiểm tra căn cứ cho từng câu trả lời.</p></section><div className="lx-header"><h2>Tài liệu của bạn</h2><Button onClick={() => setAdd(true)}><Plus size={18} aria-hidden="true"/>Thêm tài liệu</Button></div><div className="lx-grid"><Input label="Tìm trong thư viện" placeholder="Tìm theo tên tài liệu…" value={search} onChange={e => setSearch(e.target.value)}/><Select label="Lĩnh vực" value={filter} onChange={e => setFilter(e.target.value)}>{["Tất cả", "Khoa học", "Kinh tế"].map(x => <option key={x}>{x}</option>)}</Select></div><div className="lx-grid">{docs.map(d => <article className="lx-card" key={d.id}><div className="lx-document-icon"><FileText aria-hidden="true"/></div><h3>{d.title}</h3><Badge>Dữ liệu mẫu P0</Badge><p>{d.category} · {d.pages} trang xem trước</p><Button variant="secondary" onClick={() => { setDoc(d); setAnswer(""); setQuestion(""); }}><BookOpen size={16} aria-hidden="true"/>Mở tài liệu<ArrowUpRight size={14} aria-hidden="true"/></Button></article>)}</div>{!docs.length && <EmptyState />}<section className="lx-card" style={{ marginTop: 24 }}><h2>Tài liệu gần đây</h2>{docs.map(d => <p key={d.id}><button className="lx-button lx-secondary" onClick={() => { setDoc(d); setAnswer(""); }}>{d.title}</button> <Badge>Dữ liệu mẫu P0</Badge></p>)}</section></>}
 {view === "Tài khoản" && <section className="lx-card"><h2>Thông tin tài khoản</h2><p>{session.user.display_name}</p><p>{session.user.email}</p><p>Quyền truy cập được xác minh tại máy chủ. Quản lý hồ sơ sẽ được bổ sung ở giai đoạn tiếp theo.</p></section>}
 {view === "Lexora Desktop" && <section className="lx-card"><h2>Đọc tài liệu trên máy tính</h2><p>Kiểm tra phiên bản tương thích và mở đường dẫn tải được máy chủ phê duyệt.</p><Button onClick={() => setRelease(true)}>Kiểm tra và tải Desktop</Button></section>}
 <section className="lx-card" style={{ marginTop: 24 }}><div className="lx-header"><h2>Gói {data.plan.name}</h2><Badge>Hạn mức mẫu P0</Badge></div><p>{data.plan.used_tokens.toLocaleString("vi-VN")} / {data.plan.tokens.toLocaleString("vi-VN")} token mỗi tháng</p><progress className="lx-quota" aria-label="Hạn mức token mẫu" max={data.plan.tokens} value={data.plan.used_tokens}/><Select label="Mô hình AI" value={model} onChange={e => setModel(e.target.value)}>{data.models.map(m => <option key={m.name} disabled={!m.enabled}>{m.name}{!m.enabled ? " — Cần nâng gói" : ""}</option>)}</Select><p><LockKeyhole size={14} aria-hidden="true"/> Lexora AI Pro dành cho Pro và Ultra; Lexora AI Ultra dành cho Ultra.</p></section>
 <Dialog open={add} title="Thêm tài liệu" onClose={() => setAdd(false)}><Badge>P0 · Day 04</Badge><p>Tính năng nhập PDF dự kiến triển khai vào Day 04. Hiện bạn có thể khám phá hai tài liệu mẫu; chưa có tệp nào được tải lên.</p><Button onClick={() => setAdd(false)}>Quay lại thư viện</Button></Dialog>
 <Dialog open={release} title="Kiểm tra Lexora Desktop" onClose={() => setRelease(false)}><ReleaseCheck /></Dialog>
 <Dialog open={!!doc} title={doc?.title || "Tài liệu"} onClose={() => setDoc(null)}><Badge>Dữ liệu mẫu P0 · Bản xem trước tương tác</Badge><Tabs items={["Trình đọc PDF", "Trợ lý AI"]} value={tab} onChange={setTab}/>{tab === "Trình đọc PDF" ? <div role="tabpanel" aria-label="Trình đọc PDF" className="lx-reader"><h3>{doc?.title}</h3><p>{doc?.id === "light-color" ? "Ánh sáng và màu sắc: bản xem trước giới thiệu tài liệu khoa học mẫu. Mở Desktop để đọc PDF song ngữ đầy đủ." : "Market Days: bản xem trước tài liệu kinh tế mẫu. Doanh thu không đủ để xác định lợi nhuận khi chưa có chi phí."}</p><p>Đây là phần giới thiệu mẫu, chưa phải trình đọc PDF đầy đủ.</p><Button variant="secondary" onClick={() => setTab("Trợ lý AI")}>Đặt câu hỏi về tài liệu</Button></div> : <div role="tabpanel" aria-label="Trợ lý AI"><p>Mô phỏng P0 sử dụng {model}; chưa gửi yêu cầu tới mô hình AI.</p><Input label="Câu hỏi về tài liệu" value={question} onChange={e => setQuestion(e.target.value)}/><Button disabled={!question.trim()} onClick={() => setAnswer("Phản hồi mẫu P0: Chưa đủ căn cứ trong bản xem trước để trả lời câu hỏi này. Hãy kiểm tra tài liệu gốc trên Desktop.")}>Xem phản hồi mẫu</Button><p role="status">{answer}</p></div>}</Dialog>
 </WorkspaceShell>;
}
