import { NextResponse } from "next/server"
import { Resend } from "resend"
import { supabase } from "@/lib/supabase"
import { groupTimeLines, timeLineItem } from "@/lib/invoice-lines"
import {
  buildEmailHtml,
  buildEmailText,
  buildSubject,
  replyToHeader,
  type EmailInvoiceData,
} from "@/lib/email-template"
import { fetchExchangeRate, rateErrorMessage } from "@/lib/exchange-rate"
import { invoiceGst, liveGst } from "@/lib/invoice-gst"
import {
  INVOICE_CURRENCY,
  parseSecondaryRemittance,
  secondaryCurrencyFor,
  secondaryTotal,
  toFxLock,
  type FxLock,
} from "@/lib/invoice-currency"
import {
  isScheduledSendDue,
  nextScheduledSend,
  parseWeekendSendRule,
  type InvoiceSchedule,
} from "@/lib/invoice-schedule"
import { sendPaymentReminders } from "@/lib/send-payment-reminders"

const ONE_DAY = 86_400_000

function todayIso(): string {
  return new Date().toISOString().slice(0, 10)
}

function addDaysIso(iso: string, days: number): string {
  return new Date(new Date(iso).getTime() + days * ONE_DAY)
    .toISOString()
    .slice(0, 10)
}

function scheduleOf(client: Record<string, unknown>): InvoiceSchedule {
  return {
    weeks: client.invoice_schedule_weeks as number | null,
    anchor: client.invoice_schedule_anchor as string | null,
    lastSent: client.last_invoice_sent as string | null,
  }
}

