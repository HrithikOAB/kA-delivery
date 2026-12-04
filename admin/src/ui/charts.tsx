/**
 * Lightweight, dependency-free SVG charts for the admin dashboard.
 * All charts size themselves to their container (ResizeObserver) and show a
 * tooltip on hover / touch, so they stay crisp on desktop and phones.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

export const CHART_COLORS = ['#5B3DF5', '#19C6A5', '#F59E0B', '#EF4444', '#3B82F6', '#EC4899', '#8B5CF6', '#10B981'];

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    ro.observe(el);
    setWidth(Math.floor(el.getBoundingClientRect().width));
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** "Nice" axis maximum and ticks. */
function niceScale(max: number, ticks = 4) {
  if (max <= 0) return { max: ticks, step: 1 };
  const raw = max / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  return { max: step * ticks, step };
}

const compact = (n: number) =>
  n >= 1e7 ? `${(n / 1e7).toFixed(1)}Cr` : n >= 1e5 ? `${(n / 1e5).toFixed(1)}L` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : `${Math.round(n * 10) / 10}`;

export interface Series {
  key: string;
  label: string;
  color?: string;
  values: (number | null)[];
  /** Draw as filled area (default) or plain line. */
  area?: boolean;
  dashed?: boolean;
}

/** Multi-series line/area chart with a hover crosshair and tooltip. */
export function LineChart({
  labels,
  series,
  height = 260,
  format = (v: number) => compact(v),
  emptyText = 'No data for this period',
}: {
  labels: string[];
  series: Series[];
  height?: number;
  format?: (v: number) => string;
  emptyText?: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { top: 16, right: 12, bottom: 28, left: 44 };
  const w = Math.max(0, width - pad.left - pad.right);
  const h = height - pad.top - pad.bottom;
  const all = series.flatMap((s) => s.values.filter((v): v is number => v != null));
  const { max, step } = niceScale(Math.max(0, ...all));
  const n = labels.length;
  const x = (i: number) => (n <= 1 ? w / 2 : (i / (n - 1)) * w);
  const y = (v: number) => h - (v / max) * h;
  const empty = all.every((v) => v === 0);
  const labelEvery = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(w / 64))));

  const paths = useMemo(() => series.map((s) => {
    let d = '';
    let started = false;
    s.values.forEach((v, i) => {
      if (v == null) { started = false; return; }
      d += `${started ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      started = true;
    });
    const first = s.values.findIndex((v) => v != null);
    let last = -1;
    s.values.forEach((v, i) => { if (v != null) last = i; });
    const area = first >= 0 ? `${d}L${x(last).toFixed(1)},${h}L${x(first).toFixed(1)},${h}Z` : '';
    return { d, area };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [series, w, h, max]);

  const onMove = (clientX: number, rect: DOMRect) => {
    const px = clientX - rect.left - pad.left;
    const i = n <= 1 ? 0 : Math.round((px / w) * (n - 1));
    setHover(Math.max(0, Math.min(n - 1, i)));
  };

  return (
    <div ref={ref} className="chart" style={{ height }}>
      {width > 0 && (
        <svg
          width={width}
          height={height}
          onMouseMove={(e) => onMove(e.clientX, e.currentTarget.getBoundingClientRect())}
          onMouseLeave={() => setHover(null)}
          onTouchStart={(e) => onMove(e.touches[0].clientX, e.currentTarget.getBoundingClientRect())}
          onTouchMove={(e) => onMove(e.touches[0].clientX, e.currentTarget.getBoundingClientRect())}
          onTouchEnd={() => setHover(null)}
          role="img"
        >
          <defs>
            {series.map((s, si) => (
              <linearGradient key={s.key} id={`grad-${s.key}`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor={s.color ?? CHART_COLORS[si]} stopOpacity={0.28} />
                <stop offset="100%" stopColor={s.color ?? CHART_COLORS[si]} stopOpacity={0} />
              </linearGradient>
            ))}
          </defs>
          <g transform={`translate(${pad.left},${pad.top})`}>
            {Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step).map((t) => (
              <g key={t}>
                <line x1={0} x2={w} y1={y(t)} y2={y(t)} className="chart-grid" />
                <text x={-8} y={y(t)} dy="0.32em" textAnchor="end" className="chart-axis">{format(t)}</text>
              </g>
            ))}
            {labels.map((l, i) => (i % labelEvery === 0 || (i === n - 1 && (n - 1) % labelEvery >= labelEvery / 2)) && (
              <text key={i} x={x(i)} y={h + 18} textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'} className="chart-axis">{l}</text>
            ))}
            {!empty && series.map((s, si) => (
              <g key={s.key}>
                {s.area !== false && <path d={paths[si].area} fill={`url(#grad-${s.key})`} />}
                <path d={paths[si].d} fill="none" stroke={s.color ?? CHART_COLORS[si]} strokeWidth={2.4} strokeLinejoin="round" strokeLinecap="round" strokeDasharray={s.dashed ? '5 5' : undefined} />
              </g>
            ))}
            {hover != null && !empty && (
              <g>
                <line x1={x(hover)} x2={x(hover)} y1={0} y2={h} className="chart-cross" />
                {series.map((s, si) => s.values[hover] != null && (
                  <circle key={s.key} cx={x(hover)} cy={y(s.values[hover] as number)} r={4.5} fill="#fff" stroke={s.color ?? CHART_COLORS[si]} strokeWidth={2.5} />
                ))}
              </g>
            )}
          </g>
        </svg>
      )}
      {empty && <div className="chart-empty">{emptyText}</div>}
      {hover != null && !empty && (
        <ChartTooltip x={pad.left + x(hover)} width={width} title={labels[hover]}>
          {series.map((s, si) => (
            <div key={s.key} className="chart-tip-row">
              <i style={{ background: s.color ?? CHART_COLORS[si] }} />
              <span>{s.label}</span>
              <b>{s.values[hover] == null ? '—' : format(s.values[hover] as number)}</b>
            </div>
          ))}
        </ChartTooltip>
      )}
    </div>
  );
}

