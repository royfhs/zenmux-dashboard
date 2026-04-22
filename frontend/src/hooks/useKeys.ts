import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { keysApi, type KeyCreate, type KeyUpdate } from "@/lib/api"

const KEYS_KEY = ["keys"] as const

export function useKeys() {
  return useQuery({ queryKey: KEYS_KEY, queryFn: keysApi.list })
}

export function useCreateKey() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (payload: KeyCreate) => keysApi.create(payload),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEYS_KEY }),
  })
}

export function useUpdateKey() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, payload }: { id: number; payload: KeyUpdate }) =>
      keysApi.update(id, payload),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEYS_KEY }),
  })
}

export function useDeleteKey() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => keysApi.delete(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEYS_KEY }),
  })
}

export function usePruneKey() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => keysApi.prune(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEYS_KEY }),
  })
}
