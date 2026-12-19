"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Check, Clock, Sparkles } from "lucide-react";
import { Badge, Button, EmptyState } from "@/components/ui";
import {
  type AiOperationItem,
  type DocumentItem,
  type NotebookItem,
  type UserQuotaResponse,
  type UserWorkspaceResponse,
} from "@/lib/api";
import { useLocale } from "@/lib/i18n";
import { cn, formatBytes, formatDateShort } from "@/lib/utils";
import {
  CategoryBreakdownCard,
  DonutQuotaCard,
  TickBarMetric,
  VerticalPillBarCard,
} from "../admin/OpsCharts";

const COVER_GRADIENTS = [
  "from-blue-600 via-indigo-600 to-slate-900",
  "from-orange-500 via-rose-500 to-slate-900",
  "from-indigo-600 via-violet-600 to-slate-900",
  "from-emerald-600 via-teal-600 to-slate-900",
];

const CHART_COLORS = ["#2563EB", "#10B981", "#8B5CF6", "#F59E0B", "#0EA5E9", "#EC4899"];

export function RecentReadingPanel({
  documents,
  notebooks,
}: {
  documents: DocumentItem[];
  notebooks: NotebookItem[];
}) {
  const { locale } = useLocale();
  const vi = locale === "vi";
  const nbMap = new Map(notebooks.map((n) => [n.id, n.title]));
  const sorted = [...documents].sort(
    (a, b) => (b.updated_at ?? 0) - (a.updated_at ?? 0),
  );

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="rounded-2xl border border-border bg-surface p-6 shadow-xs">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-primary-soft px-2.5 py-0.5 text-[11px] font-semibold text-primary">
          <Clock className="h-3 w-3" aria-hidden="true" />
          <span>{vi ? "Lịch sử đọc gần đây" : "Recent reading"}</span>
        </span>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink">
          {vi ? "Tài liệu đã đọc gần đây" : "Recently opened documents"}
        </h1>
        <p className="mt-1 text-sm text-ink-muted">
          {vi
            ? "Tiếp tục ngay từ trang và bản dịch gần nhất của bạn."
            : "Pick up right where you left off across your PDFs."}
        </p>
      </div>

      {sorted.length === 0 ? (
        <EmptyState
          message={
            vi
              ? "Chưa có tài liệu nào gần đây. Hãy tải PDF đầu tiên trong Thư viện."
              : "No recent documents yet. Upload your first PDF in Library."
          }
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {sorted.map((doc, idx) => {
            const pages = doc.page_count || doc.pages || 1;
            const pct = doc.progress_percent ?? (doc.status === "ready" ? 100 : 25);
            return (
              <Link
                key={doc.id}
                href={`/app/notebooks/${doc.notebook_id}/documents/${doc.id}`}
                className="group flex items-center gap-4 rounded-2xl border border-border bg-surface p-4 no-underline shadow-xs transition-all hover:-translate-y-0.5 hover:border-primary/45 hover:shadow-md"
              >
                <div
                  className={cn(
                    "flex h-24 w-18 shrink-0 flex-col justify-between rounded-xl bg-gradient-to-br p-2.5 text-white shadow-sm",
                    COVER_GRADIENTS[idx % COVER_GRADIENTS.length],
                  )}
                >
                  <span className="line-clamp-3 text-[10px] leading-tight font-semibold">
                    {doc.title}
                  </span>
                  <span className="font-mono text-[9px] text-white/75">PDF</span>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[11px] font-medium text-ink-muted">
                      {nbMap.get(doc.notebook_id) ?? "Notebook"}
                    </span>
                    <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-ink-muted group-hover:text-primary" />
                  </div>
                  <h2 className="mt-0.5 truncate text-sm font-semibold text-ink group-hover:text-primary">
                    {doc.title}
                  </h2>
                  <div className="mt-3 flex items-center gap-2">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-border">
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{ width: `${Math.max(8, Math.min(100, pct))}%` }}
                      />
                    </div>
                    <span className="font-mono text-[11px] text-ink-secondary">
                      {pct}%
                    </span>
                  </div>
                  <p className="mt-1.5 text-[11px] text-ink-muted">
                    {pages} {vi ? "trang" : "pages"} · {formatDateShort(doc.updated_at, locale)}
                  </p>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function PersonalStatsPanel({
  documents,
  notebooks,
  quota,
  usageHistory,
  onOpenAccount,
}: {
  documents: DocumentItem[];
  notebooks: NotebookItem[];
  quota: UserQuotaResponse | null;
  usageHistory: AiOperationItem[];
  onOpenAccount: () => void;
}) {
  const { locale } = useLocale();
  const vi = locale === "vi";
  const totalPages = documents.reduce((sum, d) => sum + (d.page_count || d.pages || 0), 0);
  const totalBytes = documents.reduce((sum, d) => sum + (d.file_size || 0), 0);
  const readyDocs = documents.filter((d) => d.status === "ready").length;
  const pctLeft =
    quota && quota.plan_tokens > 0
      ? Math.round((quota.available_tokens / quota.plan_tokens) * 100)
      : 100;

  const nbItems = notebooks.map((nb, i) => ({
    label: nb.title,
    value: nb.document_count,
    color: CHART_COLORS[i % CHART_COLORS.length],
  }));
  const docPageItems = documents.slice(0, 8).map((d, i) => ({
    label: d.title.slice(0, 12),
    value: d.page_count || d.pages || 1,
    color: CHART_COLORS[i % CHART_COLORS.length],
  }));

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border bg-surface p-6 shadow-xs">
        <div>
          <span className="inline-flex rounded-full bg-primary-soft px-2.5 py-0.5 text-[11px] font-semibold text-primary">
            {vi ? "Thống kê cá nhân" : "Personal analytics"}
          </span>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink">
            {vi ? "Tổng quan nghiên cứu của bạn" : "Your reading & AI overview"}
          </h1>
          <p className="mt-1 text-sm text-ink-muted">
            {documents.length} PDF · {totalPages} {vi ? "trang" : "pages"} · {formatBytes(totalBytes)} ·{" "}
            {usageHistory.length} {vi ? "lượt AI kỳ này" : "AI operations this period"}
          </p>
        </div>
        <Button variant="secondary" onClick={onOpenAccount}>
          {vi ? "Xem chi tiết sổ Token →" : "Open full Token Ledger →"}
        </Button>
      </div>

      <div className="grid items-stretch gap-4 lg:grid-cols-12">
        {quota ? (
          <div className="lg:col-span-6">
            <DonutQuotaCard
              title={vi ? "Hạn mức Token còn lại" : "Budget Quota Left"}
              centerValue={`${pctLeft}%`}
              centerLabel={vi ? "còn lại" : "left"}
              footerNote={vi ? "Sổ token trực tiếp" : "Live ledger"}
              segments={[
                { label: vi ? "Khả dụng" : "Available", value: quota.available_tokens, color: "#2563EB" },
                { label: vi ? "Đã chốt" : "Settled", value: quota.settled_tokens, color: "#10B981" },
                { label: vi ? "Đang giữ" : "Held", value: quota.held_tokens, color: "#F59E0B" },
              ]}
            />
          </div>
        ) : null}
        <div className={quota ? "lg:col-span-6" : "lg:col-span-12"}>
          <div className="grid h-full gap-4 sm:grid-cols-2">
            <TickBarMetric
              title={vi ? "Tài liệu sẵn sàng đọc" : "Documents ready"}
              valueLabel={
                documents.length > 0
                  ? `${Math.round((readyDocs / documents.length) * 100)}%`
                  : "0%"
              }
              sublabel={`${readyDocs}/${documents.length} PDF`}
              ratio={documents.length > 0 ? readyDocs / documents.length : 0}
              accentColor="#2563EB"
              ticks={18}
            />
            <TickBarMetric
              title={vi ? "Mức độ sử dụng AI kỳ này" : "AI operations settled"}
              valueLabel={`${usageHistory.length}`}
              sublabel={vi ? "thao tác" : "ops"}
              ratio={Math.min(1, usageHistory.length / 10)}
              accentColor="#10B981"
              ticks={18}
            />
          </div>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <VerticalPillBarCard
            title={vi ? "Số trang theo tài liệu PDF" : "Pages per PDF document"}
            subtitle={vi ? "Số liệu trích xuất thực tế từ kho của bạn" : "Extracted directly from your library"}
            items={docPageItems}
            unit={vi ? "trang" : "pages"}
          />
        </div>
        <div className="lg:col-span-5">
          <CategoryBreakdownCard
            title={vi ? "Phân bổ tài liệu theo Notebook" : "Documents by Notebook"}
            items={nbItems}
            unit="PDF"
          />
        </div>
      </div>
    </div>
  );
}

interface AiPrefs {
  tone: "academic" | "natural" | "literal";
  keepOriginalTerms: boolean;
  preserveUnits: boolean;
  strictCitations: boolean;
  customInstruction: string;
}

const DEFAULT_PREFS: AiPrefs = {
  tone: "academic",
  keepOriginalTerms: true,
  preserveUnits: true,
  strictCitations: true,
  customInstruction: "",
};

export function AiBehaviourPanel({
  userId,
  workspaceData,
  selectedModel,
  setSelectedModel,
}: {
  userId: string;
  workspaceData: UserWorkspaceResponse;
  selectedModel: string;
  setSelectedModel: (value: string) => void;
}) {
  const { locale } = useLocale();
  const vi = locale === "vi";
  const storageKey = `lexora.ai.behaviour.${userId}`;
  const [prefs, setPrefs] = useState<AiPrefs>(DEFAULT_PREFS);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        const raw = localStorage.getItem(storageKey);
        if (raw) {
          setPrefs({ ...DEFAULT_PREFS, ...JSON.parse(raw) });
        }
      } catch {
        // Ignore corrupt local preferences
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [storageKey]);

  const handleSave = () => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(prefs));
      setSaved(true);
      setTimeout(() => setSaved(false), 2200);
    } catch {
      // Ignore storage quota error
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="rounded-2xl border border-border bg-surface p-6 shadow-xs">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-primary-soft px-2.5 py-0.5 text-[11px] font-semibold text-primary">
          <Sparkles className="h-3 w-3" aria-hidden="true" />
          <span>{vi ? "Hành vi AI" : "AI Behaviour"}</span>
        </span>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink">
          {vi ? "Cài đặt hành vi dịch & trợ lý AI" : "AI Behaviour Settings"}
        </h1>
        <p className="mt-1 text-sm text-ink-muted">
          {vi
            ? "Tùy chỉnh mô hình mặc định, văn phong bản dịch và nguyên tắc dẫn chứng của bạn."
            : "Customize your default model, translation style, and strict citation preferences."}
        </p>
      </div>

      <div className="space-y-6 rounded-2xl border border-border bg-surface p-6 shadow-xs">
        {/* Default Model */}
        <div className="space-y-2">
          <label className="text-sm font-semibold text-ink" htmlFor="ai-default-model">
            {vi ? "Mô hình dịch & hỏi đáp mặc định" : "Default translation & Q&A model"}
          </label>
          <select
            id="ai-default-model"
            value={selectedModel}
            onChange={(e) => setSelectedModel(e.target.value)}
            className="h-11 w-full rounded-xl border border-border bg-canvas px-3 text-sm text-ink outline-none focus:border-primary"
          >
            {workspaceData.models.map((m) => (
              <option key={m.name} value={m.name} disabled={!m.enabled}>
                {m.name}
                {!m.enabled ? (vi ? " — Cần nâng gói" : " — Plan upgrade required") : ""}
              </option>
            ))}
          </select>
        </div>

        {/* Translation Style */}
        <div className="space-y-2.5">
          <p className="text-sm font-semibold text-ink">
            {vi ? "Văn phong bản dịch" : "Translation style"}
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            {(
              [
                {
                  id: "academic",
                  title: vi ? "Học thuật chuẩn xác" : "Academic precision",
                  desc: vi ? "Giữ thuật ngữ chuyên ngành, câu mạch lạc." : "Formal terminology and structured prose.",
                },
                {
                  id: "natural",
                  title: vi ? "Tự nhiên dễ đọc" : "Natural & fluid",
                  desc: vi ? "Ưu tiên độ trôi chảy khi đọc dài." : "Optimized for smooth long-form reading.",
                },
                {
                  id: "literal",
                  title: vi ? "Sát cấu trúc gốc" : "Close to source",
                  desc: vi ? "Dễ đối chiếu từng mệnh đề Anh – Việt." : "Easy clause-by-clause verification.",
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPrefs((p) => ({ ...p, tone: opt.id }))}
                className={cn(
                  "rounded-xl border p-3.5 text-left transition-all",
                  prefs.tone === opt.id
                    ? "border-primary bg-primary-soft/60 ring-1 ring-primary/30"
                    : "border-border bg-canvas/50 hover:border-primary/40",
                )}
              >
                <p className="text-xs font-semibold text-ink">{opt.title}</p>
                <p className="mt-1 text-[11px] leading-4 text-ink-secondary">
                  {opt.desc}
                </p>
              </button>
            ))}
          </div>
        </div>

        {/* Precision Switches */}
        <div className="space-y-3 border-t border-border pt-5">
          <p className="text-sm font-semibold text-ink">
            {vi ? "Quy tắc bảo toàn nội dung" : "Fidelity & citation guardrails"}
          </p>
          {(
            [
              {
                key: "keepOriginalTerms",
                title: vi ? "Giữ thuật ngữ gốc trong ngoặc" : "Keep source terms in parentheses",
                desc: vi ? "Ví dụ: Trọng số chú ý (Attention weight) ở lần xuất hiện đầu." : "E.g. retain technical source terms on first mention.",
              },
              {
                key: "preserveUnits",
                title: vi ? "Bảo toàn tuyệt đối số liệu, công thức & đơn vị đo" : "Strictly preserve numbers, formulas & units",
                desc: vi ? "Không tự quy đổi đơn vị hay làm tròn số liệu khoa học." : "Never auto-convert units or round scientific values.",
              },
              {
                key: "strictCitations",
                title: vi ? "Từ chối suy đoán khi thiếu dẫn chứng" : "Refuse speculation without citations",
                desc: vi ? "Trợ lý AI chỉ trả lời dựa trên đoạn trích xác minh từ PDF." : "AI Q&A answers strictly from verified PDF passages.",
              },
            ] as const
          ).map((item) => (
            <label
              key={item.key}
              className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-border bg-canvas/50 p-3.5"
            >
              <div>
                <p className="text-xs font-semibold text-ink">{item.title}</p>
                <p className="mt-0.5 text-[11px] text-ink-muted">{item.desc}</p>
              </div>
              <input
                type="checkbox"
                checked={prefs[item.key]}
                onChange={(e) =>
                  setPrefs((p) => ({ ...p, [item.key]: e.target.checked }))
                }
                className="h-4 w-4 accent-primary"
              />
            </label>
          ))}
        </div>

        {/* Custom Domain Instruction */}
        <div className="space-y-2 border-t border-border pt-5">
          <label className="text-sm font-semibold text-ink" htmlFor="ai-custom-instruction">
            {vi ? "Ghi chú chuyên ngành / Từ điển riêng (tùy chọn)" : "Custom domain notes / glossary (optional)"}
          </label>
          <textarea
            id="ai-custom-instruction"
            rows={3}
            value={prefs.customInstruction}
            onChange={(e) =>
              setPrefs((p) => ({ ...p, customInstruction: e.target.value }))
            }
            placeholder={
              vi
                ? "Ví dụ: Ưu tiên thuật ngữ Y sinh chuẩn Bộ Y tế; giữ nguyên tên gen và viết tắt tiếng Anh..."
                : "Example: Prefer standard biomedical terminology; keep gene names in English..."
            }
            className="w-full rounded-xl border border-border bg-canvas p-3 text-sm text-ink outline-none focus:border-primary"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <Badge tone="muted">
            {vi ? "Lưu cục bộ theo tài khoản · Không gọi API trả phí" : "Saved locally per account · No paid API calls"}
          </Badge>
          <Button onClick={handleSave}>
            {saved ? <Check className="h-4 w-4" aria-hidden="true" /> : null}
            <span>
              {saved
                ? vi
                  ? "Đã lưu cài đặt"
                  : "Saved"
                : vi
                  ? "Lưu cài đặt AI"
                  : "Save AI settings"}
            </span>
          </Button>
        </div>
      </div>
    </div>
  );
}
