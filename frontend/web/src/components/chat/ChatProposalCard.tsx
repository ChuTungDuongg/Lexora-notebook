"use client";

import { Calculator, Flag, Globe, Play, ShieldCheck } from "lucide-react";
import { Badge, Button } from "@/components/ui";
import type { ChatAnalysisPayload, ChatMessageProposal } from "@/lib/chat-api";
import { useLocale } from "@/lib/i18n";
import { formatTimestamp } from "@/lib/utils";

function formatNumber(n: number, vi: boolean): string {
  return n.toLocaleString(vi ? "vi-VN" : "en-US", { maximumFractionDigits: 6 });
}

function AnalysisInputsPreview({
  analysis,
  vi,
}: {
  analysis: ChatAnalysisPayload;
  vi: boolean;
}) {
  if (analysis.task === "compare_metrics") {
    const { start, end, unit, other_unit } = analysis.parameters;
    return (
      <dl
        data-testid="chat-proposal-calc-inputs"
        className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-xl border border-border bg-canvas/60 p-2.5 text-[11px] sm:grid-cols-4"
      >
        <div>
          <dt className="text-ink-muted">{vi ? "Phép tính" : "Task"}</dt>
          <dd className="font-medium text-ink">
            {vi ? "So sánh chỉ số" : "Compare metrics"}
          </dd>
        </div>
        <div>
          <dt className="text-ink-muted">{vi ? "Giá trị đầu" : "Start"}</dt>
          <dd className="font-mono font-medium text-ink">
            {formatNumber(start, vi)} {unit}
          </dd>
        </div>
        <div>
          <dt className="text-ink-muted">{vi ? "Giá trị cuối" : "End"}</dt>
          <dd className="font-mono font-medium text-ink">
            {formatNumber(end, vi)} {other_unit}
          </dd>
        </div>
        <div>
          <dt className="text-ink-muted">{vi ? "Đơn vị" : "Units"}</dt>
          <dd className="font-mono text-ink">
            {unit === other_unit ? unit : `${unit} / ${other_unit}`}
          </dd>
        </div>
      </dl>
    );
  }

  if (analysis.task === "summarize_table") {
    const { values, unit } = analysis.parameters;
    return (
      <dl
        data-testid="chat-proposal-calc-inputs"
        className="space-y-1.5 rounded-xl border border-border bg-canvas/60 p-2.5 text-[11px]"
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <div>
            <dt className="inline text-ink-muted">
              {vi ? "Phép tính: " : "Task: "}
            </dt>
            <dd className="inline font-medium text-ink">
              {vi ? "Tổng hợp bảng" : "Summarize table"}
            </dd>
          </div>
          <div>
            <dt className="inline text-ink-muted">
              {vi ? "Đơn vị: " : "Unit: "}
            </dt>
            <dd className="inline font-mono font-medium text-ink">{unit}</dd>
          </div>
          <div>
            <dt className="inline text-ink-muted">
              {vi ? "Số giá trị: " : "Count: "}
            </dt>
            <dd className="inline font-mono font-medium text-ink">
              {values.length}
            </dd>
          </div>
        </div>
        <div>
          <dt className="text-ink-muted">{vi ? "Dữ liệu đầu vào" : "Values"}</dt>
          <dd className="mt-0.5 max-h-24 overflow-y-auto break-words font-mono text-ink">
            {values.map((v) => formatNumber(v, vi)).join(", ")}
          </dd>
        </div>
      </dl>
    );
  }

  const { jobs, workers, startup, minutes } = analysis.parameters;
  return (
    <dl
      data-testid="chat-proposal-calc-inputs"
      className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-xl border border-border bg-canvas/60 p-2.5 text-[11px] sm:grid-cols-5"
    >
      <div>
        <dt className="text-ink-muted">{vi ? "Phép tính" : "Task"}</dt>
        <dd className="font-medium text-ink">
          {vi ? "Mô phỏng song song" : "Parallel jobs"}
        </dd>
      </div>
      <div>
        <dt className="text-ink-muted">{vi ? "Số tác vụ" : "Jobs"}</dt>
        <dd className="font-mono font-medium text-ink">
          {formatNumber(jobs, vi)}
        </dd>
      </div>
      <div>
        <dt className="text-ink-muted">{vi ? "Số luồng" : "Workers"}</dt>
        <dd className="font-mono font-medium text-ink">
          {formatNumber(workers, vi)}
        </dd>
      </div>
      <div>
        <dt className="text-ink-muted">{vi ? "Khởi động" : "Startup"}</dt>
        <dd className="font-mono font-medium text-ink">
          {formatNumber(startup, vi)} {vi ? "phút" : "min"}
        </dd>
      </div>
      <div>
        <dt className="text-ink-muted">{vi ? "Mỗi tác vụ" : "Min/job"}</dt>
        <dd className="font-mono font-medium text-ink">
          {formatNumber(minutes, vi)} {vi ? "phút" : "min"}
        </dd>
      </div>
    </dl>
  );
}

