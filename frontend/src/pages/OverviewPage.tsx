import { Activity, DollarSign, Hash, Key, RefreshCw } from "lucide-react"
import { useMemo, useState } from "react"
import { Link } from "react-router-dom"
import { EChart } from "@/components/EChart"
import { useOverview, useOverviewModels, useOverviewKeyShare } from "@/hooks/useAnalytics"
import { useRefresh } from "@/hooks/useHealth"
import type { BucketType, KeyShareItem, ModelStackPoint, TrendPoint } from "@/lib/api"

// ---------------------------------------------------------------------------
// Formatters
// ---------------------------------------------------------------------------

function fmtCost(v: number) {
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 4 })}`
}

function fmtTokens(v: number) {
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K`
  return String(Math.round(v))
}

// ---------------------------------------------------------------------------
// Stat card
// ---------------------------------------------------------------------------

function StatCard({
  icon: Icon,
  label,
  value,
  sub,
}: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  value: string
  sub?: string
}) {
  return (
    <div className="rounded-xl border bg-card p-5 flex gap-4 items-start">
      <div className="rounded-lg bg-muted p-2.5 shrink-0">
        <Icon className="size-5 text-muted-foreground" />
      </div>
      <div className="min-w-0">
        <p className="text-sm text-muted-foreground truncate">{label}</p>
        <p className="text-2xl font-semibold tracking-tight mt-0.5 truncate">{value}</p>
        {sub && <p className="text-xs text-muted-foreground mt-0.5 truncate">{sub}</p>}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Range + granularity state with localStorage persistence
// ---------------------------------------------------------------------------

type RangeOption = "7d" | "30d" | "90d" | "180d" | "ytd" | "custom"

const RANGE_LABELS: Record<RangeOption, string> = {
  "7d": "7D",
  "30d": "30D",
  "90d": "90D",
  "180d": "180D",
  ytd: "YTD",
  custom: "Custom",
}

const RANGE_OPTIONS: RangeOption[] = ["7d", "30d", "90d", "180d", "ytd", "custom"]

function defaultBucketForRange(range: RangeOption): BucketType {
  return range === "7d" || range === "30d" ? "1d" : "1w"
}

function toLocalDateStr(d: Date): string {
  // Format as YYYY-MM-DD using local timezone components, avoiding UTC shift
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, "0")
  const day = String(d.getDate()).padStart(2, "0")
  return `${y}-${m}-${day}`
}

function rangeToFrom(range: RangeOption): string {
  const today = new Date()
  if (range === "7d") {
    const d = new Date(today)
    d.setDate(d.getDate() - 7)
    return toLocalDateStr(d)
  }
  if (range === "30d") {
    const d = new Date(today)
    d.setDate(d.getDate() - 30)
    return toLocalDateStr(d)
  }
  if (range === "90d") {
    const d = new Date(today)
    d.setDate(d.getDate() - 90)
    return toLocalDateStr(d)
  }
  if (range === "180d") {
    const d = new Date(today)
    d.setDate(d.getDate() - 180)
    return toLocalDateStr(d)
  }
  if (range === "ytd") {
    return `${today.getFullYear()}-01-01`
  }
  return ""
}

function todayStr() {
  return toLocalDateStr(new Date())
}

// ---------------------------------------------------------------------------
// Chart builders
// ---------------------------------------------------------------------------

const MODEL_COLORS = [
  "#6366f1",
  "#0ea5e9",
  "#10b981",
  "#f59e0b",
  "#ef4444",
  "#8b5cf6",
  "#ec4899",
  "#14b8a6",
  "#f97316",
  "#84cc16",
  "#64748b",
]

function buildTrendOption(trend: TrendPoint[], bucket: BucketType) {
  const label = bucket === "1w" ? "Week of" : ""
  return {
    tooltip: {
      trigger: "axis" as const,
      formatter: (params: { name: string; value: number }[]) => {
        const p = params[0]
        return `${label ? label + " " : ""}${p.name}<br/>${fmtCost(p.value)}`
      },
    },
    grid: { top: 12, right: 8, bottom: 24, left: 64 },
    xAxis: {
      type: "category" as const,
      data: trend.map((t) => t.date),
      axisLabel: { fontSize: 11, showMaxLabel: true },
      axisLine: { show: false },
      axisTick: { show: false },
    },
    yAxis: {
      type: "value" as const,
      axisLabel: {
        fontSize: 11,
        formatter: (v: number) => `$${v.toFixed(2)}`,
      },
      splitLine: { lineStyle: { type: "dashed" as const, opacity: 0.5 } },
    },
    series: [
      {
        type: "line" as const,
        data: trend.map((t) => t.value),
        smooth: true,
        symbol: "none",
        lineStyle: { width: 2 },
        areaStyle: { opacity: 0.12 },
        color: "#6366f1",
      },
    ],
  }
}

function buildStackOption(series: ModelStackPoint[]) {
  if (series.length === 0) return {}

  const modelSet = new Set<string>()
  series.forEach((pt) => pt.models.forEach((m) => modelSet.add(m.model)))
  const models = Array.from(modelSet)
  const dates = series.map((pt) => pt.date)

  const seriesData = models.map((model, i) => ({
    name: model === "__others__" ? "Others" : model,
    type: "line" as const,
    stack: "total",
    areaStyle: {},
    symbol: "none",
    smooth: true,
    lineStyle: { width: 1 },
    color: MODEL_COLORS[i % MODEL_COLORS.length],
    data: dates.map((date) => {
      const pt = series.find((s) => s.date === date)
      if (!pt) return 0
      const m = pt.models.find((mv) => mv.model === model)
      return m ? m.value : 0
    }),
  }))

  return {
    tooltip: {
      trigger: "axis" as const,
      formatter: (params: { seriesName: string; value: number; color: string; axisValueLabel?: string }[]) => {
        const date = params[0] ? series[dates.indexOf(params[0]?.axisValueLabel ?? "")]?.date ?? "" : ""
        let html = `${date}<br/>`
        params.forEach((p) => {
          if (p.value > 0) {
            html += `<span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${p.color};margin-right:4px"></span>${p.seriesName}: ${fmtCost(p.value)}<br/>`
          }
        })
        return html
      },
    },
    legend: {
      type: "scroll" as const,
      bottom: 0,
      itemWidth: 10,
      itemHeight: 10,
      textStyle: { fontSize: 11 },
    },
    grid: { top: 12, right: 8, bottom: 60, left: 64 },
    xAxis: {
      type: "category" as const,
      data: dates,
      axisLabel: { fontSize: 11 },
      axisLine: { show: false },
      axisTick: { show: false },
    },
    yAxis: {
      type: "value" as const,
      axisLabel: {
        fontSize: 11,
        formatter: (v: number) => `$${v.toFixed(2)}`,
      },
      splitLine: { lineStyle: { type: "dashed" as const, opacity: 0.5 } },
    },
    series: seriesData,
  }
}

function buildPieOption(data: KeyShareItem[]) {
  return {
    tooltip: {
      trigger: "item" as const,
      formatter: (p: { name: string; value: number; percent: number }) =>
        `${p.name}<br/>${fmtCost(p.value)} (${p.percent.toFixed(1)}%)`,
    },
    legend: {
      type: "scroll" as const,
      orient: "vertical" as const,
      right: 0,
      top: "center",
      itemWidth: 10,
      itemHeight: 10,
      textStyle: { fontSize: 11 },
    },
    series: [
      {
        type: "pie" as const,
        radius: ["40%", "70%"],
        center: ["38%", "50%"],
        data: data.map((item, i) => ({
          name: item.label,
          value: item.total_cost,
          itemStyle: { color: MODEL_COLORS[i % MODEL_COLORS.length] },
        })),
        label: { show: false },
        emphasis: {
          label: { show: true, fontSize: 12, fontWeight: "bold" as const },
        },
      },
    ],
  }
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export function OverviewPage() {
  // Range state persisted in localStorage
  const [range, setRange] = useState<RangeOption>(() => {
    return (localStorage.getItem("overview_range") as RangeOption) || "30d"
  })
  const [bucket, setBucket] = useState<BucketType>(() => {
    return (localStorage.getItem("overview_bucket") as BucketType) || "1d"
  })
  const [customFrom, setCustomFrom] = useState<string>(() => {
    return localStorage.getItem("overview_custom_from") || ""
  })
  const [customTo, setCustomTo] = useState<string>(() => {
    return localStorage.getItem("overview_custom_to") || todayStr()
  })

  function handleRangeChange(r: RangeOption) {
    setRange(r)
    localStorage.setItem("overview_range", r)
    if (r !== "custom") {
      const newBucket = defaultBucketForRange(r)
      setBucket(newBucket)
      localStorage.setItem("overview_bucket", newBucket)
    }
  }

  function handleBucketChange(b: BucketType) {
    setBucket(b)
    localStorage.setItem("overview_bucket", b)
  }

  function handleCustomFromChange(v: string) {
    setCustomFrom(v)
    localStorage.setItem("overview_custom_from", v)
  }

  function handleCustomToChange(v: string) {
    setCustomTo(v)
    localStorage.setItem("overview_custom_to", v)
  }

  // Compute query params
  const queryParams = useMemo(() => {
    const p: { from?: string; to?: string; bucket_width: BucketType } = {
      bucket_width: bucket,
    }
    if (range === "custom") {
      if (customFrom) p.from = customFrom
      if (customTo) p.to = customTo
    } else {
      p.from = rangeToFrom(range)
    }
    return p
  }, [range, bucket, customFrom, customTo])

  const { data, isLoading, isError } = useOverview(queryParams)
  const { data: modelsData, isLoading: modelsLoading } = useOverviewModels(queryParams)
  const { data: shareData, isLoading: shareLoading } = useOverviewKeyShare(queryParams)

  const refresh = useRefresh()
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null)

  const trendOption = useMemo(
    () => (data?.trend ? buildTrendOption(data.trend, bucket) : null),
    [data?.trend, bucket]
  )

  function handleRefresh() {
    refresh.mutate(
      {},
      {
        onSuccess: () => {
          setToast({ msg: "Refresh queued — collection running in background.", ok: true })
          setTimeout(() => setToast(null), 4000)
        },
        onError: (err) => {
          setToast({ msg: `Refresh failed: ${err.message}`, ok: false })
          setTimeout(() => setToast(null), 5000)
        },
      }
    )
  }

  const stackOption = useMemo(
    () => (modelsData?.series ? buildStackOption(modelsData.series) : null),
    [modelsData?.series]
  )

  const pieOption = useMemo(
    () => (shareData?.data && shareData.data.length > 0 ? buildPieOption(shareData.data) : null),
    [shareData?.data]
  )

  const earliestDate = data?.earliest_date || undefined

  if (isError) {
    return (
      <div className="py-16 text-center text-destructive">
        <p className="text-sm">Failed to load overview data. Check that the backend is running.</p>
      </div>
    )
  }

  const lastFetched = data?.last_fetched_at
    ? new Date(data.last_fetched_at + "Z").toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—"

  const rangeLabel =
    range === "custom"
      ? customFrom && customTo
        ? `${customFrom} → ${customTo}`
        : "Custom range"
      : RANGE_LABELS[range]

  return (
    <div className="space-y-6">
      {toast && (
        <div
          className={`fixed top-4 right-4 z-50 rounded-lg px-4 py-3 text-sm shadow-lg border ${
            toast.ok
              ? "bg-card border-green-300 text-green-800"
              : "bg-card border-destructive text-destructive"
          }`}
        >
          {toast.msg}
        </div>
      )}

      {/* Header */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
          <p className="text-sm text-muted-foreground mt-1">Global usage summary across all keys</p>
        </div>
        <button
          onClick={handleRefresh}
          disabled={refresh.isPending}
          aria-label="Refresh all keys"
          className="inline-flex items-center gap-2 rounded-lg border bg-card px-4 py-2 text-sm font-medium hover:bg-accent transition-colors disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
        >
          <RefreshCw className={`size-4 ${refresh.isPending ? "animate-spin" : ""}`} />
          {refresh.isPending ? "Refreshing…" : "Refresh All"}
        </button>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center gap-3">
        {/* Range buttons */}
        <div className="flex items-center rounded-lg border bg-muted/40 p-0.5 gap-0.5">
          {RANGE_OPTIONS.map((r) => (
            <button
              key={r}
              onClick={() => handleRangeChange(r)}
              className={`px-3 py-1.5 text-sm rounded-md transition-colors ${
                range === r
                  ? "bg-background shadow-sm font-medium"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {RANGE_LABELS[r]}
            </button>
          ))}
        </div>

        {/* Granularity toggle */}
        <div className="flex items-center rounded-lg border bg-muted/40 p-0.5 gap-0.5">
          {(["1d", "1w"] as BucketType[]).map((b) => (
            <button
              key={b}
              onClick={() => handleBucketChange(b)}
              className={`px-3 py-1.5 text-sm rounded-md transition-colors ${
                bucket === b
                  ? "bg-background shadow-sm font-medium"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {b === "1d" ? "Daily" : "Weekly"}
            </button>
          ))}
        </div>

        {/* Custom date pickers */}
        {range === "custom" && (
          <div className="flex items-center gap-2 text-sm">
            <input
              type="date"
              value={customFrom}
              min={earliestDate}
              max={customTo || todayStr()}
              onChange={(e) => handleCustomFromChange(e.target.value)}
              className="rounded-md border bg-background px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              aria-label="Start date"
            />
            <span className="text-muted-foreground">→</span>
            <input
              type="date"
              value={customTo}
              min={customFrom || earliestDate}
              max={todayStr()}
              onChange={(e) => handleCustomToChange(e.target.value)}
              className="rounded-md border bg-background px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              aria-label="End date"
            />
          </div>
        )}

        <span className="text-xs text-muted-foreground ml-auto hidden sm:block">{rangeLabel}</span>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          icon={DollarSign}
          label="Total Cost"
          value={isLoading ? "…" : fmtCost(data!.total_cost)}
        />
        <StatCard
          icon={Hash}
          label="Total Tokens"
          value={isLoading ? "…" : fmtTokens(data!.total_tokens)}
        />
        <StatCard
          icon={Key}
          label="Active Keys"
          value={isLoading ? "…" : String(data!.active_keys)}
        />
        <StatCard
          icon={Activity}
          label="Last Collected"
          value={isLoading ? "…" : lastFetched}
        />
      </div>

      {/* Global trend */}
      <div className="rounded-xl border bg-card p-5">
        <h2 className="text-sm font-medium mb-4">
          Cost Trend — {rangeLabel} ({bucket === "1d" ? "daily" : "weekly"})
        </h2>
        {isLoading ? (
          <div className="h-[220px] flex items-center justify-center text-muted-foreground text-sm">
            Loading…
          </div>
        ) : data!.trend.length === 0 ? (
          <div className="h-[220px] flex items-center justify-center text-muted-foreground text-sm">
            No data for this range. Try a wider range or run a collection first.
          </div>
        ) : (
          <EChart option={trendOption!} height={220} />
        )}
      </div>

      {/* Top Models + Key Share */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        {/* Top Models stacked area */}
        <div className="lg:col-span-3 rounded-xl border bg-card p-5">
          <h2 className="text-sm font-medium mb-4">Top Models by Cost (all keys)</h2>
          {modelsLoading ? (
            <div className="h-[300px] flex items-center justify-center text-muted-foreground text-sm">
              Loading…
            </div>
          ) : !modelsData?.series || modelsData.series.length === 0 ? (
            <div className="h-[300px] flex items-center justify-center text-muted-foreground text-sm">
              No model data for this range.
            </div>
          ) : (
            <EChart option={stackOption!} height={300} />
          )}
        </div>

        {/* Key share pie */}
        <div className="lg:col-span-2 rounded-xl border bg-card p-5">
          <h2 className="text-sm font-medium mb-4">Cost by Key</h2>
          {shareLoading ? (
            <div className="h-[300px] flex items-center justify-center text-muted-foreground text-sm">
              Loading…
            </div>
          ) : !pieOption ? (
            <div className="h-[300px] flex items-center justify-center text-muted-foreground text-sm">
              No usage data for this range.
            </div>
          ) : (
            <EChart option={pieOption} height={300} />
          )}
        </div>
      </div>

      {/* Top 5 keys */}
      <div className="rounded-xl border bg-card p-5">
        <h2 className="text-sm font-medium mb-4">Top Keys by Cost</h2>
        {isLoading ? (
          <div className="py-8 text-center text-muted-foreground text-sm">Loading…</div>
        ) : data!.top_keys.length === 0 ? (
          <div className="py-8 text-center text-muted-foreground text-sm">
            No usage data for this range.
          </div>
        ) : (
          <ol className="space-y-2">
            {data!.top_keys.map((k, i) => (
              <li key={k.id} className="flex items-center gap-3 group">
                <span className="w-5 text-right text-xs text-muted-foreground shrink-0">
                  {i + 1}
                </span>
                <Link
                  to={`/keys/${k.id}`}
                  className="flex-1 min-w-0 flex items-center gap-2 rounded-lg px-3 py-2 hover:bg-accent transition-colors"
                >
                  <span className="font-medium truncate">{k.label}</span>
                  <span className="text-xs text-muted-foreground font-mono shrink-0">
                    ···{k.key_suffix}
                  </span>
                </Link>
                <span className="text-sm font-mono shrink-0 text-right">
                  {fmtCost(k.total_cost)}
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  )
}
