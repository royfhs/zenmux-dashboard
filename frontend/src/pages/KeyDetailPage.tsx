import { useMemo, useState } from "react"
import { useParams } from "react-router-dom"
import { RefreshCw } from "lucide-react"
import { EChart } from "@/components/EChart"
import { useKeyModels, useKeyTrend } from "@/hooks/useAnalytics"
import { useKeys } from "@/hooks/useKeys"
import { useRefresh } from "@/hooks/useHealth"
import type { BucketType, MetricType, ModelStackPoint, TrendPoint } from "@/lib/api"

function fmtCost(v: number) {
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 4 })}`
}

function fmtTokens(v: number) {
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K`
  return String(Math.round(v))
}

type RangeOption = "7d" | "30d" | "90d" | "all"

function rangeToFrom(range: RangeOption): string | undefined {
  if (range === "all") return undefined
  const days = range === "7d" ? 7 : range === "30d" ? 30 : 90
  const d = new Date()
  d.setDate(d.getDate() - days)
  return d.toISOString().slice(0, 10)
}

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

function buildTrendOption(series: TrendPoint[], metric: MetricType) {
  const isCost = metric === "cost"
  return {
    tooltip: {
      trigger: "axis" as const,
      formatter: (params: { name: string; value: number }[]) => {
        const p = params[0]
        return `${p.name}<br/>${isCost ? fmtCost(p.value) : fmtTokens(p.value)}`
      },
    },
    grid: { top: 12, right: 8, bottom: 24, left: isCost ? 72 : 60 },
    xAxis: {
      type: "category" as const,
      data: series.map((t) => t.date),
      axisLabel: { fontSize: 11 },
      axisLine: { show: false },
      axisTick: { show: false },
    },
    yAxis: {
      type: "value" as const,
      axisLabel: {
        fontSize: 11,
        formatter: (v: number) => (isCost ? `$${v.toFixed(2)}` : fmtTokens(v)),
      },
      splitLine: { lineStyle: { type: "dashed" as const, opacity: 0.5 } },
    },
    series: [
      {
        type: "line" as const,
        data: series.map((t) => t.value),
        smooth: true,
        symbol: "none",
        lineStyle: { width: 2 },
        areaStyle: { opacity: 0.12 },
        color: "#6366f1",
      },
    ],
  }
}

function buildStackOption(series: ModelStackPoint[], metric: MetricType) {
  if (series.length === 0) return {}
  const isCost = metric === "cost"

  // Collect all model names in order (preserving first-seen order)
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
    data: series.map((pt) => {
      const mv = pt.models.find((m) => m.model === model)
      return mv ? mv.value : 0
    }),
  }))

  return {
    tooltip: {
      trigger: "axis" as const,
      formatter: (params: { seriesName: string; value: number; name: string }[]) => {
        const date = params[0]?.name ?? ""
        const lines = params
          .filter((p) => p.value > 0)
          .sort((a, b) => b.value - a.value)
          .map((p) => `${p.seriesName}: ${isCost ? fmtCost(p.value) : fmtTokens(p.value)}`)
          .join("<br/>")
        return `${date}<br/>${lines}`
      },
    },
    legend: {
      type: "scroll" as const,
      bottom: 0,
      textStyle: { fontSize: 11 },
    },
    grid: { top: 12, right: 8, bottom: 60, left: isCost ? 72 : 60 },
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
        formatter: (v: number) => (isCost ? `$${v.toFixed(2)}` : fmtTokens(v)),
      },
      splitLine: { lineStyle: { type: "dashed" as const, opacity: 0.5 } },
    },
    series: seriesData,
  }
}

