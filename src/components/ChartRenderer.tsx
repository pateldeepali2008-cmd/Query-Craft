import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {
  cleanReportText,
  downloadRowsAsCsv,
  exportAnalysisAsPdf,
} from '@/lib/exportReport'
import type {
  ChartViewTab,
  Language,
  QueryCraftResponse,
  QueryDataRow,
  QuerySource,
} from '@/types/query'

interface ChartRendererProps {
  result: QueryCraftResponse
  language: Language
  source: QuerySource
  isMock?: boolean
  question?: string
  reportPrompt?: string
  reportName?: string
  embedded?: boolean
  onDismiss?: () => void
}

interface ChartPoint {
  label: string
  value: number
}

const CHART_PALETTE = [
  '#4285F4',
  '#2864ce',
  '#34A853',
  '#FBBC05',
  '#EA4335',
  '#0ea5e9',
  '#6366f1',
] as const

const VIEW_TABS: readonly ChartViewTab[] = ['bar', 'line', 'pie', 'table', 'sql']

const chartCopy = {
  hi: {
    recommended: 'सुझाया गया चार्ट',
    liveBadge: 'लाइव बैकएंड',
    mockBadge: 'डेमो डेटा (मॉक)',
    dismiss: 'परिणाम बंद करें',
    tabs: {
      bar: 'बार',
      line: 'लाइन',
      pie: 'पाई',
      table: 'टेबल',
      sql: 'SQL',
    },
    chartTypes: {
      bar: 'बार चार्ट',
      line: 'लाइन चार्ट',
      pie: 'पाई चार्ट',
      none: 'टेबल व्यू',
    },
    metric: 'मीट्रिक',
    rows: 'पंक्तियाँ',
    noData: 'इस प्रश्न के लिए कोई रिकॉर्ड नहीं मिला।',
    notChartable:
      'इस परिणाम में चार्ट के लिए संख्यात्मक कॉलम नहीं मिला — नीचे टेबल और SQL देखें।',
    negativePie:
      'नेगेटिव मानों के कारण पाई चार्ट उपयुक्त नहीं है — बार या टेबल व्यू देखें।',
    readOnlySql: 'रीड-ओनली MySQL SELECT सत्यापित',
    toggleSql: 'जनरेट किया गया SQL देखें',
    copySql: 'SQL कॉपी करें',
    copied: 'कॉपी हो गया!',
    total: 'कुल',
    hoverHint: 'सटीक मान देखने के लिए बिंदु या बार पर होवर/फ़ोकस करें',
    downloadCsv: 'CSV डाउनलोड',
    downloadPdf: 'PDF डाउनलोड',
    includeSqlPdf: 'SQL शामिल',
    csvDone: 'CSV सहेजा गया',
    pdfDone: 'PDF तैयार',
    csvDisabled: 'निर्यात के लिए कोई डेटा पंक्ति नहीं है',
  },
  en: {
    recommended: 'Recommended',
    liveBadge: 'Live QURA AI',
    mockBadge: 'Demo Mock Response',
    dismiss: 'Dismiss result',
    tabs: {
      bar: 'Bar',
      line: 'Line',
      pie: 'Pie',
      table: 'Table',
      sql: 'SQL',
    },
    chartTypes: {
      bar: 'Bar',
      line: 'Line',
      pie: 'Pie',
      none: 'Table Only',
    },
    metric: 'Metric',
    rows: 'rows',
    noData: 'No matching records were returned from the showroom database.',
    notChartable:
      'This result does not contain a numeric metric suitable for plotting. Inspect Table or SQL view.',
    negativePie:
      'Pie shares require non-negative values. Switch to Bar or Table view.',
    readOnlySql: 'Read-Only SELECT Verified',
    toggleSql: 'View generated SQL',
    copySql: 'Copy SQL',
    copied: 'Copied!',
    total: 'Total',
    hoverHint: 'Hover or focus any bar, point, or slice to inspect exact values',
    downloadCsv: 'Download CSV',
    downloadPdf: 'Download PDF',
    includeSqlPdf: 'Include SQL',
    csvDone: 'CSV saved',
    pdfDone: 'PDF ready',
    csvDisabled: 'No rows available to export',
  },
} as const

function parseNumeric(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return null
    const n = Number(trimmed)
    if (Number.isFinite(n)) return n
  }
  return null
}

function isIdLikeColumn(name: string): boolean {
  return /(?:^id$|_id$)/i.test(name.trim())
}

function isTemporalColumnName(name: string): boolean {
  return /(date|month|year|quarter|week|day|period|time)/i.test(name)
}

