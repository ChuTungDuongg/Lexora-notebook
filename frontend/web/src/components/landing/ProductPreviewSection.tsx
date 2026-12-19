"use client";

import { useState } from "react";
import { ArrowUpRight, CheckCircle2, FileText, Sparkles } from "lucide-react";
import { useLocale } from "@/lib/i18n";

interface PreviewBlock {
  id: string;
  pageLabel: { vi: string; en: string };
  enHeading: string;
  enText: string;
  viHeading: string;
  viText: string;
  citationTag: { vi: string; en: string };
  question: { vi: string; en: string };
  answer: { vi: string; en: string };
  evidenceNote: { vi: string; en: string };
}

const SAMPLE_BLOCKS: PreviewBlock[] = [
  {
    id: "market-days",
    pageLabel: {
      vi: "Market Days · Trang 1 / 1",
      en: "Market Days · Page 1 / 1",
    },
    enHeading: "Table 1 — April Revenue vs. March",
    enText:
      "April revenue reached USD 1,500 (+25% compared with March). Operating costs and supplier invoices were not recorded in this sheet.",
    viHeading: "Bảng 1 — Doanh thu tháng 4 so với tháng 3",
    viText:
      "Doanh thu tháng 4 đạt 1.500 USD (tăng 25% so với tháng 3). Chi phí vận hành và hóa đơn nhà cung cấp chưa được ghi nhận trong bảng này.",
    citationTag: { vi: "[1] Trang 1 · Bảng 1", en: "[1] Page 1 · Table 1" },
    question: {
      vi: "Tháng 4 lãi bao nhiêu và tăng bao nhiêu phần trăm?",
      en: "What was April profit and how much did it grow?",
    },
    answer: {
      vi: "Chưa đủ dữ liệu để tính lợi nhuận tháng 4 vì tài liệu chưa ghi nhận chi phí. Riêng doanh thu đạt 1.500 USD, tăng 25% so với tháng 3.",
      en: "Insufficient evidence to calculate April profit because operating costs are not recorded in this sheet. Reported revenue reached USD 1,500 (+25% vs. March).",
    },
    evidenceNote: {
      vi: "Đối chiếu trực tiếp 2 vùng gốc: bảng số liệu doanh thu và ghi chú cuối trang.",
      en: "Cross-checked directly against 2 source blocks: revenue table and sheet footnote.",
    },
  },
  {
    id: "light-color",
    pageLabel: {
      vi: "Light and Color · Trang 2 / 3",
      en: "Light and Color · Page 2 / 3",
    },
    enHeading: "Figure 2 — Wavelength Comparison",
    enText:
      "Red light has a longer wavelength (~650 nm) and lower frequency, whereas blue light oscillates at a shorter wavelength (~470 nm).",
    viHeading: "Hình 2 — So sánh bước sóng ánh sáng",
    viText:
      "Ánh sáng đỏ có bước sóng dài hơn (~650 nm) và tần số thấp hơn, trong khi ánh sáng xanh lam dao động ở bước sóng ngắn hơn (~470 nm).",
    citationTag: { vi: "[2] Trang 2 · Hình 2", en: "[2] Page 2 · Figure 2" },
    question: {
      vi: "Sự khác biệt giữa bước sóng ánh sáng đỏ và xanh lam là gì?",
      en: "How do red and blue light wavelengths differ?",
    },
    answer: {
      vi: "Ánh sáng đỏ có bước sóng dài hơn (~650 nm, tần số thấp hơn), còn ánh sáng xanh lam có bước sóng ngắn hơn (~470 nm).",
      en: "Red light has a longer wavelength (~650 nm, lower frequency), whereas blue light oscillates at a shorter wavelength (~470 nm).",
    },
    evidenceNote: {
      vi: "Giữ nguyên đơn vị đo (nm) và liên kết hai chiều giữa hình gốc và bản dịch.",
      en: "Preserves physical units (nm) with bidirectional linking between original figure and translation.",
    },
  },
];

const PREVIEW_UI = {
  vi: {
    eyebrow: "TRẢI NGHIỆM NGHIÊN CỨU SONG NGỮ",
    hLine1: "Một câu hỏi tiếng Việt.",
    hLine2: "Mở đúng dòng gốc trong PDF.",
    badge: "Mô phỏng giao diện P0",
    linkLabel: "Liên kết đoạn hai chiều",
    enBadge: "EN · Bản gốc PDF",
    blockLocked: "Tọa độ đoạn đã khóa",
    hint: "Nhấp vào thẻ trích dẫn ở cột Trợ lý AI để bật/tắt vùng tô sáng đoạn nguồn tương ứng.",
    viBadge: "VI · Dịch theo ngữ cảnh",
    unitsKept: "Giữ số & đơn vị",
    verified: "Đã đối chiếu số liệu, đơn vị và mệnh đề phủ định",
    qaTitle: "Hỏi đáp có dẫn chứng",
    hlOn: "Đang tô sáng nguồn",
    hlOff: "Nhấn để mở nguồn",
  },
  en: {
    eyebrow: "BILINGUAL RESEARCH EXPERIENCE",
    hLine1: "Ask in your language.",
    hLine2: "Jump straight to the source PDF.",
    badge: "P0 Interface Preview",
    linkLabel: "Bidirectional block sync",
    enBadge: "EN · Original PDF",
    blockLocked: "Locked block coordinates",
    hint: "Click the citation chip in the AI Assistant pane to toggle source passage highlighting.",
    viBadge: "VI · Contextual Translation",
    unitsKept: "Numbers & units kept",
    verified: "Verified figures, units, and negation clauses",
    qaTitle: "Grounded Q&A",
    hlOn: "Source highlighted",
    hlOff: "Click to highlight source",
  },
} as const;

