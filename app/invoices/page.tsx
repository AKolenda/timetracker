"use client"

import Link from "next/link"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  Plus,
  Copy,
  ExternalLink,
  Send,
  Trash2,
  FileText,
  Eye,
  Pencil,
  Download,
  Loader2,
  Check,
  ChevronDown,
  MoreHorizontal,
  Search,
  Sparkles,
} from "lucide-react"
import { toast } from "sonner"
import { addDays, format, parseISO } from "date-fns"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogDescription,
  DialogTitle,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog"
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
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Separator } from "@/components/ui/separator"
import { Checkbox } from "@/components/ui/checkbox"
import { EditInvoiceDialog, type InvoiceEdit } from "@/components/edit-invoice-dialog"
import { InvoiceEstimateRow, InvoiceEstimatePreview } from "@/components/invoice-estimates"
import { buildInvoiceEstimates, invoicedSourceIds, type InvoiceEstimate } from "@/lib/invoice-estimates"
import { timeLineItem } from "@/lib/invoice-lines"
import { afterCapStart, entryLabels, fitToCap, invoiceCap, invoiceTimeLines, shortTimeLines, withLabels, type InvoiceCap } from "@/lib/invoice-limits"
import { billedSeconds } from "@/lib/billing"
import { ContractorBadge } from "@/components/contractor-badge"
import { PageHeader } from "@/components/page-header"
import { HeaderSearch } from "@/components/header-search"
import { SheetAction } from "@/components/more-sheet"
import {
  InvoiceStatusBadge,
  invoiceStatusDots,
  invoiceStatusLabels,
  invoiceStatusStyles,
} from "@/components/status-badge"
import { applyEmailTemplateVariables } from "@/lib/email-template"
import { useStore } from "@/lib/store"
import { useMoney } from "@/lib/display-currency"
import { formatCurrency, formatHours } from "@/lib/format"
import {
  INVOICE_CURRENCY,
  convertAmount,
  formatRateDate,
  formatWithCode,
  needsFxLock,
  secondaryCurrencyFor,
  secondaryTotal,
  toFxLock,
  type ExchangeQuote,
  type FxLock,
} from "@/lib/invoice-currency"
import { fetchQuote, useExchangeRate } from "@/lib/use-exchange-rate"
import { gstLockToIssue, invoiceGst, type GstLock } from "@/lib/invoice-gst"
import { buildInvoiceDocument } from "@/lib/invoice-document"
import { InvoiceDocumentView } from "@/components/invoice-document"
import { cn } from "@/lib/utils"
import type { Client, Invoice, InvoiceLineItem, Settings, TimeEntry, Expense } from "@/lib/types"

const STATUS_OPTIONS = Object.keys(invoiceStatusLabels) as Invoice["status"][]

function invoiceDueLabel(invoice: Invoice): string {
  return invoice.dueDate === invoice.issueDate
    ? "Due on receipt"
    : format(parseISO(invoice.dueDate), "MMM d, yyyy")
}

/** "Nov 28" this year, "Nov 28, 2025" otherwise, for compact phone rows. */
function shortDate(iso: string): string {
  const date = parseISO(iso)
  return format(date, date.getFullYear() === new Date().getFullYear() ? "MMM d" : "MMM d, yyyy")
}

/** "1 reminder · Dec 7" while an invoice is unpaid and has been chased. */
function reminderLabel(invoice: Invoice): string | null {
  const count = invoice.reminderCount ?? 0
  if (!count || invoice.status === "paid" || !invoice.lastReminderAt) return null
  return `${count} ${count === 1 ? "reminder" : "reminders"} · ${shortDate(invoice.lastReminderAt)}`
}

function isPastDue(invoice: Invoice): boolean {
  if (invoice.status === "paid") return false
  if (invoice.dueDate === invoice.issueDate) return false
  return parseISO(invoice.dueDate).getTime() < Date.now()
}

/** The extra currency this invoice's client is offered, if any. */
function invoiceSecondaryCurrency(client: Client | undefined, settings: Settings) {
  return secondaryCurrencyFor(client?.showSecondaryCurrency, settings.secondaryRemittance)
}

/** The converted amount stored on an issued invoice, for list rows. */
function lockedSecondaryLabel(invoice: Invoice): string | null {
  const locked = secondaryTotal(invoice, null, null, null)
  return locked ? formatWithCode(locked.amount, locked.currency) : null
}

/** Inline message under a field; its id is what the field's aria-describedby points at. */
function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null
  return (
    <p id={id} tabIndex={-1} className="text-xs text-destructive outline-none">
      {message}
    </p>
  )
}

function invalidProps(id: string, message?: string) {
  return {
    "aria-invalid": !!message || undefined,
    "aria-describedby": message ? `${id}-error` : undefined,
  }
}