function inferChartColumns(rows: QueryDataRow[]): {
  columns: string[]
  labelCol: string | null
  metricCols: string[]
} {
  if (rows.length === 0) {
    return { columns: [], labelCol: null, metricCols: [] }
  }

  const columns = Object.keys(rows[0])
  const allNumericCols: string[] = []
  const nonIdNumericCols: string[] = []

  for (const col of columns) {
    if (isTemporalColumnName(col)) continue
    const nonNull = rows.map((row) => row[col]).filter((val) => val !== null && val !== undefined)
    if (nonNull.length === 0) continue
    if (nonNull.every((val) => parseNumeric(val) !== null)) {
      allNumericCols.push(col)
      if (!isIdLikeColumn(col)) {
        nonIdNumericCols.push(col)
      }
    }
  }

  const metricCols =
    nonIdNumericCols.length > 0 ? nonIdNumericCols : allNumericCols

  const nonMetricCols = columns.filter((col) => !metricCols.includes(col))
  const labelCol =
    nonMetricCols.find((col) => isTemporalColumnName(col)) ??
    nonMetricCols.find((col) => !isIdLikeColumn(col)) ??
    nonMetricCols[0] ??
    null

  return { columns, labelCol, metricCols }
}

function formatMetricValue(value: number, metricKey = ''): string {
  const isCurrency = /price|\$|amount|revenue|salary/i.test(metricKey)
  const formatted = new Intl.NumberFormat('en-US', {
    maximumFractionDigits: Number.isInteger(value) ? 0 : 2,
  }).format(value)
  return isCurrency ? `$${formatted}` : formatted
}

