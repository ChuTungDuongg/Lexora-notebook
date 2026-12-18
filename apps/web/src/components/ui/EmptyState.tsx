"use client";
import { Search } from "lucide-react";
export function EmptyState({ message = "Chưa có tài liệu phù hợp. Hãy thử từ khóa khác." }: {
    message?: string;
}) { return <div className="lx-empty"><Search aria-hidden="true"/><p>{message}</p></div>; }
