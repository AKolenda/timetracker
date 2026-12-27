import { billedSeconds } from "./billing.ts"
import { INVOICE_CURRENCY, convertAmount } from "./invoice-currency.ts"
import { groupTimeLines, lineAmount, type LineEntry, type TimeLine } from "./invoice-lines.ts"
import type { Client } from "./types.ts"

/**
 * Per-client limits on what one invoice bills. A cap holds the newest work back for the next
 * invoice; a shortest line joins small pieces of work into one line. Neither changes any hours.
 */

export type InvoiceCap = { amount: number; currency: string }

export function invoiceCap(client: Pick<Client, "invoiceCap" | "invoiceCapCurrency"> | null | undefined): InvoiceCap | null {
  const amount = Number(client?.invoiceCap)
  return amount > 0 ? { amount, currency: client?.invoiceCapCurrency || INVOICE_CURRENCY } : null
}

/** Whether a limited invoice may pick this entry by itself: only work done since the limit's starting point. */
export const afterCapStart = (startTime: string, from: string | null | undefined) =>
  !from || new Date(startTime).getTime() > new Date(from).getTime()

/** Named on a joined line before the rest are counted. */
const MAX_NAMED = 3

function joinLines<T extends LineEntry>(lines: TimeLine<T>[]): TimeLine<T> {
  if (lines.length === 1) return lines[0]
  const seconds = new Map<string, number>()
  for (const line of lines) seconds.set(line.description, (seconds.get(line.description) ?? 0) + line.seconds)
  const names = [...seconds.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name)
  const rest = names.length - MAX_NAMED
  return {
    key: `joined:${lines[0].key}`,
    label: null,
    description: [...names.slice(0, MAX_NAMED), ...(rest > 0 ? [`and ${rest} smaller ${rest === 1 ? "task" : "tasks"}`] : [])].join("; "),
    entries: lines.flatMap((line) => line.entries),
    firstDate: lines.reduce((first, line) => (line.firstDate < first ? line.firstDate : first), lines[0].firstDate),
    lastDate: lines.reduce((last, line) => (line.lastDate > last ? line.lastDate : last), lines[0].lastDate),
    seconds: lines.reduce((total, line) => total + line.seconds, 0),
  }
}

/**
 * The invoice's time lines, with those under `minHours` joined to the next ones in the same
 * project until they reach it. A project with less time than that in total stays one short line.
 */
export function invoiceTimeLines<T extends LineEntry>(entries: T[], minHours?: number | null): TimeLine<T>[] {
  const lines = groupTimeLines(entries)
  const minSeconds = Number(minHours) * 3600
  if (!(minSeconds > 0)) return lines
  const byProject = new Map<string, TimeLine<T>[]>()
  for (const line of lines) {
    const project = line.entries[0].projectId
    byProject.set(project, [...(byProject.get(project) ?? []), line])
  }
  return [...byProject.values()].flatMap((projectLines) => {
    const joined: TimeLine<T>[] = []
    let short: TimeLine<T>[] = []
    for (const line of projectLines) {
      if (line.seconds >= minSeconds) {
        joined.push(line)
        continue
      }
      short.push(line)
      if (short.reduce((total, item) => total + item.seconds, 0) < minSeconds) continue
      joined.push(joinLines(short))
      short = []
    }
    // What is left over is too short for a line of its own, so it goes on the line worked nearest before it.
    if (short.length && joined.length) {
      const nearest = joined.reduce((best, line, index) => (line.lastDate >= joined[best].lastDate ? index : best), 0)
      joined[nearest] = joinLines([joined[nearest], ...short])
    } else if (short.length) joined.push(joinLines(short))
    return joined.sort((a, b) => a.firstDate.localeCompare(b.firstDate))
  })
}

/** The lines still under `minHours`, for the AI to sort; ones the person grouped to a good size stay out. */
export function shortTimeLines<T extends LineEntry>(entries: T[], minHours: number, projectName: (id: string) => string) {
  return groupTimeLines(entries)
    .filter((line) => line.seconds < minHours * 3600)
    .map((line) => ({ id: line.key, description: line.description, quantity: line.seconds / 3600, project: projectName(line.entries[0].projectId) }))
}

/** Each entry's new line label, from groups of the lines `shortTimeLines` gave. */
export function entryLabels<T extends LineEntry>(entries: T[], groups: { label: string; ids: string[] }[]): Map<string, string> {
  const labels = new Map(groups.flatMap((group) => group.ids.map((id) => [id, group.label] as const)))
  return new Map(groupTimeLines(entries).flatMap((line) => {
    const label = labels.get(line.key)
    return label ? line.entries.map((entry) => [entry.id, label] as const) : []
  }))
}

export const withLabels = <T extends LineEntry>(entries: T[], labels: Map<string, string>): T[] =>
  entries.map((entry) => (labels.has(entry.id) ? { ...entry, invoiceLine: labels.get(entry.id) } : entry))

type CapEntry = LineEntry & { startTime: string; rate: number }
type CapExpense = { id: string; date: string; amount: number }

export type CapFit<E, X> = {
  entries: E[]
  expenses: X[]
  /** How many time entries and expenses wait for a later invoice, and what they come to before tax. */
  later: { count: number; amount: number }
  /** Items over the cap on their own, which no capped invoice can bill. */
  tooBig: number
}

/** The oldest unbilled work that fits under the cap, at `rate` cap-currency units per invoice dollar. */
export function fitToCap<E extends CapEntry, X extends CapExpense>(
  entries: E[],
  expenses: X[],
  { cap, rate, taxPercent = 0, minHours }: { cap: number; rate: number; taxPercent?: number; minHours?: number | null }
): CapFit<E, X> {
  const fits = (subtotal: number) => convertAmount(subtotal * (1 + taxPercent / 100), rate) <= cap
  const items = [
    ...entries.map((entry) => ({ entry, expense: null, order: `${entry.date} ${entry.startTime}`, amount: lineAmount(billedSeconds(entry), entry.rate) })),
    ...expenses.map((expense) => ({ entry: null, expense, order: expense.date, amount: expense.amount })),
  ].sort((a, b) => a.order.localeCompare(b.order))
  const billable = items.filter((item) => fits(item.amount))
  const taken: typeof billable = []
  let running = 0
  for (const item of billable) {
    if (!fits(running + item.amount)) break
    running += item.amount
    taken.push(item)
  }
  const pickedEntries = () => taken.flatMap((item) => (item.entry ? [item.entry] : []))
  // Lines round to the cent once joined, so check what the invoice will really add up to.
  const total = () =>
    taken.reduce((sum, item) => sum + (item.expense?.amount ?? 0), 0) +
    invoiceTimeLines(pickedEntries(), minHours).reduce((sum, line) => sum + lineAmount(line.seconds, line.entries[0].rate), 0)
  while (taken.length && !fits(total())) taken.pop()
  const later = billable.slice(taken.length)
  return {
    entries: pickedEntries(),
    expenses: taken.flatMap((item) => (item.expense ? [item.expense] : [])),
    later: { count: later.length, amount: later.reduce((sum, item) => sum + item.amount, 0) },
    tooBig: items.length - billable.length,
  }
}
