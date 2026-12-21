import { chatText, readAnswer, resolveIds, type ChatAnswer, type ChatTurn } from "./ai-chat.ts"

/**
 * The tracker's AI chat. The browser sends the agent drafts waiting for approval, the saved time
 * that isn't on an invoice yet, and the conversation; the model answers and, when asked, proposes
 * what to drop or approve. Nothing changes until the person presses Apply, which runs in the browser.
 */

export type TrackerChatItem = {
  id: string
  /** Drafts are Agent Time not approved yet; saved entries are in the log but not invoiced. */
  kind: "draft" | "saved"
  title: string
  clientName: string
  projectName: string
  rate: number
  currency: string
  /** yyyy-MM-dd */
  date: string
  /** Local "HH:mm–HH:mm", or empty for time added as hours only. */
  time: string
  duration: number
  billFactor: number
  billable: boolean
  machines: string[]
  /** Titles of the agent chats behind it. */
  chats: string[]
}

export type TrackerProposal = {
  title: string
  /** Drafts to skip and saved entries to delete. */
  remove: string[]
  /** Drafts to save to the log. */
  approve: string[]
  /** Items the person unticked on the card; Apply leaves them alone. */
  keep: string[]
}

export type TrackerChatAnswer = ChatAnswer<TrackerProposal>
export type TrackerChatRequest = { today: string; items: TrackerChatItem[]; omitted: number; turns: ChatTurn[] }

export const MAX_ITEMS = 500

/** What Apply will change: the proposal without the unticked items. */
export function activeProposal(proposal: TrackerProposal) {
  const keep = new Set(proposal.keep)
  return { remove: proposal.remove.filter((id) => !keep.has(id)), approve: proposal.approve.filter((id) => !keep.has(id)) }
}

/** Short ids for the model: d1, d2… for drafts and s1, s2… for saved entries. */
export function shortIds(items: TrackerChatItem[]) {
  let drafts = 0
  let saved = 0
  return new Map(items.map((item) => [item.kind === "draft" ? `d${++drafts}` : `s${++saved}`, item.id]))
}

/** Reads the model's JSON answer, keeping known ids, each in one list, and approvals only for drafts. */
export function parseTrackerAnswer(raw: string, ids: Map<string, string>): TrackerChatAnswer {
  const draftIds = new Map([...ids].filter(([short]) => short.startsWith("d")))
  return readAnswer(raw, (source) => {
    const remove = resolveIds(source.remove, ids)
    const removed = new Set(remove)
    const approve = resolveIds(source.approve, draftIds).filter((id) => !removed.has(id))
    if (!remove.length && !approve.length) return null
    return { title: chatText(source.title, 120) || "Change this time", remove, approve, keep: [] }
  })
}
