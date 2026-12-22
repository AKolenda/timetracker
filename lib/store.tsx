"use client"

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react"
import type {
  ActiveTimer,
  AppData,
  Client,
  Expense,
  Invoice,
  InvoiceLineItem,
  Project,
  Settings,
  TimeEntry,
} from "./types"
import { demoFixture } from "./demo-fixture"
import { AppLoading } from "@/components/app-loading"
import { defaultSettings } from "./types"
import { getDataProvider } from "./db"
import { localDateString } from "./datetime"
import { newId } from "./utils"
import { lineChangeRows, type InvoiceLineChanges } from "./invoice-lines"

const TIMER_KEY = "timetracker-active-timer"

const defaultData: AppData = {
  clients: [],
  projects: [],
  timeEntries: [],
  expenses: [],
  invoices: [],
  settings: defaultSettings,
  activeTimers: [],
}

function mobileTestFixture(): AppData {
  const now = new Date()
  const trackedStart = new Date(now)
  trackedStart.setHours(14, 0, 0, 0)
  const trackedEnd = new Date(now)
  trackedEnd.setHours(15, 0, 0, 0)
  return {
    clients: [{ id: "fixture-client", name: "FundingTracker", email: "", phone: "", address: "", color: "", invoiceEmail: "", invoiceScheduleWeeks: null, invoiceScheduleAnchor: null, invoiceScheduleEnabled: false, invoiceScheduleAutoSend: false, lastInvoiceSent: null, createdAt: now.toISOString() }],
    projects: [{ id: "fixture-project", clientId: "fixture-client", name: "Funding tracker.app - readjust processing", rate: 100, currency: "USD", status: "active", color: "", createdAt: now.toISOString() }],
    timeEntries: [{ id: "fixture-entry", projectId: "fixture-project", description: "Existing tracked hour", agentTimeSources: Array.from({ length: 7 }, (_, index) => ({ start: new Date(trackedStart.getTime() + index * 5 * 60_000).toISOString(), end: new Date(trackedStart.getTime() + (index + 1) * 5 * 60_000).toISOString(), durationSeconds: 300, agent: "Codex", source: "T3 Code", model: "Codex", conversationId: `fixture-saved-chat-${index}`, conversationTitle: `Saved chat ${index + 1}: review the search and navigation experience`, conversationSummary: "Improve search and navigation", hostUrl: index % 2 ? "http://vm.example:8080/api/data" : "http://workstation.example:8080/api/data", machineLabel: index % 2 ? "Development VM" : "Workstation" })), startTime: trackedStart.toISOString(), endTime: trackedEnd.toISOString(), duration: 3600, billable: true, date: localDateString(trackedStart, Intl.DateTimeFormat().resolvedOptions().timeZone) }], expenses: [], invoices: [], settings: { ...defaultSettings, agentTimeMaxMinutes: 30, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone },
    activeTimers: [{ id: "fixture-timer", projectId: "fixture-project", description: "Mobile timer fixture", startTime: new Date(now.getTime() - 65 * 60 * 1000).toISOString(), billable: true, accumulatedPause: 0, pausedAt: null }],
  }
}

function mobileTestFixtureRequested() {
  return typeof window !== "undefined" && process.env.NEXT_PUBLIC_E2E_FIXTURES === "true" && ["mobile", "demo"].includes(new URLSearchParams(window.location.search).get("fixture") || "")
}

interface StoreContext {
  data: AppData
  loading: boolean
  /** Set when the database could not be read; the app shows a retry banner instead of silently empty data. */
  loadError: string | null

  addClient: (client: Omit<Client, "id" | "createdAt">) => Promise<Client>
  updateClient: (id: string, updates: Partial<Client>) => Promise<void>
  deleteClient: (id: string) => Promise<void>

  addProject: (project: Omit<Project, "id" | "createdAt">) => Promise<Project>
  updateProject: (id: string, updates: Partial<Project>) => Promise<void>
  mergeProject: (sourceId: string, targetId: string) => Promise<void>
  deleteProject: (id: string) => Promise<void>

