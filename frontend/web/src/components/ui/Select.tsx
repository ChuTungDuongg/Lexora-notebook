"use client";
import { SelectHTMLAttributes, useId } from "react";
export function Select({ label, id, children, ...props }: SelectHTMLAttributes<HTMLSelectElement> & {
    label: string;
}) { const generated = useId(); return <label className="lx-field" htmlFor={id || generated}>{label}<select id={id || generated} {...props}>{children}</select></label>; }
