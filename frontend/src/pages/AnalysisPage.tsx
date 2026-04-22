import { useEffect, useRef, useState } from "react"
import * as echarts from "echarts"
import { AlertTriangle, CheckCircle, AlertCircle, Zap, Moon, GitBranch, TrendingUp, DollarSign } from "lucide-react"
import {
  useAnomalies,
  useCostPerToken,
  useDormant,
  useModelSwitch,
  useTopDays,
  useBudget,
} from "@/hooks/useRanking"
import type { AnomalyItem, CostPerTokenItem, DormantItem, ModelSwitchKey, TopDaysKey, BudgetItem } from "@/lib/api"

// ---------------------------------------------------------------------------
// Shared UI
// ---------------------------------------------------------------------------

function SectionCard({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="bg-card border rounded-lg overflow-hidden">
      <div className="flex items-center gap-2 px-4 py-3 border-b">
        <span className="text-muted-foreground">{icon}</span>
        <h2 className="font-semibold text-sm">{title}</h2>
      </div>
      <div className="p-4">{children}</div>
    </div>
  )
}

function EmptyState({ text }: { text: string }) {
  return <p className="text-sm text-muted-foreground text-center py-6">{text}</p>
}

function LoadingState() {
  return <p className="text-sm text-muted-foreground text-center py-6">Loading…</p>
}

function ErrorState() {
  return <p className="text-sm text-destructive text-center py-6">Failed to load data.</p>
}

// ---------------------------------------------------------------------------
// Anomaly alerts
// ---------------------------------------------------------------------------

const SEVERITY_CONFIG = {
  red: { bg: "bg-red-50 border-red-200 dark:bg-red-950/20", icon: AlertCircle, color: "text-red-600" },
  yellow: { bg: "bg-yellow-50 border-yellow-200 dark:bg-yellow-950/20", icon: AlertTriangle, color: "text-yellow-600" },
  green: { bg: "bg-green-50 border-green-200 dark:bg-green-950/20", icon: CheckCircle, color: "text-green-600" },
}

function AnomalyCard({ item }: { item: AnomalyItem }) {
  const cfg = SEVERITY_CONFIG[item.severity as keyof typeof SEVERITY_CONFIG] ?? SEVERITY_CONFIG.green
  const Icon = cfg.icon
  return (
    <div className={`flex items-center gap-3 px-4 py-3 rounded-md border ${cfg.bg}`}>
      <Icon className={`h-4 w-4 shrink-0 ${cfg.color}`} aria-hidden="true" />
      <div className="flex-1 min-w-0">
        <div className="font-medium text-sm truncate">{item.label}</div>
        <div className="text-xs text-muted-foreground">…{item.key_suffix}</div>
      </div>
      <div className="text-right shrink-0">
        <div className={`text-sm font-semibold ${cfg.color}`}>{(item.ratio * 100).toFixed(0)}%</div>
        <div className="text-xs text-muted-foreground">
          ${item.prev_total.toFixed(3)} → ${item.current_total.toFixed(3)}
        </div>
      </div>
    </div>
  )
}

function AnomaliesSection() {
  const [days, setDays] = useState(7)
  const [threshold, setThreshold] = useState(1.5)
  const { data, isLoading, isError } = useAnomalies({ days, threshold })
  const items = data?.data ?? []

  return (
    <SectionCard title="Spending Anomalies" icon={<AlertTriangle className="h-4 w-4" />}>
      <div className="flex flex-wrap gap-3 mb-4">
        <label className="flex items-center gap-2 text-sm">
          Window
          <select
            className="rounded border px-2 py-1 text-sm bg-background"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
          >
            <option value={7}>7 days</option>
            <option value={14}>14 days</option>
            <option value={30}>30 days</option>
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm">
          Threshold
          <select
            className="rounded border px-2 py-1 text-sm bg-background"
            value={threshold}
            onChange={(e) => setThreshold(Number(e.target.value))}
          >
            <option value={1.3}>1.3×</option>
            <option value={1.5}>1.5×</option>
            <option value={2.0}>2.0×</option>
            <option value={3.0}>3.0×</option>
          </select>
        </label>
      </div>
      {isLoading ? <LoadingState /> : isError ? <ErrorState /> : items.length === 0 ? (
        <EmptyState text="No data yet." />
      ) : (
        <div className="space-y-2">
          {items.filter(i => i.severity !== "green").map((item) => (
            <AnomalyCard key={item.api_key_id} item={item} />
          ))}
          {items.filter(i => i.severity === "green").map((item) => (
            <AnomalyCard key={item.api_key_id} item={item} />
          ))}
        </div>
      )}
    </SectionCard>
  )
}

