"use client";

import { useEffect, useRef, useState } from "react";
import { Columns3, RotateCcw, Undo2 } from "lucide-react";
import {
  READER_LAYOUT_PRESETS,
  countOpenPanels,
  layoutIdFromPanels,
  type ReaderLayoutPresetId,
  type ReaderPanelKey,
  type ReaderPanelsState,
} from "@/lib/reader-layout";
import { cn } from "@/lib/utils";

function PresetMiniDiagram({
  panels,
  active,
}: {
  panels: ReaderPanelsState;
  active: boolean;
}) {
  const slots: Array<{ key: ReaderPanelKey; label: string; accent?: boolean }> =
    [];
  if (panels.en) slots.push({ key: "en", label: "EN" });
  if (panels.vi) slots.push({ key: "vi", label: "VI" });
  if (panels.ai) slots.push({ key: "ai", label: "AI", accent: true });

  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex h-6 w-12 shrink-0 items-stretch gap-0.5 rounded-md border p-0.5 transition-colors",
        active
          ? "border-primary/60 bg-primary-soft/60"
          : "border-border bg-canvas",
      )}
    >
      {slots.map((slot) => (
        <span
          key={slot.key}
          className={cn(
            "flex flex-1 items-center justify-center rounded-[3px] font-mono text-[7px] font-bold leading-none",
            active
              ? slot.accent
                ? "bg-primary text-on-primary"
                : "bg-primary/25 text-primary"
              : slot.accent
                ? "bg-primary/20 text-primary"
                : "bg-surface-muted text-ink-secondary",
          )}
        >
          {slot.label}
        </span>
      ))}
    </span>
  );
}

export function ReaderLayoutMenu({
  panels,
  previousPanels,
  locale,
  onSelectPreset,
  onTogglePanel,
  onRestorePrevious,
  onResetDefault,
}: {
  panels: ReaderPanelsState;
  previousPanels: ReaderPanelsState | null;
  locale: "vi" | "en";
  onSelectPreset: (id: ReaderLayoutPresetId) => void;
  onTogglePanel: (key: ReaderPanelKey) => void;
  onRestorePrevious: () => void;
  onResetDefault: () => void;
}) {
  const vi = locale === "vi";
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const activeId = layoutIdFromPanels(panels);
  const activePreset =
    READER_LAYOUT_PRESETS.find((p) => p.id === activeId) ??
    READER_LAYOUT_PRESETS[1];
  const openCount = countOpenPanels(panels);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const panelToggleItems: Array<{
    key: ReaderPanelKey;
    code: string;
    label: string;
  }> = [
    { key: "en", code: "EN", label: vi ? "PDF gốc" : "Source PDF" },
    { key: "vi", code: "VI", label: vi ? "Bản dịch" : "Translation" },
    { key: "ai", code: "AI", label: vi ? "Chat AI" : "AI Chat" },
  ];

  return (
    <div ref={rootRef} className="relative hidden md:block">
      <button
        ref={triggerRef}
        type="button"
        data-testid="reader-layout-picker-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={
          vi
            ? `Bố cục khung đọc: ${activePreset.shortLabel}`
            : `Reader layout: ${activePreset.shortLabel}`
        }
        title={vi ? "Đổi bố cục khung đọc" : "Change reader layout"}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "inline-flex min-h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition-colors",
          open
            ? "border-primary bg-primary-soft text-primary shadow-xs"
            : "border-border bg-surface text-ink-secondary hover:border-primary/40 hover:bg-primary-soft/50 hover:text-ink",
        )}
      >
        <Columns3 className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
        <span
          data-testid="reader-layout-current-label"
          className="font-mono text-[11px] font-semibold tracking-tight"
        >
          {activePreset.shortLabel}
        </span>
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label={vi ? "Chọn bố cục khung đọc" : "Choose reader layout"}
          data-testid="reader-layout-popover"
          className="absolute right-0 top-full z-40 mt-2 w-[312px] rounded-2xl border border-border bg-surface p-3 shadow-lg"
        >
          <div className="mb-2 flex items-center justify-between gap-2 px-1">
            <span className="text-xs font-semibold text-ink">
              {vi ? "Bố cục khung đọc" : "Workspace layout"}
            </span>
            <button
              type="button"
              data-testid="reader-layout-reset-btn"
              onClick={() => {
                onResetDefault();
                setOpen(false);
              }}
              className="inline-flex !min-h-6 !min-w-0 items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium text-ink-muted transition-colors hover:bg-canvas hover:text-ink"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>{vi ? "Mặc định" : "Reset"}</span>
            </button>
          </div>

          {/* 7 Layout Presets with Mini Diagrams */}
          <div className="grid grid-cols-1 gap-1">
            {READER_LAYOUT_PRESETS.map((preset) => {
              const isActive = preset.id === activeId;
              return (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`reader-layout-preset-${preset.id}`}
                  aria-pressed={isActive}
                  onClick={() => {
                    onSelectPreset(preset.id);
                    setOpen(false);
                  }}
                  className={cn(
                    "flex !min-h-9 w-full items-center gap-2.5 rounded-xl border px-2.5 py-1.5 text-left transition-colors",
                    isActive
                      ? "border-primary/50 bg-primary-soft/60 text-primary"
                      : "border-transparent bg-transparent text-ink hover:border-border hover:bg-canvas/70",
                  )}
                >
                  <PresetMiniDiagram panels={preset.panels} active={isActive} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="truncate text-xs font-semibold">
                        {vi ? preset.labelVi : preset.labelEn}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-ink-muted">
                        {preset.shortLabel}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Individual Panel Toggles */}
          <div className="mt-2.5 border-t border-border pt-2.5">
            <p className="mb-1.5 px-1 text-[10.5px] font-semibold uppercase tracking-wide text-ink-muted">
              {vi ? "Bật / tắt từng panel" : "Toggle panels"}
            </p>
            <div className="grid grid-cols-3 gap-1.5">
              {panelToggleItems.map((item) => {
                const isOpen = panels[item.key];
                const isLastOpen = isOpen && openCount <= 1;
                return (
                  <button
                    key={item.key}
                    type="button"
                    data-testid={`reader-layout-toggle-${item.key}`}
                    aria-pressed={isOpen}
                    disabled={isLastOpen}
                    title={
                      isLastOpen
                        ? vi
                          ? "Luôn giữ ít nhất một panel mở"
                          : "At least one panel must stay open"
                        : item.label
                    }
                    onClick={() => onTogglePanel(item.key)}
                    className={cn(
                      "flex !min-h-8 flex-col items-center justify-center rounded-xl border px-2 py-1 text-[11px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-55",
                      isOpen
                        ? "border-primary/45 bg-primary-soft text-primary"
                        : "border-border bg-canvas text-ink-muted hover:border-border-strong hover:text-ink",
                    )}
                  >
                    <span className="font-mono text-[10px]">{item.code}</span>
                    <span className="truncate text-[10px] font-medium">
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {previousPanels ? (
            <div className="mt-2 border-t border-border pt-2">
              <button
                type="button"
                data-testid="reader-layout-restore-prev-btn"
                onClick={() => {
                  onRestorePrevious();
                  setOpen(false);
                }}
                className="flex !min-h-8 w-full items-center justify-center gap-1.5 rounded-xl border border-primary/35 bg-primary-soft/45 px-2.5 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary-soft"
              >
                <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {vi ? "Quay lại bố cục trước" : "Return to previous layout"}
                </span>
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
