"use client";
import { ReactNode } from "react";

export type BadgeTone = "default" | "warning" | "danger" | "muted";

export function Badge({
  children,
  tone = "default",
}: {
  children: ReactNode;
  tone?: BadgeTone;
}) {
  const toneClass = tone === "default" ? "" : ` lx-badge-${tone}`;
  return <span className={`lx-badge${toneClass}`}>{children}</span>;
}
