"use client";

import { useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { Badge, ErrorState } from "@/components/ui";
import { lookupLatestRelease, ReleaseLookupResponse } from "@/lib/api";

export function ReleaseCheck() {
  const [os, setOs] = useState("windows");
  const [arch, setArch] = useState("x64");
  const [channel, setChannel] = useState("stable");
  const [version, setVersion] = useState("1.2.0");
  const [result, setResult] = useState<ReleaseLookupResponse | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function check() {
    setBusy(true);
    setError("");
    setResult(null);
    try {
      setResult(
        await lookupLatestRelease({
          os,
          arch,
          channel,
          current_version: version,
        }),
      );
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Không thể kiểm tra phiên bản.",
      );
    } finally {
      setBusy(false);
    }
  }

  const fieldCls =
    "h-10 w-full rounded-xl border border-border bg-surface px-3 text-sm text-ink shadow-2xs outline-none transition-colors focus:border-primary";

  return (
    <div className="space-y-4">
      <p className="text-xs text-ink-secondary">
        Tra cứu trực tiếp bản phát hành đã công bố. Mỗi kênh được kiểm tra độc lập.
      </p>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 lg:items-end">
        <label className="grid gap-1.5 text-xs font-medium text-ink-muted">
          <span>Hệ điều hành</span>
          <select
            className={fieldCls}
            value={os}
            onChange={(e) => setOs(e.target.value)}
          >
            <option value="windows">Windows</option>
            <option value="macos">macOS</option>
            <option value="linux">Linux</option>
          </select>
        </label>

        <label className="grid gap-1.5 text-xs font-medium text-ink-muted">
          <span>Kiến trúc</span>
          <select
            className={fieldCls}
            value={arch}
            onChange={(e) => setArch(e.target.value)}
          >
            <option value="x64">x64</option>
            <option value="arm64">arm64</option>
          </select>
        </label>

        <label className="grid gap-1.5 text-xs font-medium text-ink-muted">
          <span>Kênh phát hành</span>
          <select
            className={fieldCls}
            value={channel}
            onChange={(e) => setChannel(e.target.value)}
          >
            <option value="stable">Ổn định (Stable)</option>
            <option value="beta">Thử nghiệm (Beta)</option>
            <option value="internal">Nội bộ (Internal)</option>
          </select>
        </label>

        <label className="grid gap-1.5 text-xs font-medium text-ink-muted">
          <span>Phiên bản hiện tại</span>
          <input
            className={fieldCls}
            value={version}
            onChange={(e) => setVersion(e.target.value)}
          />
        </label>

        <button
          type="button"
          disabled={busy}
          onClick={() => void check()}
          className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-on-primary shadow-xs transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
        >
          <RefreshCw size={14} className={busy ? "animate-spin" : ""} aria-hidden />
          <span>{busy ? "Đang tra cứu…" : "Kiểm tra phiên bản"}</span>
        </button>
      </div>

      {error ? <ErrorState message={error} /> : null}

      {result ? (
        <section
          className="space-y-2 rounded-2xl border border-border bg-surface p-4 text-sm shadow-xs"
          aria-live="polite"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold text-ink">{result.message}</h3>
            {result.is_current_supported !== null ? (
              <Badge tone={result.is_current_supported ? "default" : "warning"}>
                {result.is_current_supported
                  ? "Phiên bản hiện tại được hỗ trợ"
                  : "Phiên bản hiện tại đã hết hỗ trợ"}
              </Badge>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-ink-secondary">
            <span>
              Phiên bản mới nhất:{" "}
              <strong className="font-mono text-ink">
                {result.latest_version || "Chưa có"}
              </strong>
            </span>
            <span>
              Tối thiểu được hỗ trợ:{" "}
              <strong className="font-mono text-ink">
                {result.minimum_supported_version || "Chưa xác định"}
              </strong>
            </span>
          </div>
          {result.release_notes ? (
            <p className="text-xs leading-6 text-ink-secondary">
              {result.release_notes}
            </p>
          ) : null}
          {result.download_url ? (
            <a
              href={result.download_url}
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 pt-1 text-xs font-semibold text-primary hover:underline"
            >
              <Download size={13} aria-hidden />
              <span>Tải bản {result.latest_version} từ nguồn chính thức</span>
            </a>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
