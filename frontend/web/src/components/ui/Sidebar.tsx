"use client";
import { ReactNode } from "react";
import { LexoraMark } from "./LexoraMark";
export function Sidebar({ children }: {
    children: ReactNode;
}) { return <aside className="lx-sidebar"><LexoraMark /><nav aria-label="Điều hướng không gian">{children}</nav><p className="lx-sidebar-note">Đọc sâu hơn.<br />Hiểu rõ hơn.</p></aside>; }
