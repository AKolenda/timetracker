import { localDateString } from "./datetime"
import {
  BOX,
  MONO,
  MUTED,
  applyEmailTemplateVariables,
  escapeHtml,
  isLightColor,
  nl2br,
  paymentAccountsHtml,
  paymentAccountsText,
} from "./email-template"
import { formatCurrency } from "./format"
import {
  INVOICE_CURRENCY,
  formatWithCode,
  paymentAccounts,
  secondaryTotal,
  type PrimaryRemittance,
  type SecondaryTotal,
} from "./invoice-currency"
import { formatInvoiceDate } from "./invoice-document"
import { addDaysToDate, moveOffWeekend } from "./invoice-schedule"
import type { Invoice, SecondaryRemittance } from "./types"

/** Statuses that still owe money and keep getting reminders. */
const OUTSTANDING: ReadonlyArray<Invoice["status"]> = ["sent", "overdue"]

/** A whole number of days from 1 to 365, or the fallback. */
export function reminderDays(value: unknown, fallback: number): number {
  const days = Math.round(Number(value))
  return Number.isFinite(days) && days >= 1 && days <= 365 ? days : fallback
}

export interface ReminderRules {
  /** Days after an invoice is issued before its first reminder. */
  firstDays: number
  /** Days between reminders to the same client. */
  repeatDays: number
}

export type ReminderInvoice = Pick<
  Invoice,
  | "id"
  | "invoiceNumber"
  | "clientId"
  | "status"
  | "issueDate"
  | "dueDate"
  | "total"
  | "fxCurrency"
  | "fxRate"
  | "fxRateDate"
  | "lastReminderAt"
>

/** One reminder email: every overdue invoice for one client, on one weekday. */
export interface ClientReminder<T extends ReminderInvoice> {
  clientId: string
  /** "YYYY-MM-DD" in the business timezone; never a Saturday or Sunday. */
  date: string
  /** True when the email goes out today. */
  due: boolean
  invoices: T[]
  total: number
}

/** The day an invoice's first reminder may go out. */
function firstReminderDate(invoice: ReminderInvoice, rules: ReminderRules): string {
  return addDaysToDate(invoice.issueDate.slice(0, 10), rules.firstDays)
}

/**
 * The next reminder for each client with unpaid invoices. A client's first reminder
 * goes out once their oldest unpaid invoice is `firstDays` old; later ones follow
 * `repeatDays` after the last, listing every invoice old enough by then. A reminder
 * that lands on a weekend waits for Monday.
 */
export function planReminders<T extends ReminderInvoice>(
  invoices: T[],
  rules: ReminderRules,
  now: Date,
  timezone?: string
): ClientReminder<T>[] {
  const today = localDateString(now, timezone)
  const byClient = new Map<string, T[]>()
  for (const invoice of invoices) {
    if (!OUTSTANDING.includes(invoice.status) || !(Number(invoice.total) > 0)) continue
    byClient.set(invoice.clientId, [...(byClient.get(invoice.clientId) ?? []), invoice])
  }

  const plans: ClientReminder<T>[] = []
  for (const [clientId, owed] of byClient) {
    let date = owed.map((i) => firstReminderDate(i, rules)).sort()[0]
    const reminded = owed
      .map((i) => (i.lastReminderAt ? localDateString(new Date(i.lastReminderAt), timezone) : ""))
      .sort()
      .at(-1)
    if (reminded) {
      const repeat = addDaysToDate(reminded, rules.repeatDays)
      if (repeat > date) date = repeat
    }
    // A reminder that is already owed goes out today, or on Monday from a weekend.
    date = moveOffWeekend(date < today ? today : date, "monday")
    const listed = owed
      .filter((i) => firstReminderDate(i, rules) <= date)
      .sort((a, b) => a.issueDate.localeCompare(b.issueDate) || a.invoiceNumber.localeCompare(b.invoiceNumber))
    plans.push({
      clientId,
      date,
      due: date === today,
      invoices: listed,
      total: Math.round(listed.reduce((sum, i) => sum + Number(i.total), 0) * 100) / 100,
    })
  }
  return plans.sort((a, b) => a.date.localeCompare(b.date) || b.total - a.total)
}

