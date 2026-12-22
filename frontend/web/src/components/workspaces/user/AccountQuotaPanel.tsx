"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BookOpen,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Cpu,
  Gauge,
  History,
  Info,
  Layers,
  Lock,
  RefreshCw,
  Sparkles,
  Sun,
  UserRound,
} from "lucide-react";
import { Badge, Button, Select } from "@/components/ui";
import {
  fetchUserDailyUsage,
  type AiOperationItem,
  type AuthMeResponse,
  type UserDailyUsagePoint,
  type UserQuotaResponse,
  type UserQuotaServiceRow,
  type UserWorkspaceResponse,
} from "@/lib/api";
import { LanguageToggle, type Locale, useLocale } from "@/lib/i18n";
import { ThemeToggle } from "@/lib/theme";
import { cn, formatTimestamp } from "@/lib/utils";
import { VISION_PURPOSES, visionPurposeLabel } from "@/lib/vision";
import { workspaceText } from "@/lib/workspace-copy";

export type SettingsSubTab =
  | "profile"
  | "appearance"
  | "reading"
  | "models"
  | "plan"
  | "quota"
  | "history";

interface AiPrefs {
  tone: "academic" | "natural" | "literal";
  keepOriginalTerms: boolean;
  preserveUnits: boolean;
  strictCitations: boolean;
  customInstruction: string;
}

const DEFAULT_PREFS: AiPrefs = {
  tone: "academic",
  keepOriginalTerms: true,
  preserveUnits: true,
  strictCitations: true,
  customInstruction: "",
};

function accountServiceLabel(service: string, locale: Locale): string {
  const vi = locale === "vi";
  switch (service) {
    case "qa":
      return vi ? "Chat AI" : "AI Chat";
    case "translate":
      return vi ? "Dịch PDF song ngữ" : "PDF Translation";
    case "vision_ocr":
      return vi ? "OCR ảnh" : "Image OCR";
    case "table_extraction":
      return vi ? "Đọc bảng" : "Table extraction";
    case "figure_understanding":
      return vi ? "Phân tích hình" : "Figure understanding";
    default:
      return visionPurposeLabel(service, locale);
  }
}

function parseUtcDate(dateStr: string): Date | null {
  const parts = dateStr.split("-");
  if (parts.length !== 3) return null;
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return null;
  }
  return new Date(Date.UTC(year, month - 1, day));
}

function formatShortDate(dateStr: string, locale: Locale): string {
  const d = parseUtcDate(dateStr);
  if (!d) return dateStr;
  return new Intl.DateTimeFormat(locale === "vi" ? "vi-VN" : "en-US", {
    day: "2-digit",
    month: "2-digit",
    timeZone: "UTC",
  }).format(d);
}

function formatFullDate(dateStr: string, locale: Locale): string {
  const d = parseUtcDate(dateStr);
  if (!d) return dateStr;
  return new Intl.DateTimeFormat(locale === "vi" ? "vi-VN" : "en-US", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  }).format(d);
}

function formatMonthLabel(dateStr: string, locale: Locale): string {
  const d = parseUtcDate(dateStr);
  if (!d) return "";
  return new Intl.DateTimeFormat(locale === "vi" ? "vi-VN" : "en-US", {
    month: "short",
    timeZone: "UTC",
  }).format(d);
}

function heatmapLevel(tokens: number, maxTokens: number): 0 | 1 | 2 | 3 | 4 {
  if (tokens <= 0 || maxTokens <= 0) return 0;
  const ratio = tokens / maxTokens;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

const HEATMAP_LEVEL_CLASS: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: "bg-slate-200/80 dark:bg-slate-800/90",
  1: "bg-primary/25 dark:bg-primary/30",
  2: "bg-primary/45 dark:bg-primary/50",
  3: "bg-primary/70 dark:bg-primary/75",
  4: "bg-primary dark:bg-primary",
};

