import { useQuery } from "@tanstack/react-query"
import { analyticsApi, type BucketType, type MetricType, type OverviewParams } from "@/lib/api"

export function useOverview(params: OverviewParams = {}) {
  return useQuery({
    queryKey: ["overview", params],
    queryFn: () => analyticsApi.overview(params),
  })
}

export function useOverviewModels(params: OverviewParams & { top_n?: number } = {}) {
  return useQuery({
    queryKey: ["overview-models", params],
    queryFn: () => analyticsApi.overviewModels(params),
  })
}

export function useOverviewKeyShare(params: OverviewParams = {}) {
  return useQuery({
    queryKey: ["overview-key-share", params],
    queryFn: () => analyticsApi.overviewKeyShare(params),
  })
}

interface TrendParams {
  metric?: MetricType
  bucket_width?: BucketType
  from?: string
  to?: string
}

export function useKeyTrend(keyId: number, params: TrendParams = {}) {
  return useQuery({
    queryKey: ["key-trend", keyId, params],
    queryFn: () => analyticsApi.keyTrend(keyId, params),
    enabled: keyId > 0,
  })
}

interface ModelsParams {
  metric?: MetricType
  bucket_width?: BucketType
  from?: string
  to?: string
  top_n?: number
}

export function useKeyModels(keyId: number, params: ModelsParams = {}) {
  return useQuery({
    queryKey: ["key-models", keyId, params],
    queryFn: () => analyticsApi.keyModels(keyId, params),
    enabled: keyId > 0,
  })
}
