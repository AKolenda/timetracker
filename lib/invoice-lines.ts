import { format, parseISO } from "date-fns"
import type { InvoiceLineItem } from "./types.ts"
import { normalizeBillFactor } from "./billing.ts"

/** The fields grouping needs, so the browser store and the cron's raw rows both fit. */
export type LineEntry = { id: string; projectId: string; description: string; date: string; duration: number; billFactor?: number; invoiceLine?: string | null }

export type TimeLine<T extends LineEntry> = {
  /** Stable while the line's entries keep their label: the label for a group, else the entry id. */
  key: string
  /** The shared label of a grouped line; null when the line bills one unlabelled entry. */
  label: string | null
  description: string
  entries: T[]
  firstDate: string
  lastDate: string
  seconds: number
}

export const invoiceLineLabel = (entry: Pick<LineEntry, "invoiceLine">) => entry.invoiceLine?.trim() || null

const billed = (entry: LineEntry) => Math.round(entry.duration * normalizeBillFactor(entry.billFactor ?? 1))

/** One line per labelled group (per project) and one per unlabelled entry, in first-seen order. */
export function groupTimeLines<T extends LineEntry>(entries: T[]): TimeLine<T>[] {
  const lines = new Map<string, TimeLine<T>>()
  for (const entry of entries) {
    const label = invoiceLineLabel(entry)
    const key = label ? `line:${entry.projectId}:${label}` : `entry:${entry.id}`
    const line = lines.get(key) ?? { key, label, description: label ?? (entry.description || "Time entry"), entries: [], firstDate: entry.date, lastDate: entry.date, seconds: 0 }
    line.entries.push(entry)
    if (entry.date < line.firstDate) line.firstDate = entry.date
    if (entry.date > line.lastDate) line.lastDate = entry.date
    line.seconds += billed(entry)
    lines.set(key, line)
  }
  return [...lines.values()]
}

/** "Nov 2", "Nov 2–5" or "Oct 30–Nov 2". */
export function lineDates(first: string, last: string) {
  const a = parseISO(first)
  const b = parseISO(last)
  if (first === last) return format(a, "MMM d")
  return a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear() ? `${format(a, "MMM d")}–${format(b, "d")}` : `${format(a, "MMM d")}–${format(b, "MMM d")}`
}

export const lineAmount = (seconds: number, rate: number) => Number(((seconds / 3600) * rate).toFixed(2))

export function timeLineItem<T extends LineEntry>(line: TimeLine<T>, projectName: string, rate: number): Omit<InvoiceLineItem, "id" | "invoiceId"> {
  const hours = line.seconds / 3600
  return {
    description: `${projectName}: ${line.description} (${lineDates(line.firstDate, line.lastDate)})`,
    quantity: Number(hours.toFixed(2)),
    unitPrice: rate,
    amount: lineAmount(line.seconds, rate),
    type: "time",
    sourceId: line.entries[0].id,
    sourceIds: line.entries.length > 1 ? line.entries.map((entry) => entry.id) : null,
  }
}

/**
 * A discount is a line of its own with a negative amount, so the hours billed stay as they were.
 * It is stored as an expense line with no source, which every total and document already adds up.
 */
export const isDiscountLine = (line: Pick<InvoiceLineItem, "type" | "sourceId" | "amount">) => line.type === "expense" && !line.sourceId && line.amount < 0

export const cents = (amount: number) => Math.round(amount * 100) / 100

export const discountLine = (amount: number): Omit<InvoiceLineItem, "id" | "invoiceId"> => ({ description: "Discount", quantity: 1, unitPrice: -amount, amount: -amount, type: "expense", sourceId: null })

/** What an edit does to an invoice's lines. */
export type InvoiceLineChanges = {
  removeIds: string[]
  /** Lines billed as one from now on; the originals go. */
  merge: { ids: string[]; line: Omit<InvoiceLineItem, "id" | "invoiceId"> }[]
  /** Taken off the total; 0 for none. */
  discount: number
}

/** The lines that go and the ones that come in. The old discount always goes, since the new one replaces it. */
export function lineChangeRows(lineItems: InvoiceLineItem[], { removeIds, merge, discount }: InvoiceLineChanges) {
  const removed = new Set([...removeIds, ...merge.flatMap((group) => group.ids), ...lineItems.filter(isDiscountLine).map((line) => line.id)])
  return { removed, added: [...merge.map((group) => group.line), ...(discount > 0 ? [discountLine(discount)] : [])] }
}

/** Several time lines at one rate as a single line: "ASCEND: Calendar sync (Dec 6–7)". The hours follow from the amount, so the two agree. */
export function mergeLines(lines: InvoiceLineItem[], label: string, dates: string[]): Omit<InvoiceLineItem, "id" | "invoiceId"> {
  const amount = cents(lines.reduce((sum, line) => sum + line.amount, 0))
  const { unitPrice } = lines[0]
  const sources = [...new Set(lines.flatMap((line) => [...(line.sourceId ? [line.sourceId] : []), ...(line.sourceIds ?? [])]))]
  const sorted = [...dates].sort()
  return {
    description: `${lineProject(lines[0])}${label}${sorted.length ? ` (${lineDates(sorted[0], sorted.at(-1)!)})` : ""}`,
    quantity: unitPrice > 0 ? cents(amount / unitPrice) : cents(lines.reduce((sum, line) => sum + line.quantity, 0)),
    unitPrice,
    amount,
    type: "time",
    sourceId: sources[0] ?? null,
    sourceIds: sources.length > 1 ? sources : null,
  }
}

/** The "Project: " a line starts with, or nothing. */
export const lineProject = (line: Pick<InvoiceLineItem, "description">) => /^[^:]{1,80}: /.exec(line.description)?.[0] ?? ""

/**
 * Spreads a new total over time lines in proportion to what they bill now, as hours at each line's
 * rate. Hours land on quarters where the lines are big enough, and the largest line takes the
 * remainder, so the amounts always add up to `target`.
 */
export function spreadOverLines<T extends Pick<InvoiceLineItem, "quantity" | "unitPrice" | "amount">>(lines: T[], target: number): T[] {
  const sum = lines.reduce((total, line) => total + line.amount, 0)
  if (!lines.length || sum <= 0 || target < 0) return lines
  const largest = lines.reduce((best, line, index) => (line.amount > lines[best].amount ? index : best), 0)
  const spread = (round: (share: number, rate: number) => number) => {
    const amounts = lines.map((line) => round((line.amount * target) / sum, line.unitPrice))
    amounts[largest] = cents(target - amounts.reduce((total, amount, index) => (index === largest ? total : total + amount), 0))
    return amounts
  }
  const quarters = spread((share, rate) => (rate > 0 ? cents(Math.max(0.25, Math.round((share / rate) * 4) / 4) * rate) : cents(share)))
  // Many small lines can't each be a quarter hour; they keep their exact share instead.
  const fits = quarters[largest] >= Math.max(...quarters.filter((_, index) => index !== largest), 0) * 0.75 && quarters[largest] > 0
  const amounts = fits ? quarters : spread((share) => Math.floor(share * 100) / 100)
  return lines.map((line, index) => ({ ...line, amount: amounts[index], quantity: line.unitPrice > 0 ? cents(amounts[index] / line.unitPrice) : line.quantity }))
}