// ---------------------------------------------------------------------------
// Cost per token
// ---------------------------------------------------------------------------

function CostPerTokenChart({ items }: { items: CostPerTokenItem[] }) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!ref.current || items.length === 0) return
    const withData = items.filter(i => i.cost_per_1k_tokens !== null)
    if (withData.length === 0) return

    const chart = echarts.init(ref.current)
    const sorted = [...withData].sort((a, b) => (a.cost_per_1k_tokens ?? 0) - (b.cost_per_1k_tokens ?? 0))

    chart.setOption({
      tooltip: {
        trigger: "axis",
        formatter: (p: { name: string; value: number }[]) =>
          `${p[0].name}<br/>$${p[0].value.toFixed(6)} / 1K tokens`,
      },
      grid: { left: "3%", right: "12%", top: "5%", bottom: "3%", containLabel: true },
      xAxis: { type: "value", axisLabel: { formatter: (v: number) => `$${v.toFixed(5)}` } },
      yAxis: { type: "category", data: sorted.map(i => i.label), axisLabel: { width: 120, overflow: "truncate" } },
      series: [{
        type: "bar",
        data: sorted.map(i => i.cost_per_1k_tokens),
        itemStyle: { color: "#8b5cf6", borderRadius: [0, 4, 4, 0] },
        label: {
          show: true,
          position: "right",
          formatter: (p: { value: number }) => `$${p.value.toFixed(6)}`,
        },
      }],
    })

    const observer = new ResizeObserver(() => chart.resize())
    observer.observe(ref.current)
    return () => { observer.disconnect(); chart.dispose() }
  }, [items])

  return <div ref={ref} style={{ width: "100%", height: Math.max(items.length * 44 + 40, 160) }} />
}

