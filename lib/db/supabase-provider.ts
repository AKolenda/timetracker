import type { SupabaseClient } from "@supabase/supabase-js"
import type {
  ActiveTimer,
  Client,
  Project,
  TimeEntry,
  Expense,
  Invoice,
  InvoiceLineItem,
  Settings,
} from "../types"
import { defaultSettings } from "../types"
import type { AgentTimeHostSettings, DataProvider } from "./provider"
import { parseAgentTimeHosts, parseAgentTimeHostLabels } from "../agent-time-hosts"
import { normalizeBillFactor } from "../billing"
import { parseWeekendSendRule } from "../invoice-schedule"
import { parseSecondaryRemittance } from "../invoice-currency"
import { lineChangeRows, type InvoiceLineChanges } from "../invoice-lines"
import { normalizeGstNumber } from "../invoice-gst"
import { reminderDays } from "../payment-reminders"

export function rowToClient(row: Record<string, unknown>): Client {
  return {
    id: row.id as string,
    name: row.name as string,
    email: row.email as string,
    phone: row.phone as string,
    address: row.address as string,
    color: row.color as string,
    invoiceEmail: row.invoice_email as string,
    invoiceScheduleWeeks: row.invoice_schedule_weeks as number | null,
    invoiceScheduleAnchor: (row.invoice_schedule_anchor as string | null) ?? null,
    invoiceScheduleEnabled: (row.invoice_schedule_enabled as boolean) ?? false,
    invoiceScheduleAutoSend: (row.invoice_schedule_auto_send as boolean) ?? true,
    lastInvoiceSent: row.last_invoice_sent as string | null,
    showSecondaryCurrency: (row.show_secondary_currency as boolean) ?? false,
    gstZeroRated: (row.gst_zero_rated as boolean) ?? false,
    invoiceCap: row.invoice_cap == null ? null : Number(row.invoice_cap),
    invoiceCapCurrency: (row.invoice_cap_currency as string | null) ?? null,
    invoiceCapFrom: (row.invoice_cap_from as string | null) ?? null,
    invoiceMinLineHours: row.invoice_min_line_hours == null ? null : Number(row.invoice_min_line_hours),
    createdAt: row.created_at as string,
  }
}

function rowToProject(row: Record<string, unknown>): Project {
  return {
    id: row.id as string,
    clientId: row.client_id as string,
    name: row.name as string,
    rate: Number(row.rate),
    currency: row.currency as string,
    status: row.status as Project["status"],
    color: (row.color as string) ?? "",
    agentFolders: Array.isArray(row.agent_folders) ? (row.agent_folders as string[]) : [],
    createdAt: row.created_at as string,
  }
}

export function rowToTimeEntry(row: Record<string, unknown>): TimeEntry {
  return {
    agentTimeTitleStatus: row.agent_time_title_status === "pending" || row.agent_time_title_status === "failed" ? row.agent_time_title_status : null,
    agentTimeSources: (Array.isArray(row.agent_time_sources) ? row.agent_time_sources : []) as TimeEntry["agentTimeSources"],
    id: row.id as string,
    projectId: row.project_id as string,
    description: row.description as string,
    startTime: row.start_time as string,
    endTime: row.end_time as string | null,
    duration: Number(row.duration),
    billable: row.billable as boolean,
    billFactor: row.bill_factor == null ? 1 : normalizeBillFactor(Number(row.bill_factor)),
    date: row.date as string,
    invoiceLine: typeof row.invoice_line === "string" && row.invoice_line.trim() ? row.invoice_line : null,
  }
}

function rowToExpense(row: Record<string, unknown>): Expense {
  return {
    id: row.id as string,
    projectId: row.project_id as string,
    description: row.description as string,
    amount: Number(row.amount),
    category: row.category as string,
    date: row.date as string,
    notes: row.notes as string,
    invoiced: (row.invoiced as boolean) ?? false,
  }
}

function parseChatBillFactors(value: unknown): Record<string, number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value).filter(([, factor]) => typeof factor === "number" && Number.isFinite(factor)).map(([key, factor]) => [key, normalizeBillFactor(factor)]))
}

function rowToAgentTimeHostSettings(row: Record<string, unknown>): AgentTimeHostSettings {
  return {
    agentTimeHosts: parseAgentTimeHosts(row.agent_time_hosts),
    agentTimeHostLabels: parseAgentTimeHostLabels(row.agent_time_host_labels),
  }
}

