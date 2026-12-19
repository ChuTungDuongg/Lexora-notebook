"use client";

import Link from "next/link";
import { ArrowUpRight, CheckCircle2, FileUp, Languages, ShieldCheck } from "lucide-react";
import { useLocale } from "@/lib/i18n";
import { ReleaseCheck } from "@/components/workspaces/user/ReleaseCheck";
import { LandingNav } from "@/components/landing/LandingNav";
import { HeroInkCanvas } from "@/components/landing/HeroInkCanvas";
import { ProductPreviewSection } from "@/components/landing/ProductPreviewSection";
import { FeatureShowcaseSection } from "@/components/landing/FeatureShowcaseSection";
import { SectionSnapRail } from "@/components/landing/SectionSnapRail";

const LANDING_COPY = {
  vi: {
    skip: "Chuyển đến nội dung chính",
    eyebrow: "LEXORA · KHÔNG GIAN NGHIÊN CỨU AI",
    headlineLine1: "Đọc sâu hơn.",
    headlineLine2: "Hiểu xa hơn.",
    heroSub:
      "Đọc tài liệu song ngữ, dịch theo ngữ cảnh và tìm câu trả lời có dẫn chứng ngay trên từng trang tài liệu — từ khoa học máy tính, y sinh, vật lý, cơ khí đến nhân văn.",
    platformNote: "Web ưu tiên nghiên cứu · Desktop Windows tùy chọn ngoại tuyến",
    primaryCta: "Bắt đầu sử dụng",
    secondaryCta: "Khám phá Lexora",
    capabilityTags: [
      "Đọc PDF song ngữ",
      "Dịch theo ngữ cảnh",
      "Hỏi đáp có dẫn chứng",
      "Khoa học đa ngành",
      "Lexora Desktop Windows",
    ],
    howEyebrow: "CÁCH HOẠT ĐỘNG",
    howHeading: "Một quy trình rõ ràng từ trang PDF đến kết luận có căn cứ",
    howSub:
      "Giữ nguyên định danh đoạn văn xuyên suốt đọc, dịch và hỏi đáp — không thất lạc nguồn khi chuyển thiết bị hay hiệu đính lại.",
    stepPrefix: "BƯỚC",
    steps: [
      {
        number: "01",
        title: "Thêm tài liệu",
        description:
          "Tải PDF tiếng Anh thuộc bất kỳ chuyên ngành nào vào sổ nghiên cứu cá nhân hoặc mở cục bộ trên Lexora Desktop.",
        icon: FileUp,
      },
      {
        number: "02",
        title: "Đọc và dịch",
        description:
          "Theo dõi bản gốc và bản dịch tiếng Việt song song, chọn ngữ cảnh lĩnh vực, giữ số liệu, đơn vị và bản hiệu đính riêng.",
        icon: Languages,
      },
      {
        number: "03",
        title: "Hỏi đáp và kiểm chứng",
        description:
          "Đặt câu hỏi bằng tiếng Việt và nhấp vào trích dẫn để quay về đúng trang, đúng bảng gốc — minh bạch số dư token.",
        icon: ShieldCheck,
      },
    ],
    plansEyebrow: "PHƯƠNG ÁN GÓI DỊCH VỤ (ĐỀ XUẤT P0)",
    plansHeading: "Hạn mức minh bạch theo token",
    plansDisclaimer:
      "Bảng dưới là phương án đề xuất theo hồ sơ kỹ thuật ngày 18/12/2026. Giai đoạn P0 Demo không thu tiền và chỉ mở Lexora AI (Luna).",
    planBadge: "Đề xuất P0",
    perMonth: "/ tháng",
    modelLabel: "Mô hình:",
    tokenRule: "Đếm đúng mỗi token 1 lần",
    plans: [
      {
        name: "Free",
        price: "0 đ / tháng",
        tokens: "200.000 token",
        models: "Lexora AI (Luna)",
        note: "Tối đa 3 PDF/tháng khi còn token. Dịch trọn tệp đã nhận.",
      },
      {
        name: "Plus",
        price: "39.000 đ / tháng",
        tokens: "800.000 token",
        models: "Lexora AI (Luna)",
        note: "Không giới hạn 3 tệp/tháng. Lưu ghi chú & vị trí đọc.",
      },
      {
        name: "Pro",
        price: "99.000 đ / tháng",
        tokens: "2.000.000 token",
        models: "Lexora AI + Pro (tối đa 100.000)",
        note: "Phân tích chuyên sâu cho nghiên cứu nhiều tài liệu.",
      },
      {
        name: "Ultra",
        price: "449.000 đ / tháng",
        tokens: "10.000.000 token",
        models: "Lexora AI + Pro + Ultra",
        note: "Hạn mức lớn nhất cho khối lượng đọc & kiểm chứng cao.",
      },
    ],
    finalEyebrow: "SẴN SÀNG TRẢI NGHIỆM",
    finalHeading: "Bước vào không gian đọc song ngữ và kiểm chứng nguồn",
    finalSub:
      "Đăng nhập để vào đúng không gian làm việc theo vai trò được máy chủ xác thực: Người dùng, Nhân viên vận hành hoặc Quản trị hệ thống.",
    finalPrimary: "Đăng nhập vào Lexora",
    finalSecondary: "Xem lại tính năng",
    footerTagline:
      "Đọc đa ngôn ngữ. Nghiên cứu có bằng chứng. Phiên bản triển khai Sprint 01 · Day 02 (19/12/2026).",
    footerNavAria: "Liên kết chân trang",
    footerLinks: {
      features: "Tính năng",
      how: "Cách hoạt động",
      plans: "Gói đề xuất",
      login: "Đăng nhập",
    },
  },
  en: {
    skip: "Skip to main content",
    eyebrow: "LEXORA · AI RESEARCH WORKSPACE",
    headlineLine1: "Read deeper.",
    headlineLine2: "Understand further.",
    heroSub:
      "Read bilingual PDFs side by side, translate in disciplinary context, and get grounded answers linked straight to the source page — across computer science, biomedicine, physics, engineering, and humanities.",
    platformNote: "Research-first Web · Optional offline Windows Desktop",
    primaryCta: "Get started",
    secondaryCta: "Explore Lexora",
    capabilityTags: [
      "Bilingual PDF reader",
      "Contextual translation",
      "Cited AI Q&A",
      "Multidisciplinary science",
      "Lexora Desktop Windows",
    ],
    howEyebrow: "HOW IT WORKS",
    howHeading: "One verifiable workflow from source PDF to grounded conclusions",
    howSub:
      "Every paragraph preserves its stable block ID across reading, translation, and Q&A — so citations never break across devices or edits.",
    stepPrefix: "STEP",
    steps: [
      {
        number: "01",
        title: "Add documents",
        description:
          "Upload English PDFs from any academic field into your private research notebook or open locally in Lexora Desktop.",
        icon: FileUp,
      },
      {
        number: "02",
        title: "Read and translate",
        description:
          "Follow original text and Vietnamese translation side by side with domain context, preserved figures, units, and custom edits.",
        icon: Languages,
      },
      {
        number: "03",
        title: "Ask and verify",
        description:
          "Ask questions in Vietnamese or English and click any citation to jump back to the exact source page and table with transparent token accounting.",
        icon: ShieldCheck,
      },
    ],
    plansEyebrow: "PROPOSED SERVICE TIERS (P0 DRAFT)",
    plansHeading: "Transparent token-based allowances",
    plansDisclaimer:
      "The table below reflects proposed tiers from the 18/12/2026 Engineering Report. P0 Demo does not collect payment and runs Lexora AI (Luna) only.",
    planBadge: "P0 Draft",
    perMonth: "/ month",
    modelLabel: "Models:",
    tokenRule: "Every token counted strictly once",
    plans: [
      {
        name: "Free",
        price: "0 VND / mo",
        tokens: "200,000 tokens",
        models: "Lexora AI (Luna)",
        note: "Up to 3 PDFs/month within token balance. Full-file translation included.",
      },
      {
        name: "Plus",
        price: "39,000 VND / mo",
        tokens: "800,000 tokens",
        models: "Lexora AI (Luna)",
        note: "No 3-PDF monthly cap. Sync notes and reading positions.",
      },
      {
        name: "Pro",
        price: "99,000 VND / mo",
        tokens: "2,000,000 tokens",
        models: "Lexora AI + Pro (up to 100,000)",
        note: "Deeper synthesis across multi-document literature reviews.",
      },
      {
        name: "Ultra",
        price: "449,000 VND / mo",
        tokens: "10,000,000 tokens",
        models: "Lexora AI + Pro + Ultra",
        note: "Highest allowance for heavy reading and citation verification.",
      },
    ],
    finalEyebrow: "READY TO EXPLORE",
    finalHeading: "Step into a calmer bilingual research workspace",
    finalSub:
      "Sign in to enter the workspace authorized by the server for your role: User, Operations Staff, or System Administrator.",
    finalPrimary: "Sign in to Lexora",
    finalSecondary: "Review features",
    footerTagline:
      "Multilingual reading. Evidence-backed research. Sprint 01 · Day 02 implementation (19/12/2026).",
    footerNavAria: "Footer navigation",
    footerLinks: {
      features: "Features",
      how: "How it works",
      plans: "Proposed plans",
      login: "Sign in",
    },
  },
} as const;

