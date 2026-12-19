"use client";
import { Button, Sheet } from "@/components/ui";
import { useLocale } from "@/lib/i18n";

/** Receives only the row already returned by the authorized Staff workspace. */
export function StaffTaskDetails({id,scope,scopeLabel,status,busy,acknowledged,onAck,onClose}: {
  id:string; scope:string; scopeLabel:string; status:string; busy:boolean; acknowledged:boolean;
  onAck:()=>void; onClose:()=>void;
}) {
  const {locale}=useLocale();
  const vi=locale==="vi";
  return <Sheet open title={`${vi ? "Công việc" : "Task"} · ${id}`} side="right" onClose={onClose}>
    <dl className="space-y-4 text-sm">
      <div><dt className="text-ink-muted">{vi ? "Phạm vi được cấp" : "Authorized scope"}</dt><dd>{scopeLabel}</dd></div>
      <div><dt className="text-ink-muted">{vi ? "Trạng thái" : "Status"}</dt><dd>{acknowledged ? (vi ? "Đã xác nhận" : "Acknowledged") : status}</dd></div>
    </dl>
    <p className="my-5 text-xs leading-6 text-ink-muted">{vi ? "Chỉ hiển thị thông tin công việc được cấp. Không có nội dung PDF riêng tư. Dữ liệu mẫu P0." : "Only permitted task metadata is available. No private PDF content. P0 sample data."}</p>
    {scope === "ops_alerts" ? <Button disabled={busy || acknowledged} onClick={onAck}>{vi ? "Xác nhận cảnh báo" : "Acknowledge alert"}</Button> : null}
  </Sheet>;
}
