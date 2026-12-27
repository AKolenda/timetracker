import "server-only"
import { chatText, resolveIds } from "./ai-chat"
import { generateText } from "./ai-text"

export type LineToGroup = { id: string; description: string; quantity: number; project?: string }
export type LineGroup = { label: string; ids: string[] }

const system = (minHours: number | null, projects: boolean) => `You tidy a freelancer's invoice. You get its lines, each a small slice of work, and sort them into ${minHours ? "lines" : "a few lines"} the client will read.

Answer with only one JSON object, no code fence:
{"groups": [{"label": string, "ids": [id]}]}

${minHours
    ? `- Every group's hours must add up to at least ${minHours}. Aim for ${minHours} to ${minHours * 2} hours each, by what was delivered (a feature or area); go over when one piece of work is bigger. Put small lines where they fit best.`
    : "- Make 3 to 7 groups by what was delivered (a feature or area), fewer when the work is all alike. Avoid a group of one or two tiny lines; put them where they fit best."}
- Put every id in exactly one group.${projects ? " Never mix projects in a group." : ""}
- label: what the client got, in plain words, under 60 characters. Name only work that is in the group's lines, and give each group a different label. No dates, project name, tool names, model names, or chores such as "deploy" or "merge".
- Put the group with the most hours first.`

/** Asks the AI to sort an invoice's lines into named groups. Saves nothing. */
export async function groupLines(lines: LineToGroup[], { minHours = null, signal }: { minHours?: number | null; signal?: AbortSignal } = {}): Promise<LineGroup[]> {
  const ids = new Map(lines.map((line, index) => [`l${index + 1}`, line.id]))
  const projects = new Set(lines.map((line) => line.project ?? "")).size > 1
  const table = lines.map((line, index) => [`l${index + 1}`, `${line.quantity.toFixed(2)}h`, ...(projects ? [line.project ?? ""] : []), line.description.slice(0, 140)].join(" | ")).join("\n")
  const { text } = await generateText(system(minHours, projects), `Lines (id | hours | ${projects ? "project | " : ""}description):\n${table}`, { signal })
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
  return groups
}
