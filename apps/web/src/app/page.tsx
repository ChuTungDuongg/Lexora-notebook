"use client";

import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  Atom,
  Binary,
  BookOpen,
  Brain,
  Check,
  Cog,
  Compass,
  Cpu,
  Dna,
  FileText,
  Fingerprint,
  FlaskConical,
  Landmark,
  Languages,
  Laptop,
  Microscope,
  Music,
  Scale,
  ShieldCheck,
  Sparkles,
  Telescope,
  Zap,
} from "lucide-react";
import { HeroInkCanvas } from "@/components/landing/HeroInkCanvas";
import { LandingNav } from "@/components/landing/LandingNav";
import { ReleaseCheck } from "@/components/workspaces/user/ReleaseCheck";
import { useLocale } from "@/lib/i18n";

const SCIENCE_TILES_ROW_1 = [
  { id: "dna", Icon: Dna, color: "text-blue-600 dark:text-blue-400" },
  { id: "microscope", Icon: Microscope, color: "text-indigo-600 dark:text-indigo-400" },
  { id: "atom", Icon: Atom, color: "text-sky-600 dark:text-sky-400" },
  { id: "chemistry", Icon: FlaskConical, color: "text-violet-600 dark:text-violet-400" },
  { id: "binary", Icon: Binary, color: "text-blue-700 dark:text-blue-300" },
  { id: "cpu", Icon: Cpu, color: "text-cyan-600 dark:text-cyan-400" },
  { id: "gear", Icon: Cog, color: "text-slate-700 dark:text-slate-300" },
];

const SCIENCE_TILES_ROW_2 = [
  { id: "law", Icon: Scale, color: "text-indigo-600 dark:text-indigo-400" },
  { id: "criminology", Icon: Fingerprint, color: "text-blue-600 dark:text-blue-400" },
  { id: "telescope", Icon: Telescope, color: "text-sky-600 dark:text-sky-400" },
  { id: "psychology", Icon: Brain, color: "text-violet-600 dark:text-violet-400" },
  { id: "humanities", Icon: BookOpen, color: "text-blue-700 dark:text-blue-300" },
  { id: "history", Icon: Landmark, color: "text-slate-700 dark:text-slate-300" },
  { id: "music", Icon: Music, color: "text-indigo-500 dark:text-indigo-300" },
];

