import { useRef, useState } from "react"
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
import { useCreateKey } from "@/hooks/useKeys"

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function AddKeyDialog({ open, onOpenChange }: Props) {
  const [label, setLabel] = useState("")
  const [apiKey, setApiKey] = useState("")
  const [budgetMonthly, setBudgetMonthly] = useState("")
  const [budgetWeekly, setBudgetWeekly] = useState("")
  const [earliestDate, setEarliestDate] = useState("")
  const [error, setError] = useState<string | null>(null)
  const { mutateAsync, isPending } = useCreateKey()
  const formRef = useRef<HTMLFormElement>(null)

  const reset = () => {
    setLabel("")
    setApiKey("")
    setBudgetMonthly("")
    setBudgetWeekly("")
    setEarliestDate("")
    setError(null)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!label.trim() || !apiKey.trim()) return
    setError(null)
    try {
      await mutateAsync({
        label: label.trim(),
        api_key: apiKey.trim(),
        budget_monthly: budgetMonthly ? parseFloat(budgetMonthly) : null,
        budget_weekly: budgetWeekly ? parseFloat(budgetWeekly) : null,
        earliest_date: earliestDate || null,
      })
      reset()
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add key")
    }
  }

  const handleOpenChange = (v: boolean) => {
    if (!v) reset()
    onOpenChange(v)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add API Key</DialogTitle>
        </DialogHeader>
        <form ref={formRef} onSubmit={handleSubmit} className="grid gap-4 py-2">
          <div className="grid gap-1.5">
            <Label htmlFor="add-label">Label *</Label>
            <Input
              id="add-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="My key"
              required
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="add-api-key">API Key *</Label>
            <Input
              id="add-api-key"
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="sk-..."
              autoComplete="off"
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="add-budget-monthly">Monthly Budget ($)</Label>
              <Input
                id="add-budget-monthly"
                type="number"
                min="0"
                step="0.01"
                value={budgetMonthly}
                onChange={(e) => setBudgetMonthly(e.target.value)}
                placeholder="Optional"
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="add-budget-weekly">Weekly Budget ($)</Label>
              <Input
                id="add-budget-weekly"
                type="number"
                min="0"
                step="0.01"
                value={budgetWeekly}
                onChange={(e) => setBudgetWeekly(e.target.value)}
                placeholder="Optional"
              />
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="add-earliest-date">Visible Start Date</Label>
            <Input
              id="add-earliest-date"
              type="date"
              value={earliestDate}
              onChange={(e) => setEarliestDate(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Only show data from this date onward. Use this to hide abnormal data from before a known date.
            </p>
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isPending || !label.trim() || !apiKey.trim()}>
              {isPending ? "Adding…" : "Add Key"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