export function rowToSettings(row: Record<string, unknown>): Settings {
  return {
    id: row.id as string,
    businessName: row.business_name as string,
    businessEmail: row.business_email as string,
    businessPhone: row.business_phone as string,
    businessAddress: row.business_address as string,
    gstNumber: normalizeGstNumber(row.gst_number),
    remittanceFirstName: row.remittance_first_name as string,
    remittanceLastName: row.remittance_last_name as string,
    remittanceBankName: row.remittance_bank_name as string,
    remittanceRoutingNumber: row.remittance_routing_number as string,
    remittanceAccountNumber: row.remittance_account_number as string,
    remittanceNotes: row.remittance_notes as string,
    invoicePrefix: row.invoice_prefix as string,
    nextInvoiceNumber: Number(row.next_invoice_number),
    payoutCurrency: (row.payout_currency as string) ?? "USD",
    payoutMinAmount: Number(row.payout_min_amount ?? 50),
    payoutNotes: (row.payout_notes as string) ?? "",
    emailSubject: (row.email_subject as string) ?? "",
    emailGreeting: (row.email_greeting as string) ?? "",
    emailSignature: (row.email_signature as string) ?? "",
    emailAccentColor: (row.email_accent_color as string) ?? "#111827",
    emailFromAddress: (row.email_from_address as string) ?? "",
    emailReplyTo: (row.email_reply_to as string) ?? "",
    timezone: (row.timezone as string) ?? "",
    defaultInvoiceDueDays: Number(row.default_invoice_due_days ?? 30),
    invoiceWeekendRule: parseWeekendSendRule(row.invoice_weekend_rule),
    paymentRemindersEnabled: row.payment_reminders_enabled === true,
    paymentReminderFirstDays: reminderDays(row.payment_reminder_first_days, 7),
    paymentReminderRepeatDays: reminderDays(row.payment_reminder_repeat_days, 3),
    paymentReminderSubject: (row.payment_reminder_subject as string) ?? "",
    paymentReminderMessage: (row.payment_reminder_message as string) ?? "",
    displayCurrency: (row.display_currency as string) ?? "",
    secondaryRemittance: parseSecondaryRemittance(row.secondary_remittance),
    ...rowToAgentTimeHostSettings(row),
    agentTimeMaxMinutes: typeof row.agent_time_max_minutes === "number" ? row.agent_time_max_minutes : null,
    agentTimeChatBillFactors: parseChatBillFactors(row.agent_time_chat_bill_factors),
  }
}

export function rowToInvoice(
  row: Record<string, unknown>,
  lineItems: InvoiceLineItem[]
): Invoice {
  return {
    id: row.id as string,
    invoiceNumber: row.invoice_number as string,
    clientId: row.client_id as string,
    status: row.status as Invoice["status"],
    issueDate: row.issue_date as string,
    dueDate: row.due_date as string,
    subtotal: Number(row.subtotal),
    tax: Number(row.tax),
    total: Number(row.total),
    notes: row.notes as string,
    lineItems,
    fxCurrency: (row.fx_currency as string | null) ?? null,
    fxRate: row.fx_rate == null ? null : Number(row.fx_rate),
    fxRateDate: (row.fx_rate_date as string | null) ?? null,
    gstNumber: (row.gst_number as string | null) ?? null,
    gstZeroRated: (row.gst_zero_rated as boolean) ?? false,
    lastReminderAt: (row.last_reminder_at as string | null) ?? null,
    reminderCount: Number(row.reminder_count ?? 0),
    createdAt: row.created_at as string,
  }
}

export function rowToLineItem(row: Record<string, unknown>): InvoiceLineItem {
  return {
    id: row.id as string,
    invoiceId: row.invoice_id as string,
    description: row.description as string,
    quantity: Number(row.quantity),
    unitPrice: Number(row.unit_price),
    amount: Number(row.amount),
    type: row.type as InvoiceLineItem["type"],
    sourceId: row.source_id as string | null,
    sourceIds: Array.isArray(row.source_ids) ? (row.source_ids as string[]) : null,
  }
}

