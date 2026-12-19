"use client";
import { ReactNode } from "react";
export function Dropdown({ label, children }: {
    label: string;
    children: ReactNode;
}) { return <details className="lx-dropdown"><summary>{label}</summary><div>{children}</div></details>; }
