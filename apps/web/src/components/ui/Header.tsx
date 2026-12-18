"use client";
import { ReactNode } from "react";
export function Header({ title, children }: {
    title: string;
    children?: ReactNode;
}) { return <header className="lx-header"><div><p className="lx-eyebrow">KHÔNG GIAN LÀM VIỆC</p><h1>{title}</h1></div><div className="lx-actions">{children}</div></header>; }