/** "INV-21", "INV-21 and INV-23", "INV-19, INV-21 and INV-23" */
function listNumbers(numbers: string[]): string {
  return numbers.length < 2
    ? numbers.join("")
    : `${numbers.slice(0, -1).join(", ")} and ${numbers.at(-1)}`
}

export interface ReminderEmailData {
  client: { name: string }
  business: { name: string; email?: string; phone?: string; address?: string }
  invoices: ReminderInvoice[]
  remittance: PrimaryRemittance
  /** The second account, used when every listed invoice was issued with its currency. */
  secondaryAccount: SecondaryRemittance | null
  template: {
    /** Empty uses the built-in wording. */
    subject: string
    message: string
    signature: string
    accentColor: string
  }
}

export const DEFAULT_REMINDER_SUBJECT = "Payment reminder: {{invoices}} from {{businessName}}"

/** The built-in message, worded for one invoice or several. */
export function defaultReminderMessage(count: number): string {
  return count === 1
    ? "Hi {{clientName}},\n\nJust a friendly reminder that {{invoices}} for {{total}} is still outstanding. I've attached a copy to this email.\n\nIf you've already sent payment, thank you, and please disregard this reminder."
    : "Hi {{clientName}},\n\nJust a friendly reminder that these {{count}} invoices are still outstanding, {{total}} in total. I've attached a copy of each to this email.\n\nIf you've already sent payment, thank you, and please disregard this reminder."
}

interface ReminderRow {
  number: string
  issued: string
  amount: string
  converted: string
}

/** Everything a reminder email shows, whatever it is written as. */
function reminderParts(data: ReminderEmailData) {
  const withFx = data.invoices.map((invoice) => ({
    invoice,
    secondary: secondaryTotal(invoice, null, data.secondaryAccount, null),
  }))
  const total = Math.round(data.invoices.reduce((sum, i) => sum + Number(i.total), 0) * 100) / 100
  // The second account is offered only when every invoice carries an amount in its currency.
  const currency = withFx[0]?.secondary?.currency
  const shared =
    !!currency && withFx.every((row) => row.secondary?.currency === currency)
  const combined: SecondaryTotal | null = shared
    ? {
        ...withFx[0].secondary!,
        amount: Math.round(withFx.reduce((sum, row) => sum + row.secondary!.amount, 0) * 100) / 100,
      }
    : null
  const money = (amount: number) =>
    combined ? formatWithCode(amount, INVOICE_CURRENCY) : formatCurrency(amount)

  const numbers = data.invoices.map((i) => i.invoiceNumber)
  const vars = {
    clientName: data.client.name,
    businessName: data.business.name,
    invoices: `${numbers.length === 1 ? "invoice" : "invoices"} ${listNumbers(numbers)}`,
    invoiceNumbers: listNumbers(numbers),
    count: String(numbers.length),
    total: money(total),
  }
  const fill = (template: string) => applyEmailTemplateVariables(template, vars).trim()
  const rows: ReminderRow[] = withFx.map(({ invoice, secondary }) => ({
    number: invoice.invoiceNumber,
    issued: [
      `Issued ${formatInvoiceDate(invoice.issueDate)}`,
      invoice.dueDate === invoice.issueDate ? "due on receipt" : `due ${formatInvoiceDate(invoice.dueDate)}`,
    ].join(" · "),
    amount: money(Number(invoice.total)),
    converted: combined && secondary ? formatWithCode(secondary.amount, secondary.currency) : "",
  }))

  return {
    subject: fill(data.template.subject.trim() || DEFAULT_REMINDER_SUBJECT),
    message: fill(data.template.message.trim() || defaultReminderMessage(numbers.length)),
    signature: fill(data.template.signature),
    amount: money(total),
    amountNote: [
      combined ? `or ${formatWithCode(combined.amount, combined.currency)}` : "",
      numbers.length === 1 ? "1 invoice outstanding" : `${numbers.length} invoices outstanding`,
    ]
      .filter(Boolean)
      .join(" · "),
    rows,
    totalLabel: "Total outstanding",
    accounts: paymentAccounts(data.remittance, total, combined),
  }
}

