"use client";

import { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Lightweight accessible tooltip for icon-only controls.
 * Displays on hover and keyboard focus-within without obscuring focus targets.
 */
export function Tooltip({
  label,
  side = "right",
  children,
}: {
  label: string;
  side?: "right" | "bottom" | "top";
  children: ReactNode;
}) {
  const posClass =
    side === "right"
      ? "left-full top-1/2 ml-2 -translate-y-1/2"
      : side === "top"
        ? "bottom-full left-1/2 mb-2 -translate-x-1/2"
        : "top-full left-1/2 mt-2 -translate-x-1/2";

  return (
    <span className="group relative inline-flex">
      {children}
      <span
        role="tooltip"
        className={cn(
          "pointer-events-none absolute z-40 whitespace-nowrap rounded-md bg-surface-dark px-2.5 py-1 text-[11px] font-medium text-white opacity-0 shadow-sm transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100",
          posClass,
        )}
      >
        {label}
      </span>
    </span>
  );
}
