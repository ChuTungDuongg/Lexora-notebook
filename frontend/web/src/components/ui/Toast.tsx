"use client";
import { Button } from "./Button";
export function Toast({ message, onClose }: {
    message: string;
    onClose: () => void;
}) { return message ? <div className="lx-toast" role="status">{message}<Button variant="secondary" onClick={onClose}>Đóng</Button></div> : null; }