function ChartTooltip({ x, width, title, children }: { x: number; width: number; title: string; children: ReactNode }) {
  const left = x > width * 0.6 ? undefined : x + 12;
  const right = x > width * 0.6 ? width - x + 12 : undefined;
  return (
    <div className="chart-tip" style={{ left, right }}>
      <div className="chart-tip-title">{title}</div>
      {children}
    </div>
  );
}

/** Vertical bar chart (one series) with hover highlight. */
export function BarChart({
  labels,
  values,
  height = 220,
  color = CHART_COLORS[0],
  format = (v: number) => compact(v),
  highlight,
  tooltipTitle = (l: string) => l,
  valueLabel = 'Value',
}: {
  labels: string[];
  values: number[];
  height?: number;
  color?: string;
  format?: (v: number) => string;
  /** Index to emphasise (e.g. the current hour). */
  highlight?: number;
  tooltipTitle?: (label: string) => string;
  valueLabel?: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { top: 12, right: 8, bottom: 26, left: 36 };
  const w = Math.max(0, width - pad.left - pad.right);
  const h = height - pad.top - pad.bottom;
  const { max, step } = niceScale(Math.max(0, ...values));
  const n = values.length;
  const band = n ? w / n : 0;
  const bw = Math.max(2, band * 0.62);
  const labelEvery = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(w / 36))));
  const empty = values.every((v) => v === 0);

  return (
    <div ref={ref} className="chart" style={{ height }}>
      {width > 0 && (
        <svg width={width} height={height} onMouseLeave={() => setHover(null)} role="img">
          <g transform={`translate(${pad.left},${pad.top})`}>
            {Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step).map((t) => (
              <g key={t}>
                <line x1={0} x2={w} y1={h - (t / max) * h} y2={h - (t / max) * h} className="chart-grid" />
                <text x={-6} y={h - (t / max) * h} dy="0.32em" textAnchor="end" className="chart-axis">{format(t)}</text>
              </g>
            ))}
            {values.map((v, i) => {
              const bh = (v / max) * h;
              const active = hover === i || (hover == null && highlight === i);
              return (
                <g key={i} onMouseEnter={() => setHover(i)} onTouchStart={() => setHover(i)}>
                  <rect x={i * band} y={0} width={band} height={h} fill="transparent" />
                  <rect
                    x={i * band + (band - bw) / 2}
                    y={h - bh}
                    width={bw}
                    height={Math.max(0, bh)}
                    rx={Math.min(4, bw / 2)}
                    fill={color}
                    opacity={hover == null ? (highlight == null || highlight === i ? 0.9 : 0.55) : active ? 1 : 0.35}
                  />
                  {(i % labelEvery === 0) && (
                    <text x={i * band + band / 2} y={h + 17} textAnchor="middle" className="chart-axis">{labels[i]}</text>
                  )}
                </g>
              );
            })}
          </g>
        </svg>
      )}
      {empty && <div className="chart-empty">No data for this period</div>}
      {hover != null && !empty && (
        <ChartTooltip x={pad.left + hover * band + band / 2} width={width} title={tooltipTitle(labels[hover])}>
          <div className="chart-tip-row"><i style={{ background: color }} /><span>{valueLabel}</span><b>{format(values[hover])}</b></div>
        </ChartTooltip>
      )}
    </div>
  );
}

