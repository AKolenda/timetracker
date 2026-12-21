/** What the app's AI chats share: the conversation, the stream of events, and reading the model's JSON. */

export type ChatTurn = { role: "user" | "assistant"; text: string }
export type ChatSuggestion = { label: string; prompt: string }
export type ChatStep = { id: string; label: string; status: "running" | "done" | "failed"; ms?: number }
export type ChatAnswer<P> = { reply: string; proposal: P | null; suggestions: ChatSuggestion[] }
export type ChatStreamEvent<P> =
  | { type: "step"; step: ChatStep }
  | { type: "answer"; answer: ChatAnswer<P>; provider: string }
  | { type: "error"; message: string }

export const MAX_TURNS = 16

export const isChatTurns = (value: unknown): value is ChatTurn[] =>
  Array.isArray(value) && value.length > 0 && value.every((turn) => turn && (turn.role === "user" || turn.role === "assistant") && typeof turn.text === "string")

/** One line of trimmed text, cut to `max`; anything else is empty. */
export const chatText = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "")

/**
 * Reads the model's JSON answer. `readProposal` turns its proposal into one that can be applied, or
 * null. A reply that isn't JSON is shown as written.
 */
export function readAnswer<P>(raw: string, readProposal: (source: Record<string, unknown>) => P | null): ChatAnswer<P> {
  const start = raw.indexOf("{")
  const end = raw.lastIndexOf("}")
  let data: Record<string, unknown> | null = null
  if (start >= 0 && end > start) {
    try {
      data = JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown>
    } catch {
      data = null
    }
  }
  if (!data) return { reply: raw.trim().slice(0, 4000) || "I couldn't answer that. Try asking again.", proposal: null, suggestions: [] }

  const proposal = data.proposal && typeof data.proposal === "object" ? readProposal(data.proposal as Record<string, unknown>) : null
  const suggestions = (Array.isArray(data.suggestions) ? data.suggestions : [])
    .map((item) => ({ label: chatText((item as Record<string, unknown>)?.label, 40), prompt: chatText((item as Record<string, unknown>)?.prompt, 300) }))
    .filter((item) => item.label && item.prompt)
    .slice(0, 3)
  const reply = typeof data.reply === "string" && data.reply.trim() ? data.reply.trim().slice(0, 4000) : proposal ? "Here's what I'd change." : "Done."
  return { reply, proposal, suggestions }
}

/** Known entry ids behind the short ids the model saw (e1, e2…), without repeats. */
export function resolveIds(value: unknown, ids: Map<string, string>) {
  const list = Array.isArray(value) ? value : []
  return [...new Set(list.map((id) => ids.get(String(id).trim())).filter((id): id is string => Boolean(id)))]
}
