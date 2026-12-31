import type { InvoiceLineChanges } from "../invoice-lines"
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

export type AgentTimeHostSettings = Pick<Settings, "agentTimeHosts" | "agentTimeHostLabels">

export interface DataProvider {
  // Clients
  getClients(): Promise<Client[]>
  getClient(id: string): Promise<Client | null>
  createClient(client: Omit<Client, "id" | "createdAt">): Promise<Client>
  updateClient(id: string, updates: Partial<Client>): Promise<void>
  deleteClient(id: string): Promise<void>

  // Projects
  getProjects(): Promise<Project[]>
  getProject(id: string): Promise<Project | null>
  createProject(project: Omit<Project, "id" | "createdAt">): Promise<Project>
  updateProject(id: string, updates: Partial<Project>): Promise<void>
  deleteProject(id: string): Promise<void>

  // Time Entries
  getTimeEntries(): Promise<TimeEntry[]>
  createTimeEntry(entry: Omit<TimeEntry, "id">): Promise<TimeEntry>
  updateTimeEntry(id: string, updates: Partial<TimeEntry>): Promise<void>
  deleteTimeEntry(id: string): Promise<void>
  /** Applies the same change to every listed entry in one request. */
  updateTimeEntries(ids: string[], updates: Partial<TimeEntry>): Promise<void>
  deleteTimeEntries(ids: string[]): Promise<void>

  // Expenses
  getExpenses(): Promise<Expense[]>
  createExpense(expense: Omit<Expense, "id">): Promise<Expense>
  updateExpense(id: string, updates: Partial<Expense>): Promise<void>
  deleteExpense(id: string): Promise<void>

  // Settings
  getSettings(): Promise<Settings>
  getAgentTimeHostSettings(options?: { includeLabels?: boolean }): Promise<AgentTimeHostSettings>
  updateSettings(updates: Partial<Settings>): Promise<void>

  // Active timers (persisted so they sync across browsers)
  getActiveTimers(): Promise<ActiveTimer[]>
  setActiveTimers(timers: ActiveTimer[]): Promise<void>

  // Invoices
  getInvoices(): Promise<Invoice[]>
  getInvoice(id: string): Promise<Invoice | null>
  createInvoice(
    invoice: Omit<Invoice, "id" | "createdAt" | "lineItems">,
    lineItems: Omit<InvoiceLineItem, "id" | "invoiceId">[]
  ): Promise<Invoice>
  updateInvoice(id: string, updates: Partial<Invoice>): Promise<void>
  /** Removes, merges and discounts an invoice's lines; returns the lines it has then. */
  reviseInvoiceLines(invoice: Invoice, changes: InvoiceLineChanges): Promise<InvoiceLineItem[]>
  deleteInvoice(id: string): Promise<void>
}
