"use client";
import { InputHTMLAttributes, useId } from "react";
export function Input({ label, id, ...props }: InputHTMLAttributes<HTMLInputElement> & {
    label: string;
}) { const generated = useId(); return <label className="lx-field" htmlFor={id || generated}>{label}<input id={id || generated} {...props}/></label>; }
