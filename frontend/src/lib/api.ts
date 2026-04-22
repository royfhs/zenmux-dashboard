const BASE = import.meta.env.VITE_API_BASE ?? "/api"

// ---------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------

export interface ApiKey {
  id: number
  label: string
  key_suffix: string
  budget_monthly: number | null
  budget_weekly: number | null
  created_at: string
  active: boolean
  earliest_date: string | null
}

// --- Analytics types ---

export interface TrendPoint {
  date: string
  value: number
}

export interface TopKeyItem {
  id: number
  label: string
  key_suffix: string
  total_cost: number
}

export interface OverviewParams {
  from?: string
  to?: string
  bucket_width?: BucketType
}

export interface OverviewResponse {
  total_cost: number
  total_tokens: number
  active_keys: number
  last_fetched_at: string | null
  top_keys: TopKeyItem[]
  trend: TrendPoint[]
  earliest_date: string | null
}

export interface KeyShareItem {
  id: number
  label: string
  key_suffix: string
  total_cost: number
  share_pct: number
}

export interface KeyShareResponse {
  data: KeyShareItem[]
}

export interface TrendResponse {
  series: TrendPoint[]
}

export interface ModelValue {
  model: string
  value: number
}

export interface ModelStackPoint {
  date: string
  models: ModelValue[]
}

export interface ModelsResponse {
  series: ModelStackPoint[]
}

export type MetricType = "tokens" | "cost"
export type BucketType = "1d" | "1w"

export interface KeyCreate {
  label: string
  api_key: string
  budget_monthly?: number | null
  budget_weekly?: number | null
  earliest_date?: string | null
}

export interface KeyUpdate {
  label?: string
  budget_monthly?: number | null
  budget_weekly?: number | null
  active?: boolean
  earliest_date?: string | null
}

export interface PruneResponse {
  deleted: number
}

// ---------------------------------------------------------------------------
// Ranking
// ---------------------------------------------------------------------------

export interface RankingItem {
  api_key_id: number
  label: string
  key_suffix: string
  total_value: number
  trend_vs_prev: number | null
}

export interface RankingResponse {
  data: RankingItem[]
}

export interface RankingParams {
  metric?: "cost" | "tokens"
  bucket_width?: "1d" | "1w"
  from?: string
  to?: string
}

// ---------------------------------------------------------------------------
// Analysis: Anomalies
// ---------------------------------------------------------------------------

export interface AnomalyItem {
  api_key_id: number
  label: string
  key_suffix: string
  current_total: number
  prev_total: number
  ratio: number
  severity: "red" | "yellow" | "green"
}

export interface AnomaliesResponse {
  data: AnomalyItem[]
  threshold: number
  days: number
}

// ---------------------------------------------------------------------------
// Analysis: Cost per token
// ---------------------------------------------------------------------------

export interface CostPerTokenItem {
  api_key_id: number
  label: string
  key_suffix: string
  total_cost: number
  total_tokens: number
  cost_per_1k_tokens: number | null
}

export interface CostPerTokenResponse {
  data: CostPerTokenItem[]
}

// ---------------------------------------------------------------------------
// Analysis: Dormant
// ---------------------------------------------------------------------------

export interface DormantItem {
  api_key_id: number
  label: string
  key_suffix: string
  last_active_date: string | null
}

export interface DormantResponse {
  data: DormantItem[]
  period_days: number
}

// ---------------------------------------------------------------------------
// Analysis: Model switch
// ---------------------------------------------------------------------------

export interface TimelinePoint {
  period: string
  date_approx: string
  top_model: string
  value: number
}

export interface ModelSwitch {
  period: string
  date_approx: string
  from_model: string
  to_model: string
}

export interface ModelSwitchKey {
  api_key_id: number
  label: string
  key_suffix: string
  timeline: TimelinePoint[]
  switches: ModelSwitch[]
}

export interface ModelSwitchResponse {
  data: ModelSwitchKey[]
}

// ---------------------------------------------------------------------------
// Analysis: Top days
// ---------------------------------------------------------------------------

export interface TopDay {
  date: string
  value: number
}

export interface TopDaysKey {
  api_key_id: number
  label: string
  key_suffix: string
  top_days: TopDay[]
}

export interface TopDaysResponse {
  data: TopDaysKey[]
}

// ---------------------------------------------------------------------------
// Analysis: Budget
// ---------------------------------------------------------------------------

export interface BudgetItem {
  api_key_id: number
  label: string
  key_suffix: string
  budget_weekly: number | null
  budget_monthly: number | null
  week_cost: number
  month_cost: number
  week_over_budget: boolean
  month_over_budget: boolean
}

export interface BudgetResponse {
  data: BudgetItem[]
  week_start: string
  month_start: string
}

// ---------------------------------------------------------------------------
// Health / Collector
// ---------------------------------------------------------------------------

export interface CollectorStatus {
  last_fetch_at: string | null
  last_status: string | null
  recent_errors: number
}

export interface HealthResponse {
  status: string
  db: boolean
  version: string
  collector: CollectorStatus
}

export interface FetchLogItem {
  id: number
  api_key_id: number
  label: string
  key_suffix: string
  metric: string
  bucket_width: string
  starting_at: string | null
  ending_at: string | null
  status: string
  error_msg: string | null
  duration_ms: number | null
  fetched_at: string | null
}