export function ChatProposalCard({
  proposal,
  busy,
  onTrigger,
}: {
  proposal: ChatMessageProposal;
  busy: boolean;
  onTrigger: () => void;
}) {
  const { locale } = useLocale();
  const vi = locale === "vi";

  const feedbackCategoryLabel =
    proposal.kind === "draft_feedback"
      ? proposal.feedback.category === "bug"
        ? vi
          ? "Lỗi"
          : "Bug"
        : proposal.feedback.category === "idea"
          ? vi
            ? "Ý tưởng"
            : "Idea"
          : vi
            ? "Khác"
            : "Other"
      : null;

  const regionLabel =
    proposal.kind === "calculate"
      ? vi
        ? "Đề xuất chạy phép tính cục bộ"
        : "Suggested local calculation"
      : proposal.kind === "search_consent"
        ? vi
          ? "Đề xuất mở xác nhận tra cứu nguồn ngoài"
          : "Suggested external lookup confirmation"
        : vi
          ? "Đề xuất mở xác nhận bản nháp góp ý"
          : "Suggested feedback draft confirmation";

  return (
    <section
      role="region"
      aria-label={regionLabel}
      data-testid="chat-proposal-card"
      data-proposal-kind={proposal.kind}
      className="space-y-2.5 rounded-2xl border border-primary/35 bg-surface p-3.5 text-xs shadow-2xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
          {proposal.kind === "calculate" ? (
            <Calculator className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          ) : proposal.kind === "search_consent" ? (
            <Globe className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          ) : (
            <Flag className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          )}
          <span>
            {proposal.kind === "calculate"
              ? vi
                ? "Đề xuất tính toán cục bộ"
                : "Suggested local calculation"
              : proposal.kind === "search_consent"
                ? vi
                  ? "Đề xuất tra cứu nguồn ngoài"
                  : "Suggested external lookup"
                : vi
                  ? "Đề xuất bản nháp góp ý"
                  : "Suggested feedback draft"}
          </span>
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          {proposal.kind === "calculate" ? (
            <Badge tone="muted">
              {vi ? "Không tốn phí AI" : "No AI charge"}
            </Badge>
          ) : (
            <Badge tone="warning">
              {vi ? "Cần xác nhận bước sau" : "Requires approval"}
            </Badge>
          )}
          {feedbackCategoryLabel ? (
            <Badge tone="muted">{feedbackCategoryLabel}</Badge>
          ) : null}
        </div>
      </div>

      {proposal.kind === "calculate" ? (
        <AnalysisInputsPreview analysis={proposal.analysis} vi={vi} />
      ) : null}

      {proposal.kind === "search_consent" ? (
        <div className="space-y-1.5">
          <div className="rounded-xl border border-border bg-canvas/60 px-3 py-2">
            <p className="text-[10.5px] font-medium text-ink-muted">
              {vi ? "Truy vấn đề xuất" : "Proposed query"}
            </p>
            <p
              data-testid="chat-proposal-query"
              className="mt-0.5 break-words font-mono text-[11.5px] text-ink"
            >
              {proposal.research_query}
            </p>
          </div>
          <p className="text-[11px] text-ink-muted">
            {vi
              ? "Chưa gửi truy vấn nào ra ngoài. Bấm nút bên dưới để mở hộp xác nhận riêng (có thể hủy)."
              : "Nothing is sent externally yet. Click below to open the separate approval card (you can cancel)."}
          </p>
        </div>
      ) : null}

      {proposal.kind === "draft_feedback" ? (
        <div className="space-y-1.5">
          <div className="rounded-xl border border-border bg-canvas/60 px-3 py-2">
            <p className="text-[10.5px] font-medium text-ink-muted">
              {vi ? "Nội dung bản nháp góp ý" : "Feedback draft text"}
            </p>
            <p
              data-testid="chat-proposal-feedback-text"
              className="mt-0.5 whitespace-pre-wrap break-words text-[11.5px] leading-relaxed text-ink"
            >
              {proposal.feedback.text}
            </p>
          </div>
          <p className="text-[11px] text-ink-muted">
            {vi
              ? "Bản nháp chưa được gửi. Bấm nút bên dưới để mở hộp xác nhận riêng trước khi gửi."
              : "Draft is not submitted yet. Click below to open the separate approval card before sending."}
          </p>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <Button
          type="button"
          disabled={busy}
          aria-busy={busy}
          data-testid="chat-proposal-action-btn"
          onClick={onTrigger}
          className="!min-h-8 !rounded-xl !px-3.5 !text-xs"
        >
          {proposal.kind === "calculate" ? (
            <>
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{vi ? "Chạy phép tính" : "Run calculation"}</span>
            </>
          ) : proposal.kind === "search_consent" ? (
            <>
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{vi ? "Mở xác nhận tra cứu" : "Review external lookup"}</span>
            </>
          ) : (
            <>
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{vi ? "Mở xác nhận góp ý" : "Review feedback draft"}</span>
            </>
          )}
        </Button>

        <span className="font-mono text-[10.5px] text-ink-muted">
          {vi ? "Hết hạn:" : "Expires:"}{" "}
          {formatTimestamp(proposal.expires_at, locale)}
        </span>
      </div>
    </section>
  );
}
