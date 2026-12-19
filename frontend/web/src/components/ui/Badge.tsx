"use client";
import type { HTMLAttributes, ReactNode } from "react";

export type BadgeTone = "default" | "warning" | "danger" | "muted";

export function Badge({
  children,
  tone = "default",
  className = "",
  ...rest
}: HTMLAttributes<HTMLSpanElement> & {
  children: ReactNode;
  tone?: BadgeTone;
}) {
  const toneClass = tone === "default" ? "" : ` lx-badge-${tone}`;
  return (
    <span className={`lx-badge${toneClass}${className ? ` ${className}` : ""}`} {...rest}>
      {children}
    </span>
  );
}
