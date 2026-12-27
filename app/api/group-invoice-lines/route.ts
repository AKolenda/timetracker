import { NextRequest, NextResponse } from "next/server"
import { aiConfigured } from "@/lib/ai-text"
import { groupLines, type LineToGroup } from "@/lib/group-lines"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 300

const MAX_LINES = 500

function isLines(value: unknown): value is LineToGroup[] {
  return Array.isArray(value) && value.length > 1 && value.length <= MAX_LINES &&
    value.every((line) => line && typeof line.id === "string" && typeof line.description === "string" && Number.isFinite(line.quantity) && (line.project === undefined || typeof line.project === "string"))
}

/** Suggests a few named groups for an invoice's lines. Saves nothing. */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null) as { lines?: unknown; minHours?: unknown } | null
  if (!isLines(body?.lines)) return NextResponse.json({ error: "Invalid lines." }, { status: 400 })
  const lines = body.lines
  const minHours = Number(body.minHours) > 0 ? Number(body.minHours) : null

  if (process.env.NEXT_PUBLIC_E2E_FIXTURES === "true" && lines.every((line) => /^(entry:)?demo-/.test(line.id))) {
    if (minHours) return NextResponse.json({ groups: [...Map.groupBy(lines, (line) => line.description)].map(([label, members]) => ({ label, ids: members.map((line) => line.id) })) })
    return NextResponse.json({ groups: [{ label: "Search and results", ids: lines.map((line) => line.id) }] })
  }
  if (!aiConfigured()) return NextResponse.json({ error: "No AI provider is set up on this server." }, { status: 503 })

  try {
    return NextResponse.json({ groups: await groupLines(lines, { minHours, signal: request.signal }) })
  } catch (error) {
    return NextResponse.json({ error: error instanceof SyntaxError ? "The AI's answer couldn't be read. Try again." : error instanceof Error ? error.message.slice(0, 300) : "The AI didn't answer." }, { status: 502 })
  }
}
