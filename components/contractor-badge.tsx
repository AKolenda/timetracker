import { contractorName, isContractorEntry } from "@/lib/contractor"
import { cn } from "@/lib/utils"

/** Marks hours that came from the contractor's own site; nothing on your own entries. */
export function ContractorBadge({ entry, className }: { entry: { id: string }; className?: string }) {
  if (!isContractorEntry(entry)) return null
  return <span data-testid="contractor-badge" title={`${contractorName} logged this on their own site`} className={cn("inline-flex h-5 shrink-0 items-center rounded-md bg-info/10 px-1.5 text-xs font-medium whitespace-nowrap text-info", className)}>{contractorName}</span>
}
