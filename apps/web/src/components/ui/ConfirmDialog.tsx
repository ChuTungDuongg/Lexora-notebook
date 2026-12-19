"use client";

import { ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import { Dialog } from "./Dialog";
import { Button } from "./Button";

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  destructive = false,
  busy = false,
  onConfirm,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  return (
    <Dialog open={open} title={title} onClose={onClose}>
      <div className="space-y-4 pt-1">
        <div className="flex items-start gap-3 rounded-xl border border-border bg-surface p-3.5 text-sm text-ink-secondary">
          <AlertTriangle
            className={`mt-0.5 h-5 w-5 shrink-0 ${destructive ? "text-danger" : "text-warning"}`}
            aria-hidden="true"
          />
          <p className="leading-relaxed">{description}</p>
        </div>
        {children}
        <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {cancelLabel}
          </Button>
          <Button
            disabled={busy}
            onClick={onConfirm}
            className={
              destructive
                ? "!bg-danger !text-white hover:!opacity-90"
                : undefined
            }
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
