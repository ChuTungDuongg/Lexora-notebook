"use client";

import { useEffect, useState } from "react";
import { useLocale } from "@/lib/i18n";
import { workspaceText } from "@/lib/workspace-copy";
import { DocumentTranslation, apiFetch } from "@/lib/api";

export function TranslationProgress({
  versionId,
}: {
  versionId?: string | null;
}) {
  const {locale} = useLocale();
  const [translation, setTranslation] = useState<DocumentTranslation | null>(
    null,
  );
  const [error, setError] = useState("");
  useEffect(() => {
    if (!versionId) return;
    const c = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const result = await apiFetch<DocumentTranslation>(
          `/api/document-versions/${encodeURIComponent(versionId)}/translation`,
          { signal: c.signal },
        );
        if (c.signal.aborted) return;
        setTranslation(result);
        setError("");
        if (
          result.job &&
          [
            "waiting_ingestion",
            "queued",
            "running",
            "cancel_requested",
          ].includes(result.job.status)
        )
          timer = setTimeout(poll, document.hidden ? 5000 : 2000);
      } catch {
        if (!c.signal.aborted) setError("Chưa tải được trạng thái dịch");
      }
    };
    timer = setTimeout(poll, 0);
    return () => {
      c.abort();
      clearTimeout(timer);
    };
  }, [versionId]);
  if (error) return <p className="mt-1 text-[11px] text-ink-muted">{error}</p>;
  const job = translation?.job;
  if (!job) return null;
  const status =
    (
      {
        waiting_ingestion: "Dịch: chờ trích xuất",
        queued: "Đang chờ dịch",
        running: "Đang dịch",
        paused: "Đã tạm dừng dịch",
        completed: "Đã lưu bản dịch",
        partial: "Đã dịch một phần · cần OCR",
        failed: "Dịch thất bại · bản gốc vẫn còn",
        unknown: "Dịch: chờ đối soát UNKNOWN",
        cancelled: "Đã hủy dịch",
        cancel_requested: "Đang hủy dịch",
      } as Record<string, string>
    )[job.status] ?? job.status;
  return (
    <p role="status" className="mt-1 text-[11px] font-medium text-primary">
      {workspaceText(locale,status)} · {job.completed_batches}/{job.total_batches}
      {job.is_simulated ? " · mock" : ""}
    </p>
  );
}
