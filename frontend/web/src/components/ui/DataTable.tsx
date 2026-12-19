"use client";
import { ReactNode } from "react";
export interface Column<T> {
    key: string;
    label: string;
    render: (row: T) => ReactNode;
}
export function DataTable<T>({ caption, rows, columns, rowKey }: {
    caption: string;
    rows: T[];
    columns: Column<T>[];
    rowKey: (row: T) => string;
}) { return <div className="lx-table-wrap" tabIndex={0} role="region" aria-label={caption}><table><caption>{caption}</caption><thead><tr>{columns.map(c => <th scope="col" key={c.key}>{c.label}</th>)}</tr></thead><tbody>{rows.length ? rows.map(r => <tr key={rowKey(r)}>{columns.map(c => <td key={c.key}>{c.render(r)}</td>)}</tr>) : <tr><td colSpan={columns.length}>Chưa có dữ liệu.</td></tr>}</tbody></table></div>; }
