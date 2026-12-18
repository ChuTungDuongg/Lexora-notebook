"use client";
import { Button } from "./Button";
export function ErrorState({ message, onRetry }: {
    message: string;
    onRetry?: () => void;
}) { return <div className="lx-card" role="alert"><h2>Không thể tải dữ liệu</h2><p>{message}</p>{onRetry && <Button onClick={onRetry}>Thử lại</Button>}</div>; }