function timeEntryRow(updates: Partial<TimeEntry>) {
  const row: Record<string, unknown> = {}
  if (updates.agentTimeTitleStatus !== undefined) row.agent_time_title_status = updates.agentTimeTitleStatus
  if (updates.description !== undefined || updates.startTime !== undefined || updates.endTime !== undefined) row.agent_time_title_status = null
  if (updates.agentTimeSources !== undefined) row.agent_time_sources = updates.agentTimeSources
  if (updates.description !== undefined) row.description = updates.description
  if (updates.projectId !== undefined) row.project_id = updates.projectId
  if (updates.startTime !== undefined) row.start_time = updates.startTime
  if (updates.endTime !== undefined) row.end_time = updates.endTime
  if (updates.duration !== undefined) row.duration = updates.duration
  if (updates.billable !== undefined) row.billable = updates.billable
  if (updates.billFactor !== undefined) row.bill_factor = normalizeBillFactor(updates.billFactor)
  if (updates.date !== undefined) row.date = updates.date
  if (updates.invoiceLine !== undefined) row.invoice_line = updates.invoiceLine?.trim() || null
  return row
}

export class SupabaseProvider implements DataProvider {
  constructor(private db: SupabaseClient) {}

  async getClients(): Promise<Client[]> {
    const { data, error } = await this.db
      .from("clients")
      .select("*")
      .order("created_at", { ascending: false })
    if (error) throw error
    return (data ?? []).map(rowToClient)
  }

  async getClient(id: string): Promise<Client | null> {
    const { data, error } = await this.db
      .from("clients")
      .select("*")
      .eq("id", id)
      .maybeSingle()
    if (error) throw error
    return data ? rowToClient(data) : null
  }

  async createClient(
    client: Omit<Client, "id" | "createdAt">
  ): Promise<Client> {
    const { data, error } = await this.db
      .from("clients")
      .insert({
        name: client.name,
        email: client.email,
        phone: client.phone,
        address: client.address,
        color: client.color,
        invoice_email: client.invoiceEmail,
        invoice_schedule_weeks: client.invoiceScheduleWeeks,
        invoice_schedule_anchor: client.invoiceScheduleAnchor,
        invoice_schedule_enabled: client.invoiceScheduleEnabled ?? false,
        invoice_schedule_auto_send: client.invoiceScheduleAutoSend ?? true,
        ...(client.showSecondaryCurrency ? { show_secondary_currency: true } : {}),
        ...(client.gstZeroRated ? { gst_zero_rated: true } : {}),
        ...(client.invoiceCap ? { invoice_cap: client.invoiceCap, invoice_cap_currency: client.invoiceCapCurrency } : {}),
        ...(client.invoiceMinLineHours ? { invoice_min_line_hours: client.invoiceMinLineHours } : {}),
      })
      .select()
      .single()
    if (error) throw error
    return rowToClient(data)
  }

  async updateClient(id: string, updates: Partial<Client>): Promise<void> {
    const row: Record<string, unknown> = {}
    if (updates.name !== undefined) row.name = updates.name
    if (updates.email !== undefined) row.email = updates.email
    if (updates.phone !== undefined) row.phone = updates.phone
    if (updates.address !== undefined) row.address = updates.address
    if (updates.color !== undefined) row.color = updates.color
    if (updates.invoiceEmail !== undefined)
      row.invoice_email = updates.invoiceEmail
    if (updates.invoiceScheduleWeeks !== undefined)
      row.invoice_schedule_weeks = updates.invoiceScheduleWeeks
    if (updates.invoiceScheduleAnchor !== undefined)
      row.invoice_schedule_anchor = updates.invoiceScheduleAnchor
    if (updates.invoiceScheduleEnabled !== undefined)
      row.invoice_schedule_enabled = updates.invoiceScheduleEnabled
    if (updates.invoiceScheduleAutoSend !== undefined)
      row.invoice_schedule_auto_send = updates.invoiceScheduleAutoSend
    if (updates.lastInvoiceSent !== undefined)
      row.last_invoice_sent = updates.lastInvoiceSent
    if (updates.showSecondaryCurrency !== undefined)
      row.show_secondary_currency = updates.showSecondaryCurrency
    if (updates.gstZeroRated !== undefined)
      row.gst_zero_rated = updates.gstZeroRated
    if (updates.invoiceCap !== undefined) row.invoice_cap = updates.invoiceCap
    if (updates.invoiceCapCurrency !== undefined)
      row.invoice_cap_currency = updates.invoiceCapCurrency
    if (updates.invoiceCapFrom !== undefined)
      row.invoice_cap_from = updates.invoiceCapFrom
    if (updates.invoiceMinLineHours !== undefined)
      row.invoice_min_line_hours = updates.invoiceMinLineHours
    const { error } = await this.db.from("clients").update(row).eq("id", id)
    if (error) throw error
  }