export function buildReminderSubject(data: ReminderEmailData): string {
  return reminderParts(data).subject
}

export function buildReminderText(data: ReminderEmailData): string {
  const parts = reminderParts(data)
  const sections = [
    parts.message,
    [data.business.name, [data.business.email, data.business.phone].filter(Boolean).join(" · "), data.business.address]
      .filter(Boolean)
      .join("\n"),
    [parts.amount, parts.amountNote].join("\n"),
    parts.rows
      .map((row) => `${row.number}: ${row.amount}${row.converted ? ` (${row.converted})` : ""}\n${row.issued}`)
      .join("\n\n"),
    `${parts.totalLabel}: ${parts.amount}`,
    ...paymentAccountsText(parts.accounts),
    parts.signature,
  ]
  return sections.filter((section) => section.trim()).join("\n\n") + "\n"
}

export function buildReminderHtml(data: ReminderEmailData): string {
  const parts = reminderParts(data)
  const accent = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(data.template.accentColor?.trim() ?? "")
    ? data.template.accentColor.trim()
    : "#111827"
  const light = isLightColor(accent)
  const contact = [data.business.email, data.business.phone].filter(Boolean).join(" · ")
  const small = (text: string) =>
    `<p style="margin:2px 0 0;font-size:12px;${MUTED}">${nl2br(text)}</p>`

  const rowsHtml = parts.rows
    .map(
      (row, index) => `
        <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;${index ? "border-top:1px solid #e5e7eb;" : ""}">
          <tr>
            <td style="padding:10px 0;font-size:14px;vertical-align:top;">
              <span style="font-weight:700;${MONO}">${escapeHtml(row.number)}</span>
              <div style="margin-top:2px;font-size:12px;${MUTED}">${escapeHtml(row.issued)}</div>
            </td>
            <td style="padding:10px 0 10px 12px;font-size:14px;text-align:right;vertical-align:top;white-space:nowrap;${MONO}">
              ${escapeHtml(row.amount)}
              ${row.converted ? `<div style="margin-top:2px;font-size:12px;${MUTED}">${escapeHtml(row.converted)}</div>` : ""}
            </td>
          </tr>
        </table>`
    )
    .join("")

  return `
    <style>@media (max-width:480px){.tt-col{display:block!important;width:100%!important;padding:0!important}.tt-col+.tt-col{padding-top:10px!important}}</style>
    <div style="background:#f3f4f6;padding:24px 12px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#111827;">
      <div style="max-width:540px;margin:0 auto;">
        ${parts.message ? `<div style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#374151;">${nl2br(parts.message)}</div>` : ""}

        <div style="text-align:center;padding:4px 0 8px;">
          <p style="margin:0;font-size:18px;font-weight:700;color:#000;">${escapeHtml(data.business.name)}</p>
          ${contact ? small(contact) : ""}
          ${data.business.address ? small(data.business.address) : ""}
        </div>

        <div style="background:${accent};border-radius:8px;padding:24px 16px;text-align:center;margin-top:2px;">
          <p style="margin:0;font-size:32px;font-weight:700;color:${light ? "#000000" : "#ffffff"};${MONO}">${escapeHtml(parts.amount)}</p>
          <p style="margin:4px 0 0;font-size:14px;color:${light ? "#374151" : "#d1d5db"};">${escapeHtml(parts.amountNote)}</p>
        </div>

        <div style="${BOX}margin-top:10px;padding-top:4px;padding-bottom:4px;">${rowsHtml}</div>

        <div style="${BOX}margin-top:10px;">
          <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;">
            <tr>
              <td style="font-size:16px;font-weight:700;">${escapeHtml(parts.totalLabel)}</td>
              <td style="padding-left:12px;font-size:16px;font-weight:700;text-align:right;white-space:nowrap;${MONO}">${escapeHtml(parts.amount)}</td>
            </tr>
          </table>
        </div>

        ${paymentAccountsHtml(parts.accounts)}

        ${parts.signature ? `<div style="margin-top:20px;font-size:13px;line-height:1.6;color:#374151;">${nl2br(parts.signature)}</div>` : ""}
      </div>
    </div>
  `
}
