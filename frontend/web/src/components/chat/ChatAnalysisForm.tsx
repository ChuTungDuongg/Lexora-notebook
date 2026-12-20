"use client";

import { useMemo, useState } from "react";
import {
  AlertCircle,
  Calculator,
  Loader2,
  Play,
  ShieldCheck,
  Square,
  X,
} from "lucide-react";
import { Badge, Button } from "@/components/ui";
import {
  ANALYSIS_MAX_TABLE_VALUES,
  buildAnalysisShortLabel,
  parseAnalysisInt,
  parseAnalysisNumber,
  parseAnalysisTableValues,
  validateAnalysisUnit,
  type ChatAnalysisPayload,
  type ChatAnalysisTask,
} from "@/lib/chat-api";
import { useLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function ChatAnalysisForm({
  submitting,
  isRunInFlight,
  cancelling,
  compact = false,
  onSubmit,
  onCancelRun,
  onClose,
}: {
  submitting: boolean;
  isRunInFlight: boolean;
  cancelling: boolean;
  compact?: boolean;
  onSubmit: (payload: ChatAnalysisPayload, optionalText: string) => void;
  onCancelRun: () => void;
  onClose: () => void;
}) {
  const { locale } = useLocale();
  const vi = locale === "vi";

  const [task, setTask] = useState<ChatAnalysisTask>("compare_metrics");
  const [labelText, setLabelText] = useState("");

  // compare_metrics inputs
  const [startRaw, setStartRaw] = useState("");
  const [endRaw, setEndRaw] = useState("");
  const [cmpUnitRaw, setCmpUnitRaw] = useState("");
  const [otherUnitRaw, setOtherUnitRaw] = useState("");
  const [otherUnitTouched, setOtherUnitTouched] = useState(false);

  // summarize_table inputs
  const [valuesRaw, setValuesRaw] = useState("");
  const [tableUnitRaw, setTableUnitRaw] = useState("");

  // simulate_parallel_jobs inputs
  const [jobsRaw, setJobsRaw] = useState("24");
  const [workersRaw, setWorkersRaw] = useState("2");
  const [startupRaw, setStartupRaw] = useState("2");
  const [minutesRaw, setMinutesRaw] = useState("1");

  const validation = useMemo<{
    payload: ChatAnalysisPayload | null;
    error: string | null;
    parsedCount?: number;
  }>(() => {
    const unitHint = vi
      ? "Đơn vị dài 1–30 ký tự (chữ, số, khoảng trắng, %, °, /, -, .)."
      : "Unit must be 1–30 chars (letters, digits, spaces, %, °, /, -, .).";

    if (task === "compare_metrics") {
      const start = parseAnalysisNumber(startRaw);
      const end = parseAnalysisNumber(endRaw);
      const u1 = validateAnalysisUnit(cmpUnitRaw);
      const effectiveOther = otherUnitTouched ? otherUnitRaw : cmpUnitRaw;
      const u2 = validateAnalysisUnit(effectiveOther);

      if (!startRaw.trim() && !endRaw.trim() && !cmpUnitRaw.trim()) {
        return { payload: null, error: null };
      }
      if (start === null) {
        return {
          payload: null,
          error: vi
            ? "Giá trị ban đầu phải là số hợp lệ (|x| ≤ 10¹²)."
            : "Start value must be a valid number (|x| ≤ 1e12).",
        };
      }
      if (end === null) {
        return {
          payload: null,
          error: vi
            ? "Giá trị sau phải là số hợp lệ (|x| ≤ 10¹²)."
            : "End value must be a valid number (|x| ≤ 1e12).",
        };
      }
      if (!u1.valid || !u2.valid) {
        return { payload: null, error: unitHint };
      }
      return {
        payload: {
          task: "compare_metrics",
          parameters: {
            start,
            end,
            unit: u1.value,
            other_unit: u2.value,
          },
        },
        error: null,
      };
    }

    if (task === "summarize_table") {
      const parsed = parseAnalysisTableValues(valuesRaw);
      const u = validateAnalysisUnit(tableUnitRaw);
      if (!valuesRaw.trim() && !tableUnitRaw.trim()) {
        return { payload: null, error: null, parsedCount: 0 };
      }
      if (!parsed.valid) {
        if (parsed.errorKind === "too_many") {
          return {
            payload: null,
            error: vi
              ? `Tối đa ${ANALYSIS_MAX_TABLE_VALUES} giá trị số trong một bảng.`
              : `Maximum ${ANALYSIS_MAX_TABLE_VALUES} numeric values per table.`,
            parsedCount: 0,
          };
        }
        return {
          payload: null,
          error: vi
            ? "Chỉ nhập các số hợp lệ (|x| ≤ 10¹²), ngăn cách bằng dấu phẩy hoặc khoảng trắng."
            : "Enter valid numbers only (|x| ≤ 1e12), separated by commas or spaces.",
          parsedCount: 0,
        };
      }
      if (!u.valid) {
        return {
          payload: null,
          error: unitHint,
          parsedCount: parsed.values.length,
        };
      }
      return {
        payload: {
          task: "summarize_table",
          parameters: {
            values: parsed.values,
            unit: u.value,
          },
        },
        error: null,
        parsedCount: parsed.values.length,
      };
    }

    // simulate_parallel_jobs
    const jobs = parseAnalysisInt(jobsRaw, 1, 10000);
    const workers = parseAnalysisInt(workersRaw, 1, 8);
    const startup = parseAnalysisInt(startupRaw, 0, 1440);
    const minutes = parseAnalysisInt(minutesRaw, 1, 1440);

    if (jobs === null) {
      return {
        payload: null,
        error: vi
          ? "Số tác vụ (jobs) phải là số nguyên từ 1 đến 10.000."
          : "Jobs must be an integer between 1 and 10,000.",
      };
    }
    if (workers === null) {
      return {
        payload: null,
        error: vi
          ? "Số luồng (workers) phải là số nguyên từ 1 đến 8."
          : "Workers must be an integer between 1 and 8.",
      };
    }
    if (startup === null) {
      return {
        payload: null,
        error: vi
          ? "Thời gian khởi động (startup) phải là số nguyên 0–1440 phút."
          : "Startup must be an integer 0–1440 minutes.",
      };
    }
    if (minutes === null) {
      return {
        payload: null,
        error: vi
          ? "Thời gian mỗi tác vụ (minutes) phải là số nguyên 1–1440 phút."
          : "Minutes per job must be an integer 1–1440.",
      };
    }
    return {
      payload: {
        task: "simulate_parallel_jobs",
        parameters: { jobs, workers, startup, minutes },
      },
      error: null,
    };
  }, [
    task,
    startRaw,
    endRaw,
    cmpUnitRaw,
    otherUnitRaw,
    otherUnitTouched,
    valuesRaw,
    tableUnitRaw,
    jobsRaw,
    workersRaw,
    startupRaw,
    minutesRaw,
    vi,
  ]);

  const disabled = submitting || isRunInFlight;
  const canRun = !disabled && validation.payload !== null;

  const handleRun = () => {
    if (!canRun || !validation.payload) return;
    const text =
      labelText.trim() || buildAnalysisShortLabel(validation.payload, vi);
    onSubmit(validation.payload, text);
  };

  return (
    <section
      data-testid="chat-analysis-form"
      aria-label={vi ? "Phân tích dữ liệu cục bộ" : "Offline data analysis"}
      className="space-y-2.5 rounded-xl border border-primary/30 bg-canvas/60 p-2.5 text-xs"
    >
      {/* Header & Honest Local/No-PDF/No-Charge Notice */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Calculator className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          <span className="font-semibold text-ink">
            {vi ? "Phân tích dữ liệu" : "Data analysis"}
          </span>
          <Badge tone="muted">
            {vi ? "Cục bộ · 0 token" : "Local · No charge"}
          </Badge>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={vi ? "Đóng chế độ phân tích dữ liệu" : "Close data analysis"}
          className="inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-muted hover:bg-surface hover:text-ink"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      <p
        data-testid="chat-analysis-no-pdf-notice"
        className="flex items-start gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[11px] leading-snug text-ink-secondary"
      >
        <ShieldCheck
          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary"
          aria-hidden="true"
        />
        <span>
          {vi
            ? "Chỉ tính trên số bạn nhập (không chạy mã tự do, không gửi PDF, không trừ token AI). Bản nháp và phạm vi PDF của bạn vẫn được giữ nguyên."
            : "Uses your numbers only (no code execution, no PDF sent, no AI token charge). Your draft and PDF scope remain preserved."}
        </span>
      </p>

      {/* Task Selector */}
      <div
        role="tablist"
        aria-label={vi ? "Chọn phép tính" : "Choose calculation task"}
        className="flex flex-wrap gap-1"
      >
        {(
          [
            {
              id: "compare_metrics" as const,
              label: vi ? "So sánh chỉ số" : "Compare metrics",
            },
            {
              id: "summarize_table" as const,
              label: vi ? "Tổng hợp bảng" : "Summarize table",
            },
            {
              id: "simulate_parallel_jobs" as const,
              label: vi ? "Mô phỏng song song" : "Parallel jobs",
            },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={task === item.id}
            data-testid={`analysis-task-${item.id}`}
            disabled={disabled}
            onClick={() => setTask(item.id)}
            className={cn(
              "rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors",
              task === item.id
                ? "border-primary/40 bg-primary-soft text-primary"
                : "border-border bg-surface text-ink-secondary hover:text-ink",
            )}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Task Inputs */}
      {task === "compare_metrics" ? (
        <div
          className={cn(
            "grid gap-2",
            compact ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-4",
          )}
        >
          <label className="space-y-1">
            <span className="block text-[11px] font-medium text-ink-secondary">
              {vi ? "Ban đầu (start)" : "Start"}
            </span>
            <input
              type="text"
              inputMode="decimal"
              data-testid="analysis-compare-start"
              value={startRaw}
              disabled={disabled}
              onChange={(e) => setStartRaw(e.target.value)}
              placeholder="120"
              className="h-8 w-full rounded-lg border border-border bg-surface px-2.5 font-mono text-xs text-ink outline-none focus:border-primary"
            />
          </label>
          <label className="space-y-1">
            <span className="block text-[11px] font-medium text-ink-secondary">
              {vi ? "Sau (end)" : "End"}
            </span>
            <input
              type="text"
              inputMode="decimal"
              data-testid="analysis-compare-end"
              value={endRaw}
              disabled={disabled}
              onChange={(e) => setEndRaw(e.target.value)}
              placeholder="150"
              className="h-8 w-full rounded-lg border border-border bg-surface px-2.5 font-mono text-xs text-ink outline-none focus:border-primary"
            />
          </label>
          <label className="space-y-1">
            <span className="block text-[11px] font-medium text-ink-secondary">
              {vi ? "Đơn vị 1" : "Unit"}
            </span>
            <input
              type="text"
              maxLength={30}
              data-testid="analysis-compare-unit"
              value={cmpUnitRaw}
              disabled={disabled}
              onChange={(e) => {
                const v = e.target.value;
                setCmpUnitRaw(v);
                if (!otherUnitTouched) setOtherUnitRaw(v);
              }}
              placeholder={vi ? "giỏ" : "units"}
              className="h-8 w-full rounded-lg border border-border bg-surface px-2.5 text-xs text-ink outline-none focus:border-primary"
            />
          </label>
          <label className="space-y-1">
            <span className="block text-[11px] font-medium text-ink-secondary">
              {vi ? "Đơn vị 2" : "Other unit"}
            </span>
            <input
              type="text"
              maxLength={30}
              data-testid="analysis-compare-other-unit"
              value={otherUnitTouched ? otherUnitRaw : cmpUnitRaw}
              disabled={disabled}
              onChange={(e) => {
                setOtherUnitTouched(true);
                setOtherUnitRaw(e.target.value);
              }}
              placeholder={vi ? "giỏ" : "units"}
              className="h-8 w-full rounded-lg border border-border bg-surface px-2.5 text-xs text-ink outline-none focus:border-primary"
            />
          </label>
        </div>
      ) : null}

      {task === "summarize_table" ? (
        <div className="space-y-2">
          <div className="grid gap-2 sm:grid-cols-[1fr_140px]">
            <label className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-ink-secondary">
                  {vi
                    ? "Các giá trị số (phẩy hoặc khoảng trắng)"
                    : "Numeric values (comma or space separated)"}
                </span>
                <span className="font-mono text-[10.5px] text-ink-muted">
                  {validation.parsedCount ?? 0}/{ANALYSIS_MAX_TABLE_VALUES}
                </span>
              </div>
              <textarea
                rows={2}
                data-testid="analysis-table-values"
                value={valuesRaw}
                disabled={disabled}
                onChange={(e) => setValuesRaw(e.target.value)}
                placeholder="10, 20, 35.5"
                className="w-full resize-none rounded-lg border border-border bg-surface p-2 font-mono text-xs text-ink outline-none focus:border-primary"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-ink-secondary">
                {vi ? "Đơn vị" : "Unit"}
              </span>
              <input
                type="text"
                maxLength={30}
                data-testid="analysis-table-unit"
                value={tableUnitRaw}
                disabled={disabled}
                onChange={(e) => setTableUnitRaw(e.target.value)}
                placeholder="kg"
                className="h-8 w-full rounded-lg border border-border bg-surface px-2.5 text-xs text-ink outline-none focus:border-primary"
              />
            </label>
          </div>
        </div>
      ) : null}

      {task === "simulate_parallel_jobs" ? (
        <div
          className={cn(
            "grid gap-2",
            compact ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-4",
          )}
        >
          <label className="space-y-1">
            <span className="block text-[11px] font-medium text-ink-secondary">
              {vi ? "Số tác vụ (1–10000)" : "Jobs (1–10000)"}
            </span>
            <input
              type="text"
              inputMode="numeric"
              data-testid="analysis-sim-jobs"
              value={jobsRaw}
              disabled={disabled}
              onChange={(e) => setJobsRaw(e.target.value)}
              className="h-8 w-full rounded-lg border border-border bg-surface px-2.5 font-mono text-xs text-ink outline-none focus:border-primary"
            />
          </label>
          <label className="space-y-1">
            <span className="block text-[11px] font-medium text-ink-secondary">
              {vi ? "Luồng (1–8)" : "Workers (1–8)"}
            </span>
            <input
              type="text"
              inputMode="numeric"
              data-testid="analysis-sim-workers"
              value={workersRaw}
              disabled={disabled}
              onChange={(e) => setWorkersRaw(e.target.value)}
              className="h-8 w-full rounded-lg border border-border bg-surface px-2.5 font-mono text-xs text-ink outline-none focus:border-primary"
            />
          </label>
          <label className="space-y-1">
            <span className="block text-[11px] font-medium text-ink-secondary">
              {vi ? "Khởi động (0–1440p)" : "Startup (0–1440m)"}
            </span>
            <input
              type="text"
              inputMode="numeric"
              data-testid="analysis-sim-startup"
              value={startupRaw}
              disabled={disabled}
              onChange={(e) => setStartupRaw(e.target.value)}
              className="h-8 w-full rounded-lg border border-border bg-surface px-2.5 font-mono text-xs text-ink outline-none focus:border-primary"
            />
          </label>
          <label className="space-y-1">
            <span className="block text-[11px] font-medium text-ink-secondary">
              {vi ? "Phút/tác vụ (1–1440)" : "Min/job (1–1440)"}
            </span>
            <input
              type="text"
              inputMode="numeric"
              data-testid="analysis-sim-minutes"
              value={minutesRaw}
              disabled={disabled}
              onChange={(e) => setMinutesRaw(e.target.value)}
              className="h-8 w-full rounded-lg border border-border bg-surface px-2.5 font-mono text-xs text-ink outline-none focus:border-primary"
            />
          </label>
        </div>
      ) : null}

      {/* Optional Short Label + Submit / Cancel */}
      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        <input
          type="text"
          maxLength={200}
          data-testid="analysis-label-input"
          value={labelText}
          disabled={disabled}
          onChange={(e) => setLabelText(e.target.value)}
          placeholder={
            vi
              ? "Nhãn ngắn cho phép tính (tùy chọn)…"
              : "Short calculation label (optional)…"
          }
          className="h-8 min-w-[140px] flex-1 rounded-lg border border-border bg-surface px-2.5 text-xs text-ink placeholder:text-ink-muted outline-none focus:border-primary"
        />

        {isRunInFlight ? (
          <Button
            type="button"
            variant="secondary"
            disabled={cancelling}
            data-testid="analysis-cancel-btn"
            onClick={onCancelRun}
            className="!min-h-8 !rounded-xl !border-danger/40 !px-3 !text-xs !text-danger hover:!bg-danger-bg"
          >
            {cancelling ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Square className="h-3 w-3 fill-current" aria-hidden="true" />
            )}
            <span>{vi ? "Dừng" : "Stop"}</span>
          </Button>
        ) : (
          <Button
            type="button"
            disabled={!canRun}
            data-testid="analysis-submit-btn"
            onClick={handleRun}
            className="!min-h-8 !rounded-xl !px-3.5 !text-xs"
          >
            {submitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="h-3 w-3 fill-current" aria-hidden="true" />
            )}
            <span>{vi ? "Tính (0 token)" : "Calculate (free)"}</span>
          </Button>
        )}
      </div>

      {validation.error ? (
        <p
          role="alert"
          data-testid="analysis-validation-error"
          className="flex items-center gap-1.5 text-[11px] font-medium text-danger"
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{validation.error}</span>
        </p>
      ) : null}
    </section>
  );
}