  async deleteClient(id: string): Promise<void> {
    const { error } = await this.db.from("clients").delete().eq("id", id)
    if (error) throw error
  }

  async getProjects(): Promise<Project[]> {
    const { data, error } = await this.db
      .from("projects")
      .select("*")
      .order("created_at", { ascending: false })
    if (error) throw error
    return (data ?? []).map(rowToProject)
  }

  async getProject(id: string): Promise<Project | null> {
    const { data, error } = await this.db
      .from("projects")
      .select("*")
      .eq("id", id)
      .maybeSingle()
    if (error) throw error
    return data ? rowToProject(data) : null
  }

  async createProject(
    project: Omit<Project, "id" | "createdAt">
  ): Promise<Project> {
    const { data, error } = await this.db
      .from("projects")
      .insert({
        client_id: project.clientId,
        name: project.name,
        rate: project.rate,
        currency: project.currency,
        status: project.status,
        color: project.color ?? "",
        // Only sent when used, so creating projects still works before migration 014.
        ...(project.agentFolders?.length ? { agent_folders: project.agentFolders } : {}),
      })
      .select()
      .single()
    if (error) throw error
    return rowToProject(data)
  }

  async updateProject(id: string, updates: Partial<Project>): Promise<void> {
    const row: Record<string, unknown> = {}
    if (updates.name !== undefined) row.name = updates.name
    if (updates.clientId !== undefined) row.client_id = updates.clientId
    if (updates.rate !== undefined) row.rate = updates.rate
    if (updates.currency !== undefined) row.currency = updates.currency
    if (updates.status !== undefined) row.status = updates.status
    if (updates.color !== undefined) row.color = updates.color
    if (updates.agentFolders !== undefined) row.agent_folders = updates.agentFolders
    const { error } = await this.db.from("projects").update(row).eq("id", id)
    if (error) throw error
  }

  async deleteProject(id: string): Promise<void> {
    const { error } = await this.db.from("projects").delete().eq("id", id)
    if (error) throw error
  }

  async getTimeEntries(): Promise<TimeEntry[]> {
    const { data, error } = await this.db
      .from("time_entries")
      .select("*")
      .order("date", { ascending: false })
    if (error) throw error
    return (data ?? []).map(rowToTimeEntry)
  }

  async createTimeEntry(
    entry: Omit<TimeEntry, "id">
  ): Promise<TimeEntry> {
    const { data, error } = await this.db
      .from("time_entries")
      .insert({
        project_id: entry.projectId,
        description: entry.description,
        start_time: entry.startTime,
        end_time: entry.endTime,
        duration: entry.duration,
        billable: entry.billable,
        bill_factor: normalizeBillFactor(entry.billFactor ?? 1),
        date: entry.date,
        agent_time_sources: entry.agentTimeSources ?? [],
        agent_time_title_status: entry.agentTimeTitleStatus ?? null,
        invoice_line: entry.invoiceLine?.trim() || null,
      })
      .select()
      .single()
    if (error) throw error
    return rowToTimeEntry(data)
  }

  async updateTimeEntry(
    id: string,
    updates: Partial<TimeEntry>
  ): Promise<void> {
    const { error } = await this.db
      .from("time_entries")
      .update(timeEntryRow(updates))
      .eq("id", id)
    if (error) throw error
  }

  async deleteTimeEntry(id: string): Promise<void> {
    const { error } = await this.db.from("time_entries").delete().eq("id", id)
    if (error) throw error
  }

  async updateTimeEntries(ids: string[], updates: Partial<TimeEntry>): Promise<void> {
    if (!ids.length) return
    const { error } = await this.db.from("time_entries").update(timeEntryRow(updates)).in("id", ids)
    if (error) throw error
  }

