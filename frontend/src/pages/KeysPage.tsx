import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { AddKeyDialog } from "@/components/keys/AddKeyDialog"
import { EditKeyDialog } from "@/components/keys/EditKeyDialog"
import { DeleteKeyDialog } from "@/components/keys/DeleteKeyDialog"
import { useKeys, useUpdateKey, usePruneKey } from "@/hooks/useKeys"
import type { ApiKey } from "@/lib/api"

function maskedKey(suffix: string) {
  return `••••••${suffix}`
}

function formatBudget(v: number | null) {
  if (v == null) return "—"
  return `$${v.toFixed(2)}`
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  })
}

function EmptyState({ onAdd }: { onAdd: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center py-24 gap-4 text-center">
      <div className="text-4xl">🔑</div>
      <h3 className="text-lg font-semibold">No API Keys yet</h3>
      <p className="text-muted-foreground text-sm max-w-xs">
        Add your first ZenMux API key to start tracking usage and costs.
      </p>
      <Button onClick={onAdd}>Add First Key</Button>
    </div>
  )
}

function PruneButton({ keyId, disabled }: { keyId: number; disabled: boolean }) {
  const { mutateAsync, isPending } = usePruneKey()
  const [result, setResult] = useState<string | null>(null)

  const handlePrune = async () => {
    setResult(null)
    try {
      const res = await mutateAsync(keyId)
      setResult(`Deleted ${res.deleted} rows`)
    } catch {
      setResult("Prune failed")
    }
  }

  if (result) {
    return <span className="text-xs text-muted-foreground">{result}</span>
  }

  return (
    <Button
      variant="ghost"
      size="sm"
      className="text-orange-600 hover:text-orange-700"
      onClick={handlePrune}
      disabled={disabled || isPending}
      title="Delete data before the visible start date"
    >
      {isPending ? "Pruning…" : "Prune"}
    </Button>
  )
}

export function KeysPage() {
  const { data: keys, isLoading, error } = useKeys()
  const { mutate: updateActive } = useUpdateKey()
  const [showAdd, setShowAdd] = useState(false)
  const [editKey, setEditKey] = useState<ApiKey | null>(null)
  const [deleteKey, setDeleteKey] = useState<ApiKey | null>(null)

  if (isLoading) {
    return <div className="py-12 text-center text-muted-foreground">Loading…</div>
  }

  if (error) {
    return (
      <div className="py-12 text-center text-destructive">
        Failed to load keys: {error.message}
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">API Keys</h1>
          <p className="text-muted-foreground text-sm mt-1">
            Manage your ZenMux API keys and usage budgets.
          </p>
        </div>
        <Button onClick={() => setShowAdd(true)}>Add Key</Button>
      </div>

      {!keys?.length ? (
        <EmptyState onAdd={() => setShowAdd(true)} />
      ) : (
        <div className="rounded-lg border overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Label</TableHead>
                <TableHead className="font-mono">Key</TableHead>
                <TableHead>Monthly Budget</TableHead>
                <TableHead>Weekly Budget</TableHead>
                <TableHead>Visible From</TableHead>
                <TableHead>Created</TableHead>
                <TableHead>Active</TableHead>
                <TableHead className="w-36"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {keys.map((key) => (
                <TableRow key={key.id}>
                  <TableCell className="font-medium">{key.label}</TableCell>
                  <TableCell className="font-mono text-muted-foreground">
                    {maskedKey(key.key_suffix)}
                  </TableCell>
                  <TableCell>{formatBudget(key.budget_monthly)}</TableCell>
                  <TableCell>{formatBudget(key.budget_weekly)}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {key.earliest_date ? formatDate(key.earliest_date) : "—"}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {formatDate(key.created_at)}
                  </TableCell>
                  <TableCell>
                    <Switch
                      checked={key.active}
                      onCheckedChange={(checked) =>
                        updateActive({ id: key.id, payload: { active: checked } })
                      }
                      aria-label={`Toggle ${key.label}`}
                    />
                  </TableCell>
                  <TableCell>
                    <div className="flex gap-1 flex-wrap">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setEditKey(key)}
                      >
                        Edit
                      </Button>
                      {key.earliest_date && (
                        <PruneButton keyId={key.id} disabled={false} />
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-destructive hover:text-destructive"
                        onClick={() => setDeleteKey(key)}
                      >
                        Delete
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <AddKeyDialog open={showAdd} onOpenChange={setShowAdd} />
      <EditKeyDialog apiKey={editKey} onOpenChange={(v) => !v && setEditKey(null)} />
      <DeleteKeyDialog apiKey={deleteKey} onOpenChange={(v) => !v && setDeleteKey(null)} />
    </div>
  )
}
