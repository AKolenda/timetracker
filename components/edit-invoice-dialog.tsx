"use client"

import { useState } from "react"
import { addDays, differenceInCalendarDays, format, parseISO } from "date-fns"
import { ChevronDown, Loader2, RotateCcw, Rows3, Sparkles, Trash2, Ungroup } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { invoiceStatusLabels } from "@/components/status-badge"
import { formatCurrency } from "@/lib/format"
import { INVOICE_CURRENCY, formatWithCode, secondaryTotal } from "@/lib/invoice-currency"
import { cents, isDiscountLine, lineProject, mergeLines, spreadOverLines, type InvoiceLineChanges } from "@/lib/invoice-lines"
import type { Invoice, InvoiceLineItem } from "@/lib/types"
import { cn } from "@/lib/utils"

/** What the dialog saves. `lines` is set only when the amounts changed. */
export type InvoiceEdit = {
  updates: Partial<Invoice> & Pick<Invoice, "status">
  lines: InvoiceLineChanges | null
}

/** Lines to bill as one; `label` leaves out the project and dates, which are added around it. */
type Group = { key: string; label: string; ids: string[] }

const amountOf = (text: string) => {
  const value = Number.parseFloat(text)
  return Number.isFinite(value) ? cents(value) : null
}

function EditForm({ invoice, entryDates, onClose, onSave }: { invoice: Invoice; entryDates: Map<string, string>; onClose: () => void; onSave: (edit: InvoiceEdit, resend: boolean) => Promise<boolean> }) {
  const [status, setStatus] = useState(invoice.status)
  const [dueDays, setDueDays] = useState(() => String(Math.max(0, differenceInCalendarDays(parseISO(invoice.dueDate), parseISO(invoice.issueDate)))))
  const [notes, setNotes] = useState(invoice.notes)
  const [taxText, setTaxText] = useState(String(invoice.tax))
  // A total typed here holds while lines and tax change; until then the total follows them.
  const [totalText, setTotalText] = useState<string | null>(null)
  // How a typed total is reached: fewer hours on each line, or a line that takes the difference off.
  const [method, setMethod] = useState<"hours" | "discount">(invoice.lineItems.some((line) => line.type === "time" && line.amount > 0) ? "hours" : "discount")
  const [removed, setRemoved] = useState<Set<string>>(new Set())
  const [groups, setGroups] = useState<Group[]>([])
  const [names, setNames] = useState<Map<string, string>>(new Map())
  const [grouping, setGrouping] = useState(false)
  const [saving, setSaving] = useState<"save" | "resend" | null>(null)
  const [submitted, setSubmitted] = useState(false)

  const paid = invoice.status === "paid"
  const issued = invoice.status === "sent" || invoice.status === "overdue"
  const lines = invoice.lineItems.filter((line) => !isDiscountLine(line))
  const savedDiscount = cents(-invoice.lineItems.filter(isDiscountLine).reduce((sum, line) => sum + line.amount, 0))
  const removedAmount = lines.filter((line) => removed.has(line.id)).reduce((sum, line) => sum + line.amount, 0)
  // From the lines rather than the saved subtotal, so a save that stopped halfway is put right by the next one.
  const full = cents((lines.length ? lines.reduce((sum, line) => sum + line.amount, 0) : invoice.subtotal + savedDiscount) - removedAmount)
  const tax = amountOf(taxText) ?? 0
  const typedTotal = totalText === null ? null : amountOf(totalText)
  const kept = lines.filter((line) => !removed.has(line.id))
  const expenses = cents(kept.filter((line) => line.type === "expense").reduce((sum, line) => sum + line.amount, 0))
  const hasTime = kept.some((line) => line.type === "time" && line.amount > 0)
  const byHours = totalText !== null && method === "hours" && hasTime
  const discount = byHours ? 0 : totalText === null ? Math.min(savedDiscount, Math.max(0, full)) : cents(full + tax - (typedTotal ?? 0))
  const total = totalText === null ? cents(full - discount + tax) : typedTotal ?? 0
  const byId = new Map(lines.map((line) => [line.id, line]))
  const grouped = new Set(groups.flatMap((group) => group.ids))
  const loose = lines.filter((line) => !grouped.has(line.id))
  const plain = groups.map((group) => {
    const members = group.ids.map((id) => byId.get(id)!)
    const dates = members.flatMap((line) => [line.sourceId, ...(line.sourceIds ?? [])]).flatMap((id) => (id && entryDates.get(id)) || [])
    return mergeLines(members, group.label.trim(), dates)
  })
  // Every time line that stays, grouped ones first, at the hours the typed total leaves for it.
  const looseTime = loose.filter((line) => line.type === "time" && !removed.has(line.id))
  const timeTarget = cents((typedTotal ?? 0) - tax - expenses)
  const billedLines = byHours ? spreadOverLines([...plain, ...looseTime], timeTarget) : [...plain, ...looseTime]
  const merged = groups.map((group, index) => ({ group, line: billedLines[index] }))
  const looseBilled = new Map(looseTime.map((line, index) => [line.id, billedLines[groups.length + index]]))
  const renamed = (line: InvoiceLineItem) => (names.get(line.id) ?? line.description).trim()
  // Lines saved again on their own: a new name, or fewer hours.
  const rewritten = loose.filter((line) => !removed.has(line.id) && (renamed(line) !== line.description || (looseBilled.get(line.id) ?? line).amount !== line.amount))
  const hoursOf = (list: { quantity: number }[]) => cents(list.reduce((sum, line) => sum + line.quantity, 0))
  // One line can only show one project and one rate.
  const groupable = looseTime
  const linesChanged = removed.size > 0 || discount !== savedDiscount || groups.length > 0 || rewritten.length > 0
  const amountsChanged = linesChanged || total !== invoice.total
  const secondary = secondaryTotal({ ...invoice, total }, null, null, null)

  const days = Number.parseInt(dueDays, 10)
  const dueError = !Number.isFinite(days) || days < 0 ? "Enter 0 or more days" : null
  const totalError = totalText === null ? null
    : typedTotal === null || typedTotal < 0 ? "Enter an amount of 0 or more"
      : byHours ? (timeTarget <= 0 ? `Expenses and tax alone are ${formatCurrency(expenses + tax)}` : null)
      : discount < 0 ? `The lines and tax add up to ${formatCurrency(full + tax)}, so the total can't be higher`
        : discount > full ? `Tax alone is ${formatCurrency(tax)}. Lower it first` : null
  const linesError = lines.length > 0 && removed.size === lines.length ? "Keep at least one line, or delete the invoice" : groups.some((group) => !group.label.trim()) || loose.some((line) => !removed.has(line.id) && names.get(line.id)?.trim() === "") ? "Give every line a name" : null

  /** Splits a suggested group where its lines differ in project or rate, and leaves single lines alone. */
  function addGroups(suggested: { label: string; ids: string[] }[]) {
    const next = suggested.flatMap(({ label, ids }) => {
      const alike = new Map<string, InvoiceLineItem[]>()
      for (const id of ids) {
        const line = groupable.find((item) => item.id === id)
        if (!line) continue
        const key = `${lineProject(line)}|${line.unitPrice}`
        alike.set(key, [...(alike.get(key) ?? []), line])
      }
      return [...alike.values()].filter((members) => members.length > 1).map((members) => ({ key: crypto.randomUUID(), label, ids: members.map((line) => line.id) }))
    })
    if (!next.length) toast.error("These lines can't be grouped", { description: "Only time in the same project and at the same rate fits on one line." })
    setGroups((current) => [...current, ...next])
  }

  async function groupWithAi() {
    setGrouping(true)
    try {
      const response = await fetch("/api/group-invoice-lines", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lines: groupable.map((line) => ({ id: line.id, description: line.description, quantity: line.quantity })) }),
      })
      const body = await response.json().catch(() => null) as { groups?: { label: string; ids: string[] }[]; error?: string } | null
      if (!response.ok || !body?.groups) throw new Error(body?.error || "The AI didn't answer. Try again.")
      addGroups(body.groups)
    } catch (error) {
      toast.error("Couldn't group the lines", { description: error instanceof Error ? error.message : undefined })
    } finally {
      setGrouping(false)
    }
  }

  function toggleLine(id: string) {
    setRemoved((current) => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }

  async function save(resend: boolean) {
    setSubmitted(true)
    if (dueError || totalError || linesError) {
      document.getElementById(dueError ? "edit-due" : totalError ? "edit-total" : "edit-lines")?.focus()
      return
    }
    setSaving(resend ? "resend" : "save")
    const saved = await onSave({
      updates: {
        status,
        notes,
        dueDate: format(addDays(parseISO(invoice.issueDate), days), "yyyy-MM-dd"),
        ...(paid ? {} : { tax, subtotal: cents(total - tax), total }),
      },
      lines: linesChanged ? { removeIds: [...removed], merge: [
        ...merged.map(({ group, line }) => ({ ids: group.ids, line })),
        ...rewritten.map((line) => {
          const { quantity, unitPrice, amount, type, sourceId, sourceIds } = looseBilled.get(line.id) ?? line
          return { ids: [line.id], line: { description: renamed(line), quantity, unitPrice, amount, type, sourceId, sourceIds } }
        }),
      ], discount } : null,
    }, resend)
    if (!saved) setSaving(null)
  }

  return <>
    <div className="grid min-h-0 gap-4 overflow-y-auto overscroll-contain px-4 py-4">
      {!paid && <div className="grid gap-2">
        <Label htmlFor="edit-total">Total ({INVOICE_CURRENCY})</Label>
        <Input
          id="edit-total"
          data-testid="edit-invoice-total"
          type="number"
          inputMode="decimal"
          min="0"
          step="0.01"
          value={totalText ?? total.toFixed(2)}
          onChange={(event) => setTotalText(event.target.value)}
          aria-invalid={Boolean(totalError) || undefined}
          aria-describedby="edit-total-hint"
          className="h-11 text-lg! font-semibold tabular-nums"
        />
        <p id="edit-total-hint" role={totalError ? "alert" : undefined} className={cn("text-xs", totalError ? "text-destructive" : "text-muted-foreground")}>
          {totalError ?? <>
            {byHours && !totalError ? <>Bills <span className="text-foreground tabular-nums">{hoursOf(billedLines)} h</span> instead of <span className="tabular-nums">{hoursOf([...plain, ...looseTime])} h</span>.</> : discount > 0 ? <>Takes <span className="text-foreground tabular-nums">{formatCurrency(discount)}</span> off as a Discount line.</> : "Type a new total to change it."}
            {secondary && <> Clients paying in {secondary.currency} owe <span className="text-foreground tabular-nums">{formatWithCode(secondary.amount, secondary.currency)}</span>, at the rate this was sent with.</>}
          </>}
        </p>
        {totalText !== null && hasTime && <div role="group" aria-label="How to reach this total" className="flex rounded-md border p-0.5">
          {([["hours", "Fewer hours"], ["discount", "Discount line"]] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={method === value} onClick={() => setMethod(value)} className={cn("h-7 flex-1 cursor-pointer rounded-[4px] px-2 text-xs focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:h-11", method === value ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:text-foreground")}>{label}</button>)}
        </div>}
      </div>}

      {!paid && lines.length > 0 && <section aria-labelledby="edit-lines" className="grid gap-2">
        <div className="flex min-h-7 items-center gap-2">
          <h3 id="edit-lines" tabIndex={-1} className="min-w-0 flex-1 text-sm font-medium outline-none">Lines <span className="font-normal text-muted-foreground tabular-nums">{groups.length + loose.length}</span></h3>
          {groupable.length > 1 && <DropdownMenu>
            <DropdownMenuTrigger asChild><Button type="button" variant="outline" size="sm" data-testid="group-lines" disabled={grouping}>{grouping ? <Loader2 className="animate-spin" /> : <Rows3 />}{grouping ? "Grouping…" : "Group"}<ChevronDown /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuItem className="pointer-coarse:min-h-11" onSelect={() => void groupWithAi()}><Sparkles className="size-4" />A few lines, by kind of work</DropdownMenuItem>
              <DropdownMenuItem className="pointer-coarse:min-h-11" onSelect={() => addGroups([{ label: "Development work", ids: groupable.map((line) => line.id) }])}><Rows3 className="size-4" />One line</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>}
        </div>
        <ul className="max-h-72 overflow-y-auto overscroll-contain rounded-md border">
          {merged.map(({ group, line }) => <li key={group.key} data-testid="grouped-line" className="flex min-h-11 items-center gap-2 border-b bg-primary/[0.05] py-1.5 pr-1.5 pl-2 last:border-b-0">
            <div className="min-w-0 flex-1">
              <Input aria-label="Line name" value={group.label} maxLength={90} aria-invalid={!group.label.trim() || undefined} onChange={(event) => setGroups((current) => current.map((item) => (item.key === group.key ? { ...item, label: event.target.value } : item)))} className="h-7 bg-transparent px-1.5 pointer-coarse:h-10 dark:bg-transparent" />
              <p className="mt-0.5 truncate px-1.5 text-xs text-muted-foreground tabular-nums" title={line.description}>{line.quantity} h × {formatCurrency(line.unitPrice)} · {group.ids.length} lines{/\([^()]+\)$/.exec(line.description)?.[0] ? ` · ${/\(([^()]+)\)$/.exec(line.description)![1]}` : ""}</p>
            </div>
            <span className="shrink-0 text-sm tabular-nums">{formatCurrency(line.amount)}</span>
            <Button type="button" variant="ghost" size="icon-xs" aria-label={`Ungroup ${group.label}`} title="Ungroup" onClick={() => setGroups((current) => current.filter((item) => item.key !== group.key))}><Ungroup /></Button>
          </li>)}
          {loose.map((line) => {
            const off = removed.has(line.id)
            const billed = looseBilled.get(line.id) ?? line
            return <li key={line.id} className="flex min-h-11 items-center gap-2 border-b py-1.5 pr-1.5 pl-2 last:border-b-0">
              <div className={cn("min-w-0 flex-1", off && "text-muted-foreground line-through")}>
                {off
                  ? <p className="truncate px-1.5 text-sm" title={line.description}>{line.description}</p>
                  : <Input aria-label="Line name" title={names.get(line.id) ?? line.description} value={names.get(line.id) ?? line.description} maxLength={200} onChange={(event) => setNames((current) => new Map(current).set(line.id, event.target.value))} className="h-7 truncate border-transparent bg-transparent px-1.5 shadow-none hover:border-input pointer-coarse:h-10 dark:bg-transparent" />}
                {line.type === "time" && <p className="px-1.5 text-xs text-muted-foreground tabular-nums">{billed.quantity} h × {formatCurrency(line.unitPrice)}</p>}
              </div>
              <span className={cn("shrink-0 text-sm tabular-nums", off && "text-muted-foreground line-through")}>{formatCurrency(billed.amount)}</span>
              <Button type="button" variant="ghost" size="icon-xs" aria-label={`${off ? "Put back" : "Remove"} ${line.description}`} title={off ? "Put back" : "Remove"} className={off ? undefined : "text-muted-foreground hover:text-destructive"} onClick={() => toggleLine(line.id)}>{off ? <RotateCcw /> : <Trash2 />}</Button>
            </li>
          })}
        </ul>
        {(removed.size > 0 || linesError) && <p role={submitted && linesError ? "alert" : undefined} className={cn("text-xs", linesError ? "text-destructive" : "text-muted-foreground")}>{linesError ?? "Removed work goes back to your uninvoiced time, so the next invoice can bill it. To charge less for good, lower the total instead."}</p>}
      </section>}
      {paid && <p className="rounded-md bg-muted/50 p-3 text-sm text-muted-foreground">This invoice is paid, so its amounts can&apos;t change. Total <span className="text-foreground tabular-nums">{formatCurrency(invoice.total)}</span>.</p>}

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        {!paid && <div className="grid content-start gap-2">
          <Label htmlFor="edit-tax">Tax amount</Label>
          <Input id="edit-tax" type="number" inputMode="decimal" min="0" step="0.01" value={taxText} onChange={(event) => setTaxText(event.target.value)} />
        </div>}
        <div className="grid content-start gap-2">
          <Label htmlFor="edit-due">Due in (days)</Label>
          <Input id="edit-due" type="number" min="0" value={dueDays} onChange={(event) => setDueDays(event.target.value)} aria-invalid={(submitted && Boolean(dueError)) || undefined} aria-describedby="edit-due-hint" />
          <p id="edit-due-hint" className={cn("text-xs", submitted && dueError ? "text-destructive" : "text-muted-foreground")}>{submitted && dueError ? dueError : dueDays === "0" ? "Due on receipt" : "0 is due on receipt"}</p>
        </div>
        <div className="grid content-start gap-2 max-sm:col-span-2">
          <Label htmlFor="edit-status">Status</Label>
          <Select value={status} onValueChange={(value) => setStatus(value as Invoice["status"])}>
            <SelectTrigger id="edit-status" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>{(Object.keys(invoiceStatusLabels) as Invoice["status"][]).map((value) => <SelectItem key={value} value={value}>{invoiceStatusLabels[value]}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="edit-notes">Notes</Label>
        <Textarea id="edit-notes" value={notes} onChange={(event) => setNotes(event.target.value)} rows={2} />
      </div>
      {issued && amountsChanged && <p className="text-xs text-muted-foreground">Your client still has the old invoice. Save and reissue opens the email so you can check it before it goes out.</p>}
    </div>
    <DialogFooter className="mx-0 mb-0 shrink-0 border-t px-4 py-3">
      <DialogClose asChild><Button variant="outline" onClick={onClose}>Cancel</Button></DialogClose>
      <Button variant={issued && amountsChanged ? "outline" : "default"} disabled={saving !== null} onClick={() => void save(false)}>{saving === "save" && <Loader2 className="animate-spin" />}Save</Button>
      {issued && amountsChanged && status !== "paid" && status !== "draft" && <Button disabled={saving !== null} onClick={() => void save(true)}>{saving === "resend" && <Loader2 className="animate-spin" />}Save and reissue…</Button>}
    </DialogFooter>
  </>
}

/** Edits an invoice. Until it is paid its total can be lowered and its lines grouped or taken off, even after it was sent. */
export function EditInvoiceDialog({ invoice, entryDates, onClose, onSave }: { invoice: Invoice | null; /** Time entry id to its date, for naming grouped lines. */ entryDates: Map<string, string>; onClose: () => void; onSave: (invoice: Invoice, edit: InvoiceEdit, resend: boolean) => Promise<boolean> }) {
  // A failed save may have gone through in part, so the form starts again from what the database has now.
  const [attempt, setAttempt] = useState(0)
  return <Dialog open={invoice !== null} onOpenChange={(open) => { if (!open) onClose() }}>
    <DialogContent data-testid="edit-invoice" className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
      <DialogHeader className="shrink-0 border-b px-4 py-3 pr-12 text-left">
        <DialogTitle>Edit {invoice?.invoiceNumber}</DialogTitle>
        <DialogDescription className="sr-only">Change this invoice&apos;s total, lines, due date, status and notes.</DialogDescription>
      </DialogHeader>
      {invoice && <EditForm key={`${invoice.id}-${attempt}`} invoice={invoice} entryDates={entryDates} onClose={onClose} onSave={async (edit, resend) => {
        const saved = await onSave(invoice, edit, resend)
        if (!saved) setAttempt((count) => count + 1)
        return saved
      }} />}
    </DialogContent>
  </Dialog>
}
