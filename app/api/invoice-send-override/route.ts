import { localDateString } from "@/lib/datetime"

export interface InvoiceSendOverride {
  clientId: string
  scheduledAt: string
  date: string
  time: string
}

export function GET() {
  // The server job supplies its client, exact timestamp, and display timezone.
  const config = process.env.INVOICE_SEND_OVERRIDE
  let override: InvoiceSendOverride | null = null
  if (config) {
    try {
      const { clientId, scheduledAt, timeZone } = JSON.parse(config)
      if (typeof clientId === "string" && clientId && typeof scheduledAt === "string" &&
          typeof timeZone === "string" && Date.parse(scheduledAt) > Date.now()) {
        const date = new Date(scheduledAt)
        const time = new Intl.DateTimeFormat("en-CA", {
          timeZone,
          hour: "numeric",
          minute: "2-digit",
          hour12: true,
          timeZoneName: "short",
        }).format(date)
        override = { clientId, scheduledAt, date: localDateString(date, timeZone), time }
      }
    } catch (error) {
      console.error("Invalid INVOICE_SEND_OVERRIDE", error instanceof Error ? error.name : "Error")
    }
  }
  return Response.json(override, { headers: { "Cache-Control": "no-store" } })
}
