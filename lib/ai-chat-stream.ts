import "server-only"
import type { ChatAnswer, ChatStreamEvent, ChatTurn } from "./ai-chat"
import { MAX_TURNS } from "./ai-chat"

/** The conversation as the prompt's last part: earlier turns, then the new message. */
export function promptTurns(allTurns: ChatTurn[]) {
  const turns = allTurns.slice(-MAX_TURNS).map((turn) => ({ ...turn, text: turn.text.slice(0, 4000) }))
  const history = turns.slice(0, -1).map((turn) => `${turn.role === "user" ? "Freelancer" : "You"}: ${turn.text}`).join("\n\n")
  return `${history ? `Conversation so far:\n${history}\n\n` : ""}Freelancer's new message: ${turns.at(-1)!.text}`
}

/** Streams NDJSON events: steps as the work runs, then the answer (or an error). */
export function streamAnswer<P>({ readLabel, answer, signal }: { readLabel: string; answer: () => Promise<{ answer: ChatAnswer<P>; provider: string }>; signal: AbortSignal }) {
  const encoder = new TextEncoder()
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: ChatStreamEvent<P>) => {
        try { controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`)) } catch { /* The browser left. */ }
      }
      send({ type: "step", step: { id: "read", label: readLabel, status: "done", ms: 0 } })
      const started = Date.now()
      // Blank lines keep proxies from closing the connection while a model thinks; the browser skips them.
      const heartbeat = setInterval(() => { try { controller.enqueue(encoder.encode("\n")) } catch { /* The browser left. */ } }, 15_000)
      send({ type: "step", step: { id: "think", label: "Thinking", status: "running" } })
      try {
        const result = await answer()
        send({ type: "step", step: { id: "think", label: "Thought", status: "done", ms: Date.now() - started } })
        if (result.answer.proposal) send({ type: "step", step: { id: "draft", label: "Drafted a change", status: "done", ms: 0 } })
        send({ type: "answer", ...result })
      } catch (error) {
        send({ type: "step", step: { id: "think", label: "Thinking", status: "failed", ms: Date.now() - started } })
        if (!signal.aborted) send({ type: "error", message: error instanceof Error ? error.message.slice(0, 300) : "The AI didn't answer." })
      }
      clearInterval(heartbeat)
      try { controller.close() } catch { /* Already closed by the browser leaving. */ }
    },
  })
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" } })
}