export interface FetchLogResponse {
  data: FetchLogItem[]
}

export interface RefreshRequest {
  key_id?: number | null
}

export interface RefreshResponse {
  data: { queued: boolean }
}

// ---------------------------------------------------------------------------
// HTTP helper
// ---------------------------------------------------------------------------

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...init,
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => res.statusText)
    throw new Error(`${res.status}: ${detail}`)
  }
  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

function toQueryString(params: Record<string, string | number | undefined>): string {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined)
  if (entries.length === 0) return ""
  return "?" + entries.map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join("&")
}

// ---------------------------------------------------------------------------
// API clients
// ---------------------------------------------------------------------------

export const keysApi = {
  list: () => request<ApiKey[]>("/keys"),
  create: (payload: KeyCreate) =>
    request<ApiKey>("/keys", { method: "POST", body: JSON.stringify(payload) }),
  update: (id: number, payload: KeyUpdate) =>
    request<ApiKey>(`/keys/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  delete: (id: number) => request<void>(`/keys/${id}`, { method: "DELETE" }),
  prune: (id: number) =>
    request<PruneResponse>(`/keys/${id}/prune`, { method: "POST" }),
}

export const analyticsApi = {
  overview: (params: OverviewParams = {}) => {
    const q = new URLSearchParams()
    if (params.from) q.set("from", params.from)
    if (params.to) q.set("to", params.to)
    if (params.bucket_width) q.set("bucket_width", params.bucket_width)
    const qs = q.toString() ? `?${q}` : ""
    return request<OverviewResponse>(`/overview${qs}`)
  },
  overviewModels: (params: OverviewParams & { top_n?: number } = {}) => {
    const q = new URLSearchParams()
    if (params.from) q.set("from", params.from)
    if (params.to) q.set("to", params.to)
    if (params.bucket_width) q.set("bucket_width", params.bucket_width)
    if (params.top_n !== undefined) q.set("top_n", String(params.top_n))
    const qs = q.toString() ? `?${q}` : ""
    return request<ModelsResponse>(`/overview/models${qs}`)
  },
  overviewKeyShare: (params: OverviewParams = {}) => {
    const q = new URLSearchParams()
    if (params.from) q.set("from", params.from)
    if (params.to) q.set("to", params.to)
    if (params.bucket_width) q.set("bucket_width", params.bucket_width)
    const qs = q.toString() ? `?${q}` : ""
    return request<KeyShareResponse>(`/overview/key_share${qs}`)
  },
  keyTrend: (
    id: number,
    params: { metric?: MetricType; bucket_width?: BucketType; from?: string; to?: string }
  ) => {
    const q = new URLSearchParams()
    if (params.metric) q.set("metric", params.metric)
    if (params.bucket_width) q.set("bucket_width", params.bucket_width)
    if (params.from) q.set("from", params.from)
    if (params.to) q.set("to", params.to)
    return request<TrendResponse>(`/keys/${id}/trend?${q}`)
  },
  keyModels: (
    id: number,
    params: {
      metric?: MetricType
      bucket_width?: BucketType
      from?: string
      to?: string
      top_n?: number
    }
  ) => {
    const q = new URLSearchParams()
    if (params.metric) q.set("metric", params.metric)
    if (params.bucket_width) q.set("bucket_width", params.bucket_width)
    if (params.from) q.set("from", params.from)
    if (params.to) q.set("to", params.to)
    if (params.top_n !== undefined) q.set("top_n", String(params.top_n))
    return request<ModelsResponse>(`/keys/${id}/models?${q}`)
  },
}

export const rankingApi = {
  get: (params: RankingParams = {}) =>
    request<RankingResponse>(`/ranking${toQueryString(params as Record<string, string>)}`),
}

export const analysisApi = {
  anomalies: (params: { days?: number; threshold?: number } = {}) =>
    request<AnomaliesResponse>(`/analysis/anomalies${toQueryString(params as Record<string, number>)}`),

  costPerToken: (params: { from?: string; to?: string } = {}) =>
    request<CostPerTokenResponse>(`/analysis/cost_per_token${toQueryString(params as Record<string, string>)}`),

  dormant: (params: { period_days?: number } = {}) =>
    request<DormantResponse>(`/analysis/dormant${toQueryString(params as Record<string, number>)}`),

  modelSwitch: (params: { from?: string; to?: string } = {}) =>
    request<ModelSwitchResponse>(`/analysis/model_switch${toQueryString(params as Record<string, string>)}`),

  topDays: (params: { from?: string; to?: string; top_n?: number } = {}) =>
    request<TopDaysResponse>(`/analysis/top_days${toQueryString(params as Record<string, string | number>)}`),

  budget: () => request<BudgetResponse>("/analysis/budget"),
}

export const healthApi = {
  health: () => request<HealthResponse>("/health"),
  fetchLog: (limit = 50) => request<FetchLogResponse>(`/fetch-log?limit=${limit}`),
  refresh: (body: RefreshRequest = {}) =>
    request<RefreshResponse>("/refresh", { method: "POST", body: JSON.stringify(body) }),
}
