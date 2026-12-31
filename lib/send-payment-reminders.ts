import { renderToBuffer, type DocumentProps } from "@react-pdf/renderer"
import { createElement, type ReactElement } from "react"
import type { Resend } from "resend"

import { rowToClient, rowToInvoice, rowToLineItem, rowToSettings } from "./db/supabase-provider"
import { replyToHeader } from "./email-template"
import { secondaryTotal } from "./invoice-currency"
import { InvoicePdfDocument } from "./invoice-pdf-document"
import {
  buildReminderHtml,
  buildReminderSubject,
  buildReminderText,
  planReminders,
  type ReminderEmailData,
} from "./payment-reminders"
import { supabase } from "./supabase"
import type { Client, Invoice, Settings } from "./types"

export interface ReminderResult {
  clientId: string
  clientName: string
  status: "sent" | "dry-run" | "error"
  invoiceNumbers: string[]
  total: number
  reason?: string
}

async function invoicePdf(invoice: Invoice, client: Client, settings: Settings): Promise<Buffer> {
  const secondary = secondaryTotal(invoice, null, settings.secondaryRemittance, null)
  const element = createElement(InvoicePdfDocument, { invoice, client, settings, secondary })
  return renderToBuffer(element as unknown as ReactElement<DocumentProps>)
}

/**
 * Emails each client whose reminder is due today one message listing every unpaid
 * invoice old enough, with each invoice attached as a PDF. Never sends on a weekend.
 */
export async function sendPaymentReminders({
  resend,
  settingsRow,
  now,
  dryRun,
}: {
  resend: Resend
  settingsRow: Record<string, unknown> | null
  now: Date
  dryRun: boolean
}): Promise<{ enabled: boolean; results: ReminderResult[] }> {
  if (!settingsRow) return { enabled: false, results: [] }
  const settings = rowToSettings(settingsRow)
  if (!settings.paymentRemindersEnabled) return { enabled: false, results: [] }

  const { data: invoiceRows, error } = await supabase
    .from("invoices")
    .select("*")
    .in("status", ["sent", "overdue"])
  if (error) throw new Error(error.message)

  const invoices = (invoiceRows ?? []).map((row) => rowToInvoice(row, []))
  const due = planReminders(
    invoices,
    { firstDays: settings.paymentReminderFirstDays, repeatDays: settings.paymentReminderRepeatDays },
    now,
    settings.timezone || undefined
  ).filter((plan) => plan.due && plan.invoices.length)
  if (!due.length) return { enabled: true, results: [] }

  const { data: clientRows } = await supabase
    .from("clients")
    .select("*")
    .in("id", due.map((plan) => plan.clientId))
  const clients = new Map((clientRows ?? []).map((row) => [row.id as string, rowToClient(row)]))
  const businessName = settings.businessName || "TimeTracker"
  const fromAddress = process.env.EMAIL_FROM_ADDRESS || settings.emailFromAddress || settings.businessEmail || "invoices@resend.dev"

  const results: ReminderResult[] = []
  for (const plan of due) {
    const client = clients.get(plan.clientId)
    const invoiceNumbers = plan.invoices.map((i) => i.invoiceNumber)
    const base = { clientId: plan.clientId, clientName: client?.name ?? "—", invoiceNumbers, total: plan.total }
    const recipient = client?.invoiceEmail || client?.email
    if (!client || !recipient) {
      results.push({ ...base, status: "error", reason: "No email address" })
      continue
    }
    if (dryRun) {
      results.push({ ...base, status: "dry-run" })
      continue
    }

    try {
      const { data: itemRows, error: itemsError } = await supabase
        .from("invoice_line_items")
        .select("*")
        .in("invoice_id", plan.invoices.map((i) => i.id))
      if (itemsError) throw new Error(itemsError.message)
      const attachments = await Promise.all(
        plan.invoices.map(async (invoice) => {
          const lineItems = (itemRows ?? [])
            .filter((row) => row.invoice_id === invoice.id)
            .map(rowToLineItem)
          return {
            filename: `${invoice.invoiceNumber}.pdf`,
            content: await invoicePdf({ ...invoice, lineItems }, client, settings),
          }
        })
      )

      const email: ReminderEmailData = {
        client: { name: client.name },
        business: {
          name: businessName,
          email: settings.businessEmail,
          phone: settings.businessPhone,
          address: settings.businessAddress,
        },
        invoices: plan.invoices,
        remittance: {
          firstName: settings.remittanceFirstName,
          lastName: settings.remittanceLastName,
          bankName: settings.remittanceBankName,
          routingNumber: settings.remittanceRoutingNumber,
          accountNumber: settings.remittanceAccountNumber,
          notes: settings.remittanceNotes,
        },
        secondaryAccount: settings.secondaryRemittance ?? null,
        template: {
          subject: settings.paymentReminderSubject,
          message: settings.paymentReminderMessage,
          signature: settings.emailSignature || "Thanks,\n{{businessName}}",
          accentColor: settings.emailAccentColor || "#111827",
        },
      }

      const { error: sendError } = await resend.emails.send({
        from: `${businessName} <${fromAddress}>`,
        to: recipient,
        subject: buildReminderSubject(email),
        html: buildReminderHtml(email),
        text: buildReminderText(email),
        attachments,
        ...replyToHeader(settings.emailReplyTo),
      }, {
        // An overlapping or repeated run on the same day cannot email the client twice.
        idempotencyKey: `payment-reminder/${plan.clientId}/${plan.date}`,
      })
      if (sendError) throw new Error(sendError.message)

      // The email is out; a failed stamp only risks one repeat reminder tomorrow.
      const stamped = await Promise.all(
        plan.invoices.map((invoice) =>
          supabase
            .from("invoices")
            .update({
              last_reminder_at: now.toISOString(),
              reminder_count: (invoice.reminderCount ?? 0) + 1,
            })
            .eq("id", invoice.id)
        )
      )
      const stampError = stamped.find((r) => r.error)?.error
      results.push({
        ...base,
        status: "sent",
        ...(stampError ? { reason: `Sent, but not recorded: ${stampError.message}` } : {}),
      })
    } catch (err) {
      results.push({ ...base, status: "error", reason: err instanceof Error ? err.message : "Send failed" })
    }
  }
  return { enabled: true, results }
}