  async deleteTimeEntries(ids: string[]): Promise<void> {
    if (!ids.length) return
    const { error } = await this.db.from("time_entries").delete().in("id", ids)
    if (error) throw error
  }

  async getExpenses(): Promise<Expense[]> {
    const { data, error } = await this.db
      .from("expenses")
      .select("*")
      .order("date", { ascending: false })
    if (error) throw error
    return (data ?? []).map(rowToExpense)
  }

  async createExpense(expense: Omit<Expense, "id">): Promise<Expense> {
    const { data, error } = await this.db
      .from("expenses")
      .insert({
        project_id: expense.projectId,
        description: expense.description,
        amount: expense.amount,
        category: expense.category,
        date: expense.date,
        notes: expense.notes,
        invoiced: expense.invoiced ?? false,
      })
      .select()
      .single()
    if (error) throw error
    return rowToExpense(data)
  }

  async updateExpense(id: string, updates: Partial<Expense>): Promise<void> {
    const row: Record<string, unknown> = {}
    if (updates.projectId !== undefined) row.project_id = updates.projectId
    if (updates.description !== undefined) row.description = updates.description
    if (updates.amount !== undefined) row.amount = updates.amount
    if (updates.category !== undefined) row.category = updates.category
    if (updates.date !== undefined) row.date = updates.date
    if (updates.notes !== undefined) row.notes = updates.notes
    if (updates.invoiced !== undefined) row.invoiced = updates.invoiced
    const { error } = await this.db.from("expenses").update(row).eq("id", id)
    if (error) throw error
  }

  async deleteExpense(id: string): Promise<void> {
    const { error } = await this.db.from("expenses").delete().eq("id", id)
    if (error) throw error
  }

  async getSettings(): Promise<Settings> {
    const { data, error } = await this.db
      .from("settings")
      .select("*")
      .eq("id", "default")
      .maybeSingle()
    if (error) throw error
    return data ? rowToSettings(data) : defaultSettings
  }

  async getAgentTimeHostSettings({ includeLabels = false } = {}): Promise<AgentTimeHostSettings> {
    const settings = this.db.from("settings")
    const query = includeLabels
      ? settings.select("agent_time_hosts,agent_time_host_labels")
      : settings.select("agent_time_hosts")
    const { data, error } = await query.eq("id", "default").maybeSingle()
    if (error) {
      // Before migrations 008/009, select * still returns any available hosts.
      if (
        (error.code === "42703" || error.code === "PGRST204") &&
        (/\bagent_time_hosts\b/.test(error.message) ||
          (includeLabels && /\bagent_time_host_labels\b/.test(error.message)))
      ) {
        return this.getSettings()
      }
      throw error
    }
    return data ? rowToAgentTimeHostSettings(data) : defaultSettings
  }