function formatCompactTick(value: number, metricKey = ''): string {
  const isCurrency = /price|\$|amount|revenue|salary/i.test(metricKey)
  const abs = Math.abs(value)
  let compact: string
  if (abs >= 1_000_000) {
    compact = `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  } else if (abs >= 1_000) {
    compact = `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}K`
  } else {
    compact = Number.isInteger(value) ? String(value) : value.toFixed(1)
  }
  return isCurrency ? `$${compact}` : compact
}

function formatCellValue(value: unknown, colName: string): string {
  if (value === null || value === undefined || value === '') return '—'
  const num = parseNumeric(value)
  if (num !== null && typeof value !== 'boolean') {
    if (isIdLikeColumn(colName)) return String(num)
    return formatMetricValue(num, colName)
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function truncateLabel(label: string, maxLen = 14): string {
  return label.length > maxLen ? `${label.slice(0, maxLen - 1)}…` : label
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  }
}

function describeDonutSector(
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  startAngle: number,
  endAngle: number,
): string {
  const outerStart = polarToCartesian(cx, cy, outerR, endAngle)
  const outerEnd = polarToCartesian(cx, cy, outerR, startAngle)
  const innerStart = polarToCartesian(cx, cy, innerR, endAngle)
  const innerEnd = polarToCartesian(cx, cy, innerR, startAngle)
  const largeArc = endAngle - startAngle <= 180 ? '0' : '1'

  return [
    `M ${outerStart.x.toFixed(2)} ${outerStart.y.toFixed(2)}`,
    `A ${outerR} ${outerR} 0 ${largeArc} 0 ${outerEnd.x.toFixed(2)} ${outerEnd.y.toFixed(2)}`,
    `L ${innerEnd.x.toFixed(2)} ${innerEnd.y.toFixed(2)}`,
    `A ${innerR} ${innerR} 0 ${largeArc} 1 ${innerStart.x.toFixed(2)} ${innerStart.y.toFixed(2)}`,
    'Z',
  ].join(' ')
}

function BarSvg({
  points,
  metricKey,
  activeIndex,
  onSelectIndex,
}: {
  points: ChartPoint[]
  metricKey: string
  activeIndex: number | null
  onSelectIndex: (idx: number | null) => void
}) {
  const width = 680
  const height = 290
  const pad = { top: 24, right: 20, bottom: 54, left: 68 }
  const plotW = width - pad.left - pad.right
  const plotH = height - pad.top - pad.bottom

  const rawMax = Math.max(...points.map((p) => p.value), 0)
  const maxVal = rawMax > 0 ? rawMax * 1.1 : 1
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => maxVal * ratio)
  const step = plotW / Math.max(points.length, 1)
  const barW = Math.min(54, Math.max(18, step * 0.58))

  return (
    <svg
      role="img"
      aria-label={`Bar chart for ${metricKey}`}
      viewBox={`0 0 ${width} ${height}`}
      className="h-auto w-full select-none"
    >
      {ticks.map((tickVal, idx) => {
        const y = pad.top + plotH - (tickVal / maxVal) * plotH
        return (
          <g key={idx}>
            <line
              x1={pad.left}
              x2={width - pad.right}
              y1={y}
              y2={y}
              stroke="currentColor"
              strokeOpacity="0.14"
              strokeDasharray="3 4"
            />
            <text
              x={pad.left - 10}
              y={y + 4}
              textAnchor="end"
              fill="currentColor"
              fillOpacity="0.7"
              fontSize="11"
            >
              {formatCompactTick(tickVal, metricKey)}
            </text>
          </g>
        )
      })}

      {points.map((point, idx) => {
        const clamped = Math.max(point.value, 0)
        const barH = (clamped / maxVal) * plotH
        const x = pad.left + idx * step + (step - barW) / 2
        const y = pad.top + plotH - barH
        const color = CHART_PALETTE[idx % CHART_PALETTE.length]
        const isActive = activeIndex === idx

        return (
          <g
            key={`${point.label}-${idx}`}
            tabIndex={0}
            role="button"
            aria-label={`${point.label}: ${formatMetricValue(point.value, metricKey)}`}
            onMouseEnter={() => onSelectIndex(idx)}
            onMouseLeave={() => onSelectIndex(null)}
            onFocus={() => onSelectIndex(idx)}
            onBlur={() => onSelectIndex(null)}
            className="cursor-pointer outline-hidden"
          >
            <rect
              x={x}
              y={y}
              width={barW}
              height={Math.max(barH, 2)}
              rx={6}
              fill={color}
              fillOpacity={activeIndex === null || isActive ? 0.92 : 0.45}
            />
            <text
              x={x + barW / 2}
              y={pad.top + plotH + 22}
              textAnchor="middle"
              fill="currentColor"
              fillOpacity={isActive ? 1 : 0.78}
              fontSize="11"
              fontWeight={isActive ? '700' : '500'}
            >
              {truncateLabel(point.label, points.length > 6 ? 10 : 14)}
            </text>
            <title>{`${point.label}: ${formatMetricValue(point.value, metricKey)}`}</title>
          </g>
        )
      })}
    </svg>
  )
}

function LineSvg({
  points,
  metricKey,
  activeIndex,
  onSelectIndex,
}: {
  points: ChartPoint[]
  metricKey: string
  activeIndex: number | null
  onSelectIndex: (idx: number | null) => void
}) {
  const gradId = useId()
  const width = 680
  const height = 290
  const pad = { top: 24, right: 26, bottom: 54, left: 68 }
  const plotW = width - pad.left - pad.right
  const plotH = height - pad.top - pad.bottom

  const values = points.map((p) => p.value)
  const rawMin = Math.min(...values, 0)
  const rawMax = Math.max(...values, 1)
  const span = rawMax - rawMin > 0 ? rawMax - rawMin : Math.max(Math.abs(rawMax), 1)
  const yMin = rawMin < 0 ? rawMin : 0
  const yMax = rawMax + span * 0.1
  const ySpan = yMax - yMin || 1

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((r) => yMin + ySpan * r)
  const coords = points.map((point, idx) => {
    const x =
      points.length === 1
        ? pad.left + plotW / 2
        : pad.left + (idx / (points.length - 1)) * plotW
    const y = pad.top + plotH - ((point.value - yMin) / ySpan) * plotH
    return { ...point, x, y }
  })

  const polylinePts = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ')
  const areaPath =
    coords.length > 1
      ? `M ${coords[0].x.toFixed(1)} ${(pad.top + plotH).toFixed(1)} ` +
        coords.map((c) => `L ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ') +
        ` L ${coords[coords.length - 1].x.toFixed(1)} ${(pad.top + plotH).toFixed(1)} Z`
      : ''

  return (
    <svg
      role="img"
      aria-label={`Line chart for ${metricKey}`}
      viewBox={`0 0 ${width} ${height}`}
      className="h-auto w-full select-none"
    >
      <defs>
        <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="#4285F4" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#4285F4" stopOpacity="0.01" />
        </linearGradient>
      </defs>

      {ticks.map((tickVal, idx) => {
        const y = pad.top + plotH - ((tickVal - yMin) / ySpan) * plotH
        return (
          <g key={idx}>
            <line
              x1={pad.left}
              x2={width - pad.right}
              y1={y}
              y2={y}
              stroke="currentColor"
              strokeOpacity="0.14"
              strokeDasharray="3 4"
            />
            <text
              x={pad.left - 10}
              y={y + 4}
              textAnchor="end"
              fill="currentColor"
              fillOpacity="0.7"
              fontSize="11"
            >
              {formatCompactTick(tickVal, metricKey)}
            </text>
          </g>
        )
      })}

      {areaPath && <path d={areaPath} fill={`url(#${gradId})`} />}
      {coords.length > 1 && (
        <polyline
          fill="none"
          stroke="#2864ce"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={polylinePts}
        />
      )}

      {coords.map((pt, idx) => {
        const isActive = activeIndex === idx
        const showLabel =
          coords.length <= 8 || idx === 0 || idx === coords.length - 1 || idx % 2 === 0
        return (
          <g
            key={`${pt.label}-${idx}`}
            tabIndex={0}
            role="button"
            aria-label={`${pt.label}: ${formatMetricValue(pt.value, metricKey)}`}
            onMouseEnter={() => onSelectIndex(idx)}
            onMouseLeave={() => onSelectIndex(null)}
            onFocus={() => onSelectIndex(idx)}
            onBlur={() => onSelectIndex(null)}
            className="cursor-pointer outline-hidden"
          >
            <circle cx={pt.x} cy={pt.y} r={16} fill="transparent" />
            <circle
              cx={pt.x}
              cy={pt.y}
              r={isActive ? 6.5 : 4.5}
              fill={isActive ? '#2864ce' : '#4285F4'}
              stroke="white"
              strokeWidth="2"
            />
            {showLabel && (
              <text
                x={pt.x}
                y={pad.top + plotH + 22}
                textAnchor="middle"
                fill="currentColor"
                fillOpacity={isActive ? 1 : 0.78}
                fontSize="11"
                fontWeight={isActive ? '700' : '500'}
              >
                {truncateLabel(pt.label, 12)}
              </text>
            )}
            <title>{`${pt.label}: ${formatMetricValue(pt.value, metricKey)}`}</title>
          </g>
        )
      })}
    </svg>
  )
}