export function ProductPreviewSection() {
  const { locale } = useLocale();
  const ui = PREVIEW_UI[locale];
  const [selectedId, setSelectedId] = useState<string>(SAMPLE_BLOCKS[0].id);
  const [highlighted, setHighlighted] = useState<boolean>(true);
  const active =
    SAMPLE_BLOCKS.find((item) => item.id === selectedId) ?? SAMPLE_BLOCKS[0];

  return (
    <section
      id="preview"
      className="relative z-10 mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 lg:py-24"
    >
      <div className="rounded-[28px] border border-border bg-surface p-6 shadow-md sm:p-10 lg:p-12">
        <div className="mb-8 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <p className="text-xs font-medium tracking-[0.16em] text-primary uppercase">
              {ui.eyebrow}
            </p>
            <h2 className="mt-3 text-3xl font-normal tracking-[-0.025em] text-ink sm:text-4xl lg:text-[2.75rem] lg:leading-[1.1]">
              {ui.hLine1}
              <br />
              {ui.hLine2}
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {SAMPLE_BLOCKS.map((item) => {
              const isSelected = item.id === active.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(item.id);
                    setHighlighted(true);
                  }}
                  aria-pressed={isSelected}
                  className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-medium transition-colors ${
                    isSelected
                      ? "border-primary bg-primary text-on-primary"
                      : "border-border bg-surface-muted text-ink-secondary hover:border-border-strong hover:text-ink"
                  }`}
                >
                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{item.pageLabel[locale].split(" · ")[0]}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Workspace frame mirroring Engineering Report Figure 3 */}
        <div className="overflow-hidden rounded-2xl border border-border bg-canvas">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface-dark px-5 py-3 text-xs text-white">
            <div className="flex items-center gap-2.5">
              <span className="font-semibold tracking-tight text-white">Lexora</span>
              <span className="text-white/40">/</span>
              <span className="text-white/85">{active.pageLabel[locale]}</span>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-white/75">
              <span className="rounded-full bg-white/10 px-2.5 py-0.5 font-mono">
                {ui.badge}
              </span>
              <span className="hidden sm:inline">{ui.linkLabel}</span>
            </div>
          </div>

          <div className="grid grid-cols-1 divide-y divide-border lg:grid-cols-12 lg:divide-x lg:divide-y-0">
            {/* Left: Original English PDF Pane */}
            <div className="bg-surface p-5 sm:p-6 lg:col-span-4">
              <div className="mb-3 flex items-center justify-between">
                <span className="rounded-md bg-canvas px-2 py-0.5 font-mono text-[11px] font-medium text-primary">
                  {ui.enBadge}
                </span>
                <span className="font-mono text-[11px] text-ink-muted">
                  {ui.blockLocked}
                </span>
              </div>
              <p className="text-xs font-semibold text-ink-secondary">
                {active.enHeading}
              </p>
              <div
                className={`mt-3 rounded-xl border p-4 text-sm leading-relaxed transition-colors ${
                  highlighted
                    ? "border-primary/40 bg-primary-soft/75 text-ink"
                    : "border-border bg-surface-muted text-ink-secondary"
                }`}
              >
                {active.enText}
              </div>
              <p className="mt-3 text-xs text-ink-muted">{ui.hint}</p>
            </div>

            {/* Center: Vietnamese Contextual Translation */}
            <div className="bg-surface p-5 sm:p-6 lg:col-span-4">
              <div className="mb-3 flex items-center justify-between">
                <span className="rounded-md bg-accent px-2 py-0.5 font-mono text-[11px] font-medium text-on-accent">
                  {ui.viBadge}
                </span>
                <span className="font-mono text-[11px] text-ink-muted">
                  {ui.unitsKept}
                </span>
              </div>
              <p className="text-xs font-semibold text-ink-secondary">
                {active.viHeading}
              </p>
              <div
                className={`mt-3 rounded-xl border p-4 text-sm leading-relaxed transition-colors ${
                  highlighted
                    ? "border-secondary/40 bg-secondary-soft/60 text-ink"
                    : "border-border bg-surface-muted text-ink-secondary"
                }`}
              >
                {active.viText}
              </div>
              <div className="mt-4 flex items-center gap-2 text-xs text-success">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{ui.verified}</span>
              </div>
            </div>

            {/* Right: Grounded AI Assistant */}
            <div className="bg-surface-muted p-5 sm:p-6 lg:col-span-4">
              <div className="mb-3 flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  {ui.qaTitle}
                </span>
                <span className="font-mono text-[11px] text-ink-muted">
                  Lexora AI
                </span>
              </div>
              <div className="rounded-xl border border-border bg-surface p-3.5 text-xs font-medium text-ink">
                “{active.question[locale]}”
              </div>
              <div className="mt-3 rounded-xl border border-primary/20 bg-surface p-4 text-sm leading-relaxed text-ink">
                <p>{active.answer[locale]}</p>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                  <button
                    type="button"
                    onClick={() => setHighlighted((prev) => !prev)}
                    aria-pressed={highlighted}
                    className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 font-mono text-[11px] font-medium text-on-primary transition-colors hover:bg-primary-hover"
                  >
                    <span>{active.citationTag[locale]}</span>
                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  </button>
                  <span className="min-w-[138px] text-right text-[11px] text-ink-muted">
                    {highlighted ? ui.hlOn : ui.hlOff}
                  </span>
                </div>
              </div>
              <p className="mt-3 text-xs text-ink-secondary">
                {active.evidenceNote[locale]}
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
