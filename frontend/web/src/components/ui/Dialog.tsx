"use client";

import { ReactNode, useEffect, useId, useRef } from "react";
import { X } from "lucide-react";

export function Dialog({
  open,
  title,
  subtitle,
  onClose,
  children,
  className = "",
  closeLabel = "Đóng",
}: {
  open: boolean;
  title: string;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  closeLabel?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();

  useEffect(() => {
    const element = ref.current;
    const previous = document.activeElement as HTMLElement | null;
    if (open && !element?.open) element?.showModal();
    if (!open && element?.open) element.close();
    return () => {
      if (element?.open) element.close();
      previous?.focus();
    };
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      className={`lx-dialog ${className}`.trim()}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={(event) => {
        if (!open || event.currentTarget.open) return;
        onClose();
      }}
    >
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2
            id={id}
            className="!text-base font-semibold leading-snug tracking-tight text-ink"
          >
            {title}
          </h2>
          {subtitle ? (
            <div className="text-xs text-ink-muted">{subtitle}</div>
          ) : null}
        </div>
        <button
          type="button"
          aria-label={closeLabel}
          onClick={onClose}
          className="-mr-1 -mt-1 inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-canvas hover:text-ink focus-visible:outline-2 focus-visible:outline-primary"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      {children}
    </dialog>
  );
}
