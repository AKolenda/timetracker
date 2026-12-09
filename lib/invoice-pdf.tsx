"use client"

import { pdf } from "@react-pdf/renderer"

import type { SecondaryTotal } from "./invoice-currency"
import { InvoicePdfDocument } from "./invoice-pdf-document"
import type { Client, Invoice, Settings } from "./types"

/**
 * Generate the invoice PDF and trigger a browser download.
 * Lazily pulls in @react-pdf/renderer (this module is itself dynamically
 * imported from the invoices page), so the renderer stays out of the
 * initial page bundle.
 */
export async function downloadInvoicePdf(
  invoice: Invoice,
  client: Client | undefined,
  settings: Settings,
  secondary: SecondaryTotal | null = null
): Promise<void> {
  const blob = await pdf(
    <InvoicePdfDocument
      invoice={invoice}
      client={client}
      settings={settings}
      secondary={secondary}
    />
  ).toBlob()

  const url = URL.createObjectURL(blob)
  try {
    const link = document.createElement("a")
    link.href = url
    link.download = `${invoice.invoiceNumber}.pdf`
    document.body.appendChild(link)
    link.click()
    link.remove()
  } finally {
    URL.revokeObjectURL(url)
  }
}
