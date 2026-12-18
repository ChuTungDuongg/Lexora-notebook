"use client";
import { ReactNode, useEffect, useId, useRef } from "react";
import { X } from "lucide-react";
import { Button } from "./Button";
export function Dialog({ open, title, onClose, children }: {
    open: boolean;
    title: string;
    onClose: () => void;
    children: ReactNode;
}) { const ref = useRef<HTMLDialogElement>(null); const id = useId(); useEffect(() => { const element = ref.current; const previous = document.activeElement as HTMLElement | null; if (open && !element?.open)
    element?.showModal(); if (!open && element?.open)
    element.close(); return () => { if (element?.open)
    element.close(); previous?.focus(); }; }, [open]); return <dialog ref={ref} aria-labelledby={id} className="lx-dialog" onCancel={onClose} onClose={onClose}><div className="lx-header"><h2 id={id}>{title}</h2><Button variant="secondary" aria-label="Đóng" onClick={onClose}><X size={18} aria-hidden="true"/></Button></div>{children}</dialog>; }
