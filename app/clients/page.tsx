"use client"

import { useRef, useState } from "react"
import { format } from "date-fns"
import { formatDate } from "@/lib/format"
import { parseLocalDate } from "@/lib/datetime"
import { nextScheduledSend } from "@/lib/invoice-schedule"
import {
  Plus,
  MoreHorizontal,
  Pencil,
  Trash2,
  Users,
  XIcon,
} from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetTitle,
} from "@/components/ui/sheet"
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog"
import { Fact, FactBox } from "@/components/fact-list"
import { PageHeader } from "@/components/page-header"
import { InvoiceStatusBadge } from "@/components/status-badge"
import { useStore } from "@/lib/store"
import { cn } from "@/lib/utils"
import { useMoney } from "@/lib/display-currency"
import { INVOICE_CURRENCY } from "@/lib/invoice-currency"
import type { Client } from "@/lib/types"

const CLIENT_COLORS = [
  "#6366f1",
  "#8b5cf6",
  "#ec4899",
  "#f43f5e",
  "#f97316",
  "#eab308",
  "#22c55e",
  "#14b8a6",
  "#06b6d4",
  "#3b82f6",
]

const emptyForm = {
  name: "",
  email: "",
  phone: "",
  address: "",
  color: CLIENT_COLORS[0],
  invoiceEmail: "",
  invoiceScheduleWeeks: "" as string,
  invoiceScheduleEnabled: false,
  invoiceScheduleAnchor: "" as string,
  invoiceScheduleAutoSend: true,
  showSecondaryCurrency: false,
  gstZeroRated: false,
  invoiceCap: "",
  invoiceCapCurrency: "",
  invoiceMinLineHours: "",
}

/** A positive number typed into a field, or null when it is empty or not one. */
const positive = (text: string) => (Number(text) > 0 ? Number(text) : null)

