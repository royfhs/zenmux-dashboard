import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { healthApi, type RefreshRequest } from "@/lib/api"

export function useHealth() {
  return useQuery({
    queryKey: ["health"],
    queryFn: healthApi.health,
    refetchInterval: 30_000,
  })
}

export function useFetchLog(limit = 50) {
  return useQuery({
    queryKey: ["fetch-log", limit],
    queryFn: () => healthApi.fetchLog(limit),
  })
}

export function useRefresh() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: RefreshRequest = {}) => healthApi.refresh(body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["overview"] })
      qc.invalidateQueries({ queryKey: ["health"] })
      qc.invalidateQueries({ queryKey: ["fetch-log"] })
    },
  })
}
