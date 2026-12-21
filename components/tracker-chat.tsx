"use client"

import { useEffect, useRef, useState, useSyncExternalStore, type ComponentProps } from "react"
import { createPortal } from "react-dom"

import { AiChat, type ChatMessage, type ProposalImpact } from "@/components/ai-chat"
import { Checkbox } from "@/components/ui/checkbox"
import { useSidebar } from "@/components/ui/sidebar"
import type { ChatSuggestion, ChatTurn } from "@/lib/ai-chat"
import { activeProposal, type TrackerChatItem, type TrackerProposal } from "@/lib/tracker-chat"
import { cn } from "@/lib/utils"

const PANEL_WIDTH = 400
const NAV_WIDTH = 256
/** The log's desktop columns need this much room; with less, the chat covers its right side instead. */
const PAGE_MIN_WIDTH = 760

const subscribeResize = (onChange: () => void) => {
  window.addEventListener("resize", onChange)
  return () => window.removeEventListener("resize", onChange)
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

function split(ids: string[], items: Map<string, TrackerChatItem>) {
  const known = ids.map((id) => items.get(id)).filter((item): item is TrackerChatItem => Boolean(item))
  return { drafts: known.filter((item) => item.kind === "draft"), saved: known.filter((item) => item.kind === "saved") }
}

/** Plain lines for the change card, such as "Skip 12 drafts". */
function describe(proposal: TrackerProposal, items: Map<string, TrackerChatItem>) {
  const { remove, approve } = activeProposal(proposal)
  const { drafts, saved } = split(remove, items)
  return [
    drafts.length && `Skip ${plural(drafts.length, "draft")}`,
    saved.length && `Delete ${plural(saved.length, "saved entry", "saved entries")}`,
    approve.length && `Approve ${plural(approve.length, "draft")}`,
  ].filter((line): line is string => Boolean(line))
}

function ItemList({ label, destructive, items, keep, busy, formatItem, onKeep }: {
  label: string
  destructive?: boolean
  items: TrackerChatItem[]
  keep: Set<string>
  busy: boolean
  formatItem: (item: TrackerChatItem) => { when: string; length: string }
  onKeep: (id: string, keep: boolean) => void
}) {
  if (!items.length) return null
  return <section aria-label={label} className="border-b last:border-b-0">
    <p className={cn("px-3 pt-2 pb-1 text-xs font-medium", destructive ? "text-destructive" : "text-muted-foreground")}>{label}</p>
    <ul>
      {items.map((item) => {
        const { when, length } = formatItem(item)
        const on = !keep.has(item.id)
        return <li key={item.id}>
          <label className={cn("flex cursor-pointer items-start gap-2.5 px-3 py-1.5 hover:bg-muted/50 pointer-coarse:py-2.5", !on && "opacity-55")}>
            <Checkbox className="mt-0.5" checked={on} disabled={busy} onCheckedChange={(value) => onKeep(item.id, value !== true)} />
            <span className="min-w-0 flex-1">
              <span className="block truncate" title={item.title}>{item.title || "Untitled"}</span>
              <span className="block truncate text-xs text-muted-foreground tabular-nums">{when} · {item.projectName}</span>
            </span>
            <span className="shrink-0 text-xs leading-5 text-muted-foreground tabular-nums">{length}</span>
          </label>
        </li>
      })}
    </ul>
  </section>
}

/**
 * The AI chat docked beside the tracker, like NovaPro's assistant: it pushes the log in when there
 * is room, covers its right side when there isn't, and fills the screen on phones. It stays mounted
 * once opened, so closing it doesn't stop a reply.
 */
export function TrackerChat({ open, onClose, items, messages, onMessages, starters, request, formatItem, impact, onApply, onUndo, undoable, history }: {
  open: boolean
  onClose: () => void
  /** Every item the chat has seen, so a proposal still reads right after the log has moved on. */
  items: Map<string, TrackerChatItem>
  messages: ChatMessage<TrackerProposal>[]
  onMessages: (update: (messages: ChatMessage<TrackerProposal>[]) => ChatMessage<TrackerProposal>[]) => void
  starters: ChatSuggestion[]
  request: (turns: ChatTurn[]) => { url: string; body: object }
  formatItem: (item: TrackerChatItem) => { when: string; length: string }
  impact: (proposal: TrackerProposal) => ProposalImpact | null
  onApply: (messageId: string, proposal: TrackerProposal) => Promise<boolean>
  onUndo: (messageId: string) => void
  undoable: (messageId: string) => boolean
  history: ComponentProps<typeof AiChat<TrackerProposal>>["history"]
}) {
  const { state, isMobile } = useSidebar()
  const width = useSyncExternalStore(subscribeResize, () => window.innerWidth, () => 0)
  const [mounted, setMounted] = useState(open)
  if (open && !mounted) setMounted(true)
  const input = useRef<HTMLTextAreaElement>(null)
  const panel = useRef<HTMLElement>(null)
  const docked = open && !isMobile && width - (state === "expanded" ? NAV_WIDTH : 0) - PANEL_WIDTH >= PAGE_MIN_WIDTH
  const covering = open && isMobile

  useEffect(() => {
    if (!docked) return
    const root = document.documentElement
    root.style.setProperty("--chat-dock", `${PANEL_WIDTH}px`)
    root.dataset.chatDocked = ""
    return () => {
      root.style.removeProperty("--chat-dock")
      delete root.dataset.chatDocked
    }
  }, [docked])

  // Full screen on phones, so the page behind can't be scrolled or tabbed into.
  useEffect(() => {
    if (!covering) return
    const page = document.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]')
    if (page) page.inert = true
    document.body.style.overflow = "hidden"
    return () => {
      if (page) page.inert = false
      document.body.style.overflow = ""
    }
  }, [covering])

  useEffect(() => {
    if (!open) return
    // Phones focus the panel rather than the message box, so the keyboard stays down.
    if (window.matchMedia("(pointer: coarse)").matches) panel.current?.focus()
    else input.current?.focus()
  }, [open])

  if (!mounted) return null
  return createPortal(
    <aside
      ref={panel}
      id="tracker-chat"
      data-testid="tracker-chat"
      hidden={!open}
      tabIndex={-1}
      role={covering ? "dialog" : undefined}
      aria-modal={covering || undefined}
      aria-label="Ask AI"
      onKeyDown={(event) => { if (event.key === "Escape" && !event.defaultPrevented) onClose() }}
      style={{ width: isMobile ? "100%" : PANEL_WIDTH }}
      className={cn("fixed top-0 right-0 z-30 flex h-dvh flex-col bg-background text-foreground outline-none duration-200 animate-in slide-in-from-right-10 fade-in-0 motion-reduce:animate-none [&[hidden]]:hidden", !isMobile && "border-l", open && !docked && !isMobile && "shadow-xl")}
    >
      <AiChat<TrackerProposal>
        className="flex-1"
        label="Ask AI about your time"
        intro="Ask what's in your drafts and uninvoiced time, or what to drop. You review every change before it's applied."
        placeholder="e.g. skip anything under 5 minutes"
        request={request}
        messages={messages}
        onMessages={onMessages}
        starters={starters}
        describe={(proposal) => describe(proposal, items)}
        details={(messageId, proposal, busy) => {
          const { drafts, saved } = split(proposal.remove, items)
          const approve = split(proposal.approve, items).drafts
          const keep = new Set(proposal.keep)
          const on = (list: TrackerChatItem[]) => list.filter((item) => !keep.has(item.id)).length
          const shared = {
            keep, busy, formatItem,
            onKeep: (id: string, value: boolean) => onMessages((list) => list.map((message) => (message.id === messageId && message.role === "assistant" && message.proposal
              ? { ...message, proposal: { ...message.proposal, keep: value ? [...message.proposal.keep, id] : message.proposal.keep.filter((kept) => kept !== id) } }
              : message))),
          }
          return <div className="mb-2 max-h-72 overflow-y-auto overscroll-contain border-b">
            <ItemList label={`Skip ${plural(on(drafts), "draft")}`} items={drafts} {...shared} />
            <ItemList label={`Delete ${plural(on(saved), "saved entry", "saved entries")}`} destructive items={saved} {...shared} />
            <ItemList label={`Approve ${plural(on(approve), "draft")}`} items={approve} {...shared} />
          </div>
        }}
        outcomeNote={(proposal) => (proposal.keep.length ? `, except these the freelancer chose to leave alone: ${proposal.keep.slice(0, 10).map((id) => items.get(id)?.title).filter(Boolean).join("; ")}` : "")}
        impact={impact}
        onApply={onApply}
        onUndo={onUndo}
        undoable={undoable}
        history={history}
        onClose={onClose}
        inputRef={input}
      />
    </aside>,
    document.body
  )
}
