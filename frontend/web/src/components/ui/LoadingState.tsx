"use client";
import { Skeleton } from "./Skeleton";
export function LoadingState() { return <div className="lx-loading" role="status" aria-live="polite"><p>Đang xác minh quyền truy cập và tải không gian làm việc…</p><Skeleton /><Skeleton /></div>; }
