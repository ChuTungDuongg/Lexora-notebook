"use client";

import { ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { GripVertical } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Accessible horizontal resizable split container (shadcn/ui Resizable pattern)
 * supporting pointer dragging and Left/Right arrow keyboard adjustment.
 */
export function ResizableSplit({
  left,
  right,
  rightOpen = true,
  defaultRightPercent = 31,
  minRightPercent = 22,
  maxRightPercent = 45,
  className,
}: {
  left: ReactNode;
  right: ReactNode;
  rightOpen?: boolean;
  defaultRightPercent?: number;
  minRightPercent?: number;
  maxRightPercent?: number;
  className?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [rightPercent, setRightPercent] = useState(defaultRightPercent);
  const [dragging, setDragging] = useState(false);

  const clamp = useCallback(
    (pct: number) => Math.min(maxRightPercent, Math.max(minRightPercent, pct)),
    [minRightPercent, maxRightPercent],
  );

  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: PointerEvent) => {
      const box = containerRef.current?.getBoundingClientRect();
      if (!box || box.width <= 0) return;
      const fromRight = ((box.right - e.clientX) / box.width) * 100;
      setRightPercent(clamp(fromRight));
    };
    const onUp = () => setDragging(false);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [dragging, clamp]);

  return (
    <div
      ref={containerRef}
      className={cn(
        "flex h-full min-h-0 w-full flex-col lg:flex-row",
        dragging && "select-none",
        className,
      )}
    >
      <div
        className="min-h-0 min-w-0 flex-1 overflow-hidden"
        style={
          rightOpen
            ? { flexBasis: `${100 - rightPercent}%` }
            : { flexBasis: "100%" }
        }
      >
        {left}
      </div>
      {rightOpen ? (
        <>
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Điều chỉnh chiều rộng bảng trợ lý"
            aria-valuemin={minRightPercent}
            aria-valuemax={maxRightPercent}
            aria-valuenow={Math.round(rightPercent)}
            tabIndex={0}
            onPointerDown={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") {
                e.preventDefault();
                setRightPercent((p) => clamp(p + 2));
              } else if (e.key === "ArrowRight") {
                e.preventDefault();
                setRightPercent((p) => clamp(p - 2));
              }
            }}
            className={cn(
              "hidden w-2.5 shrink-0 cursor-col-resize items-center justify-center bg-transparent transition-colors hover:bg-primary-soft/80 focus-visible:bg-primary-soft lg:flex",
              dragging && "bg-primary-soft",
            )}
          >
            <GripVertical className="h-4 w-4 text-ink-muted" aria-hidden="true" />
          </div>
          <aside
            className="min-h-0 shrink-0 overflow-hidden border-t border-border lg:border-t-0"
            style={{ width: undefined, flexBasis: `${rightPercent}%` }}
          >
            <div className="h-full min-h-0 w-full">{right}</div>
          </aside>
        </>
      ) : null}
    </div>
  );
}