  addTimeEntry: (entry: Omit<TimeEntry, "id">) => Promise<TimeEntry>
  updateTimeEntry: (id: string, updates: Partial<TimeEntry>) => Promise<void>
  syncAgentTimeTitles: (entries: Pick<TimeEntry, "id" | "description" | "agentTimeTitleStatus">[]) => void
  deleteTimeEntry: (id: string) => Promise<void>
  /** One request for many entries, such as grouping them onto one invoice line. */
  updateTimeEntries: (ids: string[], updates: Partial<TimeEntry>) => Promise<void>
  deleteTimeEntries: (ids: string[]) => Promise<void>

  addExpense: (expense: Omit<Expense, "id">) => Promise<Expense>
  updateExpense: (id: string, updates: Partial<Expense>) => Promise<void>
  deleteExpense: (id: string) => Promise<void>

  updateSettings: (updates: Partial<Settings>) => Promise<void>

  addInvoice: (
    invoice: Omit<Invoice, "id" | "createdAt" | "lineItems">,
    lineItems: Omit<InvoiceLineItem, "id" | "invoiceId">[]
  ) => Promise<Invoice>
  updateInvoice: (id: string, updates: Partial<Invoice>) => Promise<void>
  /** Changes what an unpaid invoice bills, saved with its new totals. */
  reviseInvoice: (id: string, updates: Partial<Invoice>, changes: InvoiceLineChanges) => Promise<Invoice>
  deleteInvoice: (id: string) => Promise<void>

  startTimer: (timer: ActiveTimer) => void
  stopTimer: (id: string) => Promise<TimeEntry | null>
  pauseTimer: (id: string) => void
  resumeTimer: (id: string) => void
  clearTimer: (id: string) => void

  getClient: (id: string) => Client | undefined
  getProject: (id: string) => Project | undefined
  getProjectsByClient: (clientId: string) => Project[]
  getTimeEntriesByProject: (projectId: string) => TimeEntry[]
  getExpensesByProject: (projectId: string) => Expense[]

  refresh: () => Promise<void>
}

const Context = createContext<StoreContext | null>(null)

