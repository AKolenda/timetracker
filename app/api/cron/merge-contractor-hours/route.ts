import { NextResponse } from "next/server"
import { mergeContractorHours } from "@/lib/merge-contractor-hours"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** Run every few minutes by the server's own timer. */
export async function POST(request: Request) {
  const expected = process.env.CRON_SECRET
  if (!expected || request.headers.get("authorization") !== `Bearer ${expected}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  try {
    return NextResponse.json((await mergeContractorHours()) ?? { skipped: "No contractor site is set up." })
  } catch (error) {
    console.error("Merging contractor hours:", error)
    return NextResponse.json({ error: error instanceof Error ? error.message : "Couldn't merge hours." }, { status: 500 })
  }
}
