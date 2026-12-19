"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export interface LandingSectionItem {
  id: string;
  label: { vi: string; en: string };
}

const LANDING_SECTIONS: LandingSectionItem[] = [
  { id: "hero", label: { vi: "Tổng quan", en: "Overview" } },
  { id: "preview", label: { vi: "Xem trước", en: "Preview" } },
  { id: "features", label: { vi: "Tính năng", en: "Features" } },
  { id: "how-it-works", label: { vi: "Cách hoạt động", en: "How it works" } },
  { id: "plans", label: { vi: "Gói đề xuất", en: "Plans" } },
  { id: "cta", label: { vi: "Bắt đầu", en: "Get started" } },
];

// Reduced wheel sensitivity: requires a deliberate scroll impulse before snapping.
const WHEEL_THRESHOLD = 140;
const WHEEL_IDLE_RESET_MS = 260;
const SNAP_COOLDOWN_MS = 780;
const EDGE_TOLERANCE_PX = 28;
const NAV_OFFSET_PX = 76;

export function SectionSnapRail() {
  const { locale } = useLocale();
  const [activeIndex, setActiveIndex] = useState(0);
  const activeIndexRef = useRef(0);
  const isLockedRef = useRef(false);
  const wheelAccumRef = useRef(0);
  const wheelResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unlockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const getSectionElements = useCallback((): HTMLElement[] => {
    return LANDING_SECTIONS.map((s) => document.getElementById(s.id)).filter(
      (el): el is HTMLElement => el !== null,
    );
  }, []);

  const scrollToIndex = useCallback(
    (index: number) => {
      const elements = getSectionElements();
      const clamped = Math.max(0, Math.min(elements.length - 1, index));
      const target = elements[clamped];
      if (!target) return;

      activeIndexRef.current = clamped;
      setActiveIndex(clamped);
      isLockedRef.current = true;
      wheelAccumRef.current = 0;

      const prefersReduced =
        typeof window !== "undefined" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;

      const top =
        clamped === 0
          ? 0
          : Math.max(0, target.getBoundingClientRect().top + window.scrollY - NAV_OFFSET_PX);

      window.scrollTo({
        top,
        behavior: prefersReduced ? "auto" : "smooth",
      });

      if (unlockTimerRef.current) clearTimeout(unlockTimerRef.current);
      unlockTimerRef.current = setTimeout(() => {
        isLockedRef.current = false;
        wheelAccumRef.current = 0;
      }, SNAP_COOLDOWN_MS);
    },
    [getSectionElements],
  );

  // Track currently visible section smoothly on normal scroll / anchor jump.
  useEffect(() => {
    const syncActiveFromScroll = () => {
      if (isLockedRef.current) return;
      const elements = getSectionElements();
      if (!elements.length) return;
      const probeY = window.scrollY + window.innerHeight * 0.36;
      let bestIdx = 0;
      for (let i = 0; i < elements.length; i += 1) {
        const elTop = elements[i].getBoundingClientRect().top + window.scrollY;
        if (elTop <= probeY) {
          bestIdx = i;
        }
      }
      if (bestIdx !== activeIndexRef.current) {
        activeIndexRef.current = bestIdx;
        setActiveIndex(bestIdx);
      }
    };

    syncActiveFromScroll();
    window.addEventListener("scroll", syncActiveFromScroll, { passive: true });
    return () => window.removeEventListener("scroll", syncActiveFromScroll);
  }, [getSectionElements]);

  // Controlled hard-snap on desktop wheel with lowered sensitivity & tall-section support.
  useEffect(() => {
    const onWheel = (event: WheelEvent) => {
      // Desktop only; preserve native zoom, horizontal trackpad swipe, and reduced motion.
      if (window.innerWidth < 1024) return;
      if (event.ctrlKey || event.metaKey) return;
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

      const elements = getSectionElements();
      if (!elements.length) return;

      const currentIdx = activeIndexRef.current;
      const currentEl = elements[currentIdx];
      const direction = event.deltaY > 0 ? 1 : event.deltaY < 0 ? -1 : 0;
      if (direction === 0) return;

      // Allow scrolling freely inside a section taller than the viewport until reaching its edge.
      if (currentEl) {
        const rect = currentEl.getBoundingClientRect();
        if (direction > 0 && rect.bottom > window.innerHeight + EDGE_TOLERANCE_PX) {
          wheelAccumRef.current = 0;
          return;
        }
        if (direction < 0 && rect.top < NAV_OFFSET_PX - EDGE_TOLERANCE_PX) {
          wheelAccumRef.current = 0;
          return;
        }
      }

      // Let footer scroll naturally past the last CTA section and back up cleanly.
      const nextIdx = currentIdx + direction;
      if (nextIdx < 0 || nextIdx >= elements.length) {
        wheelAccumRef.current = 0;
        return;
      }

      event.preventDefault();
      if (isLockedRef.current) return;

      // Reset accumulated delta if direction reverses.
      if (
        (wheelAccumRef.current > 0 && event.deltaY < 0) ||
        (wheelAccumRef.current < 0 && event.deltaY > 0)
      ) {
        wheelAccumRef.current = 0;
      }

      wheelAccumRef.current += event.deltaY;

      if (wheelResetTimerRef.current) clearTimeout(wheelResetTimerRef.current);
      wheelResetTimerRef.current = setTimeout(() => {
        wheelAccumRef.current = 0;
      }, WHEEL_IDLE_RESET_MS);

      if (Math.abs(wheelAccumRef.current) >= WHEEL_THRESHOLD) {
        scrollToIndex(nextIdx);
      }
    };

    window.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      window.removeEventListener("wheel", onWheel);
      if (wheelResetTimerRef.current) clearTimeout(wheelResetTimerRef.current);
      if (unlockTimerRef.current) clearTimeout(unlockTimerRef.current);
    };
  }, [getSectionElements, scrollToIndex]);

  return (
    <nav
      aria-label={locale === "vi" ? "Điều hướng nhanh các phần" : "Page section navigation"}
      className="fixed right-5 top-1/2 z-40 hidden -translate-y-1/2 flex-col items-center gap-3.5 rounded-full border border-border-strong/75 bg-surface/95 px-2.5 py-3.5 shadow-md backdrop-blur-md lg:flex"
    >
      {LANDING_SECTIONS.map((section, idx) => {
        const isActive = idx === activeIndex;
        const label = section.label[locale];
        return (
          <button
            key={section.id}
            type="button"
            onClick={() => scrollToIndex(idx)}
            aria-label={label}
            aria-current={isActive ? "location" : undefined}
            title={label}
            className="group relative flex h-6 w-5 cursor-pointer items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <span
              className={cn(
                "block rounded-full transition-all duration-300",
                isActive
                  ? "h-5 w-2.5 bg-primary shadow-xs"
                  : "h-2.5 w-2.5 border-2 border-ink/75 bg-transparent group-hover:scale-110 group-hover:border-primary",
              )}
            />
            <span className="pointer-events-none absolute right-8 whitespace-nowrap rounded-lg border border-border bg-surface px-2.5 py-1 text-[11px] font-medium text-ink opacity-0 shadow-sm transition-opacity duration-150 group-hover:opacity-100">
              {label}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