function PieSvg({
  points,
  metricKey,
  totalLabel,
  activeIndex,
  onSelectIndex,
}: {
  points: ChartPoint[]
  metricKey: string
  totalLabel: string
  activeIndex: number | null
  onSelectIndex: (idx: number | null) => void
}) {
  const total = points.reduce((sum, item) => sum + item.value, 0)
  const safeTotal = total > 0 ? total : 1

  let runningAngle = 0
  const slices = points.map((point, idx) => {
    const share = point.value / safeTotal
    const sweep = share * 360
    const startAngle = runningAngle
    const endAngle = runningAngle + sweep
    runningAngle = endAngle
    return {
      ...point,
      idx,
      share,
      startAngle,
      endAngle,
      color: CHART_PALETTE[idx % CHART_PALETTE.length],
    }
  })

  const nonZeroSlices = slices.filter((s) => s.value > 0)
  const highlighted = activeIndex !== null ? slices[activeIndex] : null

  return (
    <div className="grid items-center gap-6 sm:grid-cols-[220px_1fr]">
      <svg
        role="img"
        aria-label={`Pie share chart for ${metricKey}`}
        viewBox="0 0 240 240"
        className="mx-auto size-[210px] select-none"
      >
        {nonZeroSlices.length === 1 ? (
          <circle
            cx={120}
            cy={120}
            r={75}
            fill="none"
            stroke={nonZeroSlices[0].color}
            strokeWidth={42}
            tabIndex={0}
            role="button"
            aria-label={`${nonZeroSlices[0].label}: ${formatMetricValue(nonZeroSlices[0].value, metricKey)} (100.0%)`}
            onMouseEnter={() => onSelectIndex(nonZeroSlices[0].idx)}
            onMouseLeave={() => onSelectIndex(null)}
            onFocus={() => onSelectIndex(nonZeroSlices[0].idx)}
            onBlur={() => onSelectIndex(null)}
            className="cursor-pointer outline-hidden"
          >
            <title>
              {`${nonZeroSlices[0].label}: ${formatMetricValue(nonZeroSlices[0].value, metricKey)} (100.0%)`}
            </title>
          </circle>
        ) : (
          slices.map((slice) => {
            if (slice.value <= 0) return null
            const isActive = activeIndex === slice.idx
            return (
              <path
                key={`${slice.label}-${slice.idx}`}
                d={describeDonutSector(
                  120,
                  120,
                  isActive ? 102 : 96,
                  54,
                  slice.startAngle,
                  slice.endAngle,
                )}
                fill={slice.color}
                fillOpacity={activeIndex === null || isActive ? 0.94 : 0.45}
                tabIndex={0}
                role="button"
                aria-label={`${slice.label}: ${formatMetricValue(slice.value, metricKey)} (${(slice.share * 100).toFixed(1)}%)`}
                onMouseEnter={() => onSelectIndex(slice.idx)}
                onMouseLeave={() => onSelectIndex(null)}
                onFocus={() => onSelectIndex(slice.idx)}
                onBlur={() => onSelectIndex(null)}
                className="cursor-pointer outline-hidden transition-opacity"
              >
                <title>
                  {`${slice.label}: ${formatMetricValue(slice.value, metricKey)} (${(slice.share * 100).toFixed(1)}%)`}
                </title>
              </path>
            )
          })
        )}

        <text
          x={120}
          y={114}
          textAnchor="middle"
          fill="currentColor"
          fillOpacity="0.65"
          fontSize="11"
          fontWeight="600"
        >
          {highlighted ? truncateLabel(highlighted.label, 12) : totalLabel}
        </text>
        <text
          x={120}
          y={134}
          textAnchor="middle"
          fill="currentColor"
          fontSize="15"
          fontWeight="700"
        >
          {highlighted
            ? `${(highlighted.share * 100).toFixed(1)}%`
            : formatCompactTick(total, metricKey)}
        </text>
      </svg>

      <ul className="grid gap-2">
        {slices.map((slice) => {
          const isActive = activeIndex === slice.idx
          return (
            <li key={`${slice.label}-${slice.idx}`}>
              <button
                type="button"
                onMouseEnter={() => onSelectIndex(slice.idx)}
                onMouseLeave={() => onSelectIndex(null)}
                onFocus={() => onSelectIndex(slice.idx)}
                onBlur={() => onSelectIndex(null)}
                className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left text-sm transition-colors ${
                  isActive
                    ? 'border-[#4285F4] bg-[#edf4ff] dark:border-blue-400/60 dark:bg-blue-950/60'
                    : 'border-[#e9edf4] bg-[#f8fbff] hover:bg-[#edf4ff] dark:border-slate-700 dark:bg-[#101827] dark:hover:bg-slate-800'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span
                    className="size-3 shrink-0 rounded-full"
                    style={{ backgroundColor: slice.color }}
                  />
                  <span className="truncate font-semibold">{slice.label}</span>
                </span>
                <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-[#536178] dark:text-slate-300">
                  {formatMetricValue(slice.value, metricKey)} ({(slice.share * 100).toFixed(1)}%)
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function SqlPreviewBlock({
  sql,
  badgeLabel,
  copyLabel,
  copiedLabel,
}: {
  sql: string
  badgeLabel: string
  copyLabel: string
  copiedLabel: string
}) {
  const [copied, setCopied] = useState(false)

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(sql)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="rounded-2xl border border-slate-200/80 bg-slate-50/80 p-3.5 transition-colors duration-200 dark:border-white/[0.07] dark:bg-[#0b0f17]/90">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#e7f5ec] px-2.5 py-0.5 text-xs font-semibold text-[#20723d] dark:bg-emerald-950/70 dark:text-emerald-200">
          <span className="size-1.5 rounded-full bg-[#34A853]" />
          {badgeLabel}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          aria-label={copied ? copiedLabel : copyLabel}
          title={copied ? copiedLabel : copyLabel}
          className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200/80 bg-white px-2.5 text-xs font-semibold text-[#285cb5] transition-[transform,color,background-color,border-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-slate-100 active:scale-95 dark:border-white/[0.08] dark:bg-[#131822] dark:text-cyan-200 dark:hover:bg-white/[0.08]"
        >
          {copied ? (
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="size-3.5 text-emerald-500 dark:text-emerald-400"
            >
              <path d="M20 6 9 17l-5-5" />
            </svg>
          ) : (
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="size-3.5"
            >
              <rect x="9" y="9" width="13" height="13" rx="2" />
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
            </svg>
          )}
          <span>{copied ? copiedLabel : copyLabel}</span>
        </button>
      </div>
      <pre className="select-text overflow-x-auto font-mono text-xs leading-6 text-[#182236] dark:text-slate-200">
        <code>{sql || '-- No SQL query generated --'}</code>
      </pre>
    </div>
  )
}

export default function ChartRenderer({
  result,
  language,
  source,
  isMock,
  question,
  reportPrompt,
  reportName,
  embedded = false,
  onDismiss,
}: ChartRendererProps) {
  const t = chartCopy[language]
  const tabPrefix = useId()
  const panelId = useId()
  const includeSqlId = useId()

  const defaultTab: ChartViewTab =
    result.recommended_chart === 'none' ? 'table' : result.recommended_chart

  const [activeTab, setActiveTab] = useState<ChartViewTab>(defaultTab)
  const [selectedMetric, setSelectedMetric] = useState<string>('')
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null)
  const [includeSqlInPdf, setIncludeSqlInPdf] = useState(true)
  const [exportState, setExportState] = useState<'csv' | 'pdf' | null>(null)
  const exportTimerRef = useRef<number | null>(null)

  useEffect(() => {
    setActiveTab(result.recommended_chart === 'none' ? 'table' : result.recommended_chart)
    setSelectedMetric('')
    setHoveredIdx(null)
    setExportState(null)
  }, [result])

  useEffect(() => {
    return () => {
      if (exportTimerRef.current !== null) {
        window.clearTimeout(exportTimerRef.current)
      }
    }
  }, [])

  function markExported(kind: 'csv' | 'pdf') {
    setExportState(kind)
    if (exportTimerRef.current !== null) {
      window.clearTimeout(exportTimerRef.current)
    }
    exportTimerRef.current = window.setTimeout(() => {
      setExportState((current) => (current === kind ? null : current))
    }, 2000)
  }

  const effectiveIsMock = typeof isMock === 'boolean' ? isMock : source !== 'live'
  const effectivePrompt = (reportPrompt ?? question ?? '').trim()
  const effectiveFilenameBase =
    (reportName ?? effectivePrompt) || result.summary.slice(0, 48)

  function handleCsvDownload() {
    if (result.data.length === 0) return
    const ok = downloadRowsAsCsv(result.data, effectiveFilenameBase, effectiveIsMock)
    if (ok) markExported('csv')
  }

  function handlePdfDownload() {
    const ok = exportAnalysisAsPdf({
      prompt: effectivePrompt || undefined,
      summary: result.summary,
      sql: result.sql,
      data: result.data,
      source: effectiveIsMock ? 'mock' : 'live',
      isMock: effectiveIsMock,
      language,
      filenameBase: effectiveFilenameBase,
      includeSql: includeSqlInPdf,
    })
    if (ok) markExported('pdf')
  }

  const { columns, labelCol, metricCols } = useMemo(
    () => inferChartColumns(result.data),
    [result.data],
  )

  const activeMetric =
    selectedMetric && metricCols.includes(selectedMetric)
      ? selectedMetric
      : metricCols[0] ?? ''

  const chartPoints = useMemo<ChartPoint[]>(() => {
    if (!activeMetric || result.data.length === 0) return []
    return result.data
      .map((row, idx) => {
        const val = parseNumeric(row[activeMetric])
        if (val === null) return null
        const rawLabel = labelCol ? row[labelCol] : `#${idx + 1}`
        const label =
          rawLabel === null || rawLabel === undefined || rawLabel === ''
            ? `#${idx + 1}`
            : String(rawLabel)
        return { label, value: val }
      })
      .filter((item): item is ChartPoint => item !== null)
  }, [activeMetric, labelCol, result.data])

  const canPlot = chartPoints.length > 0
  const hasNegative = chartPoints.some((p) => p.value < 0)

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, currentIdx: number) {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
    event.preventDefault()
    const offset = event.key === 'ArrowRight' ? 1 : -1
    const nextIdx = (currentIdx + offset + VIEW_TABS.length) % VIEW_TABS.length
    const nextTab = VIEW_TABS[nextIdx]
    setActiveTab(nextTab)
    setHoveredIdx(null)
    document.getElementById(`${tabPrefix}-${nextTab}`)?.focus()
  }

  const activeHoverPoint =
    hoveredIdx !== null && hoveredIdx >= 0 && hoveredIdx < chartPoints.length
      ? chartPoints[hoveredIdx]
      : null

  return (
    <section
      aria-label={`${result.engine} results`}
      aria-live="polite"
      className={`relative w-full rounded-3xl border border-slate-200/80 bg-white/95 transition-[border-color,background-color,box-shadow] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:border-slate-300/90 dark:border-white/[0.08] dark:bg-[#131822] dark:hover:border-white/[0.14] ${
        embedded ? 'p-4 sm:p-5' : 'mt-6 max-w-[788px] p-5 shadow-sm sm:p-6'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 pr-10">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 bg-slate-100/80 px-3 py-1 text-xs font-bold text-[#285cb5] dark:border-white/[0.08] dark:bg-[#0b0f17] dark:text-cyan-300">
            <span className="size-1.5 rounded-full bg-cyan-400" />
            {result.engine}
          </span>
          <span className="rounded-full bg-slate-100/80 px-2.5 py-1 text-xs font-semibold text-[#536178] dark:bg-[#0b0f17] dark:text-slate-300">
            {t.recommended}: {t.chartTypes[result.recommended_chart]}
          </span>
          <span
            className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
              !effectiveIsMock
                ? 'bg-[#e7f5ec] text-[#20723d] dark:bg-emerald-950/70 dark:text-emerald-200'
                : 'bg-[#fff5db] text-[#855602] dark:bg-amber-950/70 dark:text-amber-200'
            }`}
          >
            {!effectiveIsMock ? t.liveBadge : t.mockBadge}
          </span>
        </div>

        {onDismiss && (
          <button
            type="button"
            aria-label={t.dismiss}
            onClick={onDismiss}
            className="absolute top-3 right-3 grid size-10 cursor-pointer place-items-center rounded-full text-slate-500 transition-colors duration-150 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/[0.08]"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="size-5"
            >
              <path d="m6 6 12 12M18 6 6 18" />
            </svg>
          </button>
        )}
      </div>

      {question && (
        <h2 className="mt-3 text-lg font-bold wrap-anywhere">{question}</h2>
      )}

      <p className="select-text mt-2.5 rounded-2xl border border-slate-200/75 bg-slate-50/70 px-4 py-3 text-[15px] leading-7 text-[#182236] dark:border-white/[0.06] dark:bg-[#0b0f17]/75 dark:text-slate-200">
        {result.summary ? cleanReportText(result.summary) : t.noData}
      </p>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Visualization switcher"
          className="inline-flex flex-wrap gap-1 rounded-2xl border border-slate-200/80 bg-slate-100/80 p-1 dark:border-white/[0.07] dark:bg-[#0b0f17]"
        >
          {VIEW_TABS.map((tab, idx) => {
            const active = activeTab === tab
            return (
              <button
                key={tab}
                id={`${tabPrefix}-${tab}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={panelId}
                tabIndex={active ? 0 : -1}
                onClick={() => {
                  setActiveTab(tab)
                  setHoveredIdx(null)
                }}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                className={`min-h-9 cursor-pointer rounded-xl px-3.5 text-sm font-semibold transition-[transform,color,background-color,border-color,box-shadow] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.97] ${
                  active
                    ? 'bg-white text-[#245bb7] shadow-xs ring-1 ring-inset ring-blue-200 dark:bg-[#1e2636] dark:text-cyan-200 dark:ring-cyan-400/30'
                    : 'text-[#536178] hover:bg-white/70 dark:text-slate-300 dark:hover:bg-white/[0.06]'
                }`}
              >
                {t.tabs[tab]}
              </button>
            )
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-[#536178] dark:text-slate-300">
          {(activeTab === 'bar' || activeTab === 'line' || activeTab === 'pie') &&
            metricCols.length > 1 && (
              <label className="flex items-center gap-1.5 font-semibold">
                <span>{t.metric}:</span>
                <select
                  value={activeMetric}
                  onChange={(e) => {
                    setSelectedMetric(e.target.value)
                    setHoveredIdx(null)
                  }}
                  className="min-h-9 cursor-pointer rounded-xl border border-slate-200/80 bg-white px-2.5 text-xs font-semibold text-[#182236] dark:border-white/[0.08] dark:bg-[#0b0f17] dark:text-slate-100"
                >
                  {metricCols.map((col) => (
                    <option key={col} value={col}>
                      {col}
                    </option>
                  ))}
                </select>
              </label>
            )}
          <span className="rounded-full bg-slate-100/80 px-2.5 py-1 font-semibold tabular-nums dark:bg-[#0b0f17]">
            {result.data.length} {t.rows}
          </span>

          <button
            type="button"
            disabled={result.data.length === 0}
            onClick={handleCsvDownload}
            title={result.data.length === 0 ? t.csvDisabled : t.downloadCsv}
            className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200/85 bg-white px-2.5 py-1 text-xs font-semibold text-[#182236] transition-[transform,color,background-color,border-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:border-blue-400/60 hover:bg-slate-50 hover:text-[#245bb7] active:scale-95 disabled:cursor-not-allowed disabled:opacity-45 dark:border-white/[0.08] dark:bg-[#0b0f17] dark:text-slate-200 dark:hover:border-cyan-400/45 dark:hover:bg-white/[0.06] dark:hover:text-cyan-200"
          >
            {exportState === 'csv' ? (
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="size-3.5 text-emerald-500 dark:text-emerald-400"
              >
                <path d="M20 6 9 17l-5-5" />
              </svg>
            ) : (
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="size-3.5"
              >
                <path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
              </svg>
            )}
            <span>{exportState === 'csv' ? t.csvDone : t.downloadCsv}</span>
          </button>

          <div className="inline-flex min-h-8 items-center gap-1.5 rounded-xl border border-slate-200/80 bg-slate-50/90 px-2.5 py-1 text-xs font-medium text-[#536178] transition-colors duration-150 hover:border-slate-300 hover:text-[#182236] dark:border-white/[0.08] dark:bg-[#0b0f17] dark:text-slate-300 dark:hover:border-white/20 dark:hover:text-slate-100">
            <input
              id={includeSqlId}
              type="checkbox"
              checked={includeSqlInPdf}
              onChange={(e) => setIncludeSqlInPdf(e.target.checked)}
              className="size-3.5 cursor-pointer accent-[#2864ce] dark:accent-cyan-400"
            />
            <label htmlFor={includeSqlId} className="cursor-pointer select-none">
              {t.includeSqlPdf}
            </label>
          </div>

          <button
            type="button"
            onClick={handlePdfDownload}
            title={t.downloadPdf}
            className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200/85 bg-white px-2.5 py-1 text-xs font-semibold text-[#182236] transition-[transform,color,background-color,border-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:border-blue-400/60 hover:bg-slate-50 hover:text-[#245bb7] active:scale-95 dark:border-white/[0.08] dark:bg-[#0b0f17] dark:text-slate-200 dark:hover:border-cyan-400/45 dark:hover:bg-white/[0.06] dark:hover:text-cyan-200"
          >
            {exportState === 'pdf' ? (
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="size-3.5 text-emerald-500 dark:text-emerald-400"
              >
                <path d="M20 6 9 17l-5-5" />
              </svg>
            ) : (
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="size-3.5"
              >
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
                <path d="M14 2v6h6M8 13h8M8 17h5" />
              </svg>
            )}
            <span>{exportState === 'pdf' ? t.pdfDone : t.downloadPdf}</span>
          </button>
        </div>
      </div>

      <div
        id={panelId}
        role="tabpanel"
        aria-labelledby={`${tabPrefix}-${activeTab}`}
        className="mt-4"
      >
        {(activeTab === 'bar' || activeTab === 'line' || activeTab === 'pie') && (
          <>
            {!canPlot ? (
              <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-6 text-center text-sm text-[#536178] dark:border-white/[0.08] dark:bg-[#0b0f17]/70 dark:text-slate-300">
                {result.data.length === 0 ? t.noData : t.notChartable}
              </div>
            ) : activeTab === 'pie' && hasNegative ? (
              <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-6 text-center text-sm text-[#536178] dark:border-white/[0.08] dark:bg-[#0b0f17]/70 dark:text-slate-300">
                {t.negativePie}
              </div>
            ) : (
              <div className="rounded-2xl border border-slate-200/75 bg-slate-50/60 p-4 transition-colors duration-200 dark:border-white/[0.06] dark:bg-[#0b0f17]/70">
                <div className="mb-3 flex min-h-7 flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[#536178] dark:text-slate-300">
                    {activeMetric}
                    {labelCol ? ` · ${labelCol}` : ''}
                  </span>
                  <span className="font-semibold text-[#245bb7] tabular-nums dark:text-cyan-300">
                    {activeHoverPoint
                      ? `${activeHoverPoint.label}: ${formatMetricValue(activeHoverPoint.value, activeMetric)}`
                      : t.hoverHint}
                  </span>
                </div>

                {activeTab === 'bar' && (
                  <BarSvg
                    points={chartPoints}
                    metricKey={activeMetric}
                    activeIndex={hoveredIdx}
                    onSelectIndex={setHoveredIdx}
                  />
                )}
                {activeTab === 'line' && (
                  <LineSvg
                    points={chartPoints}
                    metricKey={activeMetric}
                    activeIndex={hoveredIdx}
                    onSelectIndex={setHoveredIdx}
                  />
                )}
                {activeTab === 'pie' && (
                  <PieSvg
                    points={chartPoints}
                    metricKey={activeMetric}
                    totalLabel={t.total}
                    activeIndex={hoveredIdx}
                    onSelectIndex={setHoveredIdx}
                  />
                )}
              </div>
            )}
          </>
        )}

        {activeTab === 'table' && (
          <div>
            {result.data.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-6 text-center text-sm text-[#536178] dark:border-white/[0.08] dark:bg-[#0b0f17]/70 dark:text-slate-300">
                {t.noData}
              </p>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-slate-200/80 dark:border-white/[0.07]">
                <table className="w-full border-collapse text-left text-sm">
                  <thead className="bg-slate-100/80 text-xs font-semibold text-[#285cb5] uppercase dark:bg-[#0b0f17] dark:text-cyan-300">
                    <tr>
                      {columns.map((col) => (
                        <th
                          key={col}
                          scope="col"
                          className="border-b border-slate-200/80 px-3.5 py-2.5 whitespace-nowrap dark:border-white/[0.07]"
                        >
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.data.map((row, rowIdx) => (
                      <tr
                        key={rowIdx}
                        className="border-b border-slate-200/70 last:border-b-0 transition-colors duration-150 hover:bg-slate-50 dark:border-white/[0.05] dark:hover:bg-white/[0.03]"
                      >
                        {columns.map((col) => (
                          <td
                            key={col}
                            className="px-3.5 py-2.5 whitespace-nowrap tabular-nums"
                          >
                            {formatCellValue(row[col], col)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {activeTab === 'sql' && (
          <SqlPreviewBlock
            sql={result.sql}
            badgeLabel={t.readOnlySql}
            copyLabel={t.copySql}
            copiedLabel={t.copied}
          />
        )}

        {activeTab !== 'sql' && result.sql && (
          <details className="group mt-3">
            <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-xl px-2 py-1.5 text-xs font-semibold text-slate-500 transition-colors duration-150 hover:text-slate-800 dark:text-slate-400 dark:hover:text-cyan-300">
              <svg
                aria-hidden="true"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="size-3.5 transition-transform duration-200 group-open:rotate-90"
              >
                <path d="m7.5 5 5 5-5 5" />
              </svg>
              <span>{t.toggleSql}</span>
            </summary>
            <div className="mt-2">
              <SqlPreviewBlock
                sql={result.sql}
                badgeLabel={t.readOnlySql}
                copyLabel={t.copySql}
                copiedLabel={t.copied}
              />
            </div>
          </details>
        )}
      </div>
    </section>
  )
}