function ToggleGroup<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { label: string; value: T }[]
  value: T
  onChange: (v: T) => void
}) {
  return (
    <div className="flex rounded-md border overflow-hidden">
      {options.map((opt) => (
        <button
          key={opt.value}
          onClick={() => onChange(opt.value)}
          className={`px-3 py-1.5 text-xs font-medium transition-colors ${
            value === opt.value
              ? "bg-primary text-primary-foreground"
              : "bg-card text-muted-foreground hover:bg-accent hover:text-accent-foreground"
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  )
}

const METRIC_OPTIONS: { label: string; value: MetricType }[] = [
  { label: "Cost", value: "cost" },
  { label: "Tokens", value: "tokens" },
]

const BUCKET_OPTIONS: { label: string; value: BucketType }[] = [
  { label: "1 Day", value: "1d" },
  { label: "1 Week", value: "1w" },
]

const RANGE_OPTIONS: { label: string; value: RangeOption }[] = [
  { label: "7d", value: "7d" },
  { label: "30d", value: "30d" },
  { label: "90d", value: "90d" },
  { label: "All", value: "all" },
]

export function KeyDetailPage() {
  const { id } = useParams<{ id: string }>()
  const keyId = Number(id ?? 0)

  const [metric, setMetric] = useState<MetricType>("cost")
  const [bucket, setBucket] = useState<BucketType>("1d")
  const [range, setRange] = useState<RangeOption>("30d")
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null)

  const fromDate = rangeToFrom(range)

  const { data: keys } = useKeys()
  const keyInfo = keys?.find((k) => k.id === keyId)
  const refresh = useRefresh()

  function handleRefresh() {
    refresh.mutate(
      { key_id: keyId },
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

  const { data: trendData, isLoading: trendLoading, isError: trendError } = useKeyTrend(keyId, {
    metric,
    bucket_width: bucket,
    from: fromDate,
  })

  const { data: modelsData, isLoading: modelsLoading, isError: modelsError } = useKeyModels(
    keyId,
    {
      metric,
      bucket_width: bucket,
      from: fromDate,
      top_n: 10,
    }
  )

  const trendOption = useMemo(
    () => (trendData?.series ? buildTrendOption(trendData.series, metric) : null),
    [trendData?.series, metric]
  )

  const stackOption = useMemo(
    () => (modelsData?.series ? buildStackOption(modelsData.series, metric) : null),
    [modelsData?.series, metric]
  )

  if (!keyId) {
    return <div className="py-16 text-center text-muted-foreground text-sm">Invalid key ID.</div>
  }

  return (
    <div className="space-y-8">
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
      <div className="flex flex-col sm:flex-row sm:items-start gap-4">
        <div className="flex-1 min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight truncate">
            {keyInfo?.label ?? `Key #${keyId}`}
          </h1>
          <div className="flex flex-wrap items-center gap-3 mt-1.5 text-sm text-muted-foreground">
            {keyInfo && (
              <>
                <span className="font-mono">···{keyInfo.key_suffix}</span>
                <span
                  className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium border ${
                    keyInfo.active
                      ? "bg-green-50 text-green-700 border-green-200"
                      : "bg-muted text-muted-foreground border-border"
                  }`}
                >
                  {keyInfo.active ? "Active" : "Inactive"}
                </span>
                {keyInfo.budget_monthly != null && (
                  <span>Monthly budget: {fmtCost(keyInfo.budget_monthly)}</span>
                )}
                {keyInfo.budget_weekly != null && (
                  <span>Weekly budget: {fmtCost(keyInfo.budget_weekly)}</span>
                )}
              </>
            )}
          </div>
        </div>
        <button
          onClick={handleRefresh}
          disabled={refresh.isPending}
          aria-label="Refresh this key"
          className="inline-flex items-center gap-2 rounded-lg border bg-card px-4 py-2 text-sm font-medium hover:bg-accent transition-colors disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
        >
          <RefreshCw className={`size-4 ${refresh.isPending ? "animate-spin" : ""}`} />
          {refresh.isPending ? "Refreshing…" : "Refresh This Key"}
        </button>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap gap-3 items-center">
        <ToggleGroup options={METRIC_OPTIONS} value={metric} onChange={setMetric} />
        <ToggleGroup options={BUCKET_OPTIONS} value={bucket} onChange={setBucket} />
        <ToggleGroup options={RANGE_OPTIONS} value={range} onChange={setRange} />
      </div>

      {/* Trend chart */}
      <div className="rounded-xl border bg-card p-5">
        <h2 className="text-sm font-medium mb-4">
          {metric === "cost" ? "Cost" : "Tokens"} Trend
        </h2>
        {trendError ? (
          <div className="h-[280px] flex items-center justify-center text-destructive text-sm">
            Failed to load trend data.
          </div>
        ) : trendLoading ? (
          <div className="h-[280px] flex items-center justify-center text-muted-foreground text-sm">
            Loading…
          </div>
        ) : (trendData?.series ?? []).length === 0 ? (
          <div className="h-[280px] flex items-center justify-center text-muted-foreground text-sm">
            No data for the selected range.
          </div>
        ) : (
          <EChart option={trendOption!} height={280} />
        )}
      </div>

      {/* Model stack chart */}
      <div className="rounded-xl border bg-card p-5">
        <h2 className="text-sm font-medium mb-4">
          Top Models — {metric === "cost" ? "Cost" : "Tokens"} by Model
        </h2>
        {modelsError ? (
          <div className="h-[340px] flex items-center justify-center text-destructive text-sm">
            Failed to load model data.
          </div>
        ) : modelsLoading ? (
          <div className="h-[340px] flex items-center justify-center text-muted-foreground text-sm">
            Loading…
          </div>
        ) : (modelsData?.series ?? []).length === 0 ? (
          <div className="h-[340px] flex items-center justify-center text-muted-foreground text-sm">
            No data for the selected range.
          </div>
        ) : (
          <EChart option={stackOption!} height={340} />
        )}
      </div>
    </div>
  )
}