function DailyTokenUsageSection({ locale }: { locale: Locale }) {
  const vi = locale === "vi";
  const [days, setDays] = useState<UserDailyUsagePoint[]>([]);
  const [timezone, setTimezone] = useState<string>("UTC");
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const [activeBarDay, setActiveBarDay] = useState<UserDailyUsagePoint | null>(
    null,
  );
  const [activeHeatDay, setActiveHeatDay] =
    useState<UserDailyUsagePoint | null>(null);

  const retry = useCallback(() => {
    setLoading(true);
    setError(null);
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    fetchUserDailyUsage(84, controller.signal)
      .then((res) => {
        if (!active) return;
        const normalized = Array.isArray(res.days)
          ? res.days.map((item) => ({
              date: String(item.date),
              tokens: Math.max(0, Number(item.tokens ?? 0)),
            }))
          : [];
        setDays(normalized);
        setTimezone(res.timezone || "UTC");
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        const msg =
          err instanceof Error && err.message
            ? err.message
            : vi
              ? "Không thể tải lịch sử token theo ngày."
              : "Failed to load daily token history.";
        setError(msg);
        setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [reloadNonce, vi]);

  const last30Days = useMemo(() => days.slice(-30), [days]);
  const max30Tokens = useMemo(
    () => last30Days.reduce((m, d) => Math.max(m, d.tokens), 0),
    [last30Days],
  );
  const total30Tokens = useMemo(
    () => last30Days.reduce((sum, d) => sum + d.tokens, 0),
    [last30Days],
  );

  const max84Tokens = useMemo(
    () => days.reduce((m, d) => Math.max(m, d.tokens), 0),
    [days],
  );
  const total84Tokens = useMemo(
    () => days.reduce((sum, d) => sum + d.tokens, 0),
    [days],
  );

  // Build Monday-first 12-week calendar columns (each column has 7 weekday slots: 0=Mon .. 6=Sun)
  const heatmapWeeks = useMemo(() => {
    if (!days.length) return [] as Array<{ label: string; cells: Array<UserDailyUsagePoint | null> }>;
    const firstDate = parseUtcDate(days[0].date);
    const leadingBlanks = firstDate ? (firstDate.getUTCDay() + 6) % 7 : 0;
    const padded: Array<UserDailyUsagePoint | null> = [
      ...Array.from({ length: leadingBlanks }, () => null),
      ...days,
    ];
    while (padded.length % 7 !== 0) {
      padded.push(null);
    }

    const weeks: Array<{ label: string; cells: Array<UserDailyUsagePoint | null> }> = [];
    let prevMonth = "";
    for (let i = 0; i < padded.length; i += 7) {
      const cells = padded.slice(i, i + 7);
      const firstReal = cells.find((c): c is UserDailyUsagePoint => c !== null);
      let label = "";
      if (firstReal) {
        const monthKey = firstReal.date.slice(0, 7);
        if (monthKey !== prevMonth) {
          label = formatMonthLabel(firstReal.date, locale);
          prevMonth = monthKey;
        }
      }
      weeks.push({ label, cells });
    }
    return weeks;
  }, [days, locale]);

  const formatTokenCount = (n: number) =>
    `${n.toLocaleString(vi ? "vi-VN" : "en-US")} ${vi ? "token" : n === 1 ? "token" : "tokens"}`;

  const selectedBar = activeBarDay ?? last30Days[last30Days.length - 1] ?? null;
  const selectedHeat = activeHeatDay ?? days[days.length - 1] ?? null;

  if (loading) {
    return (
      <div
        data-testid="daily-usage-loading"
        className="space-y-4 rounded-2xl border border-border bg-surface p-5"
      >
        <div className="h-4 w-48 animate-pulse rounded bg-surface-muted" />
        <div className="h-32 w-full animate-pulse rounded-xl bg-surface-muted" />
        <div className="h-24 w-full animate-pulse rounded-xl bg-surface-muted" />
      </div>
    );
  }

  if (error) {
    return (
      <div
        data-testid="daily-usage-error"
        role="alert"
        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-danger/30 bg-danger-bg/60 px-5 py-4 text-xs text-danger"
      >
        <span>{error}</span>
        <Button variant="secondary" onClick={retry}>
          {vi ? "Thử lại" : "Retry"}
        </Button>
      </div>
    );
  }

  if (days.length === 0) {
    return (
      <div
        data-testid="daily-usage-empty"
        className="rounded-2xl border border-border bg-surface px-5 py-4 text-xs text-ink-muted"
      >
        {vi
          ? "Chưa có dữ liệu sử dụng token theo ngày."
          : "No daily token usage data available yet."}
      </div>
    );
  }

  const weekdayLabels = vi
    ? ["T2", "", "T4", "", "T6", "", "CN"]
    : ["Mon", "", "Wed", "", "Fri", "", "Sun"];

  const mid30Index = Math.floor((last30Days.length - 1) / 2);

  return (
    <div className="space-y-6">
      {/* 30-day Daily Token Bar Chart */}
      <section
        data-testid="daily-usage-chart-30d"
        aria-label={vi ? "Lịch sử token 30 ngày gần nhất" : "30-day daily token usage"}
        className="min-w-0 overflow-hidden rounded-2xl border border-border bg-surface p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-ink">
              {vi ? "Token đã dùng theo ngày (30 ngày gần nhất)" : "Daily tokens used (last 30 days)"}
            </h3>
            <p className="mt-0.5 text-[11px] text-ink-muted">
              {vi ? "Tổng 30 ngày:" : "30-day total:"}{" "}
              <span className="font-mono font-semibold text-ink">
                {formatTokenCount(total30Tokens)}
              </span>
            </p>
          </div>
          {selectedBar ? (
            <div
              aria-live="polite"
              className="rounded-lg border border-border bg-canvas px-2.5 py-1 text-[11px] text-ink-secondary"
            >
              <span className="font-medium text-ink">
                {formatFullDate(selectedBar.date, locale)}
              </span>
              {" · "}
              <span className="font-mono font-semibold text-primary">
                {formatTokenCount(selectedBar.tokens)}
              </span>
            </div>
          ) : null}
        </div>

        <div className="mt-4">
          <div
            className="flex h-32 items-end gap-[2px] border-b border-border pb-1 sm:gap-1"
            role="group"
            aria-label={vi ? "Biểu đồ cột token 30 ngày" : "30-day token bar chart"}
          >
            {last30Days.map((day) => {
              const pct =
                max30Tokens > 0 && day.tokens > 0
                  ? Math.max(6, Math.round((day.tokens / max30Tokens) * 100))
                  : 0;
              const isSelected = selectedBar?.date === day.date;
              const label = `${formatFullDate(day.date, locale)}: ${formatTokenCount(day.tokens)}`;
              return (
                <button
                  key={day.date}
                  type="button"
                  title={label}
                  aria-label={label}
                  onMouseEnter={() => setActiveBarDay(day)}
                  onFocus={() => setActiveBarDay(day)}
                  onClick={() => setActiveBarDay(day)}
                  className={cn(
                    "group flex h-full min-w-0 flex-1 flex-col justify-end rounded-t-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                  )}
                >
                  <span
                    style={{ height: pct > 0 ? `${pct}%` : "2px" }}
                    className={cn(
                      "block w-full rounded-t-sm transition-colors",
                      day.tokens === 0
                        ? "bg-slate-200 dark:bg-slate-800"
                        : isSelected
                          ? "bg-primary"
                          : "bg-primary/65 group-hover:bg-primary",
                    )}
                  />
                </button>
              );
            })}
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono text-ink-muted">
            <span>{formatShortDate(last30Days[0].date, locale)}</span>
            {last30Days[mid30Index] ? (
              <span>{formatShortDate(last30Days[mid30Index].date, locale)}</span>
            ) : null}
            <span>
              {formatShortDate(last30Days[last30Days.length - 1].date, locale)}
            </span>
          </div>
        </div>
      </section>

      {/* 12-week Activity Calendar Heatmap */}
      <section
        data-testid="daily-usage-heatmap-12w"
        aria-label={vi ? "Lưới nhiệt hoạt động 12 tuần" : "12-week activity heatmap"}
        className="min-w-0 overflow-hidden rounded-2xl border border-border bg-surface p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-ink">
              {vi ? "Hoạt động 12 tuần gần nhất" : "Last 12 weeks activity"}
            </h3>
            <p className="mt-0.5 text-[11px] text-ink-muted">
              {vi ? "Tổng 12 tuần:" : "12-week total:"}{" "}
              <span className="font-mono font-semibold text-ink">
                {formatTokenCount(total84Tokens)}
              </span>
              {" · "}
              <span className="font-mono">{timezone}</span>
            </p>
          </div>
          {selectedHeat ? (
            <div
              aria-live="polite"
              className="rounded-lg border border-border bg-canvas px-2.5 py-1 text-[11px] text-ink-secondary"
            >
              <span className="font-medium text-ink">
                {formatFullDate(selectedHeat.date, locale)}
              </span>
              {" · "}
              <span className="font-mono font-semibold text-primary">
                {formatTokenCount(selectedHeat.tokens)}
              </span>
            </div>
          ) : null}
        </div>

        <div className="mt-4 overflow-x-auto pb-1">
          <div className="inline-flex min-w-fit items-start gap-2">
            {/* Weekday axis */}
            <div
              aria-hidden="true"
              className="grid grid-rows-7 gap-1 pt-5 text-[10px] leading-none text-ink-muted"
            >
              {weekdayLabels.map((lbl, idx) => (
                <span key={idx} className="flex h-3.5 items-center sm:h-4">
                  {lbl}
                </span>
              ))}
            </div>

            {/* Week columns */}
            <div className="flex gap-1">
              {heatmapWeeks.map((week, wIdx) => (
                <div key={wIdx} className="flex flex-col gap-1">
                  <span className="h-4 text-[10px] leading-4 text-ink-muted">
                    {week.label}
                  </span>
                  <div className="grid grid-rows-7 gap-1">
                    {week.cells.map((cell, dIdx) => {
                      if (!cell) {
                        return (
                          <span
                            key={`empty-${wIdx}-${dIdx}`}
                            className="h-3.5 w-3.5 rounded-[3px] sm:h-4 sm:w-4"
                            aria-hidden="true"
                          />
                        );
                      }
                      const level = heatmapLevel(cell.tokens, max84Tokens);
                      const isSelected = selectedHeat?.date === cell.date;
                      const label = `${formatFullDate(cell.date, locale)}: ${formatTokenCount(cell.tokens)}`;
                      return (
                        <button
                          key={cell.date}
                          type="button"
                          title={label}
                          aria-label={label}
                          data-date={cell.date}
                          data-tokens={cell.tokens}
                          onMouseEnter={() => setActiveHeatDay(cell)}
                          onFocus={() => setActiveHeatDay(cell)}
                          onClick={() => setActiveHeatDay(cell)}
                          className={cn(
                            "h-3.5 w-3.5 rounded-[3px] transition-transform focus:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:h-4 sm:w-4",
                            HEATMAP_LEVEL_CLASS[level],
                            isSelected
                              ? "ring-1 ring-ink/60 ring-offset-1 ring-offset-surface"
                              : "",
                          )}
                        />
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Legend: Ít / Nhiều */}
        <div className="mt-3 flex items-center justify-end gap-1.5 text-[11px] text-ink-muted">
          <span>{vi ? "Ít" : "Less"}</span>
          {([0, 1, 2, 3, 4] as const).map((lvl) => (
            <span
              key={lvl}
              aria-hidden="true"
              className={cn(
                "h-3 w-3 rounded-[3px]",
                HEATMAP_LEVEL_CLASS[lvl],
              )}
            />
          ))}
          <span>{vi ? "Nhiều" : "More"}</span>
        </div>
      </section>
    </div>
  );
}

function WaveMeshArt() {
  return (
    <svg
      viewBox="0 0 420 180"
      fill="none"
      className="pointer-events-none absolute top-0 right-0 h-full w-3/4 opacity-85 select-none"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="lx-wave-stroke" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#6366F1" stopOpacity="0.12" />
          <stop offset="55%" stopColor="#3B82F6" stopOpacity="0.48" />
          <stop offset="100%" stopColor="#4F46E5" stopOpacity="0.28" />
        </linearGradient>
      </defs>
      {Array.from({ length: 14 }).map((_, i) => {
        const yOff = i * 6.5;
        const d = `M 40 ${170 - yOff * 0.4} C 150 ${40 + yOff * 0.9}, 240 ${160 - yOff * 1.1}, 430 ${22 + yOff * 1.15}`;
        return (
          <path
            key={i}
            d={d}
            stroke="url(#lx-wave-stroke)"
            strokeWidth="1.25"
            fill="none"
          />
        );
      })}
    </svg>
  );
}

export function AccountQuotaPanel({
  session,
  workspaceData,
  quota,
  usageHistory,
  selectedModel,
  setSelectedModel,
  initialTab = "quota",
}: {
  session: AuthMeResponse;
  workspaceData: UserWorkspaceResponse;
  quota: UserQuotaResponse | null;
  usageHistory: AiOperationItem[];
  selectedModel: string;
  setSelectedModel: (value: string) => void;
  initialTab?: SettingsSubTab;
}) {
  const { locale } = useLocale();
  const vi = locale === "vi";
  const t = (text: string) => workspaceText(locale, text);

  const [tab, setTab] = useState<SettingsSubTab>(initialTab);
  const [modelQuotaOpen, setModelQuotaOpen] = useState(false);
  const [expandedUsageOpId, setExpandedUsageOpId] = useState<string | null>(
    null,
  );

  // Local AI Behaviour preferences
  const storageKey = `lexora.ai.behaviour.${session.user.id}`;
  const [prefs, setPrefs] = useState<AiPrefs>(DEFAULT_PREFS);
  const [savedPrefs, setSavedPrefs] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        const raw = localStorage.getItem(storageKey);
        if (raw) setPrefs({ ...DEFAULT_PREFS, ...JSON.parse(raw) });
      } catch {
        // Ignore invalid saved prefs
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [storageKey]);

  const savePrefs = () => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(prefs));
      setSavedPrefs(true);
      setTimeout(() => setSavedPrefs(false), 2000);
    } catch {
      // Ignore storage quota errors
    }
  };

  const planName = workspaceData.plan.name;
  const availableTokens =
    quota?.available_tokens ??
    Math.max(0, workspaceData.plan.tokens - workspaceData.plan.used_tokens);
  const settledTokens = quota?.settled_tokens ?? workspaceData.plan.used_tokens;
  const heldTokens = quota?.held_tokens ?? 0;

  // Build service breakdown using only plan-charged tokens (user_charged_tokens / plan_charged_tokens).
  const serviceRows: Array<{
    service: string;
    chargedTokens: number;
  }> = (() => {
    const map = new Map<
      string,
      {
        service: string;
        chargedTokens: number;
      }
    >();

    for (const purpose of VISION_PURPOSES) {
      map.set(purpose, {
        service: purpose,
        chargedTokens: 0,
      });
    }

    if (quota?.service_breakdown?.length) {
      for (const r of quota.service_breakdown as UserQuotaServiceRow[]) {
        const key = String(r.service || "other");
        map.set(key, {
          service: key,
          chargedTokens: Number(
            r.user_charged_tokens ?? r.plan_charged_tokens ?? 0,
          ),
        });
      }
    } else {
      for (const op of usageHistory) {
        const key = String(op.operation_type || "other");
        const cur = map.get(key) ?? {
          service: key,
          chargedTokens: 0,
        };
        cur.chargedTokens += Number(op.plan_charged_tokens ?? 0);
        map.set(key, cur);
      }
    }

    const order = [
      "vision_ocr",
      "table_extraction",
      "figure_understanding",
      "translate",
      "qa",
    ];
    return [...map.values()].sort((a, b) => {
      const ia = order.indexOf(a.service);
      const ib = order.indexOf(b.service);
      if (ia !== -1 || ib !== -1) {
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      }
      return b.chargedTokens - a.chargedTokens;
    });
  })();

  const navGroups: Array<{
    heading: string;
    items: Array<{
      id: SettingsSubTab;
      label: string;
      Icon: typeof UserRound;
      badge?: string;
    }>;
  }> = [
    {
      heading: vi ? "Cá nhân" : "Personal",
      items: [
        { id: "profile", label: vi ? "Hồ sơ" : "Profile", Icon: UserRound },
        { id: "appearance", label: vi ? "Giao diện" : "Appearance", Icon: Sun },
      ],
    },
    {
      heading: vi ? "Không gian làm việc" : "Workspace",
      items: [
        { id: "reading", label: vi ? "Đọc và dịch" : "Reading & AI", Icon: BookOpen },
        { id: "models", label: vi ? "Mô hình AI" : "AI Models", Icon: Sparkles },
      ],
    },
    {
      heading: vi ? "Gói và sử dụng" : "Plan & usage",
      items: [
        {
          id: "plan",
          label: vi ? "Gói dịch vụ" : "Subscription",
          Icon: Layers,
          badge: planName,
        },
        { id: "quota", label: vi ? "Hạn mức" : "Quota", Icon: Gauge },
        {
          id: "history",
          label: vi ? "Lịch sử sử dụng" : "Usage history",
          Icon: History,
        },
      ],
    },
  ];

  return (
    <div className="mx-auto max-w-6xl">
      <div className="grid gap-6 overflow-hidden rounded-3xl border border-border bg-surface shadow-xs md:grid-cols-[240px_1fr]">
        {/* Left Settings Sidebar */}
        <aside className="border-b border-border bg-surface p-5 md:border-r md:border-b-0">
          <h1 className="px-2 text-2xl font-bold tracking-tight text-ink">
            {vi ? "Cài đặt" : "Settings"}
          </h1>
          <nav
            aria-label={vi ? "Danh mục cài đặt" : "Settings navigation"}
            className="mt-6 space-y-5"
          >
            {navGroups.map((group) => (
              <div key={group.heading}>
                <p className="mb-1.5 px-2.5 text-[11px] font-semibold tracking-wide text-ink-muted">
                  {group.heading}
                </p>
                <div className="space-y-0.5">
                  {group.items.map(({ id, label, Icon, badge }) => {
                    const active = tab === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setTab(id)}
                        className={cn(
                          "flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm transition-colors",
                          active
                            ? "bg-primary-soft font-semibold text-primary"
                            : "text-ink-secondary hover:bg-canvas hover:text-ink",
                        )}
                      >
                        <Icon
                          className={cn(
                            "h-4 w-4 shrink-0",
                            active ? "text-primary" : "text-ink-muted",
                          )}
                          aria-hidden="true"
                        />
                        <span className="truncate">{label}</span>
                        {badge ? (
                          <span className="ml-auto rounded-md bg-primary-soft px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                            {badge}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        </aside>

        {/* Right Main Content */}
        <div className="min-w-0 p-6 sm:p-8">
          {/* 1. QUOTA (Default View — Matches Reference Design) */}
          {tab === "quota" ? (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <h2 className="text-2xl font-bold tracking-tight text-ink">
                    {vi ? "Hạn mức" : "Quota"}
                  </h2>
                  <Badge>{planName}</Badge>
                </div>
                <div className="inline-flex items-center gap-2 rounded-xl border border-border bg-surface px-3.5 py-2 text-xs font-medium text-ink-secondary shadow-2xs">
                  <Calendar className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                  <span>{quota?.billing_period ?? "2026-12"}</span>
                </div>
              </div>

              {/* Signature Soft Blue Wave Banner Card */}
              <div
                className="relative overflow-hidden rounded-2xl border border-primary/15 bg-gradient-to-br from-primary-soft via-surface to-primary-soft/60 p-6 sm:p-8"
                data-testid="account-quota-summary"
              >
                <WaveMeshArt />
                <div className="relative z-10">
                  <p className="text-sm font-medium text-ink-secondary">
                    {vi ? "Token còn lại" : "Tokens remaining"}
                  </p>
                  <p className="mt-2 font-mono text-4xl font-bold tracking-tight text-ink sm:text-5xl">
                    {availableTokens.toLocaleString(vi ? "vi-VN" : "en-US")}
                  </p>
                  <p className="mt-3 inline-flex items-center gap-1.5 text-xs text-ink-secondary">
                    <RefreshCw className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                    <span>
                      {quota
                        ? vi
                          ? `Cấp lại lúc ${formatTimestamp(quota.reset_at, locale)}`
                          : `Resets at ${formatTimestamp(quota.reset_at, locale)}`
                        : vi
                          ? `Tổng hạn mức ${workspaceData.plan.tokens.toLocaleString("vi-VN")} token / kỳ`
                          : `${workspaceData.plan.tokens.toLocaleString("en-US")} tokens / period`}
                    </span>
                  </p>
                </div>
              </div>

              {/* Clean 3-Row Usage Breakdown Card */}
              <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
                <div className="flex items-center justify-between gap-4 px-5 py-4">
                  <div className="flex items-center gap-3.5">
                    <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary">
                      <Layers className="h-4.5 w-4.5" aria-hidden="true" />
                    </span>
                    <span className="text-sm font-semibold text-ink">
                      {vi ? "Đã sử dụng" : "Settled usage"}
                    </span>
                  </div>
                  <span className="font-mono text-sm font-medium text-ink-secondary">
                    {settledTokens.toLocaleString(vi ? "vi-VN" : "en-US")} token
                  </span>
                </div>

                <div className="flex items-center justify-between gap-4 px-5 py-4">
                  <div className="flex items-center gap-3.5">
                    <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary">
                      <Lock className="h-4.5 w-4.5" aria-hidden="true" />
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-semibold text-ink">
                        {vi ? "Đang tạm giữ" : "Held / Reserved"}
                      </span>
                      <span
                        title={
                          vi
                            ? "Token tạm giữ cho các job đang chạy; tự hoàn phần chênh lệch khi chốt."
                            : "Tokens held for active jobs; unused portion is released on settlement."
                        }
                      >
                        <Info className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                      </span>
                    </div>
                  </div>
                  <span className="font-mono text-sm font-medium text-ink-secondary">
                    {heldTokens.toLocaleString(vi ? "vi-VN" : "en-US")} token
                  </span>
                </div>

                <div>
                  <button
                    type="button"
                    onClick={() => setModelQuotaOpen((v) => !v)}
                    aria-expanded={modelQuotaOpen}
                    className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left transition-colors hover:bg-canvas/60"
                  >
                    <div className="flex items-center gap-3.5">
                      <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary">
                        <Cpu className="h-4.5 w-4.5" aria-hidden="true" />
                      </span>
                      <span className="text-sm font-semibold text-ink">
                        {vi ? "Hạn mức theo mô hình" : "Quota by model"}
                      </span>
                    </div>
                    {modelQuotaOpen ? (
                      <ChevronDown className="h-4 w-4 text-ink-muted" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-ink-muted" aria-hidden="true" />
                    )}
                  </button>
                  {modelQuotaOpen && quota ? (
                    <div className="grid gap-3 border-t border-border bg-canvas/50 px-5 py-4 text-xs sm:grid-cols-3">
                      <div className="rounded-xl border border-border bg-surface p-3">
                        <p className="text-ink-muted">Lexora AI Pro</p>
                        <p className="mt-1 font-mono font-semibold text-ink">
                          {quota.pro.available.toLocaleString("vi-VN")} /{" "}
                          {quota.pro.granted.toLocaleString("vi-VN")}
                        </p>
                      </div>
                      <div className="rounded-xl border border-border bg-surface p-3">
                        <p className="text-ink-muted">Lexora AI Ultra</p>
                        <p className="mt-1 font-mono font-semibold text-ink">
                          {quota.ultra.available.toLocaleString("vi-VN")} /{" "}
                          {quota.ultra.granted.toLocaleString("vi-VN")}
                        </p>
                      </div>
                      <div className="rounded-xl border border-border bg-surface p-3">
                        <p className="text-ink-muted">
                          {vi ? "Lượt tải PDF kỳ này" : "PDF uploads"}
                        </p>
                        <p className="mt-1 font-mono font-semibold text-ink">
                          {quota.upload_usage.upload_limit !== null
                            ? `${quota.upload_usage.used_uploads} / ${quota.upload_usage.upload_limit} PDF`
                            : `${quota.upload_usage.used_uploads} PDF`}
                        </p>
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>

              {/* Service Token Breakdown */}
              <div
                data-testid="quota-vision-breakdown"
                className="overflow-hidden rounded-2xl border border-border bg-surface"
              >
                <div className="border-b border-border px-5 py-3.5">
                  <h3 className="text-sm font-semibold text-ink">
                    {vi ? "Chi tiết theo dịch vụ" : "Usage by service"}
                  </h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-border bg-surface-muted text-[11px] font-semibold text-ink-muted">
                        <th scope="col" className="px-5 py-2.5">
                          {vi ? "Dịch vụ" : "Service"}
                        </th>
                        <th scope="col" className="px-5 py-2.5 text-right">
                          {vi ? "Token đã dùng" : "Tokens used"}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {serviceRows.map((row) => (
                        <tr key={row.service} data-service={row.service}>
                          <td className="px-5 py-2.5 font-medium text-ink">
                            {accountServiceLabel(row.service, locale)}
                          </td>
                          <td className="px-5 py-2.5 text-right font-mono font-semibold text-ink">
                            {row.chargedTokens.toLocaleString(
                              vi ? "vi-VN" : "en-US",
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* 30-day Daily Token Chart & 12-week Activity Heatmap */}
              <DailyTokenUsageSection locale={locale} />

              {quota && (!quota.can_use_ai || !quota.can_upload_new_pdf) ? (
                <div
                  role="status"
                  className="rounded-xl border border-warning/35 bg-warning-bg p-3.5 text-xs text-warning"
                >
                  <p className="font-semibold">
                    {!quota.can_use_ai
                      ? vi
                        ? "Đã hết token khả dụng trong kỳ này."
                        : "Token quota exhausted for this period."
                      : vi
                        ? "Đã dùng đủ lượt tải PDF gói Free trong kỳ này."
                        : "Free PDF upload limit reached for this period."}
                  </p>
                </div>
              ) : null}

              {/* Clean Footer Strip */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs">
                <span className="inline-flex items-center gap-1.5 text-ink-muted">
                  <Info className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {vi
                      ? "Tải PDF lên để đọc không tốn token."
                      : "Uploading PDFs for reading never consumes tokens."}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setTab("history")}
                  className="font-semibold text-primary hover:underline"
                >
                  {vi ? "Xem lịch sử sử dụng →" : "View usage history →"}
                </button>
              </div>
            </div>
          ) : null}

          {/* 2. PROFILE */}
          {tab === "profile" ? (
            <div className="space-y-5">
              <div>
                <h2 className="text-2xl font-bold tracking-tight text-ink">
                  {vi ? "Hồ sơ" : "Profile"}
                </h2>
                <p className="mt-1 text-xs text-ink-muted">
                  {vi
                    ? "Danh tính và phạm vi tài nguyên luôn được xác minh phía máy chủ."
                    : "Identity and scope are strictly verified server-side."}
                </p>
              </div>
              <dl className="grid gap-4 rounded-2xl border border-border bg-canvas/40 p-5 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-ink-muted">{vi ? "Họ tên" : "Display name"}</dt>
                  <dd className="mt-1 font-semibold text-ink">{session.user.display_name}</dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-muted">Email</dt>
                  <dd className="mt-1 font-mono text-ink">{session.user.email}</dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-muted">{vi ? "Mã định danh" : "Account ID"}</dt>
                  <dd className="mt-1 font-mono text-ink">{session.user.id}</dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-muted">{vi ? "Gói hiện tại" : "Current plan"}</dt>
                  <dd className="mt-1">
                    <Badge>{planName}</Badge>
                  </dd>
                </div>
              </dl>
            </div>
          ) : null}

          {/* 3. APPEARANCE */}
          {tab === "appearance" ? (
            <div className="space-y-5">
              <div>
                <h2 className="text-2xl font-bold tracking-tight text-ink">
                  {vi ? "Giao diện" : "Appearance"}
                </h2>
                <p className="mt-1 text-xs text-ink-muted">
                  {vi
                    ? "Chuyển đổi chế độ Sáng/Tối và ngôn ngữ hiển thị."
                    : "Switch between Light/Dark theme and interface language."}
                </p>
              </div>
              <div className="divide-y divide-border rounded-2xl border border-border bg-canvas/40">
                <div className="flex items-center justify-between gap-4 p-5">
                  <div>
                    <p className="text-sm font-semibold text-ink">{vi ? "Chế độ màu" : "Color theme"}</p>
                    <p className="text-xs text-ink-muted">{vi ? "Áp dụng ngay cho toàn bộ không gian đọc." : "Applies immediately across the studio."}</p>
                  </div>
                  <ThemeToggle />
                </div>
                <div className="flex items-center justify-between gap-4 p-5">
                  <div>
                    <p className="text-sm font-semibold text-ink">{vi ? "Ngôn ngữ giao diện" : "Display language"}</p>
                    <p className="text-xs text-ink-muted">{vi ? "Tiếng Việt hoặc Tiếng Anh." : "Vietnamese or English."}</p>
                  </div>
                  <LanguageToggle />
                </div>
              </div>
            </div>
          ) : null}

          {/* 4. READING & AI BEHAVIOUR */}
          {tab === "reading" ? (
            <div className="space-y-5">
              <div>
                <h2 className="text-2xl font-bold tracking-tight text-ink">
                  {vi ? "Đọc và dịch" : "Reading & AI Behaviour"}
                </h2>
                <p className="mt-1 text-xs text-ink-muted">
                  {vi
                    ? "Tùy chỉnh văn phong bản dịch, thuật ngữ và nguyên tắc dẫn chứng."
                    : "Customize translation tone, terminology retention, and citation strictness."}
                </p>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                {(
                  [
                    { id: "academic", title: vi ? "Học thuật chuẩn xác" : "Academic", desc: vi ? "Giữ thuật ngữ chuyên ngành." : "Formal domain terminology." },
                    { id: "natural", title: vi ? "Tự nhiên dễ đọc" : "Natural", desc: vi ? "Mạch lạc khi đọc dài." : "Fluid long-form prose." },
                    { id: "literal", title: vi ? "Sát cấu trúc gốc" : "Close to source", desc: vi ? "Dễ đối chiếu từng câu." : "Easy clause verification." },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPrefs((p) => ({ ...p, tone: opt.id }))}
                    className={cn(
                      "rounded-xl border p-3.5 text-left transition-colors",
                      prefs.tone === opt.id
                        ? "border-primary bg-primary-soft/60 ring-1 ring-primary/30"
                        : "border-border bg-canvas/40 hover:border-primary/40",
                    )}
                  >
                    <p className="text-xs font-semibold text-ink">{opt.title}</p>
                    <p className="mt-1 text-[11px] text-ink-secondary">{opt.desc}</p>
                  </button>
                ))}
              </div>

              <div className="space-y-2.5">
                {(
                  [
                    { key: "keepOriginalTerms", title: vi ? "Giữ thuật ngữ gốc trong ngoặc" : "Keep source terms in parentheses" },
                    { key: "preserveUnits", title: vi ? "Bảo toàn số liệu, công thức & đơn vị đo" : "Preserve numbers, formulas & units" },
                    { key: "strictCitations", title: vi ? "Từ chối suy đoán khi thiếu dẫn chứng" : "Refuse speculation without citations" },
                  ] as const
                ).map((row) => (
                  <label
                    key={row.key}
                    className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-border bg-canvas/40 px-4 py-3 text-xs font-medium text-ink"
                  >
                    <span>{row.title}</span>
                    <input
                      type="checkbox"
                      checked={prefs[row.key]}
                      onChange={(e) =>
                        setPrefs((p) => ({ ...p, [row.key]: e.target.checked }))
                      }
                      className="h-4 w-4 accent-primary"
                    />
                  </label>
                ))}
              </div>

              <textarea
                rows={3}
                value={prefs.customInstruction}
                onChange={(e) =>
                  setPrefs((p) => ({ ...p, customInstruction: e.target.value }))
                }
                placeholder={
                  vi
                    ? "Ghi chú chuyên ngành / từ điển riêng (tùy chọn)..."
                    : "Custom domain notes / glossary (optional)..."
                }
                className="w-full rounded-xl border border-border bg-canvas/40 p-3 text-sm text-ink outline-none focus:border-primary"
              />

              <div className="flex justify-end">
                <Button onClick={savePrefs}>
                  {savedPrefs ? <Check className="h-4 w-4" aria-hidden="true" /> : null}
                  <span>{savedPrefs ? (vi ? "Đã lưu" : "Saved") : vi ? "Lưu cài đặt" : "Save settings"}</span>
                </Button>
              </div>
            </div>
          ) : null}

          {/* 5. AI MODELS */}
          {tab === "models" ? (
            <div className="space-y-5">
              <div>
                <h2 className="text-2xl font-bold tracking-tight text-ink">
                  {vi ? "Mô hình AI" : "AI Models"}
                </h2>
                <p className="mt-1 text-xs text-ink-muted">
                  {vi
                    ? "Chọn mô hình mặc định cho dịch song ngữ và hỏi đáp."
                    : "Choose your default model for translation and Q&A."}
                </p>
              </div>
              <Select
                label={t("Mô hình AI")}
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
              >
                {workspaceData.models.map((m) => (
                  <option key={m.name} value={m.name} disabled={!m.enabled}>
                    {m.name}
                    {!m.enabled ? " — Cần nâng gói" : ""}
                  </option>
                ))}
              </Select>
              <p className="text-xs text-ink-muted">
                {vi
                  ? "Lexora AI Pro dành cho Pro và Ultra; Lexora AI Ultra dành cho Ultra. VinAI chạy offline không qua sổ token online."
                  : "Lexora AI Pro requires Pro/Ultra; Ultra requires Ultra. VinAI runs offline without online tokens."}
              </p>
            </div>
          ) : null}

          {/* 6. SUBSCRIPTION PLANS */}
          {tab === "plan" ? (
            <div className="space-y-5">
              <div className="flex items-center gap-2.5">
                <h2 className="text-2xl font-bold tracking-tight text-ink">
                  {vi ? "Gói dịch vụ" : "Subscription"}
                </h2>
                <Badge>{planName}</Badge>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {[
                  { name: "Free", price: "0 đ / tháng", tokens: "200.000 token", desc: vi ? "Tối đa 3 PDF/tháng khi còn token." : "Up to 3 PDFs/mo while tokens remain." },
                  { name: "Plus", price: "39.000 đ / tháng", tokens: "800.000 token", desc: vi ? "Không giới hạn 3 tệp/tháng." : "No 3-file monthly limit." },
                  { name: "Pro", price: "99.000 đ / tháng", tokens: "2.000.000 token", desc: vi ? "Mở khóa Lexora AI Pro (tối đa 100.000)." : "Includes Lexora AI Pro." },
                  { name: "Ultra", price: "449.000 đ / tháng", tokens: "10.000.000 token", desc: vi ? "Mở khóa Lexora AI Pro + Ultra." : "Full Pro + Ultra access." },
                ].map((p) => {
                  const isCurrent = p.name.toLowerCase() === planName.toLowerCase();
                  return (
                    <div
                      key={p.name}
                      className={cn(
                        "rounded-2xl border p-4",
                        isCurrent
                          ? "border-primary bg-primary-soft/50 ring-1 ring-primary/30"
                          : "border-border bg-canvas/40",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-base font-bold text-ink">{p.name}</span>
                        {isCurrent ? <Badge>{vi ? "Đang dùng" : "Current"}</Badge> : null}
                      </div>
                      <p className="mt-1 font-mono text-sm font-semibold text-primary">{p.price}</p>
                      <p className="mt-0.5 font-mono text-xs text-ink-secondary">{p.tokens}</p>
                      <p className="mt-2 text-xs text-ink-muted">{p.desc}</p>
                    </div>
                  );
                })}
              </div>
              <p className="text-xs text-ink-muted">
                {vi
                  ? "Giai đoạn P0 Demo không thu tiền; các gói hiển thị theo phương án đề xuất."
                  : "P0 Demo does not collect payments; plans reflect the proposed schedule."}
              </p>
            </div>
          ) : null}

          {/* 7. USAGE HISTORY */}
          {tab === "history" ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-2xl font-bold tracking-tight text-ink">
                  {vi ? "Lịch sử sử dụng" : "Usage history"}
                </h2>
                <span className="font-mono text-xs text-ink-muted">
                  {usageHistory.length} {vi ? "thao tác" : "ops"}
                </span>
              </div>
              {usageHistory.length === 0 ? (
                <p className="rounded-2xl border border-border bg-canvas/40 p-5 text-xs text-ink-muted">
                  {vi
                    ? "Chưa có lượt gọi AI nào trong kỳ này. Tải PDF để đọc không trừ token."
                    : "No AI operations recorded yet. Uploading PDFs for reading never deducts tokens."}
                </p>
              ) : (
                <div className="overflow-x-auto rounded-2xl border border-border">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-border bg-surface-muted text-[11px] font-semibold text-ink-muted">
                        <th scope="col" className="px-3 py-2.5">{vi ? t("Thao tác") : "Operation"}</th>
                        <th scope="col" className="px-3 py-2.5">{vi ? "Mô hình" : "Model"}</th>
                        <th scope="col" className="px-3 py-2.5">{vi ? "Trạng thái" : "Status"}</th>
                        <th scope="col" className="px-3 py-2.5">{vi ? "Provider / Trừ gói" : "Provider / Plan"}</th>
                        <th scope="col" className="px-3 py-2.5">{vi ? "Chi tiết" : "Details"}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {usageHistory.map((op) => {
                        const isOpen = expandedUsageOpId === op.id;
                        const provTokens = Number(op.provider_tokens ?? op.actual_tokens ?? 0);
                        return (
                          <tr key={op.id} className="align-top">
                            <td className="px-3 py-2.5">
                              <p className="font-medium text-ink">
                                {visionPurposeLabel(op.operation_type, locale)}
                              </p>
                              <p className="font-mono text-[10px] text-ink-muted">{op.id}</p>
                            </td>
                            <td className="px-3 py-2.5 font-mono text-[11px] text-ink-secondary">
                              {op.model_label || op.model_id}
                            </td>
                            <td className="px-3 py-2.5">
                              <Badge
                                tone={
                                  op.status === "settled"
                                    ? "default"
                                    : op.status === "released"
                                      ? "muted"
                                      : "warning"
                                }
                              >
                                {op.status}
                              </Badge>
                            </td>
                            <td className="px-3 py-2.5 font-mono text-[11px] text-ink">
                              <div>
                                {vi ? "Provider:" : "Provider:"}{" "}
                                {provTokens.toLocaleString("vi-VN")}
                              </div>
                              <div>
                                {vi ? "Gói:" : "Plan:"}{" "}
                                {op.plan_charged_tokens.toLocaleString("vi-VN")}
                                {op.subsidized_tokens > 0
                                  ? ` (+${op.subsidized_tokens.toLocaleString("vi-VN")} ${vi ? "hỗ trợ" : "sub"})`
                                  : ""}
                              </div>
                            </td>
                            <td className="px-3 py-2.5">
                              <button
                                type="button"
                                onClick={() => setExpandedUsageOpId(isOpen ? null : op.id)}
                                className="text-[11px] font-medium text-primary hover:underline"
                              >
                                {isOpen ? "Ẩn" : `${op.attempts.length} attempt`}
                              </button>
                              {isOpen ? (
                                <div className="mt-1 space-y-0.5 font-mono text-[10px] text-ink-muted">
                                  <p>Kỳ: {op.billing_period} · Key: {op.idempotency_key}</p>
                                  {op.attempts.map((a) => (
                                    <p key={a.id}>
                                      #{a.attempt_number} {a.status} · verified{" "}
                                      {a.verified_tokens.toLocaleString("vi-VN")}
                                    </p>
                                  ))}
                                </div>
                              ) : null}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
