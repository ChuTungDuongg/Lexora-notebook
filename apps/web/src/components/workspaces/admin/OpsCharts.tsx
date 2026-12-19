"use client";

import { useState } from "react";

export interface ChartSegment {
  label: string;
  value: number;
  color: string;
  unit?: string;
}

export interface TrendSeries {
  id: string;
  label: string;
  color: string;
  values: number[];
}

export function DonutQuotaCard({
  title,
  centerValue,
  centerLabel,
  segments,
  footerNote,
}: {
  title: string;
  centerValue: string;
  centerLabel: string;
  segments: ChartSegment[];
  footerNote?: string;
}) {
  const total = Math.max(
    1,
    segments.reduce((sum, s) => sum + Math.max(0, s.value), 0),
  );
  const r = 34;
  const circ = 2 * Math.PI * r;
  const rings = segments.reduce<Array<{ label: string; color: string; dash: number; offset: number }>>(
    (list, seg) => {
      const frac = Math.max(0, seg.value) / total;
      const dash = frac * circ;
      const prevEnd = list.length > 0 ? list[list.length - 1].offset - list[list.length - 1].dash : 0;
      return [...list, { label: seg.label, color: seg.color, dash, offset: prevEnd }];
    },
    [],
  );

  return (
    <div className="flex h-full flex-col justify-between rounded-2xl border border-border bg-surface p-5 shadow-xs">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold tracking-wide text-ink-muted uppercase">
          {title}
        </h3>
        {footerNote ? (
          <span className="text-xs font-medium text-primary">{footerNote}</span>
        ) : null}
      </div>

      <div className="mt-3 flex items-center gap-5">
        <div className="relative h-24 w-24 shrink-0">
          <svg
            viewBox="0 0 88 88"
            className="h-full w-full -rotate-90"
            role="img"
            aria-label={`${title}: ${centerValue}`}
          >
            <circle
              cx="44"
              cy="44"
              r={r}
              fill="none"
              stroke="var(--color-border)"
              strokeWidth="10"
              opacity="0.45"
            />
            {rings.map((ring) => {
              if (ring.dash <= 0) return null;
              return (
                <circle
                  key={ring.label}
                  cx="44"
                  cy="44"
                  r={r}
                  fill="none"
                  stroke={ring.color}
                  strokeWidth="10"
                  strokeDasharray={`${ring.dash} ${circ}`}
                  strokeDashoffset={ring.offset}
                  strokeLinecap="round"
                />
              );
            })}
          </svg>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
            <span className="font-mono text-sm font-bold text-ink">
              {centerValue}
            </span>
            <span className="text-[10px] text-ink-muted">{centerLabel}</span>
          </div>
        </div>

        <ul className="min-w-0 flex-1 space-y-2 text-xs">
          {segments.map((seg) => (
            <li key={seg.label} className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5 text-ink-secondary">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: seg.color }}
                />
                <span className="truncate">{seg.label}</span>
              </span>
              <span className="font-mono font-semibold text-ink">
                {seg.value.toLocaleString("vi-VN")}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function TickBarMetric({
  title,
  valueLabel,
  sublabel,
  ratio,
  accentColor = "#22C55E",
  warnColor = "#EAB308",
  ticks = 24,
}: {
  title: string;
  valueLabel: string;
  sublabel?: string;
  ratio: number;
  accentColor?: string;
  warnColor?: string;
  ticks?: number;
}) {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
  const activeCount = Math.round(clamped * ticks);
  return (
    <div className="rounded-xl border border-border bg-surface p-4">
      <p className="text-[11px] font-medium tracking-wide text-ink-muted uppercase">
        {title}
      </p>
      <div className="mt-1.5 flex items-baseline gap-2">
        <span className="font-mono text-2xl font-semibold text-ink">
          {valueLabel}
        </span>
        {sublabel ? (
          <span className="text-xs font-medium text-ink-secondary">
            {sublabel}
          </span>
        ) : null}
      </div>
      <div
        className="mt-3 flex h-7 items-end gap-[3px]"
        role="img"
        aria-label={`${title}: ${valueLabel}`}
      >
        {Array.from({ length: ticks }).map((_, idx) => {
          const filled = idx < activeCount;
          const heightPct = 52 + ((idx * 17) % 48);
          const color = !filled
            ? "var(--color-border)"
            : idx > ticks * 0.25 && idx < ticks * 0.42
              ? warnColor
              : accentColor;
          return (
            <span
              key={idx}
              className="flex-1 rounded-full transition-opacity"
              style={{
                height: `${heightPct}%`,
                backgroundColor: color,
                opacity: filled ? 0.92 : 0.45,
              }}
            />
          );
        })}
      </div>
    </div>
  );
}

export function SegmentedBarCard({
  title,
  segments,
  unit = "",
  emptyText = "Chưa có dữ liệu",
}: {
  title: string;
  segments: ChartSegment[];
  unit?: string;
  emptyText?: string;
}) {
  const total = segments.reduce((sum, s) => sum + Math.max(0, s.value), 0);
  return (
    <div className="rounded-xl border border-border bg-surface p-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink">{title}</h3>
        <span className="font-mono text-xs text-ink-muted">
          {total.toLocaleString("vi-VN")}
          {unit ? ` ${unit}` : ""}
        </span>
      </div>
      {total === 0 ? (
        <p className="mt-4 text-xs text-ink-muted">{emptyText}</p>
      ) : (
        <>
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            {segments.slice(0, 3).map((seg) => {
              const pct = total > 0 ? (Math.max(0, seg.value) / total) * 100 : 0;
              return (
                <div key={seg.label} className="border-l border-border pl-3 first:border-l-0 first:pl-0">
                  <p className="text-[10px] font-semibold tracking-wider text-ink-muted uppercase">
                    {seg.label}
                  </p>
                  <p className="mt-1 font-mono text-xl font-semibold text-ink">
                    {seg.value.toLocaleString("vi-VN")}
                  </p>
                  <p className="mt-1 font-mono text-[11px] text-ink-muted">
                    {pct.toFixed(1)}%
                  </p>
                </div>
              );
            })}
          </div>
          <div className="mt-4 flex h-2 w-full gap-1 overflow-hidden rounded-full bg-surface-muted">
            {segments.map((seg) => {
              const pct = total > 0 ? (Math.max(0, seg.value) / total) * 100 : 0;
              if (pct <= 0) return null;
              return (
                <div
                  key={seg.label}
                  className="h-full rounded-full"
                  style={{ width: `${pct}%`, backgroundColor: seg.color }}
                  title={`${seg.label}: ${seg.value.toLocaleString("vi-VN")} (${pct.toFixed(1)}%)`}
                />
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

export function CategoryBreakdownCard({
  title,
  items,
  unit = "",
  emptyText = "Chưa có dữ liệu",
}: {
  title: string;
  items: ChartSegment[];
  unit?: string;
  emptyText?: string;
}) {
  const positive = items.filter((item) => item.value > 0);
  const total = positive.reduce((sum, i) => sum + i.value, 0);
  return (
    <div className="rounded-xl border border-border bg-surface p-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink">{title}</h3>
        {unit ? <span className="text-xs text-ink-muted">{unit}</span> : null}
      </div>
      {positive.length === 0 ? (
        <p className="mt-4 text-xs text-ink-muted">{emptyText}</p>
      ) : (
        <>
          <div className="mt-4 flex h-2.5 w-full gap-1 overflow-hidden rounded-full bg-surface-muted">
            {positive.map((item) => (
              <div
                key={item.label}
                className="h-full rounded-full"
                style={{
                  width: `${(item.value / total) * 100}%`,
                  backgroundColor: item.color,
                }}
              />
            ))}
          </div>
          <ul className="mt-4 space-y-2.5 text-xs">
            {positive.slice(0, 6).map((item) => {
              const pct = Math.round((item.value / total) * 100);
              return (
                <li key={item.label} className="flex items-center gap-2">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: item.color }}
                  />
                  <span className="truncate text-ink-secondary">{item.label}</span>
                  <span className="flex-1 border-b border-dotted border-border" />
                  <span className="font-mono font-semibold text-ink">
                    {item.value.toLocaleString("vi-VN")}
                  </span>
                  <span className="w-9 text-right font-mono text-ink-muted">
                    {pct}%
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

export function VerticalPillBarCard({
  title,
  subtitle,
  items,
  unit = "",
  emptyText = "Chưa có dữ liệu",
}: {
  title: string;
  subtitle?: string;
  items: ChartSegment[];
  unit?: string;
  emptyText?: string;
}) {
  const maxVal = Math.max(1, ...items.map((i) => Math.max(0, i.value)));
  const total = items.reduce((s, i) => s + Math.max(0, i.value), 0);
  return (
    <div className="rounded-xl border border-border bg-surface p-5">
      <div className="flex items-baseline justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-ink">{title}</h3>
          {subtitle ? (
            <p className="mt-0.5 text-xs text-ink-muted">{subtitle}</p>
          ) : null}
        </div>
        <span className="font-mono text-sm font-semibold text-ink">
          {total.toLocaleString("vi-VN")}
          {unit ? ` ${unit}` : ""}
        </span>
      </div>
      {items.length === 0 || total === 0 ? (
        <p className="mt-6 text-xs text-ink-muted">{emptyText}</p>
      ) : (
        <div className="mt-5 flex h-36 items-end gap-3 pt-4">
          {items.slice(0, 10).map((item) => {
            const pct = Math.max(8, Math.round((Math.max(0, item.value) / maxVal) * 100));
            return (
              <div
                key={item.label}
                className="flex min-w-0 flex-1 flex-col items-center gap-1.5"
              >
                <span className="font-mono text-[10px] text-ink-muted">
                  {item.value.toLocaleString("vi-VN")}
                </span>
                <div className="flex h-24 w-full items-end justify-center">
                  <div
                    className="w-3 rounded-full transition-all sm:w-4"
                    style={{
                      height: `${pct}%`,
                      backgroundColor: item.color,
                    }}
                    title={`${item.label}: ${item.value.toLocaleString("vi-VN")}`}
                  />
                </div>
                <span className="w-full truncate text-center text-[10px] text-ink-secondary">
                  {item.label}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function TrendLineChartCard({
  title,
  subtitle,
  labels,
  series,
  unit = "",
  emptyText = "Chưa có đủ điểm dữ liệu trong khoảng đo này.",
}: {
  title: string;
  subtitle?: string;
  labels: string[];
  series: TrendSeries[];
  unit?: string;
  emptyText?: string;
}) {
  const [hidden, setHidden] = useState<Record<string, boolean>>({});
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const visibleSeries = series.filter((s) => !hidden[s.id]);
  const allValues = visibleSeries.flatMap((s) => s.values);
  const maxVal = Math.max(1, ...allValues);
  const count = labels.length;

  const w = 560;
  const h = 180;
  const padX = 24;
  const padY = 18;
  const plotW = w - padX * 2;
  const plotH = h - padY * 2;

  const xFor = (idx: number) =>
    count <= 1 ? padX + plotW / 2 : padX + (idx / (count - 1)) * plotW;
  const yFor = (val: number) =>
    padY + plotH - (Math.max(0, val) / maxVal) * plotH;

  return (
    <div className="rounded-xl border border-border bg-surface p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-ink">{title}</h3>
          {subtitle ? (
            <p className="mt-0.5 text-xs text-ink-muted">{subtitle}</p>
          ) : null}
        </div>
        {unit ? <span className="font-mono text-[11px] text-ink-muted">{unit}</span> : null}
      </div>

      {count === 0 ? (
        <p className="mt-6 text-xs text-ink-muted">{emptyText}</p>
      ) : (
        <>
          <div className="relative mt-4">
            <svg
              viewBox={`0 0 ${w} ${h}`}
              className="h-48 w-full overflow-visible"
              role="img"
              aria-label={title}
              onMouseLeave={() => setHoverIdx(null)}
            >
              {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                const y = padY + plotH * t;
                const tickVal = Math.round(maxVal * (1 - t));
                return (
                  <g key={t}>
                    <line
                      x1={padX}
                      x2={w - padX}
                      y1={y}
                      y2={y}
                      stroke="var(--color-border)"
                      strokeDasharray="3 4"
                      strokeWidth="1"
                    />
                    <text
                      x={padX - 6}
                      y={y + 3}
                      textAnchor="end"
                      className="fill-ink-muted font-mono text-[9px]"
                    >
                      {tickVal}
                    </text>
                  </g>
                );
              })}

              {visibleSeries.map((s) => {
                const pts = s.values
                  .map((v, i) => `${xFor(i).toFixed(1)},${yFor(v).toFixed(1)}`)
                  .join(" ");
                const areaPts = `${xFor(0).toFixed(1)},${(padY + plotH).toFixed(1)} ${pts} ${xFor(count - 1).toFixed(1)},${(padY + plotH).toFixed(1)}`;
                return (
                  <g key={s.id}>
                    {count > 1 ? (
                      <polygon
                        points={areaPts}
                        fill={s.color}
                        fillOpacity="0.08"
                      />
                    ) : null}
                    {count > 1 ? (
                      <polyline
                        fill="none"
                        stroke={s.color}
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={pts}
                      />
                    ) : null}
                    {s.values.map((v, i) => (
                      <circle
                        key={i}
                        cx={xFor(i)}
                        cy={yFor(v)}
                        r={hoverIdx === i ? 4.5 : 3}
                        fill={s.color}
                        stroke="var(--color-surface)"
                        strokeWidth="1.5"
                      />
                    ))}
                  </g>
                );
              })}

              {labels.map((lbl, i) => (
                <g key={`${lbl}-${i}`}>
                  <rect
                    x={xFor(i) - plotW / Math.max(count * 2, 4)}
                    y={padY}
                    width={plotW / Math.max(count, 2)}
                    height={plotH}
                    fill="transparent"
                    onMouseEnter={() => setHoverIdx(i)}
                  />
                  {i === 0 || i === count - 1 || i === Math.floor(count / 2) ? (
                    <text
                      x={xFor(i)}
                      y={h - 2}
                      textAnchor="middle"
                      className="fill-ink-muted font-mono text-[9px]"
                    >
                      {lbl}
                    </text>
                  ) : null}
                </g>
              ))}

              {hoverIdx !== null ? (
                <line
                  x1={xFor(hoverIdx)}
                  x2={xFor(hoverIdx)}
                  y1={padY}
                  y2={padY + plotH}
                  stroke="var(--color-primary)"
                  strokeDasharray="2 3"
                  strokeWidth="1"
                />
              ) : null}
            </svg>

            {hoverIdx !== null ? (
              <div className="pointer-events-none absolute top-2 right-2 rounded-xl border border-border bg-surface/95 px-3 py-2 text-xs shadow-md backdrop-blur-sm">
                <p className="font-mono text-[10px] font-semibold text-ink-muted uppercase">
                  {labels[hoverIdx]}
                </p>
                <div className="mt-1 space-y-1">
                  {visibleSeries.map((s) => (
                    <div key={s.id} className="flex items-center justify-between gap-4">
                      <span className="flex items-center gap-1.5 text-ink-secondary">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: s.color }}
                        />
                        {s.label}
                      </span>
                      <span className="font-mono font-semibold text-ink">
                        {(s.values[hoverIdx] ?? 0).toLocaleString("vi-VN")}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>

          <div className="mt-3 flex flex-wrap gap-3 text-xs">
            {series.map((s) => {
              const isHidden = !!hidden[s.id];
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() =>
                    setHidden((prev) => ({ ...prev, [s.id]: !prev[s.id] }))
                  }
                  className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 transition-opacity ${
                    isHidden ? "opacity-40" : "opacity-100"
                  }`}
                >
                  <span
                    className="h-2.5 w-2.5 rounded-xs"
                    style={{ backgroundColor: s.color }}
                  />
                  <span className="text-ink-secondary">{s.label}</span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