export default function LandingPage() {
  const { locale } = useLocale();
  const vi = locale === "vi";

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:text-on-primary"
      >
        {vi ? "Chuyển đến nội dung chính" : "Skip to main content"}
      </a>

      <LandingNav />

      <main id="main-content" className="mx-auto max-w-[1360px] px-4 pt-20 pb-16 sm:px-6 lg:px-8">
        {/* 1. HERO — Tactile Dotted Canvas + Centered Cycling Science Canvas + 4 Floating Cards */}
        <section
          aria-label={vi ? "Giới thiệu Lexora" : "Lexora Hero"}
          className="lx-dot-grid relative overflow-hidden rounded-[2rem] border border-border bg-surface px-5 pt-10 pb-14 shadow-sm sm:px-10 sm:pt-14 sm:pb-20 lg:min-h-[640px]"
        >
          {/* Floating Top-Left: Bilingual Note Sticky Card */}
          <div className="pointer-events-none hidden lg:block">
            <div className="absolute top-10 left-8 w-56 -rotate-6 rounded-2xl border border-amber-200/80 bg-amber-100/95 p-4 text-slate-800 shadow-lg dark:border-amber-400/25 dark:bg-amber-950/60 dark:text-amber-100">
              <span className="mx-auto mb-2 block h-2.5 w-2.5 rounded-full bg-rose-500 shadow-xs" />
              <p className="text-xs leading-5 font-medium italic">
                {vi
                  ? "“Đặt bản gốc cạnh bản dịch, bấm bất kỳ câu nào để đối chiếu đúng tọa độ trên trang PDF.”"
                  : "“Keep original and translation side by side—click any sentence to verify its exact PDF coordinate.”"}
              </p>
            </div>
            <div className="lx-tactile-tile absolute top-44 left-24 flex h-14 w-14 rotate-6 items-center justify-center rounded-2xl border border-border bg-surface">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary text-on-primary">
                <Languages size={18} />
              </div>
            </div>
          </div>

          {/* Floating Top-Right: Source Anchor / BBox Citation Card */}
          <div className="pointer-events-none hidden lg:block">
            <div className="absolute top-12 right-8 w-60 rotate-6 rounded-2xl border border-border bg-surface/95 p-4 shadow-lg backdrop-blur-sm">
              <div className="flex items-center justify-between text-[11px] font-semibold text-ink">
                <span>{vi ? "Đối chiếu nguồn" : "Source anchor"}</span>
                <span className="text-ink-muted">EN → VI</span>
              </div>
              <p className="mt-2 text-xs font-medium text-ink">
                {vi ? "Trang 03 · Đoạn 02" : "Page 03 · Block 02"}
              </p>
              <p className="mt-0.5 text-[11px] text-ink-muted">
                Light-and-Color.pdf · v2
              </p>
              <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg bg-primary-soft px-2.5 py-1 text-[11px] font-medium text-primary">
                <Compass size={12} />
                <span>bbox: 60, 325 → 550, 435</span>
              </div>
            </div>
            <div className="lx-tactile-tile absolute top-24 right-60 flex h-14 w-14 -rotate-6 items-center justify-center rounded-2xl border border-border bg-surface text-primary">
              <BookOpen size={22} />
            </div>
          </div>

          {/* Floating Bottom-Left: Reading & Translation Queue Card */}
          <div className="pointer-events-none hidden lg:block">
            <div className="absolute bottom-8 left-10 w-64 -rotate-3 rounded-2xl border border-border bg-surface/95 p-4 shadow-lg backdrop-blur-sm">
              <p className="text-xs font-semibold text-ink">
                {vi ? "Tài liệu đang nghiên cứu" : "Active reading queue"}
              </p>
              <div className="mt-3 space-y-2.5">
                <div className="rounded-xl border border-border bg-canvas/70 p-2.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-medium text-ink">Light-and-Color.pdf</span>
                    <span className="font-mono text-primary">100%</span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-border">
                    <div className="h-full w-full rounded-full bg-primary" />
                  </div>
                </div>
                <div className="rounded-xl border border-border bg-canvas/70 p-2.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-medium text-ink">Molecular-Bio.pdf</span>
                    <span className="font-mono text-ink-muted">64%</span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-border">
                    <div className="h-full w-2/3 rounded-full bg-sky-500" />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Floating Bottom-Right: 22+ Scientific Disciplines Cluster */}
          <div className="pointer-events-none hidden lg:block">
            <div className="absolute right-10 bottom-8 w-60 rotate-3 rounded-2xl border border-border bg-surface/95 p-4 shadow-lg backdrop-blur-sm">
              <p className="text-xs font-semibold text-ink">
                {vi ? "22+ lĩnh vực khoa học" : "22+ scientific fields"}
              </p>
              <div className="mt-3 flex items-center justify-center gap-2.5">
                <div className="lx-tactile-tile flex h-12 w-12 -rotate-6 items-center justify-center rounded-2xl border border-border bg-surface text-blue-600 dark:text-blue-400">
                  <Dna size={22} />
                </div>
                <div className="lx-tactile-tile flex h-13 w-13 items-center justify-center rounded-2xl border border-border bg-surface text-indigo-600 dark:text-indigo-400">
                  <Atom size={24} />
                </div>
                <div className="lx-tactile-tile flex h-12 w-12 rotate-6 items-center justify-center rounded-2xl border border-border bg-surface text-sky-600 dark:text-sky-400">
                  <Scale size={22} />
                </div>
              </div>
            </div>
          </div>

          {/* Centerpiece: Smoothly Cycling 22-Discipline Ink Sculpture (No Legend Bar!) + Headline + CTA */}
          <div className="relative z-10 mx-auto flex max-w-2xl flex-col items-center text-center">
            <div
              className="lx-tactile-tile mb-6 h-44 w-44 overflow-hidden rounded-[2rem] border border-border bg-surface/95 sm:h-52 sm:w-52"
              title={
                vi
                  ? "Biểu tượng 22 ngành khoa học biến hình luân phiên (nhấp để chuyển nhanh)"
                  : "22 scientific discipline emblems morphing automatically (click to cycle)"
              }
            >
              <HeroInkCanvas hideControls />
            </div>

            <h1 className="text-4xl leading-[1.08] font-semibold tracking-tight text-ink sm:text-6xl">
              {vi ? (
                <>
                  Đọc sâu, đối chiếu nguồn
                  <span className="mt-1 block text-ink-muted">trong một không gian.</span>
                </>
              ) : (
                <>
                  Read deeper, verify sources
                  <span className="mt-1 block text-ink-muted">all in one studio.</span>
                </>
              )}
            </h1>

            <p className="mt-5 max-w-lg text-base leading-7 text-ink-secondary sm:text-lg">
              {vi
                ? "Không gian đọc PDF song ngữ Anh – Việt dành cho nghiên cứu chuyên sâu. Giữ nguyên bố cục, kiểm chứng từng câu gốc và minh bạch hạn mức."
                : "A bilingual English–Vietnamese PDF research studio. Preserve layout, trace every translation to its source coordinate, and stay in control of token usage."}
            </p>

            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <Link
                href="/app"
                className="inline-flex min-h-12 items-center gap-2.5 rounded-xl bg-primary px-6 text-sm font-semibold text-on-primary shadow-md shadow-blue-600/20 transition-colors hover:bg-primary-hover"
              >
                <span>{vi ? "Mở thư viện miễn phí" : "Open library free"}</span>
                <ArrowUpRight size={17} />
              </Link>
              <Link
                href="/login"
                className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-border bg-surface px-5 text-sm font-semibold text-ink transition-colors hover:border-primary/40 hover:bg-primary-soft/50"
              >
                <span>{vi ? "Đăng nhập" : "Sign in"}</span>
              </Link>
            </div>
            <p className="mt-3 text-xs text-ink-muted">
              {vi
                ? "Mặc định chỉ lưu để đọc (0 AI) · Chỉ dịch khi bạn xác nhận"
                : "Read-only by default (0 AI) · Translates only when you confirm"}
            </p>
          </div>
        </section>

        {/* 2. SOLUTIONS — Pill + 3 Pillars + Cobalt-Framed Lexora Workspace Mockup */}
        <section id="how-it-works" className="mx-auto max-w-6xl py-20 sm:py-24">
          <div className="text-center">
            <span className="inline-flex rounded-full border border-border bg-surface px-3.5 py-1 text-xs font-medium text-ink-secondary shadow-xs">
              {vi ? "Giải pháp" : "Solutions"}
            </span>
            <h2 className="mt-4 text-3xl font-semibold tracking-tight text-ink sm:text-5xl">
              {vi ? (
                <>
                  Giải quyết trọn vẹn bài toán
                  <br className="hidden sm:block" /> đọc tài liệu chuyên ngành
                </>
              ) : (
                <>
                  Solve your biggest academic
                  <br className="hidden sm:block" /> reading bottlenecks
                </>
              )}
            </h2>
          </div>

          <div className="mt-12 grid gap-6 border-t border-border pt-8 md:grid-cols-3">
            {[
              {
                Icon: Languages,
                title: vi ? "Song ngữ giữ bố cục gốc" : "Layout-faithful bilingual view",
                body: vi
                  ? "Đặt trang PDF gốc cạnh bản dịch tiếng Việt rõ nét, không phải chuyển qua lại giữa nhiều cửa sổ rời rạc."
                  : "Read the original PDF page right beside its Vietnamese translation without bouncing between tools.",
              },
              {
                Icon: Compass,
                title: vi ? "Trở về đúng câu & tọa độ" : "Exact sentence & bbox anchor",
                body: vi
                  ? "Nhấp vào bất kỳ đoạn dịch nào để hệ thống tự định vị chính xác phiên bản, số trang và vùng chữ gốc."
                  : "Click any translated passage to highlight the exact version, page, and bounding box in the source PDF.",
              },
              {
                Icon: ShieldCheck,
                title: vi ? "Bền vững & minh bạch hạn mức" : "Durable jobs & clear quotas",
                body: vi
                  ? "Đóng tab không làm mất tiến độ dịch; xem rõ token khả dụng, đang giữ và lịch sử trước mọi thao tác AI."
                  : "Closing your tab never cancels an active job; inspect available, reserved, and settled tokens upfront.",
              },
            ].map(({ Icon, title, body }) => (
              <div key={title} className="rounded-2xl p-2">
                <div className="mb-3 inline-flex h-9 w-9 items-center justify-center rounded-xl bg-primary-soft text-primary">
                  <Icon size={18} />
                </div>
                <h3 className="text-base font-semibold text-ink">{title}</h3>
                <p className="mt-2 text-sm leading-6 text-ink-secondary">{body}</p>
              </div>
            ))}
          </div>

          {/* Vibrant Blue-Framed Product Showcase */}
          <div className="relative mt-10 rounded-[2rem] bg-gradient-to-br from-sky-400 via-blue-600 to-indigo-600 p-4 shadow-xl sm:p-7">
            <div className="lx-tactile-tile absolute -top-5 right-8 hidden h-14 w-14 rotate-12 items-center justify-center rounded-2xl border border-border bg-surface text-primary md:flex">
              <Sparkles size={22} />
            </div>
            <div className="lx-tactile-tile absolute top-1/2 -left-5 hidden h-14 w-14 -translate-y-1/2 -rotate-12 items-center justify-center rounded-2xl border border-border bg-surface text-xs font-bold text-ink md:flex">
              PDF
            </div>

            <div className="lx-product-preview overflow-hidden rounded-2xl border border-border bg-surface shadow-lg">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-canvas/70 px-5 py-3 text-xs">
                <div className="flex items-center gap-2 font-semibold text-ink">
                  <FileText size={15} className="text-primary" />
                  <span>Reading across languages.pdf</span>
                  <span className="rounded-md bg-primary-soft px-1.5 py-0.5 font-mono text-[10px] text-primary">
                    v2 · 3/3
                  </span>
                </div>
                <span className="text-ink-muted">
                  EN → VI · {vi ? "Bản xem trước giao diện Reader" : "Bilingual Reader preview"}
                </span>
              </div>

              <div className="grid md:grid-cols-2">
                <article className="border-b border-border p-6 md:border-r md:border-b-0 sm:p-9">
                  <p className="mb-4 text-[11px] font-semibold tracking-widest text-ink-muted uppercase">
                    ORIGINAL / ENGLISH PDF
                  </p>
                  <h3 className="mb-4 text-xl font-semibold text-ink">02 · Return to the source</h3>
                  <p className="mb-4 text-sm leading-7 text-ink-secondary">
                    A useful translation does more than replace words. It gives the reader a clear path back to the original sentence.
                  </p>
                  <p className="source-sentence rounded-lg text-sm leading-7 font-medium text-ink">
                    Meaning can be checked in context, one sentence at a time.
                  </p>
                </article>
                <article className="p-6 sm:p-9">
                  <p className="mb-4 text-[11px] font-semibold tracking-widest text-ink-muted uppercase">
                    BẢN DỊCH / TIẾNG VIỆT
                  </p>
                  <h3 className="mb-4 text-xl font-semibold text-ink">02 · Trở lại bản gốc</h3>
                  <p className="mb-4 text-sm leading-7 text-ink-secondary">
                    Một bản dịch hữu ích không chỉ thay thế từ ngữ. Nó mở ra một lối đi rõ ràng để kiểm chứng câu gốc.
                  </p>
                  <p className="source-sentence rounded-lg text-sm leading-7 font-medium text-ink">
                    Ý nghĩa được kiểm chứng trong ngữ cảnh, từng câu một.
                  </p>
                </article>
              </div>
            </div>
          </div>
        </section>

        {/* 3. BENTO FEATURES — Keep Everything In One Place */}
        <section id="features" className="mx-auto max-w-6xl py-16 sm:py-20">
          <div className="text-center">
            <span className="inline-flex rounded-full border border-border bg-surface px-3.5 py-1 text-xs font-medium text-ink-secondary shadow-xs">
              {vi ? "Tính năng" : "Features"}
            </span>
            <h2 className="mt-4 text-3xl font-semibold tracking-tight text-ink sm:text-5xl">
              {vi ? "Mọi công cụ nghiên cứu ở một nơi" : "Keep everything in one place"}
            </h2>
            <p className="mt-3 text-sm text-ink-secondary sm:text-base">
              {vi
                ? "Đủ mạnh cho tài liệu chuyên sâu. Đủ gọn để bạn đọc tập trung hằng ngày."
                : "Built for deep technical papers. Quiet enough for daily reading."}
            </p>
          </div>

          <div className="mt-12 grid gap-5 md:grid-cols-12">
            {/* Bento 1 */}
            <div className="flex flex-col justify-between rounded-3xl border border-border bg-surface p-6 shadow-xs md:col-span-5">
              <div className="mb-6 rounded-2xl border border-border bg-canvas/80 p-4">
                <div className="flex items-center justify-between text-xs font-medium text-ink">
                  <span>{vi ? "Đối chiếu câu trùng chữ" : "Duplicate-sentence sync"}</span>
                  <span className="rounded-full bg-primary-soft px-2 py-0.5 text-[10px] font-semibold text-primary">
                    BBox #02
                  </span>
                </div>
                <div className="mt-3 space-y-2 text-xs">
                  <div className="rounded-lg border border-primary/30 bg-primary-soft/60 px-3 py-2 text-ink">
                    Base pair ↔ Cặp bazơ nitơ
                  </div>
                  <div className="rounded-lg border border-border bg-surface px-3 py-2 text-ink-muted">
                    Attention weight ↔ Trọng số chú ý
                  </div>
                </div>
              </div>
              <div>
                <h3 className="text-lg font-semibold text-ink">
                  {vi ? "Liên kết câu & tọa độ chuẩn xác" : "Precision sentence mapping"}
                </h3>
                <p className="mt-1.5 text-sm leading-6 text-ink-secondary">
                  {vi
                    ? "Phân biệt chính xác ngay cả khi hai câu giống hệt nhau ở hai trang khác nhau, giữ vững khi zoom hoặc đổi màn hình."
                    : "Distinguishes identical sentences across different pages and holds alignment across zoom and resize."}
                </p>
              </div>
            </div>

            {/* Bento 2 */}
            <div className="flex flex-col justify-between rounded-3xl border border-border bg-surface p-6 shadow-xs md:col-span-7">
              <div className="mb-6 grid gap-3 rounded-2xl border border-border bg-canvas/80 p-4 sm:grid-cols-2">
                <div className="rounded-xl border border-border bg-surface p-3.5">
                  <p className="text-[11px] text-ink-muted">{vi ? "Token khả dụng" : "Available tokens"}</p>
                  <p className="mt-1 font-mono text-xl font-semibold text-ink">198.200</p>
                  <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-border">
                    <div className="h-full w-4/5 rounded-full bg-primary" />
                  </div>
                </div>
                <div className="rounded-xl border border-border bg-surface p-3.5">
                  <p className="text-[11px] text-ink-muted">{vi ? "Đang giữ · Chốt sổ" : "Reserved · Settled"}</p>
                  <p className="mt-1 font-mono text-xl font-semibold text-primary">0 · 1x</p>
                  <p className="mt-2 text-[11px] text-ink-secondary">
                    {vi ? "Chống trừ trùng & khóa UNKNOWN" : "Idempotent + UNKNOWN guard"}
                  </p>
                </div>
              </div>
              <div>
                <h3 className="text-lg font-semibold text-ink">
                  {vi ? "Sổ Token minh bạch theo từng lượt dịch" : "Transparent Token Ledger"}
                </h3>
                <p className="mt-1.5 text-sm leading-6 text-ink-secondary">
                  {vi
                    ? "Mỗi lượt dịch chỉ giữ và chốt đúng một lần. Tải lại trang không tính phí lại; lỗi sau dispatch giữ UNKNOWN không tự gửi lại."
                    : "Each translation reserves and settles exactly once. Reloading never double-charges, and post-dispatch faults safely hold UNKNOWN."}
                </p>
              </div>
            </div>

            {/* Bento 3 */}
            <div className="flex flex-col justify-between rounded-3xl border border-border bg-surface p-6 shadow-xs md:col-span-7">
              <div className="mb-6 rounded-2xl border border-border bg-canvas/80 p-4">
                <div className="flex items-center justify-between text-xs text-ink-muted">
                  <span className="font-semibold text-ink">
                    {vi ? "Tiến độ checkpoint bền vững" : "Durable worker checkpoints"}
                  </span>
                  <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                    Worker alive
                  </span>
                </div>
                <div className="mt-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between rounded-lg border border-border bg-surface px-3 py-2">
                    <span className="font-medium text-ink">Clinical-Protocol.pdf</span>
                    <span className="font-mono text-primary">50 / 50 batches</span>
                  </div>
                  <div className="flex items-center justify-between rounded-lg border border-border bg-surface px-3 py-2">
                    <span className="font-medium text-ink">Quantum-Optics.pdf</span>
                    <span className="font-mono text-ink-muted">{vi ? "Chỉ đọc · 0 AI" : "Read-only · 0 AI"}</span>
                  </div>
                </div>
              </div>
              <div>
                <h3 className="text-lg font-semibold text-ink">
                  {vi ? "Đóng tab không mất tiến độ" : "Progress survives closed tabs"}
                </h3>
                <p className="mt-1.5 text-sm leading-6 text-ink-secondary">
                  {vi
                    ? "Worker nền xử lý độc lập từng batch có checkpoint và đồng bộ đa tab. Dữ liệu cô lập nghiêm theo từng tài khoản."
                    : "Background workers run checkpointed batches with cross-tab sync and strict per-owner data isolation."}
                </p>
              </div>
            </div>

            {/* Bento 4 */}
            <div className="flex flex-col justify-between rounded-3xl border border-dashed border-border bg-surface p-6 shadow-xs md:col-span-5">
              <div className="mb-6 flex items-center justify-center gap-3 py-4">
                <div className="lx-tactile-tile flex h-14 w-14 -rotate-6 items-center justify-center rounded-2xl border border-border bg-surface text-xs font-semibold text-ink">
                  VI/EN
                </div>
                <div className="lx-tactile-tile flex h-16 w-16 items-center justify-center rounded-2xl border border-border bg-primary text-on-primary">
                  <Laptop size={24} />
                </div>
                <div className="lx-tactile-tile flex h-14 w-14 rotate-6 items-center justify-center rounded-2xl border border-border bg-surface text-xs font-semibold text-primary">
                  Dark
                </div>
              </div>
              <div>
                <h3 className="text-lg font-semibold text-ink">
                  {vi ? "Linh hoạt Web & Desktop ngoại tuyến" : "Web studio + offline Desktop"}
                </h3>
                <p className="mt-1.5 text-sm leading-6 text-ink-secondary">
                  {vi
                    ? "Chuyển đổi mượt Sáng/Tối, tiếng Việt/Anh và tùy chọn ứng dụng Lexora Desktop cho tài liệu nhạy cảm."
                    : "Switch Light/Dark and VI/EN seamlessly, plus an optional Windows Desktop app for offline documents."}
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* 4. SCIENTIFIC DISCIPLINES — Floating Tactile Icon Grid (Clean, No Text Legend Bar) */}
        <section id="disciplines" className="mx-auto max-w-6xl py-16 text-center sm:py-20">
          <span className="inline-flex rounded-full border border-border bg-surface px-3.5 py-1 text-xs font-medium text-ink-secondary shadow-xs">
            {vi ? "Đa lĩnh vực" : "Multidisciplinary"}
          </span>
          <h2 className="mt-4 text-3xl font-semibold tracking-tight text-ink sm:text-5xl">
            {vi ? (
              <>
                Đồng hành cùng mọi ngành
                <br className="hidden sm:block" /> khoa học và học thuật
              </>
            ) : (
              <>
                Built for every scientific
                <br className="hidden sm:block" /> and academic discipline
              </>
            )}
          </h2>

          <div className="relative mt-10">
            <div className="mx-auto mb-8 flex h-14 w-14 items-center justify-center rounded-2xl border border-border bg-surface shadow-md">
              <svg viewBox="0 0 40 40" className="h-8 w-8" aria-hidden="true">
                <rect width="40" height="40" rx="11" fill="#2563EB" />
                <path d="M7 9.5Q13 9.5 19 13.25V32Q13 28.25 7 28.25Z" fill="#FFFFFF" />
                <path d="M21 13.25Q27 9.5 33 9.5V28.25Q27 28.25 21 32Z" fill="#BFDBFE" />
                <path d="M26 6.5h3V17l-1.5-1.75L26 17z" fill="#93C5FD" />
              </svg>
            </div>

            <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-center gap-4 sm:gap-5">
              {SCIENCE_TILES_ROW_1.map(({ id, Icon, color }) => (
                <div
                  key={id}
                  className="lx-tactile-tile flex h-16 w-16 items-center justify-center rounded-2xl border border-border bg-surface transition-transform hover:-translate-y-1 sm:h-20 sm:w-20"
                  aria-hidden="true"
                >
                  <Icon size={28} className={color} />
                </div>
              ))}
            </div>

            <div className="mx-auto mt-4 flex max-w-4xl flex-wrap items-center justify-center gap-4 sm:mt-5 sm:gap-5">
              {SCIENCE_TILES_ROW_2.map(({ id, Icon, color }) => (
                <div
                  key={id}
                  className="lx-tactile-tile flex h-16 w-16 items-center justify-center rounded-2xl border border-border bg-surface transition-transform hover:-translate-y-1 sm:h-20 sm:w-20"
                  aria-hidden="true"
                >
                  <Icon size={28} className={color} />
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 5. PRICING / QUOTA PLANS — Exact 4 Original Lexora Plans (Free / Plus / Pro / Ultra) */}
        <section id="plans" className="mx-auto max-w-6xl py-16 sm:py-20">
          <div className="text-center">
            <span className="inline-flex rounded-full border border-border bg-surface px-3.5 py-1 text-xs font-medium text-ink-secondary shadow-xs">
              {vi ? "Phương án gói dịch vụ (Đề xuất P0)" : "Plans (P0 Proposal)"}
            </span>
            <h2 className="mt-4 text-3xl font-semibold tracking-tight text-ink sm:text-5xl">
              {vi ? "Hạn mức minh bạch theo token" : "Transparent token-based plans"}
            </h2>
          </div>

          <div className="mt-12 grid items-stretch gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {[
              {
                name: "Free",
                price: vi ? "0 đ" : "0 VND",
                tokens: "200.000 token",
                models: "Lexora AI (Luna)",
                note: vi
                  ? "Tối đa 3 PDF/tháng khi còn token. Dịch trọn tệp đã nhận."
                  : "Up to 3 PDFs/month while tokens remain. Completes accepted files.",
                bullets: [
                  vi ? "Lưu và đọc PDF không giới hạn (0 AI)" : "Unlimited read-only PDFs (0 AI)",
                  vi ? "Đối chiếu câu & tọa độ PDF" : "Sentence-to-PDF bbox sync",
                  vi ? "Đếm đúng mỗi token 1 lần" : "Every token counted once",
                ],
                featured: false,
                cta: vi ? "Bắt đầu miễn phí" : "Start free",
                href: "/login",
              },
              {
                name: "Plus",
                price: vi ? "39.000 đ" : "39,000 VND",
                tokens: "800.000 token",
                models: "Lexora AI (Luna)",
                note: vi
                  ? "Không giới hạn 3 tệp/tháng. Lưu ghi chú & vị trí đọc."
                  : "No 3-file monthly cap. Save notes & reading position.",
                bullets: [
                  vi ? "Toàn bộ tính năng gói Free" : "Everything in Free",
                  vi ? "Không giới hạn lượt tải PDF/tháng" : "Unlimited PDF uploads/month",
                  vi ? "Dịch bền vững qua worker nền" : "Durable background translation",
                ],
                featured: true,
                cta: vi ? "Mở không gian đọc" : "Open workspace",
                href: "/app",
              },
              {
                name: "Pro",
                price: vi ? "99.000 đ" : "99,000 VND",
                tokens: "2.000.000 token",
                models: vi ? "Lexora AI + Pro (tối đa 100.000)" : "Lexora AI + Pro (up to 100,000)",
                note: vi
                  ? "Phân tích chuyên sâu cho nghiên cứu nhiều tài liệu."
                  : "Deep synthesis for multi-document research.",
                bullets: [
                  vi ? "Toàn bộ tính năng gói Plus" : "Everything in Plus",
                  vi ? "Mở khóa mô hình Lexora AI Pro" : "Unlocks Lexora AI Pro model",
                  vi ? "Đồng bộ đa tab & sổ token đầy đủ" : "Cross-tab sync & full ledger",
                ],
                featured: false,
                cta: vi ? "Đăng nhập trải nghiệm" : "Sign in to explore",
                href: "/login",
              },
              {
                name: "Ultra",
                price: vi ? "449.000 đ" : "449,000 VND",
                tokens: "10.000.000 token",
                models: "Lexora AI + Pro + Ultra",
                note: vi
                  ? "Hạn mức lớn nhất cho khối lượng đọc & kiểm chứng cao."
                  : "Highest quota for heavy reading and verification.",
                bullets: [
                  vi ? "Toàn bộ tính năng gói Pro" : "Everything in Pro",
                  vi ? "Mở khóa toàn bộ mô hình Ultra" : "Full Ultra model access",
                  vi ? "Tùy chọn Lexora Desktop ngoại tuyến" : "Optional offline Lexora Desktop",
                ],
                featured: false,
                cta: vi ? "Đăng nhập trải nghiệm" : "Sign in to explore",
                href: "/login",
              },
            ].map((plan) => (
              <div
                key={plan.name}
                className={
                  plan.featured
                    ? "relative flex flex-col rounded-3xl bg-primary p-6 text-on-primary shadow-xl shadow-blue-600/25 lg:-my-3 lg:py-9"
                    : "flex flex-col rounded-3xl border border-border bg-surface p-6 shadow-xs"
                }
              >
                {plan.featured ? (
                  <div className="lx-tactile-tile absolute -top-4 right-5 flex h-11 w-11 rotate-6 items-center justify-center rounded-2xl border border-white/40 bg-white text-amber-500">
                    <Zap size={18} fill="currentColor" />
                  </div>
                ) : null}
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-lg font-semibold">{plan.name}</h3>
                  <span
                    className={
                      plan.featured
                        ? "rounded-full bg-white/20 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-white"
                        : "rounded-full bg-primary-soft px-2.5 py-0.5 font-mono text-[11px] font-semibold text-primary"
                    }
                  >
                    {plan.tokens}
                  </span>
                </div>
                <p
                  className={
                    plan.featured
                      ? "mt-2 text-xs leading-5 text-blue-100"
                      : "mt-2 text-xs leading-5 text-ink-muted"
                  }
                >
                  {plan.note}
                </p>
                <p className="mt-5 font-mono text-2xl font-semibold">
                  {plan.price}{" "}
                  <span
                    className={
                      plan.featured
                        ? "text-xs font-normal text-blue-100"
                        : "text-xs font-normal text-ink-muted"
                    }
                  >
                    / {vi ? "tháng" : "mo"}
                  </span>
                </p>
                <p
                  className={
                    plan.featured
                      ? "mt-1.5 text-[11px] text-blue-100"
                      : "mt-1.5 text-[11px] text-ink-secondary"
                  }
                >
                  {vi ? "Mô hình:" : "Models:"} {plan.models}
                </p>
                <Link
                  href={plan.href}
                  className={
                    plan.featured
                      ? "mt-5 inline-flex min-h-10 items-center justify-center rounded-xl bg-white px-4 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-50"
                      : "mt-5 inline-flex min-h-10 items-center justify-center rounded-xl bg-primary px-4 text-xs font-semibold text-on-primary transition-colors hover:bg-primary-hover"
                  }
                >
                  {plan.cta}
                </Link>
                <ul
                  className={
                    plan.featured
                      ? "mt-5 space-y-2 text-xs text-blue-50"
                      : "mt-5 space-y-2 text-xs text-ink-secondary"
                  }
                >
                  {plan.bullets.map((item) => (
                    <li key={item} className="flex items-start gap-2">
                      <Check
                        size={14}
                        className={
                          plan.featured
                            ? "mt-0.5 shrink-0 text-white"
                            : "mt-0.5 shrink-0 text-primary"
                        }
                      />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          <p className="mt-6 text-center text-xs text-ink-muted">
            {vi
              ? "Bảng trên là phương án đề xuất theo hồ sơ kỹ thuật ngày 18/12/2026. Giai đoạn P0 Demo không thu tiền và chỉ mở Lexora AI (Luna)."
              : "Proposed pricing per the Dec 18, 2026 technical spec. P0 Demo does not collect payments and runs Lexora AI (Luna) only."}
          </p>
        </section>

        {/* 6. FOOTER + DESKTOP RELEASE CHECK — Tactile Dotted Card */}
        <footer
          id="desktop"
          className="lx-dot-grid mt-8 overflow-hidden rounded-[2rem] border border-border bg-surface px-6 pt-12 pb-8 shadow-sm sm:px-12"
        >
          <div className="grid gap-10 md:grid-cols-12">
            <div className="md:col-span-6">
              <div className="flex items-center gap-2.5">
                <svg viewBox="0 0 40 40" className="h-7 w-7" aria-hidden="true">
                  <rect width="40" height="40" rx="11" fill="#2563EB" />
                  <path d="M7 9.5Q13 9.5 19 13.25V32Q13 28.25 7 28.25Z" fill="#FFFFFF" />
                  <path d="M21 13.25Q27 9.5 33 9.5V28.25Q27 28.25 21 32Z" fill="#BFDBFE" />
                  <path d="M26 6.5h3V17l-1.5-1.75L26 17z" fill="#93C5FD" />
                </svg>
                <span className="text-base font-semibold tracking-tight text-ink">Lexora</span>
              </div>
              <h2 className="mt-4 max-w-md text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
                {vi
                  ? "Đọc sâu hơn và làm chủ tri thức song ngữ mỗi ngày."
                  : "Stay focused and master bilingual research every day."}
              </h2>
            </div>

            <div className="grid grid-cols-2 gap-6 text-sm text-ink-secondary md:col-span-6 md:justify-items-end">
              <div className="space-y-2.5">
                <a href="#features" className="flex items-center gap-1.5 hover:text-ink">
                  <ArrowRight size={13} className="text-ink-muted" />
                  <span>{vi ? "Tính năng" : "Features"}</span>
                </a>
                <a href="#how-it-works" className="flex items-center gap-1.5 hover:text-ink">
                  <ArrowRight size={13} className="text-ink-muted" />
                  <span>{vi ? "Giải pháp" : "Solutions"}</span>
                </a>
                <a href="#disciplines" className="flex items-center gap-1.5 hover:text-ink">
                  <ArrowRight size={13} className="text-ink-muted" />
                  <span>{vi ? "Lĩnh vực" : "Disciplines"}</span>
                </a>
              </div>
              <div className="space-y-2.5">
                <a href="#plans" className="flex items-center gap-1.5 hover:text-ink">
                  <ArrowRight size={13} className="text-ink-muted" />
                  <span>{vi ? "Gói dịch vụ" : "Plans"}</span>
                </a>
                <Link href="/login" className="flex items-center gap-1.5 hover:text-ink">
                  <ArrowRight size={13} className="text-ink-muted" />
                  <span>{vi ? "Đăng nhập" : "Sign in"}</span>
                </Link>
                <Link href="/app" className="flex items-center gap-1.5 hover:text-ink">
                  <ArrowRight size={13} className="text-ink-muted" />
                  <span>{vi ? "Mở thư viện" : "Open library"}</span>
                </Link>
              </div>
            </div>
          </div>

          <details className="group mt-8 rounded-2xl border border-border bg-canvas/75 p-4 text-sm">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 font-medium text-ink [&::-webkit-details-marker]:hidden">
              <span>{vi ? "Lexora Desktop — Phiên bản & kiểm tra cập nhật ngoại tuyến" : "Lexora Desktop — Releases & offline update check"}</span>
              <ArrowRight size={15} className="shrink-0 text-ink-muted transition-transform group-open:rotate-90" aria-hidden="true" />
            </summary>
            <div className="mt-4">
              <ReleaseCheck />
            </div>
          </details>

          {/* Scattered Floating Tactile Science Tiles */}
          <div className="mt-10 flex flex-wrap items-center justify-between gap-4 py-4" aria-hidden="true">
            {[
              { Icon: Dna, rot: "-rotate-6", color: "text-blue-600 dark:text-blue-400" },
              { Icon: BookOpen, rot: "rotate-6", color: "text-indigo-600 dark:text-indigo-400" },
              { Icon: Atom, rot: "-rotate-3", color: "text-sky-600 dark:text-sky-400" },
              { Icon: Microscope, rot: "rotate-12", color: "text-violet-600 dark:text-violet-400" },
              { Icon: Scale, rot: "-rotate-12", color: "text-blue-700 dark:text-blue-300" },
              { Icon: Fingerprint, rot: "rotate-6", color: "text-cyan-600 dark:text-cyan-400" },
              { Icon: Telescope, rot: "-rotate-6", color: "text-indigo-500 dark:text-indigo-300" },
            ].map(({ Icon, rot, color }, idx) => (
              <div
                key={idx}
                className={`lx-tactile-tile flex h-13 w-13 items-center justify-center rounded-2xl border border-border bg-surface ${rot}`}
              >
                <Icon size={22} className={color} />
              </div>
            ))}
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5 text-xs text-ink-muted">
            <span>© 2026 Lexora · {vi ? "Đọc. Đối chiếu. Hiểu." : "Read. Compare. Understand."}</span>
            <span>{vi ? "Không gian nghiên cứu song ngữ" : "Bilingual Research Studio"}</span>
          </div>
        </footer>
      </main>
    </div>
  );
}
