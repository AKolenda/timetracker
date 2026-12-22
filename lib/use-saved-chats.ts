"use client"

import { useEffect, useState } from "react"
import type { ChatMessage } from "@/components/ai-chat"
import { newId } from "./utils"

/**
 * An AI chat that outlives the page: it reopens where it was left, and earlier chats stay in a
 * list to go back to. Kept in this browser. `Row` is what a proposal needs to be read and applied
 * later, by id.
 */

const MAX_CHATS = 20

type SavedChat<P, Row> = { id: string; updatedAt: number; messages: ChatMessage<P>[]; rows: [string, Row][] }
type Saved<P, Row> = { current: string; chats: SavedChat<P, Row>[] }
export type ChatSummary = { id: string; title: string; updatedAt: number }

function read<P, Row>(key: string): Saved<P, Row> {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null") as Saved<P, Row> | null
    if (saved && typeof saved.current === "string" && Array.isArray(saved.chats)) {
      return { current: saved.current, chats: saved.chats.filter((chat) => chat && typeof chat.id === "string" && Array.isArray(chat.messages) && Array.isArray(chat.rows)) }
    }
  } catch {
    // Unreadable or blocked storage starts a new chat.
  }
  return { current: "", chats: [] }
}

function write<P, Row>(key: string, saved: Saved<P, Row>) {
  // Out of room: let the oldest chats go first.
  for (let keep = Math.min(saved.chats.length, MAX_CHATS); keep >= 0; keep = keep > 1 ? Math.floor(keep / 2) : keep - 1) {
    try {
      localStorage.setItem(key, JSON.stringify({ ...saved, chats: saved.chats.slice(0, keep) }))
      return
    } catch {
      // Try again with fewer; without storage the chat still works on this page.
    }
  }
}

/** A chat as the page left it: a reply that was still coming is over, and an unfinished Apply can be pressed again. */
const settle = <P,>(messages: ChatMessage<P>[]) => messages.map((message): ChatMessage<P> => {
  if (message.role === "user") return message
  const settled = message.proposalState === "applying" ? { ...message, proposalState: "pending" as const } : message
  return settled.endedAt ? settled : { ...settled, endedAt: settled.startedAt, steps: settled.steps.filter((step) => step.status !== "running"), error: "The page closed before this reply finished. Ask again." }
})

const titleOf = <P,>(messages: ChatMessage<P>[]) => messages.find((message) => message.role === "user")?.text.slice(0, 80) ?? "New chat"

export function useSavedChats<P, Row>(key: string, rowIds: (proposal: P) => string[]) {
  const [saved] = useState(() => read<P, Row>(key))
  const [chats, setChats] = useState(saved.chats)
  const last = saved.chats.find((chat) => chat.id === saved.current)
  const [id, setId] = useState<string>(() => last?.id ?? newId())
  const [messages, setMessages] = useState<ChatMessage<P>[]>(() => settle(last?.messages ?? []))
  const [rows, setRows] = useState<Map<string, Row>>(() => new Map(last?.rows ?? []))

  useEffect(() => {
    // Read again first, so a chat from another tab isn't lost.
    const others = read<P, Row>(key).chats.filter((chat) => chat.id !== id)
    const before = read<P, Row>(key).chats.find((chat) => chat.id === id)
    const wanted = new Set(messages.flatMap((message) => (message.role === "assistant" && message.proposal ? rowIds(message.proposal) : [])))
    const unchanged = before && JSON.stringify(before.messages) === JSON.stringify(messages)
    const chat: SavedChat<P, Row> = { id, updatedAt: unchanged ? before.updatedAt : Date.now(), messages, rows: [...rows].filter(([row]) => wanted.has(row)) }
    const next = [...(messages.length ? [chat] : []), ...others].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_CHATS)
    write(key, { current: id, chats: next })
    setChats(next) // eslint-disable-line react-hooks/set-state-in-effect -- mirrors what was just written, other tabs' chats included
  }, [key, id, messages, rows, rowIds])

  return {
    chatId: id,
    messages,
    setMessages,
    rows,
    addRows: (added: [string, Row][]) => setRows((current) => new Map([...current, ...added])),
    chats: chats.map((chat): ChatSummary => ({ id: chat.id, title: titleOf(chat.messages), updatedAt: chat.updatedAt })),
    startNew: () => {
      setId(newId())
      setMessages([])
      setRows(new Map())
    },
    open: (chatId: string) => {
      const chat = read<P, Row>(key).chats.find((item) => item.id === chatId)
      if (!chat) return
      setId(chat.id)
      setMessages(settle(chat.messages))
      setRows(new Map(chat.rows))
    },
  }
}
