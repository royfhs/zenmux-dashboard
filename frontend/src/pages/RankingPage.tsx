import { useEffect, useRef, useState } from "react"
import { useNavigate } from "react-router-dom"
import * as echarts from "echarts"
import { TrendingDown, TrendingUp, Minus, BarChart2, Table } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useRanking } from "@/hooks/useRanking"
import type { RankingItem } from "@/lib/api"

type Metric = "cost" | "tokens"
type BucketWidth = "1d" | "1w"

function trendLabel(trend: number | null) {
  if (trend === null) return <span className="text-muted-foreground text-xs">—</span>
  const pct = (trend * 100).toFixed(1)
  if (trend > 0.01)
    return (
      <span className="text-red-500 flex items-center gap-0.5 text-xs font-medium">
        <TrendingUp className="h-3 w-3" />+{pct}%
      </span>
    )
  if (trend < -0.01)
    return (
      <span className="text-green-600 flex items-center gap-0.5 text-xs font-medium">
        <TrendingDown className="h-3 w-3" />{pct}%
      </span>
    )
  return (
    <span className="text-muted-foreground flex items-center gap-0.5 text-xs">
      <Minus className="h-3 w-3" />0%
    </span>
  )
}

function RankingChart({ items, metric }: { items: RankingItem[]; metric: Metric }) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!ref.current || items.length === 0) return
    const chart = echarts.init(ref.current)

    const sorted = [...items].sort((a, b) => a.total_value - b.total_value)
    const unit = metric === "cost" ? "$" : "K tok"
    const divisor = metric === "tokens" ? 1000 : 1

    chart.setOption({
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: (params: { name: string; value: number }[]) => {
          const p = params[0]
          const val = metric === "cost"
            ? `$${p.value.toFixed(4)}`
            : `${(p.value).toFixed(0)} K`
          return `${p.name}<br/>${val}`
        },
      },
      grid: { left: "3%", right: "12%", top: "5%", bottom: "3%", containLabel: true },
      xAxis: { type: "value", axisLabel: { formatter: (v: number) => `${(v / divisor).toFixed(2)} ${unit}` } },
      yAxis: { type: "category", data: sorted.map((i) => i.label), axisLabel: { width: 120, overflow: "truncate" } },
      series: [
        {
          type: "bar",
          data: sorted.map((i) => parseFloat((i.total_value / divisor).toFixed(6))),
          itemStyle: { color: "#6366f1", borderRadius: [0, 4, 4, 0] },
          label: {
            show: true,
            position: "right",
            formatter: (p: { value: number }) =>
              metric === "cost"
                ? `$${p.value.toFixed(4)}`
                : `${p.value.toFixed(0)} K`,
          },
        },
      ],
    })

    const observer = new ResizeObserver(() => chart.resize())
    observer.observe(ref.current)
    return () => {
      observer.disconnect()
      chart.dispose()
    }
  }, [items, metric])

  return <div ref={ref} style={{ width: "100%", height: Math.max(items.length * 48 + 40, 180) }} />
}

function RankingTable({
  items,
  metric,
  onKeyClick,
}: {
  items: RankingItem[]
  metric: Metric
  onKeyClick: (id: number) => void
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left text-muted-foreground">
            <th className="pb-2 pr-4 font-medium w-6">#</th>
            <th className="pb-2 pr-4 font-medium">Key</th>
            <th className="pb-2 pr-4 font-medium text-right">{metric === "cost" ? "Total Cost" : "Total Tokens"}</th>
            <th className="pb-2 font-medium text-right">vs Prev Period</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, idx) => (
            <tr
              key={item.api_key_id}
              className="border-b last:border-0 hover:bg-accent/40 cursor-pointer"
              onClick={() => onKeyClick(item.api_key_id)}
            >
              <td className="py-2.5 pr-4 text-muted-foreground">{idx + 1}</td>
              <td className="py-2.5 pr-4">
                <div className="font-medium">{item.label}</div>
                <div className="text-xs text-muted-foreground">…{item.key_suffix}</div>
              </td>
              <td className="py-2.5 pr-4 text-right font-mono">
                {metric === "cost"
                  ? `$${item.total_value.toFixed(4)}`
                  : `${(item.total_value / 1000).toFixed(1)} K`}
              </td>
              <td className="py-2.5 text-right">{trendLabel(item.trend_vs_prev)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function RankingPage() {
  const navigate = useNavigate()
  const [metric, setMetric] = useState<Metric>("cost")
  const [bucketWidth, setBucketWidth] = useState<BucketWidth>("1d")
  const [view, setView] = useState<"chart" | "table">("chart")

  const { data, isLoading, isError } = useRanking({ metric, bucket_width: bucketWidth })
  const items = data?.data ?? []

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Cost Ranking</h1>

        <div className="flex flex-wrap items-center gap-2">
          {/* Metric selector */}
          <div className="flex rounded-md border overflow-hidden text-sm">
            {(["cost", "tokens"] as const).map((m) => (
              <button
                key={m}
                onClick={() => setMetric(m)}
                className={`px-3 py-1.5 capitalize transition-colors ${
                  metric === m
                    ? "bg-primary text-primary-foreground"
                    : "bg-card hover:bg-accent text-foreground"
                }`}
              >
                {m}
              </button>
            ))}
          </div>

          {/* Bucket width selector */}
          <div className="flex rounded-md border overflow-hidden text-sm">
            {(["1d", "1w"] as const).map((b) => (
              <button
                key={b}
                onClick={() => setBucketWidth(b)}
                className={`px-3 py-1.5 transition-colors ${
                  bucketWidth === b
                    ? "bg-primary text-primary-foreground"
                    : "bg-card hover:bg-accent text-foreground"
                }`}
              >
                {b === "1d" ? "Daily" : "Weekly"}
              </button>
            ))}
          </div>

          {/* View toggle */}
          <div className="flex rounded-md border overflow-hidden">
            <Button
              variant={view === "chart" ? "default" : "ghost"}
              size="sm"
              onClick={() => setView("chart")}
              aria-label="Chart view"
              className="rounded-none border-0"
            >
              <BarChart2 className="h-4 w-4" />
            </Button>
            <Button
              variant={view === "table" ? "default" : "ghost"}
              size="sm"
              onClick={() => setView("table")}
              aria-label="Table view"
              className="rounded-none border-0"
            >
              <Table className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>

      {isLoading && (
        <div className="py-12 text-center text-muted-foreground">Loading…</div>
      )}

      {isError && (
        <div className="py-12 text-center text-destructive">Failed to load ranking data.</div>
      )}

      {!isLoading && !isError && items.length === 0 && (
        <div className="py-12 text-center text-muted-foreground">
          No data yet — add API keys and trigger a refresh to collect usage data.
        </div>
      )}

      {!isLoading && !isError && items.length > 0 && (
        <div className="bg-card border rounded-lg p-4">
          {view === "chart" ? (
            <RankingChart items={items} metric={metric} />
          ) : (
            <RankingTable
              items={items}
              metric={metric}
              onKeyClick={(id) => navigate(`/keys/${id}`)}
            />
          )}
        </div>
      )}
    </div>
  )
}
