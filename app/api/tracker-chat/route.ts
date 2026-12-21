import { NextRequest, NextResponse } from "next/server"
import { isChatTurns } from "@/lib/ai-chat"
import { promptTurns, streamAnswer } from "@/lib/ai-chat-stream"
import { validPick } from "@/lib/ai-models"
import { generateText, modelCatalog, textProviders } from "@/lib/ai-text"
import { MAX_ITEMS, parseTrackerAnswer, shortIds, type TrackerChatAnswer, type TrackerChatItem, type TrackerChatRequest } from "@/lib/tracker-chat"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 300

const SYSTEM = `You help a freelancer decide which tracked time to keep before they approve it and invoice it. You see two kinds of time that no invoice has billed yet, and the conversation so far:
- Drafts (ids d1, d2…): time coding agents worked, detected automatically. They are not in the time log until the freelancer approves them. Removing a draft skips it; skipped time can be restored later.
- Saved entries (ids s1, s2…): time already in the log. Removing one deletes it from the log.
You never change anything yourself: you propose one change, and the freelancer reviews the list, unticks anything they want to keep, and presses Apply.

Answer with only one JSON object, no code fence:
{"reply": string, "proposal": null | {"title": string, "remove": [id], "approve": [id]}, "suggestions": [{"label": string, "prompt": string}]}

How the time works:
- Agent time is cut into slices of up to 30 minutes, so one long session is several back-to-back rows with similar titles, plus very short rows when a chat was only opened.
- "charged" is the share of the time that is billed. Rows marked non-billable earn nothing.

Rules:
- Use only ids from the table, and list every id the change covers. Put each id in at most one of remove and approve.
- Remove only what the message asks for. Words like "drafts", "agent time" or "before I approve" mean drafts only. Include saved entries when the message covers them, such as "everything on Tuesday" or "anything not invoiced", and say in the reply that they will be deleted.
- Approve drafts only when asked to.
- When asked to get under a number of hours or an amount, remove the least useful time first (tiny rows, setup, retries, duplicates) and stop once the target is met.
- When asked what looks unbillable, propose only clear cases and give the reason in a few words. If nothing is clear, say so and set proposal to null.
- You can't rename, merge, discount or edit times here. If asked, say that names and times are edited on the row, and that grouping and discounts are in the invoice preview's Ask AI.
- title: a short imperative summary, such as "Skip drafts under 5 minutes".
- reply: short and plain (markdown allowed). Name the kinds of work involved, not ids. Nothing has happened until they press Apply, so write "This would skip…", not "I skipped…". The card under your reply shows the exact count, hours and amount, so don't total rows yourself; for questions about totals use the totals listed above the table. If the message is a question, answer it and set proposal to null.
- suggestions: up to 3 likely next requests; label under 28 characters, prompt is the full message to send.`

// The CLIs take the prompt as one argument, which Linux caps at 128 KB; this leaves room for the rest of it.
const MAX_TABLE_BYTES = 90_000

const minutes = (seconds: number) => (seconds < 60 ? "<1m" : `${Math.round(seconds / 60)}m`)
const weekday = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" })

const line = (item: TrackerChatItem, id: string) => [
  id,
  `${weekday(item.date)} ${item.date}`,
  item.time || "-",
  minutes(item.duration),
  item.billable ? `${Math.round(item.billFactor * 100)}%` : "non-billable",
  item.clientName && item.clientName !== item.projectName ? `${item.clientName} / ${item.projectName}` : item.projectName,
  item.machines.join(", ") || "-",
  item.title.slice(0, 120) || "(no description)",
  ...(item.chats.length ? [`chats: ${item.chats.map((chat) => chat.slice(0, 80)).join("; ")}`] : []),
].join(" | ")

/** Worked out here, since models add up long lists badly. */
function totals(items: TrackerChatItem[]) {
  const groups = new Map<string, { rows: number; seconds: number; amount: number; item: TrackerChatItem }>()
  for (const item of items) {
    const key = `${item.kind === "draft" ? "Drafts" : "Saved"}, ${item.projectName}`
    const group = groups.get(key) ?? { rows: 0, seconds: 0, amount: 0, item }
    group.rows++
    group.seconds += item.duration
    if (item.billable) group.amount += (item.duration * item.billFactor * item.rate) / 3600
    groups.set(key, group)
  }
  return [...groups].map(([key, group]) => `- ${key}: ${group.rows} rows, ${(group.seconds / 3600).toFixed(2)}h, ${group.amount.toFixed(2)} ${group.item.currency} at ${group.item.rate}/h`).join("\n")
}