export function StoreProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<AppData>(defaultData)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const loadAll = useCallback(async () => {
    if (mobileTestFixtureRequested()) {
      setData(new URLSearchParams(window.location.search).get("fixture") === "demo" ? demoFixture() : mobileTestFixture())
      setLoading(false)
      return
    }
    try {
      const db = getDataProvider()
      const [clients, projects, timeEntries, expenses, invoices, settings] =
        await Promise.all([
          db.getClients(),
          db.getProjects(),
          db.getTimeEntries(),
          db.getExpenses(),
          db.getInvoices(),
          db.getSettings(),
        ])

      // Load active timers from Supabase (cross-browser), fall back to localStorage.
      let activeTimers: ActiveTimer[] = []
      try {
        activeTimers = await db.getActiveTimers()
      } catch {}
      if (!activeTimers.length && typeof window !== "undefined") {
        try {
          const raw = localStorage.getItem(TIMER_KEY)
          const stored = raw ? JSON.parse(raw) : []
          const timers = Array.isArray(stored) ? stored : stored ? [stored] : []
          activeTimers = timers.map((timer, index) => ({
            ...timer,
            id: timer.id ?? `legacy-${timer.startTime}-${index}`,
          }))
        } catch {}
      }
      // Keep localStorage in sync as a fast cache for same-browser tab sync
      if (typeof window !== "undefined") {
        localStorage.setItem(TIMER_KEY, JSON.stringify(activeTimers))
      }

      setData({
        clients,
        projects,
        timeEntries,
        expenses,
        invoices,
        settings,
        activeTimers,
      })
      setLoadError(null)
    } catch (error) {
      // Keep whatever was already loaded and say so, rather than showing an empty app as if data were gone.
      setLoadError(error instanceof Error ? error.message : "Unknown error")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    // The provider's initial load intentionally hydrates its client-side store.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadAll()
  }, [loadAll])

  // Sync the active timer across tabs. The `storage` event fires in OTHER
  // tabs when localStorage is written, so starting / stopping / discarding
  // in one tab instantly updates every other open tab.
  useEffect(() => {
    function onStorage(e: StorageEvent) {
      if (e.key !== TIMER_KEY) return
      const stored = e.newValue ? JSON.parse(e.newValue) : []
      const timers = Array.isArray(stored) ? stored : stored ? [stored] : []
      setData((d) => ({ ...d, activeTimers: timers }))
    }
    window.addEventListener("storage", onStorage)
    return () => window.removeEventListener("storage", onStorage)
  }, [])

  const refresh = useCallback(async () => {
    await loadAll()
  }, [loadAll])

  // --- Clients ---
  const addClient = useCallback(
    async (client: Omit<Client, "id" | "createdAt">) => {
      const db = getDataProvider()
      const newClient = await db.createClient(client)
      setData((d) => ({ ...d, clients: [newClient, ...d.clients] }))
      return newClient
    },
    []
  )

  const updateClient = useCallback(
    async (id: string, updates: Partial<Client>) => {
      const db = getDataProvider()
      await db.updateClient(id, updates)
      setData((d) => ({
        ...d,
        clients: d.clients.map((c) =>
          c.id === id ? { ...c, ...updates } : c
        ),
      }))
    },
    []
  )

  const deleteClient = useCallback(async (id: string) => {
    const db = getDataProvider()
    await db.deleteClient(id)
    setData((d) => ({
      ...d,
      clients: d.clients.filter((c) => c.id !== id),
      projects: d.projects.filter((p) => p.clientId !== id),
      timeEntries: d.timeEntries.filter(
        (t) =>
          !d.projects.some((p) => p.clientId === id && p.id === t.projectId)
      ),
      expenses: d.expenses.filter(
        (e) =>
          !d.projects.some((p) => p.clientId === id && p.id === e.projectId)
      ),
    }))
  }, [])

  // --- Projects ---
  const addProject = useCallback(
    async (project: Omit<Project, "id" | "createdAt">) => {
      const db = getDataProvider()
      const newProject = await db.createProject(project)
      setData((d) => ({ ...d, projects: [newProject, ...d.projects] }))
      return newProject
    },
    []
  )

  const updateProject = useCallback(
    async (id: string, updates: Partial<Project>) => {
      const db = getDataProvider()
      await db.updateProject(id, updates)
      setData((d) => ({
        ...d,
        projects: d.projects.map((p) =>
          p.id === id ? { ...p, ...updates } : p
        ),
      }))
    },
    []
  )

  const mergeProject = useCallback(async (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return
    const db = getDataProvider()
    const sourceEntries = data.timeEntries.filter((entry) => entry.projectId === sourceId)
    const sourceExpenses = data.expenses.filter((expense) => expense.projectId === sourceId)
    const migratedTimers = data.activeTimers.map((timer) =>
      timer.projectId === sourceId ? { ...timer, projectId: targetId } : timer
    )
    await Promise.all([
      ...sourceEntries.map((entry) => db.updateTimeEntry(entry.id, { projectId: targetId })),
      ...sourceExpenses.map((expense) => db.updateExpense(expense.id, { projectId: targetId })),
      ...(migratedTimers.some((timer, index) => timer !== data.activeTimers[index]) ? [db.setActiveTimers(migratedTimers)] : []),
    ])
    await db.deleteProject(sourceId)
    setData((d) => ({
      ...d,
      projects: d.projects.filter((project) => project.id !== sourceId),
      timeEntries: d.timeEntries.map((entry) => entry.projectId === sourceId ? { ...entry, projectId: targetId } : entry),
      expenses: d.expenses.map((expense) => expense.projectId === sourceId ? { ...expense, projectId: targetId } : expense),
      activeTimers: migratedTimers,
    }))
  }, [data.timeEntries, data.expenses, data.activeTimers])

  const deleteProject = useCallback(async (id: string) => {
    const db = getDataProvider()
    await db.deleteProject(id)
    setData((d) => ({
      ...d,
      projects: d.projects.filter((p) => p.id !== id),
      timeEntries: d.timeEntries.filter((t) => t.projectId !== id),
      expenses: d.expenses.filter((e) => e.projectId !== id),
    }))
  }, [])

  // --- Time Entries ---
  const addTimeEntry = useCallback(
    async (entry: Omit<TimeEntry, "id">) => {
      if (mobileTestFixtureRequested()) {
        const newEntry: TimeEntry = { ...entry, id: `fixture-entry-${newId()}` }
        setData((d) => ({
          ...d,
          timeEntries: [newEntry, ...d.timeEntries],
        }))
        return newEntry
      }
      const db = getDataProvider()
      const newEntry = await db.createTimeEntry(entry)
      setData((d) => ({
        ...d,
        timeEntries: [newEntry, ...d.timeEntries],
      }))
      return newEntry
    },
    []
  )

  const syncAgentTimeTitles = useCallback((entries: Pick<TimeEntry, "id" | "description" | "agentTimeTitleStatus">[]) => {
    const byId = new Map(entries.map((entry) => [entry.id, entry]))
    setData((current) => ({ ...current, timeEntries: current.timeEntries.map((entry) => entry.agentTimeTitleStatus === "pending" && byId.has(entry.id) ? { ...entry, ...byId.get(entry.id) } : entry) }))
  }, [])

  const updateTimeEntry = useCallback(
    async (id: string, updates: Partial<TimeEntry>) => {
      if (updates.description !== undefined || updates.startTime !== undefined || updates.endTime !== undefined) updates = { ...updates, agentTimeTitleStatus: null }
      const db = getDataProvider()
      await db.updateTimeEntry(id, updates)
      setData((d) => ({
        ...d,
        timeEntries: d.timeEntries.map((t) =>
          t.id === id ? { ...t, ...updates } : t
        ),
      }))
    },
    []
  )

  const deleteTimeEntry = useCallback(async (id: string) => {
    const db = getDataProvider()
    await db.deleteTimeEntry(id)
    setData((d) => ({
      ...d,
      timeEntries: d.timeEntries.filter((t) => t.id !== id),
    }))
  }, [])

  const updateTimeEntries = useCallback(async (ids: string[], updates: Partial<TimeEntry>) => {
    if (!ids.length) return
    if (updates.description !== undefined) updates = { ...updates, agentTimeTitleStatus: null }
    if (!mobileTestFixtureRequested()) await getDataProvider().updateTimeEntries(ids, updates)
    const picked = new Set(ids)
    setData((d) => ({ ...d, timeEntries: d.timeEntries.map((t) => (picked.has(t.id) ? { ...t, ...updates } : t)) }))
  }, [])

  const deleteTimeEntries = useCallback(async (ids: string[]) => {
    if (!ids.length) return
    if (!mobileTestFixtureRequested()) await getDataProvider().deleteTimeEntries(ids)
    const picked = new Set(ids)
    setData((d) => ({ ...d, timeEntries: d.timeEntries.filter((t) => !picked.has(t.id)) }))
  }, [])

  // --- Expenses ---
  const addExpense = useCallback(
    async (expense: Omit<Expense, "id">) => {
      const db = getDataProvider()
      const newExpense = await db.createExpense(expense)
      setData((d) => ({ ...d, expenses: [newExpense, ...d.expenses] }))
      return newExpense
    },
    []
  )

  const updateExpense = useCallback(
    async (id: string, updates: Partial<Expense>) => {
      const db = getDataProvider()
      await db.updateExpense(id, updates)
      setData((d) => ({
        ...d,
        expenses: d.expenses.map((e) =>
          e.id === id ? { ...e, ...updates } : e
        ),
      }))
    },
    []
  )

  const deleteExpense = useCallback(async (id: string) => {
    const db = getDataProvider()
    await db.deleteExpense(id)
    setData((d) => ({
      ...d,
      expenses: d.expenses.filter((e) => e.id !== id),
    }))
  }, [])

  // --- Settings ---
  const updateSettingsFn = useCallback(
    async (updates: Partial<Settings>) => {
      const db = getDataProvider()
      await db.updateSettings(updates)
      setData((d) => ({
        ...d,
        settings: { ...d.settings, ...updates },
      }))
    },
    []
  )

  // --- Invoices ---
  const addInvoice = useCallback(
    async (
      invoice: Omit<Invoice, "id" | "createdAt" | "lineItems">,
      lineItems: Omit<InvoiceLineItem, "id" | "invoiceId">[]
    ) => {
      const db = getDataProvider()
      const newInvoice = await db.createInvoice(invoice, lineItems)
      setData((d) => ({ ...d, invoices: [newInvoice, ...d.invoices] }))
      return newInvoice
    },
    []
  )

  const updateInvoice = useCallback(
    async (id: string, updates: Partial<Invoice>) => {
      if (!mobileTestFixtureRequested()) await getDataProvider().updateInvoice(id, updates)
      setData((d) => ({
        ...d,
        invoices: d.invoices.map((inv) =>
          inv.id === id ? { ...inv, ...updates } : inv
        ),
      }))
    },
    []
  )

  const reviseInvoice = useCallback(async (id: string, updates: Partial<Invoice>, changes: InvoiceLineChanges) => {
    const invoice = data.invoices.find((item) => item.id === id)
    if (!invoice) throw new Error("This invoice no longer exists.")
    const taken = new Set(changes.removeIds)
    const fixture = mobileTestFixtureRequested()
    try {
      let lineItems: InvoiceLineItem[]
      if (fixture) {
        const { removed, added } = lineChangeRows(invoice.lineItems, changes)
        lineItems = [...invoice.lineItems.filter((line) => !removed.has(line.id)), ...added.map((line) => ({ ...line, id: `demo-line-${newId()}`, invoiceId: id }))]
      } else lineItems = await getDataProvider().reviseInvoiceLines(invoice, changes)
      if (!fixture) await getDataProvider().updateInvoice(id, updates)
      const revised: Invoice = { ...invoice, ...updates, lineItems }
      // An expense taken off can be billed again; time is unbilled as soon as no invoice names it.
      const expenseIds = new Set(invoice.lineItems.flatMap((line) => (taken.has(line.id) && line.type === "expense" && line.sourceId ? [line.sourceId] : [])))
      if (!fixture) for (const expenseId of expenseIds) await getDataProvider().updateExpense(expenseId, { invoiced: false })
      setData((d) => ({
        ...d,
        invoices: d.invoices.map((item) => (item.id === id ? revised : item)),
        expenses: d.expenses.map((expense) => (expenseIds.has(expense.id) ? { ...expense, invoiced: false } : expense)),
      }))
      return revised
    } catch (error) {
      // Some of it may have been saved, so show what the database has now.
      await loadAll()
      throw error
    }
  }, [data.invoices, loadAll])

  const deleteInvoice = useCallback(async (id: string) => {
    const db = getDataProvider()
    await db.deleteInvoice(id)
    setData((d) => ({
      ...d,
      invoices: d.invoices.filter((inv) => inv.id !== id),
    }))
  }, [])

  // --- Timers (Supabase for cross-browser, localStorage for fast same-browser tab sync) ---
  const startTimer = useCallback(async (timer: ActiveTimer) => {
    if (typeof window !== "undefined") {
      const current = data.activeTimers
      localStorage.setItem(TIMER_KEY, JSON.stringify([...current, timer]))
    }
    const next = [...data.activeTimers, timer]
    setData((d) => ({ ...d, activeTimers: next }))
    try {
      const db = getDataProvider()
      await db.setActiveTimers(next)
    } catch {}
  }, [data.activeTimers])

  const stopTimer = useCallback(async (id: string) => {
    let entry: TimeEntry | null = null
    const current = data.activeTimers.find((timer) => timer.id === id)
    if (!current) return null

    const now = new Date()
    const start = new Date(current.startTime)
    // Subtract accumulated pause time + any active pause right now
    let totalPaused = current.accumulatedPause ?? 0
    if (current.pausedAt) {
      totalPaused += Math.floor((now.getTime() - new Date(current.pausedAt).getTime()) / 1000)
    }
    const duration = Math.floor((now.getTime() - start.getTime()) / 1000) - totalPaused

    entry = await addTimeEntry({
      projectId: current.projectId,
      description: current.description,
      startTime: current.startTime,
      endTime: now.toISOString(),
      duration: Math.max(0, duration),
      billable: current.billable,
      date: localDateString(start, data.settings.timezone),
    })

    if (typeof window !== "undefined") {
      localStorage.setItem(TIMER_KEY, JSON.stringify(data.activeTimers.filter((timer) => timer.id !== id)))
    }
    const next = data.activeTimers.filter((timer) => timer.id !== id)
    setData((d) => ({ ...d, activeTimers: next }))
    try {
      const db = getDataProvider()
      await db.setActiveTimers(next)
    } catch {}
    return entry
  }, [data.activeTimers, data.settings.timezone, addTimeEntry])

  const pauseTimer = useCallback(async (id: string) => {
    const current = data.activeTimers.find((timer) => timer.id === id)
    if (!current || current.pausedAt) return
    const paused: ActiveTimer = {
      ...current,
      pausedAt: new Date().toISOString(),
    }
    if (typeof window !== "undefined") {
      localStorage.setItem(TIMER_KEY, JSON.stringify(data.activeTimers.map((timer) => timer.id === id ? paused : timer)))
    }
    const next = data.activeTimers.map((timer) => timer.id === id ? paused : timer)
    setData((d) => ({ ...d, activeTimers: next }))
    try {
      const db = getDataProvider()
      await db.setActiveTimers(next)
    } catch {}
  }, [data.activeTimers])

  const resumeTimer = useCallback(async (id: string) => {
    const current = data.activeTimers.find((timer) => timer.id === id)
    if (!current || !current.pausedAt) return
    const pausedMs = Date.now() - new Date(current.pausedAt).getTime()
    const resumed: ActiveTimer = {
      ...current,
      pausedAt: null,
      accumulatedPause: (current.accumulatedPause ?? 0) + Math.floor(pausedMs / 1000),
    }
    if (typeof window !== "undefined") {
      localStorage.setItem(TIMER_KEY, JSON.stringify(data.activeTimers.map((timer) => timer.id === id ? resumed : timer)))
    }
    const next = data.activeTimers.map((timer) => timer.id === id ? resumed : timer)
    setData((d) => ({ ...d, activeTimers: next }))
    try {
      const db = getDataProvider()
      await db.setActiveTimers(next)
    } catch {}
  }, [data.activeTimers])

  const clearTimer = useCallback(async (id: string) => {
    if (typeof window !== "undefined") {
      localStorage.setItem(TIMER_KEY, JSON.stringify(data.activeTimers.filter((timer) => timer.id !== id)))
    }
    const next = data.activeTimers.filter((timer) => timer.id !== id)
    setData((d) => ({ ...d, activeTimers: next }))
    try {
      const db = getDataProvider()
      await db.setActiveTimers(next)
    } catch {}
  }, [data.activeTimers])

  // --- Lookups ---
  const getClient = useCallback(
    (id: string) => data.clients.find((c) => c.id === id),
    [data.clients]
  )

  const getProject = useCallback(
    (id: string) => data.projects.find((p) => p.id === id),
    [data.projects]
  )

  const getProjectsByClient = useCallback(
    (clientId: string) => data.projects.filter((p) => p.clientId === clientId),
    [data.projects]
  )

  const getTimeEntriesByProject = useCallback(
    (projectId: string) =>
      data.timeEntries.filter((t) => t.projectId === projectId),
    [data.timeEntries]
  )

  const getExpensesByProject = useCallback(
    (projectId: string) =>
      data.expenses.filter((e) => e.projectId === projectId),
    [data.expenses]
  )

  if (loading) {
    return <AppLoading />
  }

  return (
    <Context.Provider
      value={{
        data,
        loading,
        loadError,
        addClient,
        updateClient,
        deleteClient,
        addProject,
    updateProject,
    mergeProject,
        deleteProject,
        addTimeEntry,
        updateTimeEntry,
        syncAgentTimeTitles,
        deleteTimeEntry,
        updateTimeEntries,
        deleteTimeEntries,
        addExpense,
        updateExpense,
        deleteExpense,
        updateSettings: updateSettingsFn,
        addInvoice,
        updateInvoice,
        reviseInvoice,
        deleteInvoice,
        startTimer,
        stopTimer,
        pauseTimer,
        resumeTimer,
        clearTimer,
        getClient,
        getProject,
        getProjectsByClient,
        getTimeEntriesByProject,
        getExpensesByProject,
        refresh,
      }}
    >
      {children}
    </Context.Provider>
  )
}

export function useStore() {
  const ctx = useContext(Context)
  if (!ctx) throw new Error("useStore must be used within StoreProvider")
  return ctx
}
