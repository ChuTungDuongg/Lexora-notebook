"use client";
import { useId, useRef } from "react";
export function Tabs({ items, value, onChange }: {
    items: string[];
    value: string;
    onChange: (v: string) => void;
}) { const id = useId(); const ref = useRef<HTMLDivElement>(null); return <div ref={ref} role="tablist" aria-label="Chế độ xem" className="lx-tabs">{items.map((item, i) => <button key={item} id={`${id}-${i}`} role="tab" aria-selected={item === value} tabIndex={item === value ? 0 : -1} onClick={() => onChange(item)} onKeyDown={e => { let next = i; if (e.key === "ArrowRight")
    next = (i + 1) % items.length;
else if (e.key === "ArrowLeft")
    next = (i + items.length - 1) % items.length;
else if (e.key === "Home")
    next = 0;
else if (e.key === "End")
    next = items.length - 1;
else
    return; e.preventDefault(); onChange(items[next]); (ref.current?.children[next] as HTMLButtonElement)?.focus(); }}>{item}</button>)}</div>; }
