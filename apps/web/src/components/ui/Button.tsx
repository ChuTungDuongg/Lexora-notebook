"use client";
import { ButtonHTMLAttributes } from "react";
export function Button({ className = "", variant = "primary", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: "primary" | "secondary";
}) { return <button type="button" className={`lx-button ${variant === "secondary" ? "lx-secondary" : ""} ${className}`} {...props}/>; }