function StatusMenu({
  invoice,
  onChange,
  className,
}: {
  invoice: Invoice
  onChange: (status: Invoice["status"]) => void
  className?: string
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Change status for ${invoice.invoiceNumber}`}
          className={cn(
            "inline-flex h-6 pointer-coarse:h-9 items-center gap-1.5 rounded-md pr-1.5 pl-2 text-xs font-medium whitespace-nowrap transition-colors hover:ring-1 hover:ring-border focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
            invoiceStatusStyles[invoice.status],
            className
          )}
        >
          <span
            aria-hidden
            className={cn("size-1.5 rounded-full", invoiceStatusDots[invoice.status])}
          />
          {invoiceStatusLabels[invoice.status]}
          <ChevronDown className="size-3 opacity-60" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-36">
        {STATUS_OPTIONS.map((status) => (
          <DropdownMenuItem
            key={status}
            className="max-sm:min-h-11"
            onClick={() => status !== invoice.status && onChange(status)}
          >
            <span aria-hidden className={cn("size-2 rounded-full", invoiceStatusDots[status])} />
            {invoiceStatusLabels[status]}
            {status === invoice.status && (
              <Check className="ml-auto size-3.5 opacity-60" />
            )}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function wiseAmount(invoice: Invoice) {
  if (invoice.status !== "sent" && invoice.status !== "overdue") return null
  const total = secondaryTotal(invoice, null, null, null)
  return total?.currency === "AUD" && Number.isFinite(total.amount) && total.amount > 0
    ? total.amount.toFixed(2)
    : null
}

function WiseRequest({ invoice, clientName, onClose }: {
  invoice: Invoice
  clientName: string
  onClose: () => void
}) {
  const key = `wise-tag:${invoice.clientId}`
  const [tag, setTag] = useState(() => localStorage.getItem(key) ?? "")
  const amount = wiseAmount(invoice)!
  const reference = invoice.invoiceNumber

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value)
      toast.success("Copied")
    } catch {
      toast.error("Select the text to copy it manually")
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Request via Wise</DialogTitle>
          <DialogDescription>{clientName} · {reference}</DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 gap-2" data-wise-request data-amount={amount}
          data-reference={reference} data-tag={tag}>
          <Label htmlFor="wise-tag">Client Wisetag</Label>
          <div className="flex items-center gap-2">
            <Input id="wise-tag" placeholder="@wisetag" value={tag} maxLength={64}
              onChange={(event) => {
                const value = event.target.value.trim()
                setTag(value)
                localStorage.setItem(key, value)
              }} />
            <Button variant="ghost" size="icon" disabled={!tag} aria-label="Copy Wisetag" onClick={() => copy(tag)}><Copy /></Button>
          </div>
          <p className="text-xs text-muted-foreground">Saved for this client in this browser.</p>
          {[[ "Amount (AUD)", amount ], [ "Note", reference ]].map(([label, value]) => (
            <div key={label} className="flex items-center gap-2 border-t pt-2">
              <span className="text-muted-foreground">{label}</span>
              <span className="ml-auto select-all font-medium break-all tabular-nums">{value}</span>
              <Button variant="ghost" size="icon" aria-label={`Copy ${label}`} onClick={() => copy(value)}><Copy /></Button>
            </div>
          ))}
        </div>
        <p className="text-sm text-muted-foreground">
          On desktop, click the Wise Request extension to open Wise. Choose Request, select the client and AUD, then click the extension again to fill the amount and note.
        </p>
        <details className="text-sm">
          <summary className="cursor-pointer">Set up the Chrome extension</summary>
          <p className="mt-2 text-muted-foreground">
            Extract the <a className="underline" href="https://github.com/AKolenda/timetracker/archive/refs/heads/master.zip">project ZIP</a>.
            In Chrome’s extensions page, enable Developer mode, choose Load unpacked and select the wise-request folder. Pin Wise Request.
          </p>
        </details>
        <p className="text-sm">Check for an existing request before sending in Wise.</p>
        <Button asChild variant="outline">
          <a href="https://wise.com/home" target="_blank" rel="noopener noreferrer">Open Wise manually <ExternalLink /></a>
        </Button>
      </DialogContent>
    </Dialog>
  )
}

/** Where the ticked work stands against the client's limit, in the limit's currency. */
function CapNote({ cap, total, waiting, tooBig, onFit }: { cap: InvoiceCap; total: number | null; waiting: number; tooBig: number; onFit?: () => void }) {
  const limit = formatWithCode(cap.amount, cap.currency)
  const over = total !== null && total > cap.amount
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm" aria-live="polite">
      <div className="min-w-0">
        <p className={cn("font-medium tabular-nums", over && "text-destructive")}>
          {total === null
            ? `Getting today's ${cap.currency} rate for the ${limit} limit…`
            : over
              ? `${formatWithCode(total, cap.currency)} is over the ${limit} limit`
              : `${formatWithCode(total, cap.currency)} of the ${limit} limit`}
        </p>
        {total !== null && (waiting > 0 || tooBig > 0) && (
          <p className="text-xs text-muted-foreground">
            {waiting > 0 && `${waiting} unticked ${waiting === 1 ? "item stays" : "items stay"} unbilled. `}
            {tooBig > 0 && `${tooBig} ${tooBig === 1 ? "item is" : "items are"} over the limit alone and must be ticked by hand.`}
          </p>
        )}
      </div>
      {onFit && (
        <Button type="button" variant="outline" size="sm" onClick={onFit} disabled={total === null}>
          Fit to limit
        </Button>
      )}
    </div>
  )
}

/** A draft can pass the limit after it is made, when it is edited or the exchange rate moves. */
function SendCapWarning({ invoice, client }: { invoice: Invoice; client: Client | undefined }) {
  const cap = invoiceCap(client)
  const locked = cap && invoice.fxCurrency === cap.currency ? invoice.fxRate : null
  const { rate: quoted } = useExchangeRate(INVOICE_CURRENCY, cap && !locked && cap.currency !== INVOICE_CURRENCY ? cap.currency : null)
  const rate = cap?.currency === INVOICE_CURRENCY ? 1 : (locked ?? quoted)
  if (!cap || !rate) return null
  const total = convertAmount(invoice.total, rate)
  if (total <= cap.amount) return null
  return (
    <p role="alert" className="rounded-md border border-destructive/40 p-3 text-sm text-destructive">
      This invoice comes to {formatWithCode(total, cap.currency)}, over the {formatWithCode(cap.amount, cap.currency)} limit for this client. Edit it to lower the total.
    </p>
  )
}

