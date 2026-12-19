"use client";

import { useRef } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Compass,
  FolderKanban,
  Laptop,
  Languages,
} from "lucide-react";
import { useLocale } from "@/lib/i18n";

interface FeatureCardItem {
  number: string;
  title: { vi: string; en: string };
  summary: { vi: string; en: string };
  bullets: { vi: string[]; en: string[] };
  variant: "accent" | "primary" | "surface" | "dark" | "tint";
  href: string;
  cta: { vi: string; en: string };
  icon: typeof BookOpen;
}

const FEATURES: FeatureCardItem[] = [
  {
    number: "01",
    title: { vi: "Đọc song ngữ", en: "Bilingual reading" },
    summary: {
      vi: "Đặt nguyên bản tiếng Anh cạnh bản dịch tiếng Việt, giữ nguyên bố cục trang, bảng số liệu và thứ tự đọc nhiều cột.",
      en: "Place original English text beside Vietnamese translation while preserving page layout, tables, and multi-column reading order.",
    },
    bullets: {
      vi: ["Đồng bộ cuộn hai chiều", "Khóa tọa độ đoạn văn", "Hỗ trợ mọi ngành khoa học"],
      en: ["Bidirectional scroll sync", "Locked paragraph anchors", "Built for every discipline"],
    },
    variant: "accent",
    href: "/login",
    cta: { vi: "Mở không gian đọc", en: "Open reading workspace" },
    icon: BookOpen,
  },
  {
    number: "02",
    title: { vi: "Dịch theo ngữ cảnh", en: "Contextual translation" },
    summary: {
      vi: "Bảo toàn thuật ngữ chuyên ngành, đơn vị đo, ký hiệu và câu phủ định; cho phép chọn ngữ cảnh lĩnh vực hoặc chế độ tổng quát.",
      en: "Preserve technical terminology, physical units, symbols, and negations with domain-aware context and custom glossaries.",
    },
    bullets: {
      vi: ["Từ điển thuật ngữ riêng", "Bảo toàn hiệu đính thủ công", "Tách bộ nhớ theo tài liệu"],
      en: ["Personal term glossaries", "Preserves manual edits", "Isolated per-document memory"],
    },
    variant: "dark",
    href: "/login",
    cta: { vi: "Khám phá bộ dịch", en: "Explore translation" },
    icon: Languages,
  },
  {
    number: "03",
    title: { vi: "Hỏi đáp có dẫn chứng", en: "Cited AI Q&A" },
    summary: {
      vi: "Đặt câu hỏi bằng tiếng Việt trên tài liệu tiếng Anh. Khi nguồn không đủ dữ kiện, hệ thống từ chối rõ ràng thay vì suy đoán.",
      en: "Ask in Vietnamese or English across English PDFs. When evidence is missing, Lexora refuses cleanly instead of guessing.",
    },
    bullets: {
      vi: ["Trích dẫn về đúng trang & ô", "Từ chối khi thiếu căn cứ", "Minh bạch số dư token"],
      en: ["Exact page & cell citations", "Explicit insufficient-evidence refusal", "Transparent token balance"],
    },
    variant: "primary",
    href: "/login",
    cta: { vi: "Xem nguyên tắc dẫn nguồn", en: "See citation principles" },
    icon: Compass,
  },
  {
    number: "04",
    title: { vi: "Quản lý thư viện", en: "Library management" },
    summary: {
      vi: "Tổ chức tài liệu theo sổ nghiên cứu riêng của từng tài khoản, kiểm soát quyền truy cập ở máy chủ và tìm kiếm nhanh không dấu.",
      en: "Organize documents in private per-account notebooks with server-enforced access control and instant search.",
    },
    bullets: {
      vi: ["Cô lập dữ liệu theo chủ sở hữu", "Phân quyền User · Staff · Admin", "Theo dõi phiên bản tài liệu"],
      en: ["Strict owner data isolation", "User · Staff · Admin RBAC", "Document version tracking"],
    },
    variant: "surface",
    href: "/login",
    cta: { vi: "Vào thư viện cá nhân", en: "Open personal library" },
    icon: FolderKanban,
  },
  {
    number: "05",
    title: { vi: "Trải nghiệm Desktop", en: "Desktop experience" },
    summary: {
      vi: "Bản cài Windows x64 tùy chọn cho tài liệu nhạy cảm cần xử lý ngoại tuyến bằng VinAI, kèm tra cứu bản cập nhật an toàn (U02).",
      en: "Optional Windows x64 app for sensitive documents requiring offline CPU translation, backed by safe channel-isolated U02 release checks.",
    },
    bullets: {
      vi: ["Đọc & dịch ngoại tuyến CPU", "Sao lưu & khôi phục ZIP", "Kênh Stable tách biệt Beta"],
      en: ["Offline CPU reading & translation", "ZIP backup & restore", "Stable isolated from Beta"],
    },
    variant: "tint",
    href: "#desktop",
    cta: { vi: "Kiểm tra bản Desktop", en: "Check Desktop releases" },
    icon: Laptop,
  },
];

const SHOWCASE_COPY = {
  vi: {
    hLine1: "Mọi bước nghiên cứu tài liệu,",
    hLine2: "trong một không gian thống nhất",
    eyebrow: "NĂNG LỰC CỐT LÕI",
    desc: "Từ đọc song ngữ hai cột đến hỏi đáp có bằng chứng và bản cài Desktop ngoại tuyến — thiết kế cho sinh viên, nhà nghiên cứu và biên tập viên ở mọi lĩnh vực khoa học.",
    prev: "Xem tính năng trước",
    next: "Xem tính năng tiếp theo",
    railAria: "Danh sách tính năng Lexora",
  },
  en: {
    hLine1: "Every step of document research,",
    hLine2: "in one unified workspace",
    eyebrow: "CORE CAPABILITIES",
    desc: "From side-by-side bilingual reading to grounded Q&A and an offline Windows Desktop app — crafted for students, researchers, and editors across all scientific domains.",
    prev: "Previous feature",
    next: "Next feature",
    railAria: "Lexora feature showcase",
  },
} as const;