function CostPerTokenSection() {
  const { data, isLoading, isError } = useCostPerToken()
  const items = data?.data ?? []

  return (
    <SectionCard title="Cost Efficiency ($/1K tokens)" icon={<Zap className="h-4 w-4" />}>
      {isLoading ? <LoadingState /> : isError ? <ErrorState /> : items.length === 0 ? (
        <EmptyState text="No data yet." />
      ) : (
        <div className="space-y-4">
          <CostPerTokenChart items={items} />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="pb-2 pr-4 font-medium">Key</th>
                  <th className="pb-2 pr-4 font-medium text-right">Total Cost</th>
                  <th className="pb-2 pr-4 font-medium text-right">Total Tokens</th>
                  <th className="pb-2 font-medium text-right">$/1K tokens</th>
                </tr>
              </thead>
              <tbody>
                {items.map(item => (
                  <tr key={item.api_key_id} className="border-b last:border-0">
                    <td className="py-2 pr-4">
                      <div className="font-medium">{item.label}</div>
                      <div className="text-xs text-muted-foreground">…{item.key_suffix}</div>
                    </td>
                    <td className="py-2 pr-4 text-right font-mono">${item.total_cost.toFixed(4)}</td>
                    <td className="py-2 pr-4 text-right font-mono">{(item.total_tokens / 1000).toFixed(1)} K</td>
                    <td className="py-2 text-right font-mono">
                      {item.cost_per_1k_tokens !== null
                        ? `$${item.cost_per_1k_tokens.toFixed(6)}`
                        : <span className="text-muted-foreground">—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </SectionCard>
  )
}

// ---------------------------------------------------------------------------
// Dormant keys
// ---------------------------------------------------------------------------

function DormantSection() {
  const [periodDays, setPeriodDays] = useState(7)
  const { data, isLoading, isError } = useDormant({ period_days: periodDays })
  const items: DormantItem[] = data?.data ?? []

  return (
    <SectionCard title="Dormant Keys" icon={<Moon className="h-4 w-4" />}>
      <div className="flex items-center gap-3 mb-4">
        <label className="flex items-center gap-2 text-sm">
          Period
          <select
            className="rounded border px-2 py-1 text-sm bg-background"
            value={periodDays}
            onChange={(e) => setPeriodDays(Number(e.target.value))}
          >
            <option value={7}>7 days</option>
            <option value={30}>30 days</option>
          </select>
        </label>
      </div>
      {isLoading ? <LoadingState /> : isError ? <ErrorState /> : items.length === 0 ? (
        <EmptyState text="All keys have been active in this period." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                <th className="pb-2 pr-4 font-medium">Key</th>
                <th className="pb-2 font-medium">Last Active</th>
              </tr>
            </thead>
            <tbody>
              {items.map(item => (
                <tr key={item.api_key_id} className="border-b last:border-0">
                  <td className="py-2.5 pr-4">
                    <div className="font-medium">{item.label}</div>
                    <div className="text-xs text-muted-foreground">…{item.key_suffix}</div>
                  </td>
                  <td className="py-2.5 text-muted-foreground text-xs">
                    {item.last_active_date ?? "Never"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SectionCard>
  )
}

// ---------------------------------------------------------------------------
// Model switch timeline
// ---------------------------------------------------------------------------

function ModelSwitchTimeline({ keyData }: { keyData: ModelSwitchKey }) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!ref.current || keyData.timeline.length === 0) return
    const chart = echarts.init(ref.current)

    const models = [...new Set(keyData.timeline.map(p => p.top_model))]
    const colorMap: Record<string, string> = {}
    const palette = ["#6366f1", "#f59e0b", "#10b981", "#ef4444", "#8b5cf6", "#06b6d4"]
    models.forEach((m, i) => { colorMap[m] = palette[i % palette.length] })

    chart.setOption({
      tooltip: {
        trigger: "axis",
        formatter: (p: { name: string; marker: string; seriesName: string; value: number }[]) => {
          const pt = p[0]
          return `${pt.name}<br/>${pt.marker} ${pt.seriesName}<br/>$${pt.value.toFixed(4)}`
        },
      },
      grid: { left: "3%", right: "3%", top: "10%", bottom: "15%", containLabel: true },
      xAxis: {
        type: "category",
        data: keyData.timeline.map(p => p.date_approx),
        axisLabel: { rotate: 30, fontSize: 11 },
      },
      yAxis: { type: "value", axisLabel: { formatter: (v: number) => `$${v.toFixed(2)}` } },
      series: models.map(model => ({
        name: model,
        type: "line",
        data: keyData.timeline.map(p => p.top_model === model ? p.value : null),
        connectNulls: false,
        lineStyle: { color: colorMap[model] },
        itemStyle: { color: colorMap[model] },
        symbol: "circle",
        symbolSize: 6,
        markPoint: keyData.switches
          .filter(s => s.to_model === model)
          .map(s => ({
            coord: [s.date_approx, keyData.timeline.find(p => p.date_approx === s.date_approx)?.value ?? 0],
            symbol: "pin",
            symbolSize: 20,
            itemStyle: { color: colorMap[model] },
            label: { show: false },
          })),
      })),
      legend: { bottom: 0, type: "scroll", textStyle: { fontSize: 11 } },
    })

    const observer = new ResizeObserver(() => chart.resize())
    observer.observe(ref.current)
    return () => { observer.disconnect(); chart.dispose() }
  }, [keyData])

  return <div ref={ref} style={{ width: "100%", height: 200 }} />
}

function ModelSwitchSection() {
  const { data, isLoading, isError } = useModelSwitch()
  const items: ModelSwitchKey[] = data?.data ?? []
  const keysWithSwitches = items.filter(k => k.switches.length > 0)

  return (
    <SectionCard title="Model Switch Timeline" icon={<GitBranch className="h-4 w-4" />}>
      {isLoading ? <LoadingState /> : isError ? <ErrorState /> : items.length === 0 ? (
        <EmptyState text="No model usage data yet." />
      ) : keysWithSwitches.length === 0 ? (
        <div className="space-y-4">
          <EmptyState text="No model switches detected in the last 12 weeks." />
        </div>
      ) : (
        <div className="space-y-6">
          {keysWithSwitches.map(keyData => (
            <div key={keyData.api_key_id}>
              <div className="flex items-center justify-between mb-2">
                <div>
                  <span className="font-medium text-sm">{keyData.label}</span>
                  <span className="text-xs text-muted-foreground ml-1">…{keyData.key_suffix}</span>
                </div>
                <span className="text-xs text-muted-foreground">{keyData.switches.length} switch(es)</span>
              </div>
              <ModelSwitchTimeline keyData={keyData} />
              <div className="mt-2 space-y-1">
                {keyData.switches.map((sw, i) => (
                  <div key={i} className="text-xs text-muted-foreground flex items-center gap-1">
                    <GitBranch className="h-3 w-3" />
                    {sw.date_approx}: {sw.from_model} → {sw.to_model}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </SectionCard>
  )
}

// ---------------------------------------------------------------------------
// Top volatility days
// ---------------------------------------------------------------------------

function TopDaysChart({ keyData }: { keyData: TopDaysKey }) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!ref.current || keyData.top_days.length === 0) return
    const chart = echarts.init(ref.current)

    chart.setOption({
      tooltip: {
        trigger: "item",
        formatter: (p: { name: string; value: number[] }) =>
          `${p.name}<br/>$${p.value[1].toFixed(4)}`,
      },
      grid: { left: "3%", right: "3%", top: "15%", bottom: "15%", containLabel: true },
      xAxis: { type: "category", data: keyData.top_days.map(d => d.date), axisLabel: { rotate: 20, fontSize: 11 } },
      yAxis: { type: "value", axisLabel: { formatter: (v: number) => `$${v.toFixed(2)}` } },
      series: [{
        type: "scatter",
        data: keyData.top_days.map((d, i) => ({
          name: d.date,
          value: [i, d.value],
          symbolSize: 14,
        })),
        itemStyle: { color: "#f59e0b" },
        label: {
          show: true,
          position: "top",
          formatter: (p: { value: number[] }) => `$${p.value[1].toFixed(3)}`,
          fontSize: 11,
        },
      }],
    })

    const observer = new ResizeObserver(() => chart.resize())
    observer.observe(ref.current)
    return () => { observer.disconnect(); chart.dispose() }
  }, [keyData])

  return <div ref={ref} style={{ width: "100%", height: 140 }} />
}

function TopDaysSection() {
  const { data, isLoading, isError } = useTopDays({ top_n: 3 })
  const items: TopDaysKey[] = data?.data ?? []

  return (
    <SectionCard title="Top Volatility Days (Top 3 per Key)" icon={<TrendingUp className="h-4 w-4" />}>
      {isLoading ? <LoadingState /> : isError ? <ErrorState /> : items.length === 0 ? (
        <EmptyState text="No daily usage data yet." />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {items.map(keyData => (
            <div key={keyData.api_key_id} className="border rounded-md p-3">
              <div className="mb-2">
                <span className="font-medium text-sm">{keyData.label}</span>
                <span className="text-xs text-muted-foreground ml-1">…{keyData.key_suffix}</span>
              </div>
              <TopDaysChart keyData={keyData} />
            </div>
          ))}
        </div>
      )}
    </SectionCard>
  )
}

// ---------------------------------------------------------------------------
// Budget tracking
// ---------------------------------------------------------------------------

function ProgressBar({ value, max, over }: { value: number; max: number; over: boolean }) {
  const pct = Math.min((value / max) * 100, 100)
  return (
    <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
      <div
        className={`h-full rounded-full transition-all ${over ? "bg-red-500" : "bg-primary"}`}
        style={{ width: `${pct}%` }}
      />
    </div>
  )
}

function BudgetRow({ item }: { item: BudgetItem }) {
  return (
    <div className="border rounded-md p-3 space-y-3">
      <div>
        <div className="font-medium text-sm">{item.label}</div>
        <div className="text-xs text-muted-foreground">…{item.key_suffix}</div>
      </div>

      {item.budget_weekly !== null && (
        <div className="space-y-1">
          <div className="flex justify-between text-xs">
            <span className="text-muted-foreground">This week</span>
            <span className={item.week_over_budget ? "text-red-600 font-semibold" : ""}>
              ${item.week_cost.toFixed(4)} / ${item.budget_weekly.toFixed(2)}
              {item.week_over_budget && " ⚠"}
            </span>
          </div>
          <ProgressBar value={item.week_cost} max={item.budget_weekly} over={item.week_over_budget} />
        </div>
      )}

      {item.budget_monthly !== null && (
        <div className="space-y-1">
          <div className="flex justify-between text-xs">
            <span className="text-muted-foreground">This month</span>
            <span className={item.month_over_budget ? "text-red-600 font-semibold" : ""}>
              ${item.month_cost.toFixed(4)} / ${item.budget_monthly.toFixed(2)}
              {item.month_over_budget && " ⚠"}
            </span>
          </div>
          <ProgressBar value={item.month_cost} max={item.budget_monthly} over={item.month_over_budget} />
        </div>
      )}
    </div>
  )
}

function BudgetSection() {
  const { data, isLoading, isError } = useBudget()
  const items: BudgetItem[] = data?.data ?? []

  return (
    <SectionCard title="Budget Tracking" icon={<DollarSign className="h-4 w-4" />}>
      {isLoading ? <LoadingState /> : isError ? <ErrorState /> : items.length === 0 ? (
        <EmptyState text="No keys with budgets set. Add weekly or monthly budgets in API Keys settings." />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {items.map(item => <BudgetRow key={item.api_key_id} item={item} />)}
        </div>
      )}
    </SectionCard>
  )
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export function AnalysisPage() {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Analysis</h1>
      <AnomaliesSection />
      <CostPerTokenSection />
      <BudgetSection />
      <DormantSection />
      <TopDaysSection />
      <ModelSwitchSection />
    </div>
  )
}