/** Secondary row actions; Preview stays visible beside it on desktop and joins the menu on phones. */
function InvoiceActionsMenu({
  invoice,
  downloading,
  sending,
  onWise,
  onPreview,
  onStatusChange,
  onDownload,
  onEdit,
  onSend,
  onDelete,
  className,
}: {
  invoice: Invoice
  downloading: boolean
  sending: boolean
  onWise: () => void
  onPreview?: () => void
  onStatusChange?: (status: Invoice["status"]) => void
  onDownload: () => void
  onEdit: () => void
  onSend: () => void
  onDelete: () => void
  className?: string
}) {
  const reissue = invoice.status !== "draft"
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          className={cn("shrink-0", className)}
          aria-label={`More actions for ${invoice.invoiceNumber}`}
          title="More actions"
        >
          {downloading || sending ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <MoreHorizontal className="size-4" />
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        {onPreview && (
          <DropdownMenuItem className="max-sm:min-h-11" onClick={onPreview}>
            <Eye className="size-4" /> Preview
          </DropdownMenuItem>
        )}
        {onStatusChange && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger className="min-h-11 sm:hidden">Change status</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuRadioGroup value={invoice.status} onValueChange={(status) => onStatusChange(status as Invoice["status"])}>
                {STATUS_OPTIONS.map((status) => (
                  <DropdownMenuRadioItem key={status} value={status} className="min-h-11">
                    {invoiceStatusLabels[status]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
        <DropdownMenuItem className="max-sm:min-h-11" onClick={onSend} disabled={sending}>
          <Send className="size-4" /> {reissue ? "Reissue invoice" : "Send invoice"}
        </DropdownMenuItem>
        {wiseAmount(invoice) && (
          <DropdownMenuItem className="max-sm:min-h-11" onClick={onWise}>
            <ExternalLink className="size-4" /> Request via Wise
          </DropdownMenuItem>
        )}
        <DropdownMenuItem className="max-sm:min-h-11" onClick={onDownload} disabled={downloading}>
          <Download className="size-4" /> Download PDF
        </DropdownMenuItem>
        <DropdownMenuItem className="max-sm:min-h-11" onClick={onEdit}>
          <Pencil className="size-4" /> Edit
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="max-sm:min-h-11" variant="destructive" onClick={onDelete}>
          <Trash2 className="size-4" /> Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export default function InvoicesPage() {
  const { money, currency: displayCurrency } = useMoney()
  // An issued invoice that locked an amount in the chosen currency shows that amount, since
  // it's what the client was asked to pay; today's conversion would differ.
  function listTotal(invoice: Invoice) {
    const locked = secondaryTotal(invoice, null, null, null)
    return locked?.currency === displayCurrency
      ? { total: formatCurrency(locked.amount, locked.currency), secondary: null }
      : { total: money(invoice.total), secondary: lockedSecondaryLabel(invoice) }
  }
  const {
    data,
    addInvoice,
    updateInvoice,
    reviseInvoice,
    deleteInvoice,
    updateExpense,
    updateSettings,
    getClient,
    getTimeEntriesByProject,
    getExpensesByProject,
    getProjectsByClient,
  } = useStore()

  const [createOpen, setCreateOpen] = useState(false)
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null)
  const [editId, setEditId] = useState<string | null>(null)
  const editInvoice = data.invoices.find((inv) => inv.id === editId) ?? null
  const entryDates = useMemo(() => new Map(data.timeEntries.map((entry) => [entry.id, entry.date])), [data.timeEntries])
  const [sendInvoice, setSendInvoice] = useState<Invoice | null>(null)
  const [wiseId, setWiseId] = useState<string | null>(null)
  const wiseInvoice = data.invoices.find((inv) => inv.id === wiseId)
  const [deleteTarget, setDeleteTarget] = useState<Invoice | null>(null)
  const [sendingId, setSendingId] = useState<string | null>(null)
  const [downloadingId, setDownloadingId] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [estimateId, setEstimateId] = useState<string | null>(null)

  const [selectedClientId, setSelectedClientId] = useState("")
  const [taxRate, setTaxRate] = useState("0")
  const [notes, setNotes] = useState("")
  const [dueDays, setDueDays] = useState("30")
  const [pickedEntries, setPickedEntries] = useState<Set<string>>(new Set())
  const [pickedExpenses, setPickedExpenses] = useState<Set<string>>(new Set())
  // For a client with an invoice limit, the work that fits is ticked until the person picks their own.
  const [autoFit, setAutoFit] = useState(true)
  // Line names the AI gave entries, for the invoice being made only.
  const [lineLabels, setLineLabels] = useState<Map<string, string>>(new Map())
  const [groupingId, setGroupingId] = useState<number | null>(null)
  const groupingRun = useRef(0)
  /** The client whose lines were already sent to the AI since the dialog opened. */
  const autoGrouped = useRef<string | null>(null)

  const [createErrors, setCreateErrors] = useState<{ client?: string; items?: string; dueDays?: string }>({})

  // Per-send email overrides
  const [sendSubject, setSendSubject] = useState("")
  const [sendMessage, setSendMessage] = useState("")

  const clientProjects = useMemo(
    () => (selectedClientId ? getProjectsByClient(selectedClientId) : []),
    [selectedClientId, getProjectsByClient]
  )

  const invoiceEstimates = useMemo(() => buildInvoiceEstimates(data), [data])

  const unbilledEntries = useMemo(() => {
    const billed = invoicedSourceIds(data.invoices, "time")
    const entries: (TimeEntry & { projectName: string; rate: number })[] = []
    for (const project of clientProjects) {
      const projectEntries = getTimeEntriesByProject(project.id)
      for (const entry of projectEntries) {
        if (entry.billable && !billed.has(entry.id)) {
          entries.push({
            ...entry,
            projectName: project.name,
            rate: project.rate,
          })
        }
      }
    }
    return entries.sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
    )
  }, [clientProjects, getTimeEntriesByProject, data.invoices])

  const unbilledExpenses = useMemo(() => {
    const billed = invoicedSourceIds(data.invoices, "expense")
    const expenses: (Expense & { projectName: string })[] = []
    for (const project of clientProjects) {
      const projectExpenses = getExpensesByProject(project.id)
      for (const expense of projectExpenses) {
        if (!expense.invoiced && !billed.has(expense.id)) {
          expenses.push({ ...expense, projectName: project.name })
        }
      }
    }
    return expenses.sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
    )
  }, [clientProjects, getExpensesByProject, data.invoices])

  const createClient = getClient(selectedClientId)
  const cap = invoiceCap(createClient)
  const minLineHours = createClient?.invoiceMinLineHours
  const { rate: quotedCapRate } = useExchangeRate(
    INVOICE_CURRENCY,
    createOpen && cap && cap.currency !== INVOICE_CURRENCY ? cap.currency : null
  )
  const capRate = cap?.currency === INVOICE_CURRENCY ? 1 : quotedCapRate
  const taxPercent = parseFloat(taxRate) || 0
  const capAmount = cap?.amount
  const capFrom = createClient?.invoiceCapFrom
  const capFit = useMemo(
    () => (capAmount && capRate ? fitToCap(unbilledEntries.filter((entry) => afterCapStart(entry.startTime, capFrom)), unbilledExpenses, { cap: capAmount, rate: capRate, taxPercent, minHours: minLineHours }) : null),
    [capAmount, capRate, capFrom, unbilledEntries, unbilledExpenses, taxPercent, minLineHours]
  )
  const fitted = autoFit && !!cap
  const selectedEntries = useMemo(
    () => (fitted ? new Set(capFit?.entries.map((entry) => entry.id)) : pickedEntries),
    [fitted, capFit, pickedEntries]
  )
  const selectedExpenses = useMemo(
    () => (fitted ? new Set(capFit?.expenses.map((expense) => expense.id)) : pickedExpenses),
    [fitted, capFit, pickedExpenses]
  )

  /** Ticks exactly these, starting from what is ticked now. */
  function pick(entries: Set<string>, expenses: Set<string>) {
    setCreateErrors((current) => (current.items ? { ...current, items: undefined } : current))
    setPickedEntries(entries)
    setPickedExpenses(expenses)
    setAutoFit(false)
  }

  function resetGrouping() {
    groupingRun.current += 1
    autoGrouped.current = null
    setGroupingId(null)
    setLineLabels(new Map())
  }

  function openCreate() {
    const configuredDueDays = Number(data.settings.defaultInvoiceDueDays)
    const defaultDueDays =
      Number.isFinite(configuredDueDays) && configuredDueDays >= 0
        ? configuredDueDays
        : 30
    setSelectedClientId(data.clients[0]?.id ?? "")
    setTaxRate("0")
    setNotes("")
    setDueDays(String(defaultDueDays))
    setPickedEntries(new Set())
    setPickedExpenses(new Set())
    setAutoFit(true)
    resetGrouping()
    setCreateErrors({})
    setCreateOpen(true)
  }

  /** From an invoice preview: that client, with everything the preview showed already ticked, or what fits their limit. */
  function openCreateFor(estimate: InvoiceEstimate) {
    openCreate()
    setSelectedClientId(estimate.clientId)
    setPickedEntries(new Set(estimate.lines.flatMap((line) => line.entries.map((entry) => entry.id))))
    setPickedExpenses(new Set(estimate.lines.flatMap((line) => (line.expenseId ? [line.expenseId] : []))))
    setEstimateId(null)
  }

  function openSend(invoice: Invoice) {
    const client = getClient(invoice.clientId)
    const email = client?.invoiceEmail || client?.email
    if (!email) {
      toast.error("Client has no invoice email configured")
      return
    }

    const dueLabel =
      invoice.dueDate === invoice.issueDate ? "Due on receipt" : invoice.dueDate
    const variables = {
      invoiceNumber: invoice.invoiceNumber,
      businessName: data.settings.businessName || "TimeTracker",
      clientName: client?.name ?? "",
      total: formatCurrency(invoice.total),
      dueDate: dueLabel,
    }
    const subjectTemplate =
      data.settings.emailSubject ||
      "Invoice {{invoiceNumber}} from {{businessName}}"
    const resolvedSubject = applyEmailTemplateVariables(
      subjectTemplate,
      variables
    )

    setSendInvoice(invoice)
    setSendSubject(
      invoice.status !== "draft"
        ? `Reissued: ${resolvedSubject}`
        : resolvedSubject
    )
    setSendMessage(
      applyEmailTemplateVariables(data.settings.emailGreeting || "", variables)
    )
  }

  /**
   * Issuing a draft records today's rate for clients offered a second currency,
   * so the converted total never moves after the client has seen it.
   */
  async function issueFxLock(
    invoice: Invoice,
    nextStatus: Invoice["status"]
  ): Promise<Partial<FxLock>> {
    if (invoice.status !== "draft" || nextStatus === "draft") return {}
    const currency = invoiceSecondaryCurrency(
      getClient(invoice.clientId),
      data.settings
    )
    if (!needsFxLock(invoice, currency)) return {}
    return toFxLock(currency, await fetchQuote(INVOICE_CURRENCY, currency))
  }

  /** Issuing a draft saves the GST details it prints, so they never change after it is sent. */
  function issueGstLock(
    invoice: Invoice,
    nextStatus: Invoice["status"]
  ): Partial<GstLock> {
    if (invoice.status !== "draft" || nextStatus === "draft") return {}
    return (
      gstLockToIssue(invoice, data.settings.gstNumber, getClient(invoice.clientId)?.gstZeroRated) ?? {}
    )
  }

  const toggled = (ids: Set<string>, id: string) => {
    const next = new Set(ids)
    if (!next.delete(id)) next.add(id)
    return next
  }

  function toggleEntry(id: string) {
    pick(toggled(selectedEntries, id), selectedExpenses)
  }

  function toggleExpense(id: string) {
    pick(selectedEntries, toggled(selectedExpenses, id))
  }

  function selectAllEntries() {
    pick(new Set(selectedEntries.size === unbilledEntries.length ? [] : unbilledEntries.map((e) => e.id)), selectedExpenses)
  }

  function selectAllExpenses() {
    pick(selectedEntries, new Set(selectedExpenses.size === unbilledExpenses.length ? [] : unbilledExpenses.map((e) => e.id)))
  }

  const pickedTime = useMemo(
    () => unbilledEntries.filter((entry) => selectedEntries.has(entry.id)).sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime)),
    [unbilledEntries, selectedEntries]
  )
  const canGroup = !!minLineHours && pickedTime.length > 1

  /** Has the AI sort the ticked time into named lines of at least the client's shortest length. */
  const groupWithAi = useCallback(async (entries: typeof pickedTime, minHours: number) => {
    const names = new Map(entries.map((entry) => [entry.projectId, entry.projectName]))
    const lines = shortTimeLines(entries, minHours, (id) => names.get(id) ?? "")
    if (lines.length < 2) return
    const run = ++groupingRun.current
    setGroupingId(run)
    try {
      const res = await fetch("/api/group-invoice-lines", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lines, minHours }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error || "The AI didn't answer.")
      if (groupingRun.current === run) setLineLabels(entryLabels(entries, body.groups))
    } catch (err) {
      if (groupingRun.current === run) toast.error("Couldn't group the lines with AI", { description: `${err instanceof Error ? err.message : ""} They are joined in date order instead.`.trim() })
    } finally {
      if (groupingRun.current === run) setGroupingId(null)
    }
  }, [])

  // The work that fits the limit is known only once the exchange rate arrives, so grouping starts from here.
  useEffect(() => {
    if (!createOpen || !fitted || !canGroup || !minLineHours || autoGrouped.current === selectedClientId) return
    autoGrouped.current = selectedClientId
    void groupWithAi(pickedTime, minLineHours)
  }, [createOpen, fitted, canGroup, minLineHours, selectedClientId, pickedTime, groupWithAi])

  const lineItemsPreview = useMemo(() => {
    const items: Omit<InvoiceLineItem, "id" | "invoiceId">[] = []
    // Entries that share an invoice line label bill as one line; oldest work first.
    for (const line of invoiceTimeLines(withLabels(pickedTime, lineLabels), minLineHours)) {
      items.push(timeLineItem(line, line.entries[0].projectName, line.entries[0].rate))
    }
    for (const expense of unbilledExpenses) {
      if (!selectedExpenses.has(expense.id)) continue
      items.push({
        description: `${expense.projectName}: ${expense.description}`,
        quantity: 1,
        unitPrice: expense.amount,
        amount: expense.amount,
        type: "expense",
        sourceId: expense.id,
      })
    }
    return items
  }, [pickedTime, lineLabels, unbilledExpenses, selectedExpenses, minLineHours])

  const subtotal = lineItemsPreview.reduce((s, i) => s + i.amount, 0)
  const tax = subtotal * (parseFloat(taxRate) / 100)
  const total = subtotal + tax
  const waiting = unbilledEntries.length - selectedEntries.size + unbilledExpenses.length - selectedExpenses.size

  async function handleCreate() {
    const parsedDueDays = Number.parseInt(dueDays, 10)
    const errors = {
      client: selectedClientId ? undefined : "Choose a client",
      items:
        selectedClientId && lineItemsPreview.length === 0
          ? "Select at least one time entry or expense"
          : undefined,
      dueDays:
        !Number.isFinite(parsedDueDays) || parsedDueDays < 0
          ? "Enter 0 or more days"
          : undefined,
    }
    if (errors.client || errors.items || errors.dueDays) {
      setCreateErrors(errors)
      // The items message renders with this state change, so look up the target a frame later.
      requestAnimationFrame(() => {
        const target = errors.client
          ? document.getElementById("invoice-client")
          : errors.items
            ? (document.querySelector<HTMLElement>("#invoice-line-items button[role=checkbox]") ??
              document.getElementById("invoice-items-error"))
            : document.getElementById("due-days")
        target?.focus()
      })
      return
    }

    const invoiceNumber = `${data.settings.invoicePrefix}${data.settings.nextInvoiceNumber}`
    const today = format(new Date(), "yyyy-MM-dd")
    const due = format(addDays(parseISO(today), parsedDueDays), "yyyy-MM-dd")

    await addInvoice(
      {
        invoiceNumber,
        clientId: selectedClientId,
        status: "draft",
        issueDate: today,
        dueDate: due,
        subtotal: parseFloat(subtotal.toFixed(2)),
        tax: parseFloat(tax.toFixed(2)),
        total: parseFloat(total.toFixed(2)),
        notes,
      },
      lineItemsPreview
    )

    // Mark expenses as invoiced
    for (const expenseId of selectedExpenses) {
      await updateExpense(expenseId, { invoiced: true })
    }

    await updateSettings({
      nextInvoiceNumber: data.settings.nextInvoiceNumber + 1,
    })

    toast.success(`Invoice ${invoiceNumber} created`)
    setCreateOpen(false)
  }

  async function handleEditSave(invoice: Invoice, { updates, lines }: InvoiceEdit, resend: boolean) {
    try {
      const saved: Partial<Invoice> = {
        ...updates,
        ...(await issueFxLock(invoice, updates.status)),
        ...issueGstLock(invoice, updates.status),
      }
      if (lines) await reviseInvoice(invoice.id, saved, lines)
      else await updateInvoice(invoice.id, saved)
      toast.success(lines && updates.total !== undefined ? `${invoice.invoiceNumber} is now ${formatCurrency(updates.total)}` : "Invoice updated")
      setEditId(null)
      if (resend) openSend({ ...invoice, ...saved })
      return true
    } catch (err) {
      toast.error("Couldn't save the invoice", { description: `${err instanceof Error ? `${err.message}. ` : ""}Check the total and save again.` })
      return false
    }
  }

  async function handleSend() {
    if (!sendInvoice) return
    const invoice = sendInvoice
    const client = getClient(invoice.clientId)
    const email = client?.invoiceEmail || client?.email
    if (!email) {
      toast.error("Client has no invoice email configured")
      return
    }
    if (!sendSubject.trim()) {
      toast.error("Email subject is required")
      return
    }
    setSendingId(invoice.id)
    try {
      const res = await fetch("/api/send-invoice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          invoiceId: invoice.id,
          subject: sendSubject.trim(),
          message: sendMessage.trim(),
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(body.error || "Failed to send")
      }
      const fx = (body.fx ?? null) as FxLock | null
      const gst = (body.gst ?? null) as GstLock | null
      await updateInvoice(invoice.id, { status: "sent", ...(fx ?? {}), ...(gst ?? {}) })
      toast.success(
        `${invoice.status !== "draft" ? "Invoice reissued" : "Invoice sent"} to ${email}`
      )
      setSendInvoice(null)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to send invoice")
    } finally {
      setSendingId(null)
    }
  }

  async function handleDownload(invoice: Invoice) {
    setDownloadingId(invoice.id)
    try {
      const client = getClient(invoice.clientId)
      const currency = invoiceSecondaryCurrency(client, data.settings)
      // Drafts print today's rate; issued invoices keep the rate they were sent with.
      const quote: ExchangeQuote | null = needsFxLock(invoice, currency)
        ? await fetchQuote(INVOICE_CURRENCY, currency)
        : null
      const { downloadInvoicePdf } = await import("@/lib/invoice-pdf")
      await downloadInvoicePdf(
        invoice,
        client,
        data.settings,
        secondaryTotal(invoice, currency, data.settings.secondaryRemittance, quote)
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to generate PDF")
    } finally {
      setDownloadingId(null)
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return
    // Un-mark expenses that were on this invoice
    for (const item of deleteTarget.lineItems) {
      if (item.type === "expense" && item.sourceId) {
        await updateExpense(item.sourceId, { invoiced: false })
      }
    }
    await deleteInvoice(deleteTarget.id)
    toast.success("Invoice deleted")
    setDeleteTarget(null)
  }

  async function handleStatusChange(id: string, status: Invoice["status"]) {
    const invoice = data.invoices.find((inv) => inv.id === id)
    let fxLock: Partial<FxLock> = {}
    try {
      fxLock = invoice ? await issueFxLock(invoice, status) : {}
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't get the exchange rate")
      return
    }
    await updateInvoice(id, {
      status,
      ...fxLock,
      ...(invoice ? issueGstLock(invoice, status) : {}),
    })
    toast.success(`Status updated to ${status}`)
  }

  const sortedInvoices = useMemo(
    () =>
      [...data.invoices].sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      ),
    [data.invoices]
  )
  const filteredInvoices = useMemo(() => {
    const query = search.trim().toLowerCase()
    if (!query) return sortedInvoices
    return sortedInvoices.filter((invoice) => {
      const client = getClient(invoice.clientId)
      return [invoice.invoiceNumber, client?.name, invoice.status, invoice.notes]
        .some((value) => value?.toLowerCase().includes(query))
    })
  }, [sortedInvoices, search, getClient])

  const filteredEstimates = invoiceEstimates.filter((estimate) => `${estimate.clientName} ${estimate.currency} invoice preview`.toLowerCase().includes(search.trim().toLowerCase()))

  return (
    <>
      <PageHeader
        title="Invoices"
        center={
          <HeaderSearch
            value={search}
            onChange={setSearch}
            noun="invoices"
            label="Search invoices by number, client, or status"
          />
        }
        primary={{
          label: "New invoice",
          icon: Plus,
          onClick: openCreate,
          disabled: data.clients.length === 0,
          testId: "new-invoice",
        }}
        more={
          filteredEstimates.length > 0 ? (
            <SheetAction
              icon={Eye}
              label={`Review ${filteredEstimates.length === 1 ? "preview" : "previews"}`}
              detail={filteredEstimates.length}
              testId="review-invoice-previews-phone"
              onSelect={() => setEstimateId(filteredEstimates[0].id)}
            />
          ) : undefined
        }
        actions={
          <Button
            size="sm"
            onClick={openCreate}
            disabled={data.clients.length === 0}
            title={data.clients.length === 0 ? "Add a client first" : undefined}
          >
            <Plus className="size-3.5" data-icon="inline-start" />
            New invoice
          </Button>
        }
      />

      <Card data-testid="invoice-section" className="phone-flat">
        <CardHeader className="flex flex-col gap-3 max-sm:hidden sm:flex-row sm:items-center sm:justify-between">
          <CardTitle className="text-sm font-medium">Invoice log</CardTitle>
          {filteredEstimates.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              data-testid="review-invoice-previews"
              className="self-start sm:self-auto"
              onClick={() => setEstimateId(filteredEstimates[0].id)}
            >
              <Eye className="size-3.5 text-warning-foreground" data-icon="inline-start" />
              Review {filteredEstimates.length} {filteredEstimates.length === 1 ? "preview" : "previews"}
            </Button>
          )}
        </CardHeader>
        <CardContent>
      <div className="mb-5 max-w-md max-sm:hidden">
        <div className="relative">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
            placeholder="Search invoices"
            aria-label="Search invoices by number, client, or status"
          />
        </div>
      </div>

      {filteredInvoices.length === 0 && filteredEstimates.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-md border border-dashed px-4 py-16 text-center">
          <div className="mb-4 flex size-12 items-center justify-center rounded-md bg-muted">
            <FileText aria-hidden className="size-5 text-muted-foreground" />
          </div>
          {search.trim() ? (
            <>
              <p className="text-sm font-medium">No invoices match “{search.trim()}”</p>
              <Button size="sm" variant="outline" className="mt-4" onClick={() => setSearch("")}>
                Clear search
              </Button>
            </>
          ) : data.clients.length === 0 ? (
            <>
              <p className="text-sm font-medium">No invoices yet</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Add a client and track some time to create your first invoice.
              </p>
              <Button asChild size="sm" className="mt-4">
                <Link href="/clients">Add a client</Link>
              </Button>
            </>
          ) : (
            <>
              <p className="text-sm font-medium">No invoices yet</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Create your first invoice from tracked time and expenses.
              </p>
              <Button size="sm" className="mt-4" onClick={openCreate}>
                <Plus className="size-4" data-icon="inline-start" />
                New invoice
              </Button>
            </>
          )}
        </div>
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden overflow-hidden rounded-md border lg:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Invoice</TableHead>
                  <TableHead>Client</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead className="hidden xl:table-cell">Due</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="w-20">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
              {filteredEstimates.map((estimate) => <InvoiceEstimateRow key={estimate.id} estimate={estimate} onReview={() => setEstimateId(estimate.id)} />)}
              {filteredInvoices.map((inv) => {
                  const client = getClient(inv.clientId)
                  return (
                    <TableRow key={inv.id}>
                      <TableCell className="text-sm font-medium tabular-nums">
                        {inv.invoiceNumber}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          {client && (
                            <div
                              className="size-2 shrink-0 rounded-full"
                              style={{ backgroundColor: client.color }}
                            />
                          )}
                          <span className="text-sm">{client?.name ?? "—"}</span>
                        </div>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {format(new Date(inv.issueDate), "MMM d, yyyy")}
                        {/* Below xl the Due column folds in here so the table fits beside the sidebar. */}
                        <span
                          className={cn(
                            "block text-xs xl:hidden",
                            isPastDue(inv) && "font-medium text-destructive"
                          )}
                        >
                          {inv.dueDate === inv.issueDate
                            ? "Due on receipt"
                            : `Due ${invoiceDueLabel(inv)}`}
                        </span>
                        {reminderLabel(inv) && (
                          <span className="block text-xs xl:hidden">{reminderLabel(inv)}</span>
                        )}
                      </TableCell>
                      <TableCell
                        className={cn(
                          "hidden text-sm xl:table-cell",
                          isPastDue(inv)
                            ? "font-medium text-destructive"
                            : "text-muted-foreground"
                        )}
                      >
                        {invoiceDueLabel(inv)}
                        {reminderLabel(inv) && (
                          <span className="block text-xs font-normal text-muted-foreground">
                            {reminderLabel(inv)}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-right text-sm font-medium tabular-nums">
                        {listTotal(inv).total}
                        {listTotal(inv).secondary && (
                          <span className="block text-xs font-normal text-muted-foreground">
                            {listTotal(inv).secondary}
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        <StatusMenu
                          invoice={inv}
                          onChange={(status) =>
                            handleStatusChange(inv.id, status)
                          }
                        />
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            onClick={() => setPreviewInvoice(inv)}
                            aria-label={`Preview ${inv.invoiceNumber}`}
                            title="Preview"
                          >
                            <Eye className="size-3.5" />
                          </Button>
                          <InvoiceActionsMenu
                            invoice={inv}
                            downloading={downloadingId === inv.id}
                            sending={sendingId === inv.id}
                            onWise={() => setWiseId(inv.id)}
                            onDownload={() => handleDownload(inv)}
                            onEdit={() => setEditId(inv.id)}
                            onSend={() => openSend(inv)}
                            onDelete={() => setDeleteTarget(inv)}
                          />
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>

          {/* Phone and tablet list: two lines per invoice */}
          <ul className="divide-y overflow-hidden rounded-lg border bg-card lg:hidden" aria-label="Invoices">
            {filteredEstimates.map((estimate) => (
              <li key={estimate.id}>
                <InvoiceEstimateRow estimate={estimate} onReview={() => setEstimateId(estimate.id)} mobile />
              </li>
            ))}
            {filteredInvoices.map((inv) => {
              const client = getClient(inv.clientId)
              const { total, secondary } = listTotal(inv)
              const dueLabel = inv.dueDate === inv.issueDate ? "Due on receipt" : `Due ${shortDate(inv.dueDate)}`
              return (
                <li key={inv.id} data-testid="invoice-row" className="flex items-center gap-1 pr-0.5 pl-4">
                  {/* Padding sits on the text, as on Expenses, so the 44px ⋯ doesn't add to the row height. */}
                  <div className="min-w-0 flex-1 py-2.5">
                    <div className="flex min-w-0 items-center gap-1.5 min-[360px]:gap-2">
                      <p className="min-w-0 truncate text-sm font-medium tabular-nums">{inv.invoiceNumber}</p>
                      <InvoiceStatusBadge status={inv.status} className="sm:hidden" />
                      <StatusMenu
                        invoice={inv}
                        className="max-sm:hidden relative shrink-0 after:absolute after:inset-x-0 after:-inset-y-1 after:content-[''] max-[359px]:pr-2 max-[359px]:[&>svg]:hidden"
                        onChange={(status) => handleStatusChange(inv.id, status)}
                      />
                      <p className="ml-auto shrink-0 text-sm font-semibold tabular-nums max-sm:font-medium">{total}</p>
                    </div>
                    <div className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                      {client && (
                        <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: client.color }} />
                      )}
                      <span className="min-w-0 flex-1 truncate">{client?.name ?? "—"}{secondary && <span className="sm:hidden"> · {dueLabel}</span>}</span>
                      <span className={cn("shrink-0 tabular-nums", isPastDue(inv) && "font-medium text-destructive")}>
                        <span className="sm:hidden">{secondary ?? dueLabel}</span>
                        <span className="max-sm:hidden">{dueLabel}</span>
                      </span>
                    </div>
                    {secondary && (
                      <p className="text-right text-xs text-muted-foreground tabular-nums max-sm:hidden">{secondary}</p>
                    )}
                    {reminderLabel(inv) && (
                      <p className="text-xs text-muted-foreground tabular-nums">{reminderLabel(inv)}</p>
                    )}
                  </div>
                  <InvoiceActionsMenu
                    invoice={inv}
                    downloading={downloadingId === inv.id}
                    sending={sendingId === inv.id}
                    onPreview={() => setPreviewInvoice(inv)}
                    onStatusChange={(status) => handleStatusChange(inv.id, status)}
                    onWise={() => setWiseId(inv.id)}
                    onDownload={() => handleDownload(inv)}
                    onEdit={() => setEditId(inv.id)}
                    onSend={() => openSend(inv)}
                    onDelete={() => setDeleteTarget(inv)}
                    className="size-11 text-muted-foreground"
                  />
                </li>
              )
            })}
          </ul>
        </>
      )}

        </CardContent>
      </Card>
      <InvoiceEstimatePreview selected={invoiceEstimates.find((estimate) => estimate.id === estimateId)} onClose={() => setEstimateId(null)} onCreateInvoice={openCreateFor} />

      {wiseInvoice && wiseAmount(wiseInvoice) && (
        <WiseRequest key={wiseInvoice.id} invoice={wiseInvoice}
          clientName={getClient(wiseInvoice.clientId)?.name ?? "Unknown client"}
          onClose={() => setWiseId(null)} />
      )}

      {/* Create Invoice Dialog — full-width responsive */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-h-[90vh] w-[95vw] grid-cols-1 overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>Create Invoice</DialogTitle>
            <DialogDescription className="sr-only">Choose a client and billable items for the invoice.</DialogDescription>
          </DialogHeader>
          {/* grid-cols-N tracks are minmax(0,1fr) and every cell is min-w-0, so long entry text truncates instead of widening the dialog. */}
          <div className="grid min-w-0 grid-cols-1 gap-6 py-4">
            <div className="grid min-w-0 grid-cols-1 gap-4 min-[400px]:grid-cols-2 md:grid-cols-4">
              <div className="grid min-w-0 content-start gap-2">
                <Label htmlFor="invoice-client">Client</Label>
                <Select
                  value={selectedClientId}
                  onValueChange={(v) => {
                    setSelectedClientId(v)
                    setPickedEntries(new Set())
                    setPickedExpenses(new Set())
                    setAutoFit(true)
                    resetGrouping()
                    setCreateErrors((current) => ({ ...current, client: undefined, items: undefined }))
                  }}
                >
                  <SelectTrigger
                    id="invoice-client"
                    className="w-full"
                    {...invalidProps("invoice-client", createErrors.client)}
                  >
                    <SelectValue placeholder="Select client" />
                  </SelectTrigger>
                  <SelectContent>
                    {data.clients.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError id="invoice-client-error" message={createErrors.client} />
              </div>
              <div className="grid min-w-0 content-start gap-2">
                <Label htmlFor="tax-rate">Tax %</Label>
                <Input
                  id="tax-rate"
                  type="number"
                  min="0"
                  step="0.1"
                  value={taxRate}
                  onChange={(e) => setTaxRate(e.target.value)}
                />
              </div>
              <div className="grid min-w-0 content-start gap-2">
                <Label htmlFor="due-days">
                  Due in (days)
                  {dueDays === "0" && (
                    <span className="ml-1 text-xs font-normal text-muted-foreground">
                      on receipt
                    </span>
                  )}
                </Label>
                <Input
                  id="due-days"
                  type="number"
                  min="0"
                  value={dueDays}
                  onChange={(e) => {
                    setDueDays(e.target.value)
                    setCreateErrors((current) => ({ ...current, dueDays: undefined }))
                  }}
                  {...invalidProps("due-days", createErrors.dueDays)}
                />
                <FieldError id="due-days-error" message={createErrors.dueDays} />
              </div>
              <div className="grid min-w-0 content-start gap-2">
                <Label htmlFor="invoice-number">Invoice #</Label>
                <Input
                  id="invoice-number"
                  value={`${data.settings.invoicePrefix}${data.settings.nextInvoiceNumber}`}
                  disabled
                  className="font-mono"
                />
              </div>
            </div>

            {selectedClientId && (
              <div className="grid min-w-0 gap-2">
              <div
                id="invoice-line-items"
                role="group"
                aria-label="Time entries and expenses to invoice"
                aria-describedby={createErrors.items ? "invoice-items-error" : undefined}
                className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-2"
              >
                {/* Time Entries */}
                <div className="min-w-0">
                  <div className="mb-2 flex items-center justify-between">
                    <Label className="text-sm font-medium">
                      Time Entries
                      {unbilledEntries.length > 0 && (
                        <span className="ml-1 text-muted-foreground">
                          ({unbilledEntries.length})
                        </span>
                      )}
                    </Label>
                    {unbilledEntries.length > 0 && (
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={selectAllEntries}
                      >
                        {selectedEntries.size === unbilledEntries.length
                          ? "Deselect All"
                          : "Select All"}
                      </Button>
                    )}
                  </div>
                  {unbilledEntries.length === 0 ? (
                    <div className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
                      No billable time entries for this client
                    </div>
                  ) : (
                    <div className={cn("max-h-64 space-y-1 overflow-y-auto rounded-md border p-2", createErrors.items && "border-destructive")}>
                      {unbilledEntries.map((entry) => (
                        <label
                          key={entry.id}
                          className="flex min-w-0 cursor-pointer items-center gap-3 rounded px-2 py-1.5 text-sm hover:bg-muted/50 max-sm:gap-2 pointer-coarse:min-h-11"
                        >
                          <Checkbox
                            checked={selectedEntries.has(entry.id)}
                            onCheckedChange={() => toggleEntry(entry.id)}
                          />
                          <span className="min-w-0 flex-1 truncate">
                            {entry.projectName}:{" "}
                            {entry.description || "Untitled"}
                          </span>
                          <ContractorBadge entry={entry} />
                          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                            {formatHours(billedSeconds(entry))}h
                          </span>
                          <span className="w-20 shrink-0 text-right text-xs font-medium tabular-nums max-sm:w-auto">
                            {formatCurrency(
                              (billedSeconds(entry) / 3600) * entry.rate
                            )}
                          </span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>

                {/* Expenses — always shown */}
                <div className="min-w-0">
                  <div className="mb-2 flex items-center justify-between">
                    <Label className="text-sm font-medium">
                      Expenses
                      {unbilledExpenses.length > 0 && (
                        <span className="ml-1 text-muted-foreground">
                          ({unbilledExpenses.length})
                        </span>
                      )}
                    </Label>
                    {unbilledExpenses.length > 0 && (
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={selectAllExpenses}
                      >
                        {selectedExpenses.size === unbilledExpenses.length
                          ? "Deselect All"
                          : "Select All"}
                      </Button>
                    )}
                  </div>
                  {unbilledExpenses.length === 0 ? (
                    <div className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
                      No uninvoiced expenses for this client
                    </div>
                  ) : (
                    <div className={cn("max-h-64 space-y-1 overflow-y-auto rounded-md border p-2", createErrors.items && "border-destructive")}>
                      {unbilledExpenses.map((expense) => (
                        <label
                          key={expense.id}
                          className="flex min-w-0 cursor-pointer items-center gap-3 rounded px-2 py-1.5 text-sm hover:bg-muted/50 max-sm:gap-2 pointer-coarse:min-h-11"
                        >
                          <Checkbox
                            checked={selectedExpenses.has(expense.id)}
                            onCheckedChange={() => toggleExpense(expense.id)}
                          />
                          <span className="min-w-0 flex-1 truncate">
                            {expense.projectName}: {expense.description}
                          </span>
                          <span className="w-20 shrink-0 text-right text-xs font-medium tabular-nums max-sm:w-auto">
                            {formatCurrency(expense.amount)}
                          </span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <FieldError id="invoice-items-error" message={createErrors.items} />
              {cap && (
                <CapNote
                  cap={cap}
                  total={capRate ? convertAmount(total, capRate) : null}
                  waiting={waiting}
                  tooBig={capFit?.tooBig ?? 0}
                  onFit={fitted ? undefined : () => { setCreateErrors((current) => ({ ...current, items: undefined })); setAutoFit(true) }}
                />
              )}
              </div>
            )}

            {(cap || minLineHours) && lineItemsPreview.length > 0 && (
              <div className="grid min-w-0 gap-2">
                <div className="flex items-center justify-between gap-2">
                  <Label>
                    Invoice lines <span className="text-muted-foreground">({lineItemsPreview.length})</span>
                  </Label>
                  {canGroup && (
                    <Button type="button" variant="ghost" size="xs" disabled={groupingId !== null} onClick={() => groupWithAi(pickedTime, minLineHours!)}>
                      {groupingId !== null ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
                      {groupingId !== null ? "Grouping…" : lineLabels.size ? "Regroup with AI" : "Group with AI"}
                    </Button>
                  )}
                </div>
                <ul className="max-h-64 divide-y overflow-y-auto rounded-md border text-sm">
                  {lineItemsPreview.map((line, index) => (
                    <li key={index} className="flex min-w-0 items-start gap-3 px-3 py-2">
                      <span className="min-w-0 flex-1 break-words">{line.description}</span>
                      {line.type === "time" && <span className="shrink-0 text-muted-foreground tabular-nums">{line.quantity}h</span>}
                      <span className="w-20 shrink-0 text-right font-medium tabular-nums max-sm:w-auto">{formatCurrency(line.amount)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <Separator />

            <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="inv-notes">Notes</Label>
                <Textarea
                  id="inv-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Payment terms, thank you message, etc."
                  rows={3}
                />
              </div>
              <div className="space-y-2">
                <div className="rounded-md border p-4">
                  <div className="flex justify-between py-1 text-sm">
                    <span className="text-muted-foreground">Subtotal</span>
                    <span className="tabular-nums">
                      {formatCurrency(subtotal)}
                    </span>
                  </div>
                  <div className="flex justify-between py-1 text-sm">
                    <span className="text-muted-foreground">
                      Tax ({taxRate}%)
                    </span>
                    <span className="tabular-nums">{formatCurrency(tax)}</span>
                  </div>
                  <Separator className="my-2" />
                  <div className="flex justify-between py-1 text-lg font-bold">
                    <span>Total</span>
                    <span className="tabular-nums">{formatCurrency(total)}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Cancel</Button>
            </DialogClose>
            <Button onClick={handleCreate}>Create Invoice</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <EditInvoiceDialog invoice={editInvoice} entryDates={entryDates} onClose={() => setEditId(null)} onSave={handleEditSave} />

      {/* Send / Reissue Invoice Dialog */}
      <Dialog
        open={!!sendInvoice}
        onOpenChange={(open) => !open && setSendInvoice(null)}
      >
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {sendInvoice?.status !== "draft" ? "Reissue" : "Send"} Invoice{" "}
              {sendInvoice?.invoiceNumber}
            </DialogTitle>
          </DialogHeader>
          {sendInvoice && (
            <div className="grid gap-4 py-4">
              <div className="rounded-md border bg-muted/30 p-3 text-sm">
                <div className="flex items-center justify-between gap-4">
                  <span className="text-muted-foreground">To</span>
                  <span className="truncate font-medium">
                    {getClient(sendInvoice.clientId)?.invoiceEmail ||
                      getClient(sendInvoice.clientId)?.email}
                  </span>
                </div>
                <div className="mt-2 flex items-center justify-between gap-4">
                  <span className="text-muted-foreground">Payment terms</span>
                  <span className="font-medium">
                    {invoiceDueLabel(sendInvoice)}
                  </span>
                </div>
              </div>
              <SendCapWarning invoice={sendInvoice} client={getClient(sendInvoice.clientId)} />
              <div className="grid gap-2">
                <Label htmlFor="send-subject">Subject</Label>
                <Input
                  id="send-subject"
                  value={sendSubject}
                  onChange={(e) => setSendSubject(e.target.value)}
                  maxLength={200}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="send-message">Message / note</Label>
                <Textarea
                  id="send-message"
                  value={sendMessage}
                  onChange={(e) => setSendMessage(e.target.value)}
                  rows={6}
                  maxLength={5000}
                  placeholder="Add a note for this invoice email"
                />
                <p className="text-xs text-muted-foreground">
                  This only changes this email. Your default template stays the
                  same.
                </p>
              </div>
            </div>
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" disabled={!!sendingId}>
                Cancel
              </Button>
            </DialogClose>
            <Button
              onClick={handleSend}
              disabled={!!sendingId || !sendSubject.trim()}
            >
              {sendingId ? (
                <Loader2
                  className="size-4 animate-spin"
                  data-icon="inline-start"
                />
              ) : (
                <Send className="size-4" data-icon="inline-start" />
              )}
              {sendInvoice?.status !== "draft"
                ? "Reissue Invoice"
                : "Send Invoice"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Invoice Preview Dialog — full PDF-size */}
      <Dialog
        open={!!previewInvoice}
        onOpenChange={(open) => !open && setPreviewInvoice(null)}
      >
        <DialogContent className="max-h-[90vh] w-[95vw] gap-0 overflow-y-auto p-0 sm:max-w-4xl">
          {previewInvoice && (
            <InvoicePreview
              invoice={previewInvoice}
              client={getClient(previewInvoice.clientId)}
              settings={data.settings}
              onDownload={() => handleDownload(previewInvoice)}
              downloading={downloadingId === previewInvoice.id}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <AlertDialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete invoice?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete invoice{" "}
              {deleteTarget?.invoiceNumber ?? ""} (
              {deleteTarget ? formatCurrency(deleteTarget.total) : ""}).
              Expenses from this invoice will become available for future
              invoices. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDelete}
              className="text-destructive-foreground bg-destructive hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

function InvoicePreview({
  invoice,
  client,
  settings,
  onDownload,
  downloading,
}: {
  invoice: Invoice
  client: ReturnType<ReturnType<typeof useStore>["getClient"]>
  settings: ReturnType<typeof useStore>["data"]["settings"]
  onDownload: () => void
  downloading: boolean
}) {
  const currency = invoiceSecondaryCurrency(client, settings)
  const { quote } = useExchangeRate(
    INVOICE_CURRENCY,
    needsFxLock(invoice, currency) ? currency : null
  )
  const secondary = secondaryTotal(
    invoice,
    currency,
    settings.secondaryRemittance,
    quote
  )
  const doc = buildInvoiceDocument({
    ...invoice,
    business: {
      name: settings.businessName || "Your Name",
      email: settings.businessEmail,
      phone: settings.businessPhone,
      address: settings.businessAddress,
    },
    client: { name: client?.name ?? "—", email: client?.email, address: client?.address },
    gst: invoiceGst(invoice, settings.gstNumber, client?.gstZeroRated),
    secondary,
    remittance: {
      firstName: settings.remittanceFirstName,
      lastName: settings.remittanceLastName,
      bankName: settings.remittanceBankName,
      routingNumber: settings.remittanceRoutingNumber,
      accountNumber: settings.remittanceAccountNumber,
      notes: settings.remittanceNotes,
    },
  })

  return (
    <>
      <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b bg-background px-4 py-3 sm:px-6">
        <DialogTitle className="text-base font-semibold">
          {invoice.invoiceNumber}
        </DialogTitle>
        <div className="flex items-center gap-3">
          <InvoiceStatusBadge status={invoice.status} />
          <Button size="sm" onClick={onDownload} disabled={downloading}>
            {downloading ? (
              <Loader2
                className="size-4 animate-spin"
                data-icon="inline-start"
              />
            ) : (
              <Download className="size-4" data-icon="inline-start" />
            )}
            Download PDF
          </Button>
        </div>
      </div>
      {secondary && !secondary.locked && (
        <p className="border-b bg-muted/40 px-4 py-2 text-xs text-muted-foreground sm:px-6">
          The {secondary.currency} total uses the{" "}
          {secondary.date ? formatRateDate(secondary.date) : "latest"} rate.
          It&apos;s fixed when the invoice is sent.
        </p>
      )}
      <InvoiceDocumentView doc={doc} />
    </>
  )
}
