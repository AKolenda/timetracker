"use client"

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, type Ref } from "react"
import { ArrowUp, Check, ChevronRight, History, Loader2, Sparkles, Square, SquarePen, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { ModelPicker, useModelPick } from "@/components/model-picker"
import { ChatMarkdown } from "@/components/chat-markdown"
import { cn } from "@/lib/utils"
import type { ChatStep, ChatStreamEvent, ChatSuggestion, ChatTurn } from "@/lib/ai-chat"

/**
 * The AI chat in the invoice preview and beside the tracker, laid out like NovaPro's assistant:
 * the person's messages in bubbles, each reply's work folded into one "Worked for 12s" row above
 * a plain answer, a change card to apply or discard, and follow-ups under the last reply. Sending
 * never blocks the page; Stop cancels the reply. `P` is the page's own kind of proposed change.
 */

export type ProposalState = "pending" | "applying" | "applied" | "undone" | "discarded" | "replaced"
export type ChatMessage<P> =
  | { id: string; role: "user"; text: string }
  | {
      id: string
      role: "assistant"
      startedAt: number
      endedAt?: number
      steps: ChatStep[]
      reply?: string
      suggestions?: ChatSuggestion[]
      proposal?: P | null
      proposalState?: ProposalState
      error?: string
    }
type Reply<P> = Extract<ChatMessage<P>, { role: "assistant" }>

/** Figures on a change card, such as "Total $400 → $200". */
export type ProposalImpact = readonly { label: string; value: string }[]

const newId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Math.random()))

const STATE_LABEL: Partial<Record<ProposalState, [string, string]>> = {
  applied: ["Applied", "text-success-foreground"],
  undone: ["Undone", "text-muted-foreground"],
  discarded: ["Discarded", "text-muted-foreground"],
  replaced: ["Replaced", "text-muted-foreground"],
}

/** What the model reads back: replies, plus whether each proposal was applied. */
function toTurns<P extends { title: string }>(messages: ChatMessage<P>[], note?: (proposal: P) => string): ChatTurn[] {
  return messages.flatMap((message): ChatTurn[] => {
    if (message.role === "user") return [{ role: "user", text: message.text }]
    if (!message.reply) return []
    const outcome = message.proposal ? `\n[Proposed "${message.proposal.title}": ${message.proposalState === "applied" ? `applied${note?.(message.proposal) ?? ""}` : message.proposalState === "pending" ? "not applied yet" : "not applied"}]` : ""
    return [{ role: "assistant", text: message.reply + outcome }]
  })
}

