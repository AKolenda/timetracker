import { NextRequest, NextResponse } from "next/server"
import { chatText, resolveIds } from "@/lib/ai-chat"
import { aiConfigured, generateText } from "@/lib/ai-text"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 300

const MAX_LINES = 500

const SYSTEM = `You tidy a freelancer's invoice. You get its lines, each a small slice of work, and sort them into a few lines the client will read.

Answer with only one JSON object, no code fence:
{"groups": [{"label": string, "ids": [id]}]}

- Make 3 to 7 groups by what was delivered (a feature or area), fewer when the work is all alike. Avoid a group of one or two tiny lines; put them where they fit best.
- Put every id in exactly one group.
- label: what the client got, in plain words, under 60 characters. No dates, project name, tool names, model names, or chores such as "deploy" or "merge".
- Put the group with the most hours first.`

type Line = { id: string; description: string; quantity: number }

function isLines(value: unknown): value is Line[] {
  return Array.isArray(value) && value.length > 1 && value.length <= MAX_LINES &&
    value.every((line) => line && typeof line.id === "string" && typeof line.description === "string" && Number.isFinite(line.quantity))
}

/** Suggests a few named groups for an invoice's lines. Saves nothing. */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null) as { lines?: unknown } | null
  if (!isLines(body?.lines)) return NextResponse.json({ error: "Invalid lines." }, { status: 400 })
  const lines = body.lines
  const ids = new Map(lines.map((line, index) => [`l${index + 1}`, line.id]))

  if (process.env.NEXT_PUBLIC_E2E_FIXTURES === "true" && lines.every((line) => line.id.startsWith("demo-"))) {
    return NextResponse.json({ groups: [{ label: "Search and results", ids: lines.map((line) => line.id) }] })
  }
  if (!aiConfigured()) return NextResponse.json({ error: "No AI provider is set up on this server." }, { status: 503 })

  try {
    const table = lines.map((line, index) => `l${index + 1} | ${line.quantity.toFixed(2)}h | ${line.description.slice(0, 140)}`).join("\n")
    const { text } = await generateText(SYSTEM, `Lines (id | hours | description):\n${table}`, { signal: request.signal })
    const raw = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) as { groups?: { label?: unknown; ids?: unknown }[] }
    const used = new Set<string>()
    const groups = (Array.isArray(raw.groups) ? raw.groups : []).flatMap((group) => {
      const label = chatText(group?.label, 90)
      const members = resolveIds(group?.ids, ids).filter((id) => !used.has(id))
      if (!label || !members.length) return []
      members.forEach((id) => used.add(id))
      return [{ label, ids: members }]
    })
    if (!groups.length) throw new Error("The AI didn't suggest any groups. Try again.")
    return NextResponse.json({ groups })
  } catch (error) {
    return NextResponse.json({ error: error instanceof SyntaxError ? "The AI's answer couldn't be read. Try again." : error instanceof Error ? error.message.slice(0, 300) : "The AI didn't answer." }, { status: 502 })
  }
}