export default function ClientsPage() {
  const { money } = useMoney()
  const {
    data,
    loading,
    addClient,
    updateClient,
    deleteClient,
    getProjectsByClient,
  } = useStore()
  const [dialogOpen, setDialogOpen] = useState(false)
  // The target outlives the open flag so the dialog keeps its text while it fades out.
  const [deleteTarget, setDeleteTarget] = useState<Client | null>(null)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [editing, setEditing] = useState<Client | null>(null)
  const [form, setForm] = useState(emptyForm)
  const [nameError, setNameError] = useState<string | null>(null)
  const secondaryCurrency = data.settings.secondaryRemittance?.currency || null
  const capCurrencies = [...new Set([INVOICE_CURRENCY, secondaryCurrency, editing?.invoiceCapCurrency])].filter((code): code is string => !!code)
  // Someone paying in a second currency usually thinks of their limit in it.
  const capCurrency = form.invoiceCapCurrency || (form.showSecondaryCurrency && secondaryCurrency) || INVOICE_CURRENCY

  const [selectedClientId, setSelectedClientId] = useState<string | null>(null)
  // Phones show a client's billing in a bottom sheet instead of the second pane.
  const [detailOpen, setDetailOpen] = useState(false)
  const afterDetailClose = useRef<(() => void) | null>(null)
  const detailRef = useRef<HTMLDivElement>(null)
  const [invoicesOpen, setInvoicesOpen] = useState(false)
  const [invoiceSearch, setInvoiceSearch] = useState("")
  const [invoicePage, setInvoicePage] = useState(0)
  const selectedClient =
    data.clients.find((client) => client.id === selectedClientId) ??
    data.clients[0]
  const selectedNextSend = selectedClient?.invoiceScheduleEnabled
    ? nextScheduledSend(
        {
          weeks: selectedClient.invoiceScheduleWeeks,
          anchor: selectedClient.invoiceScheduleAnchor,
          lastSent: selectedClient.lastInvoiceSent,
        },
        data.settings.invoiceWeekendRule,
        data.settings.timezone
      )
    : null
  const issuedInvoices = data.invoices.filter(
    (invoice) => invoice.status !== "draft"
  )
  const clientInvoices = issuedInvoices
    .filter((invoice) => invoice.clientId === selectedClient?.id)
    .sort(
      (a, b) =>
        b.issueDate.localeCompare(a.issueDate) ||
        b.createdAt.localeCompare(a.createdAt)
    )
  const lifetime = clientInvoices.reduce(
    (sum, invoice) => sum + invoice.total,
    0
  )
  const paid = clientInvoices
    .filter((invoice) => invoice.status === "paid")
    .reduce((sum, invoice) => sum + invoice.total, 0)
  const filteredInvoices = clientInvoices.filter((invoice) =>
    `${invoice.invoiceNumber} ${invoice.status} ${invoice.issueDate}`
      .toLowerCase()
      .includes(invoiceSearch.trim().toLowerCase())
  )
  const lastInvoicePage = Math.max(
    0,
    Math.ceil(filteredInvoices.length / 10) - 1
  )
  const currentInvoicePage = Math.min(invoicePage, lastInvoicePage)

  /**
   * Phones get the /invoices row in one bordered list: number and status chip on
   * the left of line 1, the amount on the right, the issue date on line 2.
   */
  function invoiceRows(invoices: typeof clientInvoices, className?: string) {
    return (
      <ul className={cn("max-sm:mt-1.5 max-sm:overflow-hidden max-sm:rounded-lg max-sm:border max-sm:bg-card", className)}>
        {invoices.map((invoice) => (
          <li
            key={invoice.id}
            className="flex items-center justify-between gap-3 border-b py-3 last:border-0 max-sm:px-4 max-sm:py-2.5"
          >
            <div className="min-w-0 max-sm:flex-1">
              <div className="flex min-w-0 items-center gap-2">
                <p className="text-sm font-medium break-words tabular-nums max-sm:min-w-0 max-sm:truncate">
                  {invoice.invoiceNumber}
                </p>
                <span className="shrink-0 sm:hidden">
                  <InvoiceStatusBadge status={invoice.status} />
                </span>
                <p className="ml-auto shrink-0 text-sm font-medium tabular-nums sm:hidden">
                  {money(invoice.total)}
                </p>
              </div>
              <p className="text-xs text-muted-foreground tabular-nums max-sm:mt-0.5">
                {formatDate(invoice.issueDate)}
              </p>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1 max-sm:hidden">
              <p className="text-sm font-medium tabular-nums">
                {money(invoice.total)}
              </p>
              <InvoiceStatusBadge status={invoice.status} />
            </div>
          </li>
        ))}
      </ul>
    )
  }

  function openCreate() {
    setEditing(null)
    setForm({
      ...emptyForm,
      color: CLIENT_COLORS[Math.floor(Math.random() * CLIENT_COLORS.length)],
    })
    setNameError(null)
    setDialogOpen(true)
  }

  function openEdit(client: Client) {
    setEditing(client)
    setForm({
      name: client.name,
      email: client.email,
      phone: client.phone,
      address: client.address,
      color: client.color,
      invoiceEmail: client.invoiceEmail ?? "",
      invoiceScheduleWeeks: client.invoiceScheduleWeeks?.toString() ?? "",
      invoiceScheduleEnabled: client.invoiceScheduleEnabled ?? false,
      invoiceScheduleAnchor: client.invoiceScheduleAnchor ?? "",
      invoiceScheduleAutoSend: client.invoiceScheduleAutoSend ?? true,
      showSecondaryCurrency: client.showSecondaryCurrency ?? false,
      gstZeroRated: client.gstZeroRated ?? false,
      invoiceCap: client.invoiceCap?.toString() ?? "",
      invoiceCapCurrency: client.invoiceCapCurrency ?? "",
      invoiceMinLineHours: client.invoiceMinLineHours?.toString() ?? "",
    })
    setNameError(null)
    setDialogOpen(true)
  }

  async function handleSave() {
    if (!form.name.trim()) {
      setNameError("Enter a client name")
      document.getElementById("name")?.focus()
      return
    }
    const cap = positive(form.invoiceCap)
    const capUnit = cap ? capCurrency : null
    const minLineHours = positive(form.invoiceMinLineHours)
    const payload = {
      name: form.name.trim(),
      email: form.email,
      phone: form.phone,
      address: form.address,
      color: form.color,
      invoiceEmail: form.invoiceEmail,
      invoiceScheduleWeeks: form.invoiceScheduleWeeks
        ? parseInt(form.invoiceScheduleWeeks)
        : null,
      invoiceScheduleAnchor: form.invoiceScheduleAnchor || null,
      invoiceScheduleEnabled: form.invoiceScheduleEnabled,
      invoiceScheduleAutoSend: form.invoiceScheduleAutoSend,
      // Sent only when it changes, so saving other client fields never depends on it.
      ...(form.showSecondaryCurrency !== (editing?.showSecondaryCurrency ?? false)
        ? { showSecondaryCurrency: form.showSecondaryCurrency }
        : {}),
      ...(form.gstZeroRated !== (editing?.gstZeroRated ?? false)
        ? { gstZeroRated: form.gstZeroRated }
        : {}),
      ...(cap !== (editing?.invoiceCap ?? null) || capUnit !== (editing?.invoiceCapCurrency ?? null)
        ? { invoiceCap: cap, invoiceCapCurrency: capUnit }
        : {}),
      // Turning a limit on starts from the last invoice, so time left off earlier ones isn't billed now.
      ...(editing && cap && !editing.invoiceCap
        ? { invoiceCapFrom: editing.lastInvoiceSent }
        : {}),
      ...(minLineHours !== (editing?.invoiceMinLineHours ?? null)
        ? { invoiceMinLineHours: minLineHours }
        : {}),
    }
    if (editing) {
      await updateClient(editing.id, payload)
      toast.success("Client updated")
    } else {
      await addClient({ ...payload, lastInvoiceSent: null })
      toast.success("Client created")
    }
    setDialogOpen(false)
  }

  async function handleDelete(client: Client) {
    try {
      await deleteClient(client.id)
      toast.success("Client deleted")
    } catch {
      toast.error("Couldn't delete the client")
    }
    setDeleteOpen(false)
  }

  const deleteCounts = (() => {
    if (!deleteTarget) return null
    const projectIds = new Set(data.projects.filter((p) => p.clientId === deleteTarget.id).map((p) => p.id))
    return {
      projects: projectIds.size,
      entries: data.timeEntries.filter((t) => projectIds.has(t.projectId)).length,
      expenses: data.expenses.filter((e) => projectIds.has(e.projectId)).length,
    }
  })()

  function selectClient(id: string) {
    setSelectedClientId(id)
    if (window.matchMedia("(width < 40rem)").matches) setDetailOpen(true)
  }

  /** Closes the phone detail sheet, then runs `action`, so a dialog it opens keeps focus. */
  function closeDetailThen(action: () => void) {
    if (!detailOpen) return action()
    afterDetailClose.current = action
    setDetailOpen(false)
  }

  function openAllInvoices() {
    setInvoiceSearch("")
    setInvoicePage(0)
    setInvoicesOpen(true)
  }

  function clientActionsMenu(client: Client, triggerClassName?: string) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-xs"
            className={triggerClassName}
            aria-label={`Actions for ${client.name}`}
          >
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem className="max-sm:min-h-11" onClick={() => closeDetailThen(() => openEdit(client))}>
            <Pencil className="size-4" />
            Edit
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => closeDetailThen(() => { setDeleteTarget(client); setDeleteOpen(true) })}
            className="text-destructive focus:text-destructive max-sm:min-h-11"
          >
            <Trash2 className="size-4" />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }

  const projectCount = selectedClient ? getProjectsByClient(selectedClient.id).length : 0

  return (
    <>
      <ConfirmDeleteDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={`Delete ${deleteTarget?.name ?? "client"}?`}
        description={
          <>
            This also deletes {deleteCounts?.projects ?? 0} {deleteCounts?.projects === 1 ? "project" : "projects"},{" "}
            {deleteCounts?.entries ?? 0} time {deleteCounts?.entries === 1 ? "entry" : "entries"} and {deleteCounts?.expenses ?? 0}{" "}
            {deleteCounts?.expenses === 1 ? "expense" : "expenses"}. This can&apos;t be undone.
          </>
        }
        confirmLabel="Delete client"
        onConfirm={() => (deleteTarget ? handleDelete(deleteTarget) : undefined)}
      />
      <PageHeader
        title="Clients"
        primary={{ label: "New client", icon: Plus, onClick: openCreate, testId: "new-client" }}
        actions={
          <Button size="sm" onClick={openCreate}>
            <Plus className="size-4" data-icon="inline-start" />
            New Client
          </Button>
        }
      />

      {loading ? (
        <p className="py-12 text-center text-sm text-muted-foreground">
          Loading clients…
        </p>
      ) : data.clients.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-16 text-center">
            <div className="mb-4 flex size-12 items-center justify-center rounded-full bg-muted">
              <Users className="size-5 text-muted-foreground" />
            </div>
            <p className="text-sm font-medium">No clients yet</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Create your first client to get started
            </p>
            <Button size="sm" className="mt-4" onClick={openCreate}>
              <Plus className="size-4" data-icon="inline-start" />
              New Client
            </Button>
          </CardContent>
        </Card>
      ) : selectedClient ? (
        <>
          <div className="mb-4 flex flex-wrap justify-between gap-2 text-xs text-muted-foreground max-sm:hidden">
            <span>
              {data.clients.length}{" "}
              {data.clients.length === 1 ? "client" : "clients"} · Select a
              client to see billing
            </span>
            <span>All time · {INVOICE_CURRENCY} · Drafts excluded</span>
          </div>
          <div className="grid min-w-0 overflow-hidden rounded-lg border bg-card lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
            <div className="min-w-0" aria-label="Clients">
              {data.clients.map((client) => {
                const total = issuedInvoices
                  .filter((invoice) => invoice.clientId === client.id)
                  .reduce((sum, invoice) => sum + invoice.total, 0)
                const selected = client.id === selectedClient.id
                return (
                  <button
                    key={client.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => selectClient(client.id)}
                    className={`flex w-full items-center justify-between gap-3 border-b px-4 py-2.5 max-sm:items-start text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset max-sm:rounded-none max-sm:last:border-b-0 sm:border-l-2 sm:px-5 sm:py-4 ${selected ? "sm:border-l-primary sm:bg-primary/10" : "hover:bg-muted/50 sm:border-l-transparent"}`}
                  >
                    {/* Phones: the house row, a small colour dot and no repeated caption. */}
                    <span className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
                      <span
                        aria-hidden
                        className="size-2.5 shrink-0 rounded-full sm:size-8 sm:rounded-md"
                        style={{
                          backgroundColor: client.color || CLIENT_COLORS[0],
                        }}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium sm:font-semibold">
                          {client.name}
                        </span>
                        {client.email && (
                          <span className="block truncate text-xs text-muted-foreground">
                            {client.email}
                          </span>
                        )}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-sm font-semibold tabular-nums max-sm:font-medium">
                        {money(total)}
                      </span>
                      <span className="block text-xs text-muted-foreground max-sm:sr-only">
                        Lifetime invoiced
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
            <section
              aria-label="Client billing detail"
              className="min-w-0 border-t p-4 max-sm:hidden sm:p-6 lg:border-t-0 lg:border-l"
            >
              <div className="mb-6 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-lg font-semibold break-words">
                    {selectedClient.name}
                  </h2>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {getProjectsByClient(selectedClient.id).length}{" "}
                    {getProjectsByClient(selectedClient.id).length === 1
                      ? "project"
                      : "projects"}
                  </p>
                </div>
                {clientActionsMenu(selectedClient)}
              </div>
              <p className="text-xs text-muted-foreground">Lifetime invoiced</p>
              <p className="mt-1 text-3xl font-semibold tracking-tight break-words tabular-nums sm:text-4xl">
                {money(lifetime)}
              </p>
              <div className="mt-6 grid grid-cols-2 gap-4 border-b pb-6">
                <div>
                  <p className="text-xs text-muted-foreground">Paid</p>
                  <p className="mt-1 text-lg font-medium break-words tabular-nums">
                    {money(paid)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Outstanding</p>
                  <p className="mt-1 text-lg font-medium break-words text-warning-foreground tabular-nums">
                    {money(lifetime - paid)}
                  </p>
                </div>
              </div>
              <div className="space-y-2 border-b py-4 text-xs text-muted-foreground">
                {selectedClient.email && (
                  <p className="break-all">{selectedClient.email}</p>
                )}
                {selectedClient.phone && <p>{selectedClient.phone}</p>}
                {selectedClient.invoiceScheduleEnabled &&
                selectedClient.invoiceScheduleWeeks ? (
                  <span className="inline-flex rounded-md bg-success/10 px-2 py-1 text-success-foreground">
                    Auto-invoice every {selectedClient.invoiceScheduleWeeks}w
                    {!selectedClient.invoiceScheduleAutoSend && " (draft only)"}
                    {selectedNextSend &&
                      ` · next ${format(parseLocalDate(selectedNextSend), "EEE, MMM d")}`}
                  </span>
                ) : (
                  <p>Manual invoicing</p>
                )}
              </div>
              <h3 className="mt-5 text-xs text-muted-foreground">
                Recent invoices · {clientInvoices.length} total
              </h3>
              {clientInvoices.length ? (
                // The hairline above "View all invoices".
                invoiceRows(clientInvoices.slice(0, 5), "border-b")
              ) : (
                <p className="py-6 text-sm text-muted-foreground">
                  No issued invoices yet. Drafts appear on the Invoices page.
                </p>
              )}
              {clientInvoices.length > 0 && (
                <Button
                  variant="link"
                  className="mt-2 px-0"
                  onClick={openAllInvoices}
                >
                  View all invoices
                </Button>
              )}
            </section>
          </div>
        </>
      ) : null}

      {selectedClient && (
        <Sheet open={detailOpen} onOpenChange={setDetailOpen}>
          <SheetContent
            side="bottom"
            showCloseButton={false}
            aria-describedby={undefined}
            ref={detailRef}
            data-testid="client-detail-sheet"
            className="max-h-[85dvh] gap-0 overflow-y-auto overscroll-contain rounded-t-xl pb-[max(1rem,env(safe-area-inset-bottom))] sm:hidden"
            onOpenAutoFocus={(event) => {
              // Focus the sheet itself rather than its first button.
              event.preventDefault()
              detailRef.current?.focus()
            }}
            onCloseAutoFocus={(event) => {
              const action = afterDetailClose.current
              if (!action) return
              afterDetailClose.current = null
              event.preventDefault()
              action()
            }}
          >
            <div className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-1 border-b bg-popover pr-1 pl-4">
              <div className="min-w-0 flex-1">
                <SheetTitle className="truncate text-sm font-medium">{selectedClient.name}</SheetTitle>
                <p className="text-xs text-muted-foreground">
                  {projectCount} {projectCount === 1 ? "project" : "projects"}
                </p>
              </div>
              {clientActionsMenu(selectedClient, "size-11 text-muted-foreground")}
              <SheetClose asChild>
                <Button variant="ghost" size="icon" className="size-11" aria-label="Close">
                  <XIcon />
                </Button>
              </SheetClose>
            </div>
            <div className="px-4 pt-3">
              <FactBox>
                <Fact label="Lifetime invoiced" value={money(lifetime)} />
                <Fact label="Paid" value={money(paid)} />
                <Fact label="Outstanding" value={money(lifetime - paid)} tone={lifetime - paid > 0 ? "warning" : "default"} />
                {selectedClient.email && (
                  <Fact label="Email" value={<span className="break-all">{selectedClient.email}</span>} />
                )}
                {selectedClient.phone && <Fact label="Phone" value={selectedClient.phone} />}
                <Fact
                  label="Invoicing"
                  value={
                    selectedClient.invoiceScheduleEnabled && selectedClient.invoiceScheduleWeeks ? (
                      <>
                        Every {selectedClient.invoiceScheduleWeeks}w
                        {!selectedClient.invoiceScheduleAutoSend && " (draft only)"}
                        {selectedNextSend &&
                          ` · next ${format(parseLocalDate(selectedNextSend), "EEE, MMM d")}`}
                      </>
                    ) : (
                      "Manual"
                    )
                  }
                  tone={selectedClient.invoiceScheduleEnabled && selectedClient.invoiceScheduleWeeks ? "success" : "default"}
                />
              </FactBox>
              <p className="mt-1.5 text-xs text-muted-foreground">All time · {INVOICE_CURRENCY} · Drafts excluded</p>
              <h3 className="mt-4 text-xs text-muted-foreground">
                Recent invoices{clientInvoices.length > 0 && ` · ${clientInvoices.length} total`}
              </h3>
              {clientInvoices.length ? (
                invoiceRows(clientInvoices.slice(0, 5))
              ) : (
                <p className="mt-2 rounded-lg border bg-card px-4 py-6 text-sm text-muted-foreground">
                  No issued invoices yet. Drafts appear on the Invoices page.
                </p>
              )}
              {clientInvoices.length > 0 && (
                <Button
                  variant="outline"
                  className="mt-2 h-11 w-full"
                  onClick={() => closeDetailThen(openAllInvoices)}
                >
                  View all invoices
                </Button>
              )}
            </div>
          </SheetContent>
        </Sheet>
      )}

      <Dialog open={invoicesOpen} onOpenChange={setInvoicesOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="break-words">
              {selectedClient?.name} invoices
            </DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">
            All time · {INVOICE_CURRENCY} · Drafts excluded
          </p>
          <Input
            aria-label="Search invoices"
            placeholder="Search number, status, or date…"
            value={invoiceSearch}
            onChange={(event) => {
              setInvoiceSearch(event.target.value)
              setInvoicePage(0)
            }}
          />
          <div>
            {filteredInvoices.length ? (
              invoiceRows(
                filteredInvoices.slice(
                  currentInvoicePage * 10,
                  (currentInvoicePage + 1) * 10
                )
              )
            ) : (
              <p className="py-6 text-sm text-muted-foreground">
                No invoices match your search.
              </p>
            )}
          </div>
          <div className="flex items-center justify-between gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={currentInvoicePage === 0}
              onClick={() => setInvoicePage(currentInvoicePage - 1)}
            >
              Previous
            </Button>
            <span className="text-xs text-muted-foreground tabular-nums">
              {currentInvoicePage + 1} / {lastInvoicePage + 1}
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={currentInvoicePage >= lastInvoicePage}
              onClick={() => setInvoicePage(currentInvoicePage + 1)}
            >
              Next
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? "Edit Client" : "New Client"}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="grid gap-2">
              <Label htmlFor="name">Name</Label>
              <Input
                id="name"
                value={form.name}
                onChange={(e) => {
                  setForm({ ...form, name: e.target.value })
                  setNameError(null)
                }}
                placeholder="Acme Corporation"
                aria-invalid={!!nameError || undefined}
                aria-describedby={nameError ? "name-error" : undefined}
              />
              {nameError && (
                <p id="name-error" className="text-xs text-destructive">
                  {nameError}
                </p>
              )}
            </div>
            <div className="grid gap-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="contact@acme.com"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="phone">Phone</Label>
              <Input
                id="phone"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="+1 (555) 000-0000"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="address">Address</Label>
              <Input
                id="address"
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                placeholder="123 Main St, City"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="invoice-email">Invoice Email</Label>
              <Input
                id="invoice-email"
                type="email"
                value={form.invoiceEmail}
                onChange={(e) =>
                  setForm({ ...form, invoiceEmail: e.target.value })
                }
                placeholder="billing@acme.com"
              />
            </div>
            <div className="grid gap-3 rounded-md border p-3">
              <label htmlFor="schedule-enabled" className="flex max-sm:min-h-11 pointer-coarse:min-h-11 w-full cursor-pointer items-start gap-3">
                <Checkbox
                  id="schedule-enabled"
                  checked={form.invoiceScheduleEnabled}
                  onCheckedChange={(v) =>
                    setForm({ ...form, invoiceScheduleEnabled: !!v })
                  }
                  className="mt-0.5"
                />
                <span className="grid gap-0.5">
                  <span
                    className="text-sm font-medium"
                  >
                    Auto-invoice on a schedule
                  </span>
                  <span className="text-xs font-normal text-muted-foreground">
                    Automatically build an invoice from billable time +
                    uninvoiced expenses on the chosen interval.
                  </span>
                </span>
              </label>
              {form.invoiceScheduleEnabled && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="grid gap-1.5">
                      <Label htmlFor="schedule-weeks" className="text-xs">
                        Every (weeks)
                      </Label>
                      <Input
                        id="schedule-weeks"
                        type="number"
                        min="1"
                        value={form.invoiceScheduleWeeks}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            invoiceScheduleWeeks: e.target.value,
                          })
                        }
                        placeholder="2"
                      />
                    </div>
                    <div className="grid gap-1.5">
                      <Label htmlFor="schedule-anchor" className="text-xs">
                        First send date
                      </Label>
                      <Input
                        id="schedule-anchor"
                        type="date"
                        value={form.invoiceScheduleAnchor}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            invoiceScheduleAnchor: e.target.value,
                          })
                        }
                      />
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    After the first email, each one counts from the day the last
                    one went out. Weekend sends follow Settings → Invoicing.
                  </p>
                  <label htmlFor="schedule-autosend" className="flex max-sm:min-h-11 pointer-coarse:min-h-11 w-full cursor-pointer items-start gap-3">
                    <Checkbox
                      id="schedule-autosend"
                      checked={form.invoiceScheduleAutoSend}
                      onCheckedChange={(v) =>
                        setForm({ ...form, invoiceScheduleAutoSend: !!v })
                      }
                      className="mt-0.5"
                    />
                    <span className="grid gap-0.5">
                      <span
                        className="text-sm font-medium"
                      >
                        Email automatically
                      </span>
                      <span className="text-xs font-normal text-muted-foreground">
                        Off → invoice is created as a draft for you to review.
                      </span>
                    </span>
                  </label>
                </>
              )}
            </div>
            <div className="flex items-start gap-3 rounded-md border p-3">
              <Checkbox
                id="secondary-currency"
                checked={!!secondaryCurrency && form.showSecondaryCurrency}
                disabled={!secondaryCurrency}
                onCheckedChange={(v) =>
                  setForm({ ...form, showSecondaryCurrency: !!v })
                }
                className="mt-0.5"
              />
              <div className="grid gap-0.5">
                <Label
                  htmlFor="secondary-currency"
                  className="text-sm font-medium"
                >
                  {secondaryCurrency
                    ? `Also offer ${secondaryCurrency} payment`
                    : "Offer a second payment currency"}
                </Label>
                <p className="text-xs text-muted-foreground">
                  {secondaryCurrency
                    ? `Invoices stay in ${INVOICE_CURRENCY} and also show the ${secondaryCurrency} total at the rate on the day they're sent, with your ${secondaryCurrency} account.`
                    : "Add a second account under Settings → Remittance Information first."}
                </p>
              </div>
            </div>
            <fieldset className="grid gap-3 rounded-md border p-3">
              <legend className="sr-only">Invoice limits</legend>
              <div className="grid grid-cols-2 gap-3">
                <div className="grid content-start gap-1.5">
                  <Label htmlFor="invoice-cap" className="text-xs">
                    Most per invoice
                  </Label>
                  <div className="flex min-w-0 gap-1.5">
                    <Input
                      id="invoice-cap"
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="any"
                      className="min-w-0"
                      value={form.invoiceCap}
                      onChange={(e) => setForm({ ...form, invoiceCap: e.target.value })}
                      placeholder="No limit"
                    />
                    <Select
                      value={capCurrency}
                      onValueChange={(v) => setForm({ ...form, invoiceCapCurrency: v })}
                    >
                      <SelectTrigger aria-label="Limit currency" className="shrink-0">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {capCurrencies.map((code) => (
                          <SelectItem key={code} value={code}>
                            {code}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="grid content-start gap-1.5">
                  <Label htmlFor="invoice-min-line" className="text-xs">
                    Shortest line (hours)
                  </Label>
                  <Input
                    id="invoice-min-line"
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="any"
                    value={form.invoiceMinLineHours}
                    onChange={(e) => setForm({ ...form, invoiceMinLineHours: e.target.value })}
                    placeholder="Any length"
                  />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                The oldest work is billed first, and anything over the limit waits
                for the next invoice. Time left off invoices sent before you set
                a limit stays off. Shorter entries are joined into one line; their
                hours stay the same.
              </p>
            </fieldset>
            <div className="flex items-start gap-3 rounded-md border p-3">
              <Checkbox
                id="gst-zero-rated"
                checked={form.gstZeroRated}
                onCheckedChange={(v) => setForm({ ...form, gstZeroRated: !!v })}
                className="mt-0.5"
              />
              <div className="grid gap-0.5">
                <Label htmlFor="gst-zero-rated" className="text-sm font-medium">
                  Outside Canada (GST zero-rated)
                </Label>
                <p className="text-xs text-muted-foreground">
                  Invoices show GST (Canada) at 0%, zero-rated. Put their full address, including the country, above.
                </p>
              </div>
            </div>
            <div className="grid gap-2">
              <Label id="client-color-label">Color</Label>
              {/* On touch each swatch sits in a 44px button, five to a row. */}
              <div role="group" aria-labelledby="client-color-label" className="flex flex-wrap gap-2 pointer-coarse:-ml-2 pointer-coarse:grid pointer-coarse:w-fit pointer-coarse:grid-cols-5 pointer-coarse:gap-1">
                {CLIENT_COLORS.map((color, index) => (
                  <button
                    key={color}
                    type="button"
                    aria-label={`Color ${index + 1}`}
                    aria-pressed={form.color === color}
                    className="flex size-7 items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring pointer-coarse:size-11 pointer-coarse:focus-visible:outline-offset-0"
                    onClick={() => setForm({ ...form, color })}
                  >
                    <span
                      aria-hidden
                      className="size-7 shrink-0 rounded-md ring-2 ring-offset-2 ring-offset-background transition-all"
                      style={{
                        backgroundColor: color,
                        ["--tw-ring-color" as string]:
                          form.color === color ? color : "transparent",
                      }}
                    />
                  </button>
                ))}
              </div>
            </div>
          </div>
          <DialogFooter className="sticky -bottom-4 bg-popover">
            <DialogClose asChild>
              <Button variant="outline">Cancel</Button>
            </DialogClose>
            <Button onClick={handleSave}>
              {editing ? "Save Changes" : "Create Client"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
