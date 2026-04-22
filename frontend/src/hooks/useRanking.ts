import { useQuery } from "@tanstack/react-query"
import { rankingApi, analysisApi, type RankingParams } from "@/lib/api"

export function useRanking(params: RankingParams) {
  return useQuery({
    queryKey: ["ranking", params],
    queryFn: () => rankingApi.get(params),
  })
}

export function useAnomalies(params: { days?: number; threshold?: number } = {}) {
  return useQuery({
    queryKey: ["analysis", "anomalies", params],
    queryFn: () => analysisApi.anomalies(params),
  })
}

export function useCostPerToken(params: { from?: string; to?: string } = {}) {
  return useQuery({
    queryKey: ["analysis", "cost_per_token", params],
    queryFn: () => analysisApi.costPerToken(params),
  })
}

export function useDormant(params: { period_days?: number } = {}) {
  return useQuery({
    queryKey: ["analysis", "dormant", params],
    queryFn: () => analysisApi.dormant(params),
  })
}

export function useModelSwitch(params: { from?: string; to?: string } = {}) {
  return useQuery({
    queryKey: ["analysis", "model_switch", params],
    queryFn: () => analysisApi.modelSwitch(params),
  })
}

export function useTopDays(params: { from?: string; to?: string; top_n?: number } = {}) {
  return useQuery({
    queryKey: ["analysis", "top_days", params],
    queryFn: () => analysisApi.topDays(params),
  })
}

export function useBudget() {
  return useQuery({
    queryKey: ["analysis", "budget"],
    queryFn: () => analysisApi.budget(),
  })
}