function seconds(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`
}

function WorkFold<P>({ message, now }: { message: Reply<P>; now: number }) {
  const live = !message.endedAt
  const failed = !live && Boolean(message.error)
  const [open, setOpen] = useState<boolean | null>(null)
  const expanded = open ?? live
  const elapsed = (message.endedAt ?? now) - message.startedAt
  return (
    <div data-work-fold className="min-w-0 rounded-xl border bg-card text-[13px]">
      <button type="button" aria-expanded={expanded} onClick={() => setOpen(!expanded)} className="flex min-h-9 w-full items-center gap-2 rounded-xl px-2.5 text-left text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:min-h-11">
        {live ? <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden /> : failed ? <X className="size-3.5 shrink-0 text-destructive" aria-hidden /> : <Check className="size-3.5 shrink-0 text-success-foreground" aria-hidden />}
        <span className="min-w-0 flex-1 truncate">{live ? "Working" : failed ? `Stopped after ${seconds(elapsed)}` : `Worked for ${seconds(elapsed)}`}</span>
        {live && <span className="shrink-0 text-xs tabular-nums">{seconds(elapsed)}</span>}
        <ChevronRight aria-hidden className={cn("size-3.5 shrink-0 transition-transform motion-reduce:transition-none", expanded && "rotate-90")} />
      </button>
      {expanded && message.steps.length > 0 && (
        <ol className="space-y-0.5 border-t px-2.5 py-1.5">
          {message.steps.map((step) => (
            <li key={step.id} className="flex min-h-7 items-center gap-2">
              {step.status === "running" ? <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" aria-label="In progress" /> : step.status === "failed" ? <X className="size-3.5 shrink-0 text-destructive" aria-label="Failed" /> : <Check className="size-3.5 shrink-0 text-success-foreground" aria-label="Done" />}
              <span className={cn("min-w-0 flex-1 truncate", step.status === "running" && "animate-pulse")}>{step.label}</span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{step.status === "running" ? seconds(now - message.startedAt) : step.ms ? seconds(step.ms) : ""}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

function ProposalCard<P extends { title: string }>({ message, changes, details, impact, onApply, onDiscard, onReview, onUndo, canUndo }: {
  message: Reply<P>
  changes: string[]
  details?: ReactNode
  impact: ProposalImpact | null
  onApply: () => void
  onDiscard: () => void
  onReview?: () => void
  onUndo: () => void
  canUndo: boolean
}) {
  const proposal = message.proposal!
  const state = message.proposalState ?? "pending"
  const label = STATE_LABEL[state]
  return (
    <article aria-label={proposal.title} className="min-w-0 rounded-xl border bg-card text-[13px]">
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <p className="min-w-0 flex-1 font-medium break-words">{proposal.title}</p>
        {label && <span className={cn("shrink-0 text-xs", label[1])}>{label[0]}</span>}
      </div>
      {details ?? <ul className="space-y-0.5 px-3 py-2">
        {changes.map((change) => <li key={change} className={cn("break-words", change.startsWith("Delete") && "text-destructive")}>{change}</li>)}
      </ul>}
      {impact && state !== "applied" && (
        <dl className="flex flex-wrap gap-x-4 gap-y-0.5 px-3 pb-2 text-xs text-muted-foreground tabular-nums">
          {impact.map((figure) => <div key={figure.label} className="flex gap-1"><dt>{figure.label}</dt><dd className="text-foreground">{figure.value}</dd></div>)}
        </dl>
      )}
      {(state === "pending" || state === "applying") && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t px-3 py-2">
          <Button type="button" variant="ghost" size="sm" disabled={state === "applying"} onClick={onDiscard}>Discard</Button>
          {onReview && <Button type="button" variant="outline" size="sm" className="md:hidden" onClick={onReview}>Review</Button>}
          <Button type="button" size="sm" disabled={state === "applying" || changes.length === 0} onClick={onApply}>{state === "applying" && <Loader2 className="size-3.5 animate-spin" aria-hidden />}Apply</Button>
        </div>
      )}
      {state === "applied" && canUndo && (
        <div className="flex justify-end border-t px-3 py-1.5"><Button type="button" variant="ghost" size="sm" onClick={onUndo}>Undo</Button></div>
      )}
    </article>
  )
}

function Suggestions({ suggestions, onPrompt, disabled }: { suggestions: ChatSuggestion[]; onPrompt: (prompt: string) => void; disabled?: boolean }) {
  if (!suggestions.length) return null
  return (
    <div role="group" aria-label="Suggested next steps" className="flex min-w-0 flex-wrap gap-1.5">
      {suggestions.map((suggestion) => (
        <Button key={suggestion.label} type="button" variant="outline" size="sm" disabled={disabled} className="h-7 max-w-full text-xs" onClick={() => onPrompt(suggestion.prompt)}>
          <span className="min-w-0 truncate">{suggestion.label}</span>
        </Button>
      ))}
    </div>
  )
}

export function AiChat<P extends { title: string }>({ label, intro, placeholder, request, messages, onMessages, starters, describe, details, outcomeNote, impact, onApply, onUndo, onReview, undoable, history, onClose, inputRef, className }: {
  /** Names the chat for screen readers, such as "Ask AI about this invoice". */
  label: string
  intro: string
  placeholder: string
  /** The API call for a conversation, built when it is sent so it carries the page's latest data. */
  request: (turns: ChatTurn[]) => { url: string; body: object }
  messages: ChatMessage<P>[]
  onMessages: (update: (messages: ChatMessage<P>[]) => ChatMessage<P>[]) => void
  starters: ChatSuggestion[]
  /** A proposal as plain lines, such as "Delete 3 entries"; none when nothing is left to apply. */
  describe: (proposal: P) => string[]
  /** Replaces those lines while the change is waiting, such as with a list to tick. */
  details?: (messageId: string, proposal: P, busy: boolean) => ReactNode
  /** Added to an applied proposal in what the model reads back. */
  outcomeNote?: (proposal: P) => string
  impact: (proposal: P) => ProposalImpact | null
  onApply: (messageId: string, proposal: P) => Promise<boolean>
  onUndo: (messageId: string) => void
  /** Phones: shows the change on the page behind the chat. */
  onReview?: () => void
  undoable: (messageId: string) => boolean
  /** Saved chats to go back to. With it, New chat keeps the old one. */
  history?: { current: string; chats: { id: string; title: string; when: string }[]; onOpen: (id: string) => void; onNew: () => void }
  /** Adds a close button, for a chat that opens beside a page. */
  onClose?: () => void
  inputRef?: Ref<HTMLTextAreaElement>
  className?: string
}) {
  const [draft, setDraft] = useState("")
  const { sendPick, ...models } = useModelPick()
  const [now, setNow] = useState(() => Date.now())
  const abort = useRef<AbortController | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const running = messages.some((message) => message.role === "assistant" && !message.endedAt)
  const patch = (id: string, update: (message: Reply<P>) => Reply<P>) => onMessages((list) => list.map((message) => (message.id === id && message.role === "assistant" ? update(message) : message)))

  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [running])
  useEffect(() => () => abort.current?.abort(), [])
  useEffect(() => {
    const box = scroller.current
    if (box) box.scrollTop = box.scrollHeight
  }, [messages.length, running])

  async function send(text: string) {
    const message = text.trim()
    if (!message || running) return
    const user: ChatMessage<P> = { id: newId(), role: "user", text: message }
    const reply: Reply<P> = { id: newId(), role: "assistant", startedAt: Date.now(), steps: [] }
    const turns = toTurns([...messages, user], outcomeNote)
    setDraft("")
    setNow(Date.now())
    onMessages((list) => [...list, user, reply])
    const controller = new AbortController()
    abort.current = controller
    const finish = (update: Partial<Reply<P>>) => patch(reply.id, (current) => ({ ...current, endedAt: Date.now(), steps: current.steps.map((step) => (step.status === "running" ? { ...step, status: "failed" } : step)), ...update }))
    try {
      const { url, body } = request(turns)
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, model: sendPick }),
        signal: controller.signal,
      })
      if (!response.ok || !response.body) {
        const failure = await response.json().catch(() => null)
        return finish({ error: failure?.error || "The AI didn't answer. Try again." })
      }
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ""
      let answered = false
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let newline = buffer.indexOf("\n")
        while (newline >= 0) {
          const line = buffer.slice(0, newline).trim()
          buffer = buffer.slice(newline + 1)
          newline = buffer.indexOf("\n")
          if (!line) continue
          const event = JSON.parse(line) as ChatStreamEvent<P>
          if (event.type === "step") patch(reply.id, (current) => ({ ...current, steps: current.steps.some((step) => step.id === event.step.id) ? current.steps.map((step) => (step.id === event.step.id ? event.step : step)) : [...current.steps, event.step] }))
          else if (event.type === "error") { answered = true; finish({ error: event.message }) }
          else if (event.type === "answer") {
            answered = true
            const { reply: answer, proposal, suggestions } = event.answer
            // A new proposal replaces any still waiting, so only one change is ever pending.
            onMessages((list) => list.map((item) => (proposal && item.role === "assistant" && item.id !== reply.id && item.proposalState === "pending" ? { ...item, proposalState: "replaced" } : item)))
            finish({ reply: answer, proposal, suggestions, proposalState: proposal ? "pending" : undefined })
          }
        }
      }
      if (!answered) finish({ error: "The reply was cut off. Try again." })
    } catch (error) {
      finish({ error: controller.signal.aborted ? "Stopped." : error instanceof Error ? error.message : "The AI didn't answer." })
    } finally {
      if (abort.current === controller) abort.current = null
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    void send(draft)
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void send(draft)
    }
  }

  const lastReply = [...messages].reverse().find((message): message is Reply<P> => message.role === "assistant")

  return (
    <section aria-label={label} className={cn("flex min-h-0 flex-col", className)}>
      {/* On phones the invoice dialog's "Ask AI" tab is the title and holds New chat. */}
      <div className={cn("flex h-12 shrink-0 items-center gap-2 border-b px-4", onClose ? "pr-2.5" : "max-md:hidden")}>
        <Sparkles className="size-4 text-primary" aria-hidden />
        <h3 className="min-w-0 flex-1 truncate text-sm font-medium">Ask AI</h3>
        {messages.length > 0 && <Button type="button" variant="ghost" size="icon-sm" className="pointer-coarse:size-11" aria-label="New chat" title="New chat" disabled={running} onClick={() => (history ? history.onNew() : onMessages(() => []))}><SquarePen /></Button>}
        {history && history.chats.some((chat) => chat.id !== history.current) && <DropdownMenu>
          <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon-sm" className="pointer-coarse:size-11" data-testid="recent-chats" aria-label="Recent chats" title="Recent chats" disabled={running}><History /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-80 w-72 overflow-y-auto">
            {history.chats.map((chat) => <DropdownMenuItem key={chat.id} aria-current={chat.id === history.current || undefined} className="pointer-coarse:min-h-11" onSelect={() => history.onOpen(chat.id)}>
              <span className={cn("min-w-0 flex-1 truncate", chat.id === history.current && "font-medium")}>{chat.title}</span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{chat.when}</span>
              {chat.id === history.current && <Check className="size-3.5" aria-label="Open now" />}
            </DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>}
        {onClose && <Button type="button" variant="ghost" size="icon-sm" className="pointer-coarse:size-11" aria-label="Close" title="Close" onClick={onClose}><X /></Button>}
      </div>
      <div ref={scroller} className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4">
        {messages.length === 0 && (
          <div className="space-y-3">
            <p className="text-[13px] text-muted-foreground">{intro}</p>
            <Suggestions suggestions={starters} onPrompt={(prompt) => void send(prompt)} />
          </div>
        )}
        {messages.map((message) => message.role === "user" ? (
          <p key={message.id} data-user-message className="ml-auto w-fit max-w-[88%] rounded-xl rounded-br-sm border bg-muted px-3 py-2.5 text-[13px] leading-5 break-words whitespace-pre-wrap">{message.text}</p>
        ) : (
          <article key={message.id} data-assistant-response className="min-w-0 space-y-2.5">
            <WorkFold message={message} now={now} />
            {message.reply && <div className="min-w-0 px-0.5 text-[13px] leading-relaxed"><ChatMarkdown text={message.reply} /></div>}
            {message.error && (
              <p role="alert" className="flex flex-wrap items-center gap-2 px-0.5 text-[13px] text-destructive">
                {message.error}
              </p>
            )}
            {message.proposal && (
              <ProposalCard
                message={message}
                changes={describe(message.proposal)}
                details={message.proposalState === "pending" || message.proposalState === "applying" ? details?.(message.id, message.proposal, message.proposalState === "applying") : undefined}
                impact={impact(message.proposal)}
                canUndo={undoable(message.id)}
                onReview={onReview}
                onDiscard={() => patch(message.id, (current) => ({ ...current, proposalState: "discarded" }))}
                onUndo={() => onUndo(message.id)}
                onApply={async () => {
                  patch(message.id, (current) => ({ ...current, proposalState: "applying" }))
                  const ok = await onApply(message.id, message.proposal!)
                  patch(message.id, (current) => ({ ...current, proposalState: ok ? "applied" : "pending" }))
                }}
              />
            )}
            {message === lastReply && message.endedAt && <Suggestions suggestions={message.suggestions ?? []} disabled={running} onPrompt={(prompt) => void send(prompt)} />}
          </article>
        ))}
      </div>
      <form onSubmit={submit} className="shrink-0 border-t p-2.5">
        <div className="rounded-xl border bg-muted/70 p-2 focus-within:ring-2 focus-within:ring-ring/50">
          <textarea
            ref={inputRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            rows={2}
            aria-label="Message"
            placeholder={placeholder}
            className="block max-h-40 min-h-10 w-full resize-none bg-transparent px-1 text-[13px] leading-5 outline-none placeholder:text-muted-foreground max-sm:text-base"
          />
          <div className="mt-1 flex items-center justify-between gap-1">
            <ModelPicker {...models} />
            {running
              ? <Button type="button" size="icon-sm" variant="secondary" className="pointer-coarse:size-11" aria-label="Stop" title="Stop" onClick={() => abort.current?.abort()}><Square className="fill-current" /></Button>
              : <Button type="submit" size="icon-sm" className="pointer-coarse:size-11" aria-label="Send" title="Send" disabled={!draft.trim()}><ArrowUp /></Button>}
          </div>
        </div>
      </form>
    </section>
  )
}