  async updateSettings(updates: Partial<Settings>): Promise<void> {
    const row: Record<string, unknown> = {}
    if (updates.businessName !== undefined)
      row.business_name = updates.businessName
    if (updates.businessEmail !== undefined)
      row.business_email = updates.businessEmail
    if (updates.businessPhone !== undefined)
      row.business_phone = updates.businessPhone
    if (updates.businessAddress !== undefined)
      row.business_address = updates.businessAddress
    if (updates.gstNumber !== undefined)
      row.gst_number = normalizeGstNumber(updates.gstNumber)
    if (updates.remittanceFirstName !== undefined)
      row.remittance_first_name = updates.remittanceFirstName
    if (updates.remittanceLastName !== undefined)
      row.remittance_last_name = updates.remittanceLastName
    if (updates.remittanceBankName !== undefined)
      row.remittance_bank_name = updates.remittanceBankName
    if (updates.remittanceRoutingNumber !== undefined)
      row.remittance_routing_number = updates.remittanceRoutingNumber
    if (updates.remittanceAccountNumber !== undefined)
      row.remittance_account_number = updates.remittanceAccountNumber
    if (updates.remittanceNotes !== undefined)
      row.remittance_notes = updates.remittanceNotes
    if (updates.invoicePrefix !== undefined)
      row.invoice_prefix = updates.invoicePrefix
    if (updates.nextInvoiceNumber !== undefined)
      row.next_invoice_number = updates.nextInvoiceNumber
    if (updates.payoutCurrency !== undefined)
      row.payout_currency = updates.payoutCurrency
    if (updates.payoutMinAmount !== undefined)
      row.payout_min_amount = updates.payoutMinAmount
    if (updates.payoutNotes !== undefined)
      row.payout_notes = updates.payoutNotes
    if (updates.emailSubject !== undefined)
      row.email_subject = updates.emailSubject
    if (updates.emailGreeting !== undefined)
      row.email_greeting = updates.emailGreeting
    if (updates.emailSignature !== undefined)
      row.email_signature = updates.emailSignature
    if (updates.emailAccentColor !== undefined)
      row.email_accent_color = updates.emailAccentColor
    if (updates.emailFromAddress !== undefined)
      row.email_from_address = updates.emailFromAddress
    if (updates.emailReplyTo !== undefined)
      row.email_reply_to = updates.emailReplyTo
    if (updates.timezone !== undefined) row.timezone = updates.timezone
    if (updates.defaultInvoiceDueDays !== undefined)
      row.default_invoice_due_days = updates.defaultInvoiceDueDays
    if (updates.invoiceWeekendRule !== undefined)
      row.invoice_weekend_rule = parseWeekendSendRule(updates.invoiceWeekendRule)
    if (updates.paymentRemindersEnabled !== undefined)
      row.payment_reminders_enabled = updates.paymentRemindersEnabled
    if (updates.paymentReminderFirstDays !== undefined)
      row.payment_reminder_first_days = reminderDays(updates.paymentReminderFirstDays, 7)
    if (updates.paymentReminderRepeatDays !== undefined)
      row.payment_reminder_repeat_days = reminderDays(updates.paymentReminderRepeatDays, 3)
    if (updates.paymentReminderSubject !== undefined)
      row.payment_reminder_subject = updates.paymentReminderSubject
    if (updates.paymentReminderMessage !== undefined)
      row.payment_reminder_message = updates.paymentReminderMessage
    if (updates.displayCurrency !== undefined)
      row.display_currency = updates.displayCurrency
    if (updates.secondaryRemittance !== undefined)
      row.secondary_remittance = parseSecondaryRemittance(updates.secondaryRemittance)
    if (updates.agentTimeMaxMinutes !== undefined) row.agent_time_max_minutes = updates.agentTimeMaxMinutes
    if (updates.agentTimeChatBillFactors !== undefined)
      row.agent_time_chat_bill_factors = parseChatBillFactors(updates.agentTimeChatBillFactors)
    if (updates.agentTimeHostLabels !== undefined)
      row.agent_time_host_labels = parseAgentTimeHostLabels(updates.agentTimeHostLabels)
    if (updates.agentTimeHosts !== undefined)
      row.agent_time_hosts = parseAgentTimeHosts(updates.agentTimeHosts)
    const { error } = await this.db
      .from("settings")
      .update(row)
      .eq("id", "default")
    if (error) throw error
  }

  async getActiveTimers(): Promise<ActiveTimer[]> {
    const { data, error } = await this.db
      .from("settings")
      .select("active_timer")
      .eq("id", "default")
      .maybeSingle()
    if (error) throw error
    const stored = data?.active_timer as ActiveTimer | ActiveTimer[] | null
    const timers = Array.isArray(stored) ? stored : stored ? [stored] : []
    // Existing single timers receive a stable id as they are read, so no
    // running work is lost when upgrading to concurrent timers.
    return timers.map((timer, index) => ({
      ...timer,
      id: timer.id ?? `legacy-${timer.startTime}-${index}`,
    }))
  }

  async setActiveTimers(timers: ActiveTimer[]): Promise<void> {
    const { error } = await this.db
      .from("settings")
      .update({ active_timer: timers })
      .eq("id", "default")
    if (error) throw error
  }

  async getInvoices(): Promise<Invoice[]> {
    const { data, error } = await this.db
      .from("invoices")
      .select("*")
      .order("created_at", { ascending: false })
    if (error) throw error
    const invoices: Invoice[] = []
    for (const row of data ?? []) {
      const { data: items } = await this.db
        .from("invoice_line_items")
        .select("*")
        .eq("invoice_id", row.id)
      invoices.push(
        rowToInvoice(row, (items ?? []).map(rowToLineItem))
      )
    }
    return invoices
  }