function isRequest(body: unknown): body is TrackerChatRequest {
  const value = body as TrackerChatRequest
  return Boolean(value) && typeof value.today === "string" && typeof value.omitted === "number" && isChatTurns(value.turns) &&
    Array.isArray(value.items) && value.items.length <= MAX_ITEMS &&
    value.items.every((item) => item && typeof item.id === "string" && (item.kind === "draft" || item.kind === "saved") &&
      typeof item.title === "string" && typeof item.projectName === "string" && typeof item.date === "string" &&
      Number.isFinite(item.duration) && Number.isFinite(item.billFactor) && Number.isFinite(item.rate) &&
      Array.isArray(item.machines) && Array.isArray(item.chats) && item.chats.every((chat) => typeof chat === "string"))
}

/** A stand-in for the model in fixture builds: drops the shortest draft, or everything saved when asked to delete. */
function fixtureAnswer(items: TrackerChatItem[], ids: Map<string, string>, message: string): TrackerChatAnswer {
  const rows = [...ids.keys()].map((id, index) => ({ id, item: items[index] }))
  const drafts = rows.filter((row) => row.item.kind === "draft").sort((a, b) => a.item.duration - b.item.duration)
  const remove = /delete/i.test(message) ? rows.filter((row) => row.item.kind === "saved") : drafts.slice(0, Math.max(1, drafts.length - 1))
  return parseTrackerAnswer(JSON.stringify({
    reply: "These are short review passes on the import screen. I'd leave them off the invoice.",
    proposal: { title: "Drop the short review passes", remove: remove.map((row) => row.id), approve: /approve/i.test(message) ? drafts.map((row) => row.id) : [] },
    suggestions: [{ label: "Approve the rest", prompt: "Approve the rest of the drafts." }],
  }), ids)
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null)
  if (!isRequest(body)) return NextResponse.json({ error: "Invalid chat request." }, { status: 400 })

  // Items arrive drafts first, then saved entries newest first, so what doesn't fit is the oldest saved time.
  const ids = shortIds(body.items)
  const rows: string[] = []
  let bytes = 0
  for (const [index, id] of [...ids.keys()].entries()) {
    const row = line(body.items[index], id)
    bytes += Buffer.byteLength(row) + 1
    if (bytes > MAX_TABLE_BYTES) break
    rows.push(row)
  }
  const items = body.items.slice(0, rows.length)
  const omitted = body.omitted + body.items.length - items.length
  const drafts = items.filter((item) => item.kind === "draft").length
  const saved = items.length - drafts
  const prompt = `Today: ${weekday(body.today)} ${body.today}.

Totals:
${totals(items) || "(nothing waiting)"}

Time not invoiced yet (id | date | local time | length | charged | client / project | machine | title | chats):
${rows.join("\n") || "(none)"}
${omitted ? `\n${omitted} more rows didn't fit and aren't listed or counted above. Mention this if it affects the answer.\n` : ""}
${promptTurns(body.turns)}`

  const fixture = process.env.NEXT_PUBLIC_E2E_FIXTURES === "true" && body.items.every((item) => item.id.startsWith("fixture-") || item.id.startsWith("demo-"))
  if (!fixture && textProviders().length === 0) return NextResponse.json({ error: "No AI provider is set up on this server." }, { status: 503 })
  const picked = (body as { model?: unknown }).model
  const pick = picked ? validPick(await modelCatalog(), picked) : null
  if (picked && !pick) return NextResponse.json({ error: "That model isn't available any more. Pick another one." }, { status: 400 })

  const read = [drafts && `${drafts} ${drafts === 1 ? "draft" : "drafts"}`, saved && `${saved} saved ${saved === 1 ? "entry" : "entries"}`].filter(Boolean).join(" and ")
  return streamAnswer({
    signal: request.signal,
    readLabel: read ? `Read ${read}` : "Nothing is waiting to be invoiced",
    answer: async () => {
      if (fixture) return { answer: fixtureAnswer(items, ids, body.turns.at(-1)!.text), provider: "fixture" }
      const { text, provider } = await generateText(SYSTEM, prompt, { signal: request.signal, pick })
      return { answer: parseTrackerAnswer(text, ids), provider }
    },
  })
}