export default function LandingPage() {
  const { locale } = useLocale();
  const t = LANDING_COPY[locale];

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-primary focus:px-4 focus:py-2 focus:text-xs focus:font-medium focus:text-on-primary focus:shadow-md"
      >
        {t.skip}
      </a>
      <LandingNav />
      <SectionSnapRail />

      <main id="main-content">
        {/* Section 02 — Asymmetric Dantora-inspired Hero */}
        <section id="hero" className="relative overflow-hidden px-4 pb-10 pt-4 sm:px-6 lg:px-8 lg:pb-14 lg:pt-6">
          <div className="mx-auto max-w-7xl">
            <div className="relative grid min-h-[450px] grid-cols-1 items-center gap-6 lg:min-h-[500px] lg:grid-cols-12">
              {/* Left Editorial Copy (Lexend tight geometric display matching user typography) */}
              <div className="relative z-10 max-w-xl lg:col-span-5">
                <p className="text-xs font-medium tracking-[0.18em] text-primary uppercase">
                  {t.eyebrow}
                </p>
                <h1 className="mt-3 text-5xl font-normal tracking-[-0.03em] text-ink sm:text-6xl lg:text-[4.1rem] lg:leading-[1.04]">
                  {t.headlineLine1}
                  <br />
                  {t.headlineLine2}
                </h1>
                <p className="mt-5 max-w-lg text-base leading-relaxed text-ink-secondary sm:text-lg lg:min-h-[112px]">
                  {t.heroSub}
                </p>
              </div>

              {/* Right Organic Ink-Particle Cloud Morphing Across 20 Multidisciplinary Symbols */}
              <div className="relative h-[430px] w-full sm:h-[460px] lg:col-span-7 lg:h-[505px]">
                <HeroInkCanvas />
              </div>
            </div>

            {/* Bottom Utility Hairline Bar (Dantora signature layout) */}
            <div className="mt-4 flex flex-col gap-5 border-t border-border pt-5 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <div className="flex items-center gap-3 text-xs text-ink-secondary">
                  <span>{t.platformNote}</span>
                  <span className="hidden h-px w-10 bg-border-strong sm:inline-block" />
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <Link
                    href="/login"
                    className="inline-flex min-w-[180px] items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-medium text-on-primary shadow-xs transition-colors hover:bg-primary-hover"
                  >
                    <span>{t.primaryCta}</span>
                    <ArrowUpRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                  </Link>
                  <a
                    href="#preview"
                    className="inline-flex min-w-[164px] items-center justify-center gap-2 rounded-full bg-accent px-6 py-3 text-sm font-medium text-on-accent transition-colors hover:bg-accent-hover"
                  >
                    <span>{t.secondaryCta}</span>
                  </a>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 lg:max-w-md lg:justify-end">
                {t.capabilityTags.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-full border border-border bg-surface/90 px-3.5 py-1.5 text-xs font-medium text-ink-secondary"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Section 03 — Product Preview */}
        <ProductPreviewSection />

        {/* Section 04 — Horizontal Feature Showcase */}
        <FeatureShowcaseSection />

        {/* Section 05 — How It Works (Elevated Editorial White Sheet) */}
        <section
          id="how-it-works"
          className="relative z-30 mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 lg:py-24"
        >
          <div className="rounded-[28px] border border-border bg-surface p-8 shadow-sm sm:p-12 lg:p-16">
            <div className="mx-auto max-w-2xl text-center">
              <p className="text-xs font-medium tracking-[0.16em] text-primary uppercase">
                {t.howEyebrow}
              </p>
              <h2 className="mt-3 text-3xl font-normal tracking-[-0.025em] text-ink sm:text-4xl lg:text-[2.75rem] lg:leading-[1.12]">
                {t.howHeading}
              </h2>
              <p className="mt-4 text-sm leading-relaxed text-ink-secondary sm:text-base">
                {t.howSub}
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-3">
              {t.steps.map((step) => {
                const Icon = step.icon;
                return (
                  <div
                    key={step.number}
                    className="flex flex-col justify-between rounded-2xl border border-border bg-canvas/70 p-6"
                  >
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-xs font-semibold text-primary">
                          {t.stepPrefix} {step.number}
                        </span>
                        <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-surface text-primary shadow-xs">
                          <Icon className="h-5 w-5" aria-hidden="true" />
                        </span>
                      </div>
                      <h3 className="mt-5 text-xl font-medium text-ink">
                        {step.title}
                      </h3>
                      <p className="mt-2.5 text-sm leading-relaxed text-ink-secondary">
                        {step.description}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Transparent Proposed Tiers (Grounded strictly in docs/vision.md) */}
        <section
          id="plans"
          className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8 lg:py-20"
        >
          <div className="mb-8 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-xs font-medium tracking-[0.16em] text-primary uppercase">
                {t.plansEyebrow}
              </p>
              <h2 className="mt-2 text-3xl font-normal tracking-[-0.025em] text-ink sm:text-4xl">
                {t.plansHeading}
              </h2>
            </div>
            <p className="max-w-md text-xs leading-relaxed text-ink-muted">
              {t.plansDisclaimer}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {t.plans.map((plan) => (
              <div
                key={plan.name}
                className="flex flex-col justify-between rounded-2xl border border-border bg-surface p-6"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <h3 className="text-lg font-semibold text-ink">{plan.name}</h3>
                    <span className="rounded-full bg-canvas px-2.5 py-0.5 font-mono text-[11px] text-primary">
                      {t.planBadge}
                    </span>
                  </div>
                  <p className="mt-3 text-2xl font-normal tracking-tight text-ink">
                    {plan.price}
                  </p>
                  <p className="mt-1 font-mono text-xs text-primary">
                    {plan.tokens} {t.perMonth}
                  </p>
                  <p className="mt-4 text-xs font-medium text-ink-secondary">
                    {t.modelLabel} {plan.models}
                  </p>
                  <p className="mt-2 text-xs leading-relaxed text-ink-muted">
                    {plan.note}
                  </p>
                </div>
                <div className="mt-5 border-t border-border pt-4 text-xs text-ink-secondary">
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2
                      className="h-3.5 w-3.5 text-primary"
                      aria-hidden="true"
                    />
                    {t.tokenRule}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Section 06 — Final CTA */}
        <section id="cta" className="mx-auto max-w-7xl px-4 pb-20 pt-6 sm:px-6 lg:px-8">
          <div className="relative overflow-hidden rounded-[28px] bg-primary px-6 py-12 text-on-primary shadow-lg sm:px-12 lg:flex lg:items-center lg:justify-between lg:px-16 lg:py-16">
            <div className="max-w-xl">
              <p className="text-xs font-medium tracking-[0.18em] text-accent uppercase">
                {t.finalEyebrow}
              </p>
              <h2 className="mt-3 text-3xl font-normal tracking-[-0.025em] sm:text-4xl">
                {t.finalHeading}
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-white/80 sm:text-base">
                {t.finalSub}
              </p>
            </div>
            <div className="mt-8 flex flex-wrap items-center gap-3 lg:mt-0">
              <Link
                href="/login"
                className="inline-flex min-w-[206px] items-center justify-center gap-2.5 rounded-full bg-accent px-6 py-3.5 text-sm font-medium text-on-accent transition-colors hover:bg-accent-hover"
              >
                <span>{t.finalPrimary}</span>
                <ArrowUpRight className="h-4 w-4 shrink-0" aria-hidden="true" />
              </Link>
              <a
                href="#features"
                className="inline-flex min-w-[168px] items-center justify-center gap-2 rounded-full border border-white/25 px-5 py-3.5 text-sm font-medium text-white transition-colors hover:bg-white/10"
              >
                <span>{t.finalSecondary}</span>
              </a>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <section id="desktop" className="border-t border-border bg-surface py-16 px-5"><div className="mx-auto max-w-3xl"><p className="text-xs font-semibold uppercase tracking-widest text-primary">Lexora Desktop</p><h2 className="mt-3 text-2xl font-semibold text-ink">{locale === "vi" ? "Đọc và dịch trên máy tính" : "Read and translate on your computer"}</h2><p className="mt-3 mb-6 text-sm text-ink-secondary">{locale === "vi" ? "Kiểm tra bản Windows mới nhất và mở nguồn tải chính thức. Kênh Stable tách biệt Beta." : "Check the latest Windows release and open the official download source. Stable stays separate from Beta."}</p><ReleaseCheck/></div></section>
      <footer className="border-t border-border bg-surface/80">
        <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-10 sm:px-6 lg:flex-row lg:items-center lg:justify-between lg:px-8">
          <div>
            <p className="text-sm font-semibold text-ink">
              Lexora — AI Research Workspace
            </p>
            <p className="mt-1 text-xs text-ink-muted">{t.footerTagline}</p>
          </div>
          <nav
            aria-label={t.footerNavAria}
            className="flex flex-wrap items-center gap-5 text-xs font-medium text-ink-secondary"
          >
            <a href="#features" className="hover:text-ink">
              {t.footerLinks.features}
            </a>
            <a href="#how-it-works" className="hover:text-ink">
              {t.footerLinks.how}
            </a>
            <a href="#plans" className="hover:text-ink">
              {t.footerLinks.plans}
            </a>
            <Link href="/login" className="hover:text-ink">
              {t.footerLinks.login}
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