  async getInvoice(id: string): Promise<Invoice | null> {
    const { data, error } = await this.db
      .from("invoices")
      .select("*")
      .eq("id", id)
      .maybeSingle()
    if (error) throw error
    if (!data) return null
    const { data: items } = await this.db
      .from("invoice_line_items")
      .select("*")
      .eq("invoice_id", id)
    return rowToInvoice(data, (items ?? []).map(rowToLineItem))
  }

  async createInvoice(
    invoice: Omit<Invoice, "id" | "createdAt" | "lineItems">,
    lineItems: Omit<InvoiceLineItem, "id" | "invoiceId">[]
  ): Promise<Invoice> {
    const { data, error } = await this.db
      .from("invoices")
      .insert({
        invoice_number: invoice.invoiceNumber,
        client_id: invoice.clientId,
        status: invoice.status,
        issue_date: invoice.issueDate,
        due_date: invoice.dueDate,
        subtotal: invoice.subtotal,
        tax: invoice.tax,
        total: invoice.total,
        notes: invoice.notes,
      })
      .select()
      .single()
    if (error) throw error

    const itemRows = lineItems.map((item) => ({
      invoice_id: data.id as string,
      description: item.description,
      quantity: item.quantity,
      unit_price: item.unitPrice,
      amount: item.amount,
      type: item.type,
      source_id: item.sourceId,
      ...(item.sourceIds?.length ? { source_ids: item.sourceIds } : {}),
    }))

    let items: InvoiceLineItem[] = []
    if (itemRows.length > 0) {
      const { data: insertedItems, error: itemsError } = await this.db
        .from("invoice_line_items")
        .insert(itemRows)
        .select()
      if (itemsError) throw itemsError
      items = (insertedItems ?? []).map(rowToLineItem)
    }

    return rowToInvoice(data, items)
  }

  async updateInvoice(id: string, updates: Partial<Invoice>): Promise<void> {
    const row: Record<string, unknown> = {}
    if (updates.status !== undefined) row.status = updates.status
    if (updates.notes !== undefined) row.notes = updates.notes
    if (updates.dueDate !== undefined) row.due_date = updates.dueDate
    if (updates.subtotal !== undefined) row.subtotal = updates.subtotal
    if (updates.tax !== undefined) row.tax = updates.tax
    if (updates.total !== undefined) row.total = updates.total
    if (updates.fxCurrency !== undefined) row.fx_currency = updates.fxCurrency
    if (updates.fxRate !== undefined) row.fx_rate = updates.fxRate
    if (updates.fxRateDate !== undefined) row.fx_rate_date = updates.fxRateDate
    if (updates.gstNumber !== undefined) row.gst_number = updates.gstNumber
    if (updates.gstZeroRated !== undefined) row.gst_zero_rated = updates.gstZeroRated
    const { error } = await this.db.from("invoices").update(row).eq("id", id)
    if (error) throw error
  }

  async reviseInvoiceLines(invoice: Invoice, changes: InvoiceLineChanges): Promise<InvoiceLineItem[]> {
    const { removed, added } = lineChangeRows(invoice.lineItems, changes)
    let inserted: InvoiceLineItem[] = []
    if (added.length) {
      const { data, error } = await this.db
        .from("invoice_line_items")
        .insert(added.map((line) => ({
          invoice_id: invoice.id,
          description: line.description,
          quantity: line.quantity,
          unit_price: line.unitPrice,
          amount: line.amount,
          type: line.type,
          source_id: line.sourceId,
          source_ids: line.sourceIds ?? null,
        })))
        .select()
      if (error) throw error
      inserted = (data ?? []).map(rowToLineItem)
    }
    if (removed.size) {
      const { error } = await this.db.from("invoice_line_items").delete().eq("invoice_id", invoice.id).in("id", [...removed])
      if (error) {
        // Take the new lines back out, or the same work would be on the invoice twice.
        if (inserted.length) await this.db.from("invoice_line_items").delete().in("id", inserted.map((line) => line.id))
        throw error
      }
    }
    return [...invoice.lineItems.filter((line) => !removed.has(line.id)), ...inserted]
  }

  async deleteInvoice(id: string): Promise<void> {
    const { error } = await this.db.from("invoices").delete().eq("id", id)
    if (error) throw error
  }
}