export interface DonutSlice { label: string; value: number; color?: string }

/** Donut with centre total and an interactive legend. */
export function DonutChart({ slices, size = 168, centerLabel = 'Total', format = (v: number) => String(v) }: {
  slices: DonutSlice[];
  size?: number;
  centerLabel?: string;
  format?: (v: number) => string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const total = slices.reduce((s, x) => s + x.value, 0);
  const r = size / 2 - 10;
  const c = 2 * Math.PI * r;
  let offset = 0;
  const active = hover != null ? slices[hover] : null;
  return (
    <div className="donut">
      <div className="donut-svg" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img">
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--border-light)" strokeWidth={18} />
          {total > 0 && slices.map((s, i) => {
            const len = (s.value / total) * c;
            const el = (
              <circle
                key={s.label}
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                stroke={s.color ?? CHART_COLORS[i % CHART_COLORS.length]}
                strokeWidth={hover === i ? 22 : 18}
                strokeDasharray={`${Math.max(0, len - 2)} ${c}`}
                strokeDashoffset={-offset}
                transform={`rotate(-90 ${size / 2} ${size / 2})`}
                style={{ transition: 'stroke-width .15s', cursor: 'pointer' }}
                opacity={hover == null || hover === i ? 1 : 0.4}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
              />
            );
            offset += len;
            return el;
          })}
        </svg>
        <div className="donut-center">
          <b>{format(active ? active.value : total)}</b>
          <span>{active ? active.label : centerLabel}</span>
        </div>
      </div>
      <ul className="donut-legend">
        {slices.map((s, i) => (
          <li key={s.label} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} className={hover === i ? 'on' : ''}>
            <i style={{ background: s.color ?? CHART_COLORS[i % CHART_COLORS.length] }} />
            <span>{s.label}</span>
            <b>{format(s.value)}</b>
            <em>{total ? Math.round((s.value / total) * 100) : 0}%</em>
          </li>
        ))}
        {slices.length === 0 && <li className="muted">No data</li>}
      </ul>
    </div>
  );
}

/** Tiny inline trend line for KPI cards. */
export function Sparkline({ values, color = CHART_COLORS[0], height = 36 }: { values: number[]; color?: string; height?: number }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const max = Math.max(1, ...values);
  const n = values.length;
  const pts = values.map((v, i) => `${n <= 1 ? width / 2 : (i / (n - 1)) * width},${height - 3 - (v / max) * (height - 6)}`);
  return (
    <div ref={ref} style={{ height }} className="sparkline">
      {width > 0 && n > 1 && (
        <svg width={width} height={height}>
          <polyline points={`0,${height} ${pts.join(' ')} ${width},${height}`} fill={color} opacity={0.12} stroke="none" />
          <polyline points={pts.join(' ')} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        </svg>
      )}
    </div>
  );
}

/** Ranked horizontal bars (top partners, top kitchens…). */
export function RankBars({ items, color = CHART_COLORS[0], unit = '' }: { items: { label: string; value: number; sub?: string; to?: string }[]; color?: string; unit?: string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  if (!items.length) return <p className="muted empty-copy">No data for this period.</p>;
  return (
    <ol className="rank-bars">
      {items.map((it, i) => (
        <li key={`${it.label}-${i}`}>
          <span className="rank-bars-n">{i + 1}</span>
          <div className="rank-bars-body">
            <div className="rank-bars-top">
              {it.to ? <Link to={it.to}>{it.label}</Link> : <span>{it.label}</span>}
              <b>{it.value}{unit}</b>
            </div>
            <div className="rank-bars-track"><div style={{ width: `${(it.value / max) * 100}%`, background: color }} /></div>
          </div>
        </li>
      ))}
    </ol>
  );
}