export async function POST(request: Request) {
  const auth = request.headers.get("authorization") ?? ""
  const expected = process.env.CRON_SECRET
  if (!expected || auth !== `Bearer ${expected}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  if (!process.env.RESEND_API_KEY) {
    return NextResponse.json(
      { error: "RESEND_API_KEY is not configured" },
      { status: 500 }
    )
  }

  const { dryRun } = await request.json().catch(() => ({ dryRun: false }))
  const resend = new Resend(process.env.RESEND_API_KEY)
  const now = new Date()

  const { data: settings } = await supabase
    .from("settings")
    .select("*")
    .eq("id", "default")
    .single()

  const { data: clients, error: clientsErr } = await supabase
    .from("clients")
    .select("*")
    .eq("invoice_schedule_enabled", true)
  if (clientsErr) {
    return NextResponse.json({ error: clientsErr.message }, { status: 500 })
  }

  const businessName = settings?.business_name || "TimeTracker"
  const weekendRule = parseWeekendSendRule(settings?.invoice_weekend_rule)
  const timezone = (settings?.timezone as string | undefined) || undefined
  const secondaryAccount = parseSecondaryRemittance(settings?.secondary_remittance)
  const fromAddress =
    settings?.email_from_address || settings?.business_email || "invoices@resend.dev"

  const results: Array<{
    clientId: string
    clientName: string
    status: "sent" | "skipped" | "draft" | "error"
    invoiceNumber?: string
    reason?: string
  }> = []

  for (const client of clients ?? []) {
    if (!isScheduledSendDue(scheduleOf(client), weekendRule, now, timezone)) {
      results.push({
        clientId: client.id,
        clientName: client.name,
        status: "skipped",
        reason: "Not due yet",
      })
      continue
    }

    const recipient = client.invoice_email || client.email
    if (!recipient) {
      results.push({
        clientId: client.id,
        clientName: client.name,
        status: "error",
        reason: "No email address",
      })
      continue
    }

    const { data: projects } = await supabase
      .from("projects")
      .select("id, name, rate")
      .eq("client_id", client.id)
    const projectIds = (projects ?? []).map((p) => p.id as string)
    if (projectIds.length === 0) {
      results.push({
        clientId: client.id,
        clientName: client.name,
        status: "skipped",
        reason: "No projects",
      })
      continue
    }
    const projectMap = new Map(
      (projects ?? []).map((p) => [
        p.id as string,
        { name: p.name as string, rate: Number(p.rate) },
      ])
    )

    const { data: timeEntries } = await supabase
      .from("time_entries")
      .select("*")
      .in("project_id", projectIds)
      .eq("billable", true)

    const { data: expenses } = await supabase
      .from("expenses")
      .select("*")
      .in("project_id", projectIds)
      .eq("invoiced", false)

    const sinceMs = client.last_invoice_sent
      ? new Date(client.last_invoice_sent as string).getTime()
      : 0

    const items: Array<{
      description: string
      quantity: number
      unit_price: number
      amount: number
      type: "time" | "expense"
      source_id: string
      source_ids?: string[] | null
    }> = []

    const due = (timeEntries ?? [])
      .filter((e) => !sinceMs || new Date(e.start_time as string).getTime() > sinceMs)
      .filter((e) => projectMap.has(e.project_id as string))
      .map((e) => ({ id: e.id as string, projectId: e.project_id as string, description: (e.description as string) || "", date: e.date as string, startTime: e.start_time as string, duration: Number(e.duration), billFactor: e.bill_factor == null ? 1 : Number(e.bill_factor), invoiceLine: (e.invoice_line as string | null) ?? null }))
      .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime))
    // Entries that share an invoice line label bill as one line, as in the app.
    for (const line of groupTimeLines(due)) {
      const proj = projectMap.get(line.entries[0].projectId)!
      const item = timeLineItem(line, proj.name, proj.rate)
      items.push({ description: item.description, quantity: item.quantity, unit_price: item.unitPrice, amount: item.amount, type: "time", source_id: item.sourceId!, source_ids: item.sourceIds ?? null })
    }

    for (const ex of expenses ?? []) {
      const proj = projectMap.get(ex.project_id as string)
      if (!proj) continue
      items.push({
        description: `${proj.name}: ${ex.description}`,
        quantity: 1,
        unit_price: Number(ex.amount),
        amount: Number(ex.amount),
        type: "expense",
        source_id: ex.id as string,
      })
    }

    if (items.length === 0) {
      results.push({
        clientId: client.id,
        clientName: client.name,
        status: "skipped",
        reason: "Nothing to bill",
      })
      continue
    }

    const subtotal = items.reduce((s, i) => s + i.amount, 0)
    const total = subtotal
    const invoiceNumber = `${settings?.invoice_prefix ?? "INV-"}${settings?.next_invoice_number ?? 1}`
    const issueDate = todayIso()
    const configuredDueDays = Number(settings?.default_invoice_due_days)
    const dueDays =
      Number.isFinite(configuredDueDays) && configuredDueDays >= 0
        ? configuredDueDays
        : 30
    const dueDate = addDaysIso(issueDate, dueDays)

    // Fetch the rate before creating anything, so a failed lookup leaves no stray draft.
    const secondaryCurrency = secondaryCurrencyFor(
      client.show_secondary_currency,
      secondaryAccount
    )
    let fxLock: FxLock | null = null
    if (secondaryCurrency && client.invoice_schedule_auto_send && !dryRun) {
      try {
        fxLock = toFxLock(
          secondaryCurrency,
          await fetchExchangeRate(INVOICE_CURRENCY, secondaryCurrency)
        )
      } catch {
        results.push({
          clientId: client.id,
          clientName: client.name,
          status: "error",
          reason: rateErrorMessage(secondaryCurrency),
        })
        continue
      }
    }

    if (dryRun) {
      results.push({
        clientId: client.id,
        clientName: client.name,
        status: "skipped",
        invoiceNumber,
        reason: `dry-run: ${items.length} items, ${subtotal.toFixed(2)}`,
      })
      continue
    }

    const { data: createdInv, error: createErr } = await supabase
      .from("invoices")
      .insert({
        invoice_number: invoiceNumber,
        client_id: client.id,
        status: "draft",
        issue_date: issueDate,
        due_date: dueDate,
        subtotal: parseFloat(subtotal.toFixed(2)),
        tax: 0,
        total: parseFloat(total.toFixed(2)),
        notes: "Scheduled invoice — generated automatically",
      })
      .select()
      .single()

    if (createErr || !createdInv) {
      results.push({
        clientId: client.id,
        clientName: client.name,
        status: "error",
        reason: createErr?.message ?? "Failed to create invoice",
      })
      continue
    }

    await supabase.from("invoice_line_items").insert(
      items.map((it) => ({ ...it, invoice_id: createdInv.id }))
    )

    await supabase
      .from("expenses")
      .update({ invoiced: true })
      .in(
        "id",
        items.filter((i) => i.type === "expense").map((i) => i.source_id)
      )

    await supabase
      .from("settings")
      .update({ next_invoice_number: (settings?.next_invoice_number ?? 1) + 1 })
      .eq("id", "default")

    const gstLock = liveGst(settings?.gst_number, client.gst_zero_rated)

    if (!client.invoice_schedule_auto_send) {
      results.push({
        clientId: client.id,
        clientName: client.name,
        status: "draft",
        invoiceNumber,
      })
      continue
    }

    const emailData: EmailInvoiceData = {
      invoiceNumber,
      issueDate,
      dueDate,
      subtotal,
      tax: 0,
      total,
      notes: "Scheduled invoice — generated automatically",
      lineItems: items.map((i) => ({
        description: i.description,
        quantity: i.quantity,
        unitPrice: i.unit_price,
        amount: i.amount,
        type: i.type,
      })),
      client: { name: client.name, email: recipient, address: client.address ?? "" },
      gst: invoiceGst({ status: "draft" }, gstLock.gstNumber, gstLock.gstZeroRated),
      business: {
        name: businessName,
        email: settings?.business_email ?? "",
        phone: settings?.business_phone ?? "",
        address: settings?.business_address ?? "",
      },
      remittance: {
        firstName: settings?.remittance_first_name,
        lastName: settings?.remittance_last_name,
        bankName: settings?.remittance_bank_name,
        routingNumber: settings?.remittance_routing_number,
        accountNumber: settings?.remittance_account_number,
        notes: settings?.remittance_notes,
      },
      secondary: fxLock
        ? secondaryTotal({ total, ...fxLock }, secondaryCurrency, secondaryAccount, null)
        : null,
      template: {
        subject: settings?.email_subject || "Invoice {{invoiceNumber}}",
        greeting: settings?.email_greeting || "",
        signature: settings?.email_signature || "",
        accentColor: settings?.email_accent_color || "#111827",
      },
    }

    try {
      const { error: sendErr } = await resend.emails.send({
        from: `${businessName} <${fromAddress}>`,
        to: recipient,
        subject: buildSubject(emailData),
        html: buildEmailHtml(emailData),
        text: buildEmailText(emailData),
        ...replyToHeader(settings?.email_reply_to),
      })
      if (sendErr) throw new Error(sendErr.message)

      await supabase
        .from("invoices")
        .update({
          status: "sent",
          ...(fxLock
            ? {
                fx_currency: fxLock.fxCurrency,
                fx_rate: fxLock.fxRate,
                fx_rate_date: fxLock.fxRateDate,
              }
            : {}),
          gst_number: gstLock.gstNumber,
          gst_zero_rated: gstLock.gstZeroRated,
        })
        .eq("id", createdInv.id)

      await supabase
        .from("clients")
        .update({ last_invoice_sent: now.toISOString() })
        .eq("id", client.id)

      results.push({
        clientId: client.id,
        clientName: client.name,
        status: "sent",
        invoiceNumber,
      })
    } catch (err) {
      results.push({
        clientId: client.id,
        clientName: client.name,
        status: "error",
        invoiceNumber,
        reason: err instanceof Error ? err.message : "Send failed",
      })
    }
  }

  // Reminders run after new invoices go out, so the same job handles both.
  let reminders: Awaited<ReturnType<typeof sendPaymentReminders>> | { error: string }
  try {
    reminders = await sendPaymentReminders({ resend, settingsRow: settings, now, dryRun: !!dryRun })
  } catch (err) {
    reminders = { error: err instanceof Error ? err.message : "Reminders failed" }
  }

  return NextResponse.json({ ranAt: now.toISOString(), results, reminders })
}

export async function GET() {
  const { data: settings } = await supabase
    .from("settings")
    .select("timezone, invoice_weekend_rule")
    .eq("id", "default")
    .single()
  const weekendRule = parseWeekendSendRule(settings?.invoice_weekend_rule)
  const timezone = (settings?.timezone as string | undefined) || undefined

  const { data: clients } = await supabase
    .from("clients")
    .select("id, name, invoice_schedule_weeks, invoice_schedule_anchor, invoice_schedule_enabled, invoice_schedule_auto_send, last_invoice_sent")
    .eq("invoice_schedule_enabled", true)

  const now = new Date()
  const upcoming = (clients ?? []).map((c) => {
    const schedule = scheduleOf(c)
    const nextRun = nextScheduledSend(schedule, weekendRule, timezone)
    return {
      clientId: c.id,
      clientName: c.name,
      weeks: schedule.weeks,
      anchor: schedule.anchor,
      autoSend: c.invoice_schedule_auto_send,
      lastSent: schedule.lastSent,
      nextRun,
      due: isScheduledSendDue(schedule, weekendRule, now, timezone),
    }
  })

  return NextResponse.json({ now: now.toISOString(), upcoming })
}
