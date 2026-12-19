"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Menu, X } from "lucide-react";
import { LanguageToggle, useLocale } from "@/lib/i18n";
import { ThemeToggle } from "@/lib/theme";

function LexoraBrandMark() {
  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      className="h-8 w-8 shrink-0 text-primary"
      aria-hidden="true"
    >
      <rect width="40" height="40" rx="11" fill="var(--color-primary)" />
      <path d="M7 9.5Q13 9.5 19 13.25V32Q13 28.25 7 28.25Z" fill="var(--color-on-primary)" />
      <path d="M21 13.25Q27 9.5 33 9.5V28.25Q27 28.25 21 32Z" fill="var(--color-on-primary)" />
      <path d="M26 6.5h3V17l-1.5-1.75L26 17z" fill="var(--color-on-primary)" />
    </svg>
  );
}

const NAV_COPY = {
  vi: {
    ariaMain: "Điều hướng chính",
    ariaMobile: "Điều hướng di động",
    features: "Tính năng",
    howItWorks: "Cách hoạt động",
    plans: "Gói dịch vụ",
    signIn: "Đăng nhập",
    cta: "Bắt đầu sử dụng",
    openMenu: "Mở menu điều hướng",
    closeMenu: "Đóng menu",
  },
  en: {
    ariaMain: "Primary navigation",
    ariaMobile: "Mobile navigation",
    features: "Features",
    howItWorks: "How it works",
    plans: "Plans",
    signIn: "Sign in",
    cta: "Get started",
    openMenu: "Open navigation menu",
    closeMenu: "Close menu",
  },
} as const;

export function LandingNav() {
  const { locale } = useLocale();
  const t = NAV_COPY[locale];
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const navLinks = [
    { href: "#features", label: t.features },
    { href: "#how-it-works", label: t.howItWorks },
    { href: "#plans", label: t.plans },
    { href: "#desktop", label: "Lexora Desktop" },
  ];

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 18);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header className="sticky top-0 z-40 w-full px-4 pt-4 sm:px-6 lg:px-8">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3">
        {/* Left floating editorial pill: Brand + links */}
        <div
          className={`flex items-center gap-6 rounded-full border px-3 py-2 transition-all duration-200 sm:px-4 ${
            scrolled
              ? "border-border bg-surface/95 shadow-sm backdrop-blur-md"
              : "border-border/70 bg-surface/85 backdrop-blur-sm"
          }`}
        >
          <Link
            href="/"
            className="inline-flex items-center gap-2.5 pr-1 text-base font-semibold tracking-tight text-ink"
          >
            <LexoraBrandMark />
            <span>Lexora</span>
          </Link>

          <nav
            aria-label={t.ariaMain}
            className="hidden items-center gap-1 xl:flex"
          >
            {navLinks.map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="w-[122px] whitespace-nowrap rounded-full px-2 py-1.5 text-center text-sm text-ink-secondary transition-colors hover:bg-canvas hover:text-ink"
              >
                {item.label}
              </a>
            ))}
            <Link
              href="/login"
              className="w-[100px] whitespace-nowrap rounded-full px-2 py-1.5 text-center text-sm font-medium text-ink-secondary transition-colors hover:bg-canvas hover:text-ink"
            >
              {t.signIn}
            </Link>
          </nav>
        </div>

        {/* Right: Theme + VI/EN toggle + fixed-width CTA pill so controls never shift */}
        <div className="flex shrink-0 items-center gap-2">
          <ThemeToggle />
          <LanguageToggle />

          <Link
            href="/login"
            className="hidden w-[188px] shrink-0 items-center justify-between whitespace-nowrap rounded-full bg-primary py-1.5 pl-5 pr-1.5 text-sm font-medium text-on-primary shadow-sm transition-colors hover:bg-primary-hover sm:inline-flex"
          >
            <span className="flex-1 text-center">{t.cta}</span>
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent text-on-accent">
              <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </span>
          </Link>

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-expanded={mobileOpen}
            aria-label={mobileOpen ? t.closeMenu : t.openMenu}
            className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-border bg-surface text-ink shadow-xs xl:hidden"
          >
            {mobileOpen ? (
              <X className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Menu className="h-5 w-5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Mobile navigation drawer */}
      {mobileOpen ? (
        <div className="mx-auto mt-2 max-w-7xl rounded-2xl border border-border bg-surface p-4 shadow-md xl:hidden">
          <nav aria-label={t.ariaMobile} className="flex flex-col gap-1">
            {navLinks.map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className="rounded-xl px-3.5 py-2.5 text-sm font-medium text-ink hover:bg-canvas"
              >
                {item.label}
              </a>
            ))}
            <Link
              href="/login"
              onClick={() => setMobileOpen(false)}
              className="rounded-xl px-3.5 py-2.5 text-sm font-medium text-ink hover:bg-canvas"
            >
              {t.signIn}
            </Link>
            <Link
              href="/login"
              onClick={() => setMobileOpen(false)}
              className="mt-2 inline-flex items-center justify-center gap-2 rounded-full bg-primary px-5 py-3 text-sm font-medium text-on-primary"
            >
              <span>{t.cta}</span>
              <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </nav>
        </div>
      ) : null}
    </header>
  );
}