const VARIANT_CLASSES: Record<FeatureCardItem["variant"], string> = {
  accent: "bg-accent text-on-accent border-transparent",
  primary: "bg-primary text-on-primary border-transparent",
  dark: "bg-surface-dark text-white border-border/60",
  surface: "bg-surface text-ink border-border",
  tint: "bg-canvas-subtle text-ink border-border",
};

export function FeatureShowcaseSection() {
  const { locale } = useLocale();
  const copy = SHOWCASE_COPY[locale];
  const railRef = useRef<HTMLDivElement>(null);

  const scrollRail = (direction: -1 | 1) => {
    const rail = railRef.current;
    if (!rail) return;
    rail.scrollBy({ left: direction * 360, behavior: "smooth" });
  };

  return (
    <section
      id="features"
      className="relative z-20 mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 lg:py-24"
    >
      {/* Dantora-inspired asymmetric header */}
      <div className="mb-10 grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-end">
        <div className="lg:col-span-7">
          <h2 className="text-3xl font-normal tracking-[-0.025em] text-ink sm:text-4xl lg:text-[3rem] lg:leading-[1.08]">
            {copy.hLine1}
            <br />
            {copy.hLine2}
          </h2>
        </div>
        <div className="flex flex-col gap-4 lg:col-span-5 lg:items-end">
          <div className="max-w-md lg:text-left">
            <p className="text-xs font-medium tracking-[0.16em] text-primary uppercase">
              {copy.eyebrow}
            </p>
            <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
              {copy.desc}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => scrollRail(-1)}
              aria-label={copy.prev}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-border bg-surface text-ink transition-colors hover:border-primary hover:text-primary"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => scrollRail(1)}
              aria-label={copy.next}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-border bg-surface text-ink transition-colors hover:border-primary hover:text-primary"
            >
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Horizontal Showcase Rail with keyboard & button scroll support */}
      <div
        ref={railRef}
        tabIndex={0}
        role="region"
        aria-label={copy.railAria}
        className="no-scrollbar flex snap-x snap-mandatory gap-5 overflow-x-auto pb-4 focus-visible:rounded-2xl"
      >
        {FEATURES.map((card) => {
          const Icon = card.icon;
          const isDarkSurface =
            card.variant === "dark" || card.variant === "primary";
          const isAccentSurface = card.variant === "accent";
          return (
            <article
              key={card.number}
              className={`flex min-h-[390px] w-[85vw] max-w-[330px] shrink-0 snap-start flex-col justify-between rounded-[24px] border p-7 transition-transform duration-300 hover:-translate-y-1 sm:w-[320px] ${VARIANT_CLASSES[card.variant]}`}
            >
              <div>
                <div className="flex items-center justify-between">
                  <span
                    className={`font-mono text-xs font-medium ${
                      isDarkSurface
                        ? "text-white/75"
                        : isAccentSurface
                          ? "text-on-accent/70"
                          : "text-ink-muted"
                    }`}
                  >
                    {card.number}
                  </span>
                  <span
                    className={`inline-flex h-9 w-9 items-center justify-center rounded-full ${
                      isDarkSurface
                        ? "bg-white/12 text-white"
                        : isAccentSurface
                          ? "bg-on-accent/10 text-on-accent"
                          : "bg-primary-soft text-primary"
                    }`}
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                </div>
                <h3 className="mt-5 text-2xl font-normal tracking-tight">
                  {card.title[locale]}
                </h3>
                <p
                  className={`mt-3 text-sm leading-relaxed ${
                    isDarkSurface
                      ? "text-white/85"
                      : isAccentSurface
                        ? "text-on-accent/80"
                        : "text-ink-secondary"
                  }`}
                >
                  {card.summary[locale]}
                </p>
              </div>

              <div className="mt-6">
                <ul
                  className={`divide-y text-xs ${
                    isDarkSurface
                      ? "divide-white/15 text-white/85"
                      : isAccentSurface
                        ? "divide-on-accent/15 text-on-accent/85"
                        : "divide-border text-ink-secondary"
                  }`}
                >
                  {card.bullets[locale].map((bullet) => (
                    <li
                      key={bullet}
                      className="flex items-center justify-between py-2.5"
                    >
                      <span>{bullet}</span>
                      <ArrowUpRight
                        className="h-3.5 w-3.5 shrink-0 opacity-70"
                        aria-hidden="true"
                      />
                    </li>
                  ))}
                </ul>

                <div className="mt-5 flex items-center justify-between pt-1">
                  <Link
                    href={card.href}
                    className="inline-flex items-center gap-2 text-xs font-medium underline-offset-4 hover:underline"
                  >
                    <span>{card.cta[locale]}</span>
                  </Link>
                  <Link
                    href={card.href}
                    aria-label={card.cta[locale]}
                    className={`inline-flex h-9 w-9 items-center justify-center rounded-full border transition-colors ${
                      isDarkSurface
                        ? "border-white/30 text-white hover:bg-white/15"
                        : isAccentSurface
                          ? "border-on-accent/30 text-on-accent hover:bg-on-accent/10"
                          : "border-border-strong text-ink hover:bg-canvas"
                    }`}
                  >
                    <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
