import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { useUpdateKey, usePruneKey } from "@/hooks/useKeys"
import type { ApiKey } from "@/lib/api"

interface Props {
  apiKey: ApiKey | null
  onOpenChange: (open: boolean) => void
}

export function EditKeyDialog({ apiKey, onOpenChange }: Props) {
  const [label, setLabel] = useState("")
  const [budgetMonthly, setBudgetMonthly] = useState("")
  const [budgetWeekly, setBudgetWeekly] = useState("")
  const [active, setActive] = useState(true)
  const [earliestDate, setEarliestDate] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [prunePrompt, setPrunePrompt] = useState(false)
  const [pruneResult, setPruneResult] = useState<string | null>(null)
  const { mutateAsync, isPending } = useUpdateKey()
  const { mutateAsync: pruneAsync, isPending: isPruning } = usePruneKey()

  useEffect(() => {
    if (apiKey) {
      setLabel(apiKey.label)
      setBudgetMonthly(apiKey.budget_monthly?.toString() ?? "")
      setBudgetWeekly(apiKey.budget_weekly?.toString() ?? "")
      setActive(apiKey.active)
      setEarliestDate(apiKey.earliest_date ?? "")
      setError(null)
      setPrunePrompt(false)
      setPruneResult(null)
    }
  }, [apiKey])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!apiKey || !label.trim()) return
    setError(null)
    const prevEarliestDate = apiKey.earliest_date
    const newEarliestDate = earliestDate || null
    try {
      await mutateAsync({
        id: apiKey.id,
        payload: {
          label: label.trim(),
          budget_monthly: budgetMonthly ? parseFloat(budgetMonthly) : null,
          budget_weekly: budgetWeekly ? parseFloat(budgetWeekly) : null,
          active,
          earliest_date: newEarliestDate,
        },
      })
      // If earliest_date was set or changed, prompt user to prune old data
      if (newEarliestDate && newEarliestDate !== prevEarliestDate) {
        setPrunePrompt(true)
        setPruneResult(null)
      } else {
        onOpenChange(false)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update key")
    }
  }

  const handlePrune = async () => {
    if (!apiKey) return
    try {
      const result = await pruneAsync(apiKey.id)
      setPruneResult(`Deleted ${result.deleted} row(s) before ${earliestDate}.`)
    } catch (err) {
      setPruneResult(err instanceof Error ? err.message : "Prune failed")
    }
  }

  const handleClose = () => {
    setPrunePrompt(false)
    setPruneResult(null)
    onOpenChange(false)
  }

  return (
    <Dialog open={!!apiKey} onOpenChange={(v) => !v && handleClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit Key</DialogTitle>
        </DialogHeader>
        {prunePrompt ? (
          <div className="grid gap-4 py-2">
            <p className="text-sm">
              Visible start date updated to <strong>{earliestDate}</strong>. Would you like to delete
              existing data before this date?
            </p>
            {pruneResult && (
              <p className="text-sm text-muted-foreground">{pruneResult}</p>
            )}
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={handleClose}>
                Skip
              </Button>
              <Button
                variant="destructive"
                onClick={handlePrune}
                disabled={isPruning || pruneResult !== null}
              >
                {isPruning ? "Pruning…" : "Prune Old Data"}
              </Button>
              {pruneResult && (
                <Button onClick={handleClose}>Done</Button>
              )}
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="grid gap-4 py-2">
            <div className="grid gap-1.5">
              <Label htmlFor="edit-label">Label *</Label>
              <Input
                id="edit-label"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                required
              />
            </div>
            <div className="grid gap-1.5">
              <Label>API Key</Label>
              <Input
                value={`••••••••${apiKey?.key_suffix ?? ""}`}
                disabled
                className="font-mono"
              />
              <p className="text-xs text-muted-foreground">API key cannot be changed after creation</p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="edit-budget-monthly">Monthly Budget ($)</Label>
                <Input
                  id="edit-budget-monthly"
                  type="number"
                  min="0"
                  step="0.01"
                  value={budgetMonthly}
                  onChange={(e) => setBudgetMonthly(e.target.value)}
                  placeholder="None"
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="edit-budget-weekly">Weekly Budget ($)</Label>
                <Input
                  id="edit-budget-weekly"
                  type="number"
                  min="0"
                  step="0.01"
                  value={budgetWeekly}
                  onChange={(e) => setBudgetWeekly(e.target.value)}
                  placeholder="None"
                />
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="edit-earliest-date">Visible Start Date</Label>
              <Input
                id="edit-earliest-date"
                type="date"
                value={earliestDate}
                onChange={(e) => setEarliestDate(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Hide data before this date. After saving, you can optionally prune existing rows.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Switch
                id="edit-active"
                checked={active}
                onCheckedChange={setActive}
              />
              <Label htmlFor="edit-active">Active</Label>
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => handleClose()}>
                Cancel
              </Button>
              <Button type="submit" disabled={isPending || !label.trim()}>
                {isPending ? "Saving…" : "Save Changes"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
