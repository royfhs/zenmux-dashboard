import { Activity, AlertCircle, CheckCircle, Clock, RefreshCw } from "lucide-react"
import { useState } from "react"
import { useFetchLog, useHealth, useRefresh } from "@/hooks/useHealth"

function fmtDate(iso: string | null | undefined) {
  if (!iso) return "—"
  return new Date(iso + (iso.endsWith("Z") ? "" : "Z")).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })
}

function StatusBadge({ status }: { status: string | null | undefined }) {
  if (!status) return <span className="text-muted-foreground text-xs">—</span>
  const ok = status === "success"
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium border ${
        ok
          ? "bg-green-50 text-green-700 border-green-200"
          : "bg-red-50 text-red-700 border-red-200"
      }`}
    >
      {ok ? <CheckCircle className="size-3" /> : <AlertCircle className="size-3" />}
      {status}
    </span>
  )
}

export function HealthPage() {
  const { data: health, isLoading: healthLoading } = useHealth()
  const { data: logData, isLoading: logLoading, refetch: refetchLog } = useFetchLog(50)
  const refresh = useRefresh()
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null)

  function handleRefresh() {
    refresh.mutate(
      {},
      {
        onSuccess: () => {
          setToast({ msg: "Refresh queued — collection running in background.", ok: true })
          refetchLog()
          setTimeout(() => setToast(null), 4000)
        },
        onError: (err) => {
          setToast({ msg: `Refresh failed: ${err.message}`, ok: false })
          setTimeout(() => setToast(null), 5000)
        },
      }
    )
  }

  const collector = health?.collector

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

      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Collector Health</h1>
          <p className="text-sm text-muted-foreground mt-1">Fetch status and recent collection logs</p>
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

      {/* Status cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl border bg-card p-5 flex gap-4 items-start">
          <div className="rounded-lg bg-muted p-2.5 shrink-0">
            <Clock className="size-5 text-muted-foreground" />
          </div>
          <div className="min-w-0">
            <p className="text-sm text-muted-foreground">Last Fetch</p>
            <p className="text-base font-medium mt-0.5 truncate">
              {healthLoading ? "…" : fmtDate(collector?.last_fetch_at)}
            </p>
          </div>
        </div>

        <div className="rounded-xl border bg-card p-5 flex gap-4 items-start">
          <div className="rounded-lg bg-muted p-2.5 shrink-0">
            <Activity className="size-5 text-muted-foreground" />
          </div>
          <div className="min-w-0">
            <p className="text-sm text-muted-foreground">Last Status</p>
            <div className="mt-1">
              {healthLoading ? (
                <span className="text-muted-foreground text-sm">…</span>
              ) : (
                <StatusBadge status={collector?.last_status} />
              )}
            </div>
          </div>
        </div>

        <div className="rounded-xl border bg-card p-5 flex gap-4 items-start">
          <div className="rounded-lg bg-muted p-2.5 shrink-0">
            <AlertCircle className="size-5 text-muted-foreground" />
          </div>
          <div className="min-w-0">
            <p className="text-sm text-muted-foreground">Recent Errors (last 10)</p>
            <p
              className={`text-2xl font-semibold tracking-tight mt-0.5 ${
                (collector?.recent_errors ?? 0) > 0 ? "text-destructive" : ""
              }`}
            >
              {healthLoading ? "…" : (collector?.recent_errors ?? 0)}
            </p>
          </div>
        </div>
      </div>

      {/* Fetch log table */}
      <div className="rounded-xl border bg-card">
        <div className="px-5 py-4 border-b">
          <h2 className="text-sm font-medium">Recent Fetch Log</h2>
          <p className="text-xs text-muted-foreground mt-0.5">Last 50 collection runs</p>
        </div>
        {logLoading ? (
          <div className="py-12 text-center text-muted-foreground text-sm">Loading…</div>
        ) : (logData?.data ?? []).length === 0 ? (
          <div className="py-12 text-center text-muted-foreground text-sm">
            No fetch logs yet. Run a collection first.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/40 text-muted-foreground text-xs">
                  <th className="px-4 py-2.5 text-left font-medium">Time</th>
                  <th className="px-4 py-2.5 text-left font-medium">Key</th>
                  <th className="px-4 py-2.5 text-left font-medium">Metric</th>
                  <th className="px-4 py-2.5 text-left font-medium">Bucket</th>
                  <th className="px-4 py-2.5 text-left font-medium">Status</th>
                  <th className="px-4 py-2.5 text-right font-medium">Duration</th>
                  <th className="px-4 py-2.5 text-left font-medium">Error</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {logData!.data.map((row) => (
                  <tr key={row.id} className="hover:bg-muted/30 transition-colors">
                    <td className="px-4 py-2.5 whitespace-nowrap text-xs text-muted-foreground font-mono">
                      {fmtDate(row.fetched_at)}
                    </td>
                    <td className="px-4 py-2.5 max-w-[140px]">
                      <span className="truncate block font-medium">{row.label}</span>
                      <span className="text-xs text-muted-foreground font-mono">···{row.key_suffix}</span>
                    </td>
                    <td className="px-4 py-2.5 text-xs text-muted-foreground">{row.metric}</td>
                    <td className="px-4 py-2.5 text-xs text-muted-foreground">{row.bucket_width}</td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={row.status} />
                    </td>
                    <td className="px-4 py-2.5 text-right text-xs text-muted-foreground font-mono">
                      {row.duration_ms != null ? `${row.duration_ms}ms` : "—"}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-destructive max-w-[200px]">
                      <span className="truncate block" title={row.error_msg ?? undefined}>
                        {row.error_msg ?? ""}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
