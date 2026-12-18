"use client";
import { useState } from "react";
import { Button, ErrorState, Input, Select, Badge } from "@/components/ui";
import { lookupLatestRelease, ReleaseLookupResponse } from "@/lib/api";
export function ReleaseCheck() {
    const [os, setOs] = useState("windows"), [arch, setArch] = useState("x64"), [channel, setChannel] = useState("stable"), [version, setVersion] = useState("1.2.0");
    const [result, setResult] = useState<ReleaseLookupResponse | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false);
    async function check() { setBusy(true); setError(""); setResult(null); try {
        setResult(await lookupLatestRelease({ os, arch, channel, current_version: version }));
    }
    catch (e) {
        setError(e instanceof Error ? e.message : "Không thể kiểm tra phiên bản.");
    }
    finally {
        setBusy(false);
    } }
    return <div><p>Tra cứu trực tiếp bản phát hành đã công bố. Mỗi kênh được kiểm tra độc lập.</p><div className="lx-release-grid"><Select label="Hệ điều hành" value={os} onChange={e => setOs(e.target.value)}>{["windows", "macos", "linux"].map(v => <option key={v} value={v}>{v === "windows" ? "Windows" : v === "macos" ? "macOS" : "Linux"}</option>)}</Select><Select label="Kiến trúc" value={arch} onChange={e => setArch(e.target.value)}><option>x64</option><option>arm64</option></Select><Select label="Kênh phát hành" value={channel} onChange={e => setChannel(e.target.value)}><option value="stable">Ổn định (Stable)</option><option value="beta">Thử nghiệm (Beta)</option><option value="internal">Nội bộ (Internal)</option></Select><Input label="Phiên bản hiện tại" value={version} onChange={e => setVersion(e.target.value)}/></div><Button disabled={busy} onClick={() => void check()}>{busy ? "Đang tra cứu…" : "Kiểm tra phiên bản"}</Button>{error && <ErrorState message={error}/>}{result && <section className="lx-card" aria-live="polite"><h3>{result.message}</h3><p>Phiên bản mới nhất: {result.latest_version || "Chưa có"}</p><p>Phiên bản tối thiểu được hỗ trợ: {result.minimum_supported_version || "Chưa xác định"}</p>{result.is_current_supported !== null && <Badge>{result.is_current_supported ? "Phiên bản hiện tại được hỗ trợ" : "Phiên bản hiện tại đã hết hỗ trợ"}</Badge>}<p>{result.release_notes}</p>{result.download_url && <a href={result.download_url} rel="noopener noreferrer">Tải bản {result.latest_version} từ nguồn chính thức</a>}</section>}</div>;
}
