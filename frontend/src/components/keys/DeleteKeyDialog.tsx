import { useState } from "react"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { useDeleteKey } from "@/hooks/useKeys"
import type { ApiKey } from "@/lib/api"

interface Props {
  apiKey: ApiKey | null
  onOpenChange: (open: boolean) => void
}

export function DeleteKeyDialog({ apiKey, onOpenChange }: Props) {
  const [error, setError] = useState<string | null>(null)
  const { mutateAsync, isPending } = useDeleteKey()

  const handleConfirm = async () => {
    if (!apiKey) return
    setError(null)
    try {
      await mutateAsync(apiKey.id)
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete key")
    }
  }

  return (
    <AlertDialog open={!!apiKey} onOpenChange={(v) => !v && onOpenChange(false)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete API Key</AlertDialogTitle>
          <AlertDialogDescription className="space-y-2">
            <span>
              Are you sure you want to delete <strong>{apiKey?.label}</strong>?
            </span>
            <span className="block font-semibold text-destructive">
              ⚠️ This will permanently delete all historical usage data (timeseries and fetch logs) associated with this key.
            </span>
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && <p className="text-sm text-destructive px-6">{error}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isPending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={handleConfirm}
            disabled={isPending}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            {isPending ? "Deleting…" : "Delete Key"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
