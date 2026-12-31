import "server-only"
import { agentTimeUrls } from "./agent-time-hosts"

export const DEFAULT_AGENT_TIME_GAP_MINUTES = 15

// The Agent Time desktop service is intentionally private to the local network.
// Deployments may override this, but the VM can work without any cloud configuration.
// A machine that is off fails fast; one that answers gets longer to send its (large) history.
const CONNECT_TIMEOUT_MS = 5_000
const BODY_TIMEOUT_MS = 30_000
// A machine that misses one read keeps showing its last answer for a while instead of dropping out.
const LAST_GOOD_MAX_AGE_MS = 10 * 60_000
const lastGood = new Map<string, { payload: AgentTimePayload; at: number }>()
const MAX_GAP_MINUTES = 24 * 60

/** An open T3 Code project: `name` matches interval projects, `title` is what T3 Code shows. */
export type T3Project = { name: string; title: string }

/** Source used when the caller limits imports to T3 Code. */
export const BILLABLE_AGENT_SOURCE = "T3 Code"

type AgentTimePayload = {
  now: number
  timezone: string
  projects: string[]
  t3Projects: T3Project[]
  /** The machine's T3 Code environment, empty when it doesn't report one. */
  t3EnvironmentId?: string
  intervals: AgentTimeInterval[]
  /** Machines that didn't answer and have no recent copy, so their activity is missing. */
  offline?: string[]
}

type AgentTimeInterval = {
  start: number
  end: number
  agent: string
  project: string
  live: boolean
  source: string
  model: string
  canonical_conversation_id?: string
  conversation_id: string
  conversation_title: string
  conversation_summary: string
  hostUrl?: string
  machineLabel?: string
  t3EnvironmentId?: string
}

export type AgentTimeSourceInterval = {
  start: string
  end: string
  durationSeconds: number
  agent: string
  source: string
  model: string
  conversationId: string
  conversationTitle: string
  canonicalConversationId?: string
  conversationSummary?: string
  hostUrl?: string
  machineLabel?: string
  /** True while this turn is still running. */
  live?: boolean
  /** The T3 Code environment the thread lives in, for linking to it. */
  t3EnvironmentId?: string
}

export type AgentTimeBlock = {
  id: string
  project: string
  start: string
  end: string
  durationSeconds: number
  activitySeconds: number
  agents: string[]
  sources: string[]
  sourceIntervals: AgentTimeSourceInterval[]
  live: boolean
}

export type AgentTimeImportData = {
  fetchedAt: string
  timezone: string
  projects: string[]
  t3Projects: T3Project[]
  gapMinutes: number
  intervals: AgentTimeBlock[]
  /** Names of machines that didn't answer, so their activity is missing. */
  offline?: string[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

function isValidInterval(value: unknown): value is AgentTimeInterval {
  return (
    isRecord(value) &&
    typeof value.start === "number" &&
    Number.isFinite(value.start) &&
    typeof value.end === "number" &&
    Number.isFinite(value.end) &&
    value.end > value.start &&
    typeof value.agent === "string" &&
    typeof value.project === "string" &&
    typeof value.live === "boolean" &&
    (value.source === undefined || typeof value.source === "string") &&
    (value.model === undefined || typeof value.model === "string") &&
    (value.conversation_id === undefined ||
      typeof value.conversation_id === "string") &&
    (value.conversation_title === undefined ||
      typeof value.conversation_title === "string") &&
    (value.conversation_summary === undefined ||
      typeof value.conversation_summary === "string")
  )
}

function payloadFromUnknown(value: unknown): AgentTimePayload {
  if (
    !isRecord(value) ||
    !Array.isArray(value.projects) ||
    !Array.isArray(value.intervals)
  ) {
    throw new Error("Agent Time returned an unexpected response.")
  }

  return {
    now:
      typeof value.now === "number" && Number.isFinite(value.now)
        ? value.now
        : Date.now() / 1000,
    timezone: typeof value.timezone === "string" ? value.timezone : "",
    projects: value.projects.filter(
      (project): project is string => typeof project === "string"
    ),
    t3Projects: Array.isArray(value.t3_projects)
      ? value.t3_projects.flatMap((project): T3Project[] =>
        isRecord(project) && typeof project.name === "string" && project.name
          ? [{ name: project.name, title: typeof project.title === "string" ? project.title : "" }]
          : [])
      : [],
    t3EnvironmentId: typeof value.t3_environment_id === "string" ? value.t3_environment_id.trim() : "",
    intervals: value.intervals.filter(isValidInterval).map((interval) => ({
      ...interval,
      source: interval.source || interval.agent,
      model: interval.model || "",
      conversation_id: interval.conversation_id || "",
      conversation_title: interval.conversation_title || "",
      conversation_summary: interval.conversation_summary || "",
    })),
  }
}

/** Reads Agent Time's server-side local-network endpoint. The URL is deliberately not client-configurable. */
export async function fetchAgentTime(dbHosts: string[] = [], labels: Record<string, string> = {}): Promise<AgentTimePayload> {
  const allUrls = agentTimeUrls(process.env.AGENT_TIME_REMOTE_URL, dbHosts)

  if (!allUrls.length) throw new Error("Add an Agent Time machine in Settings to see its activity.")

  const offline: string[] = []
  const payloads = await Promise.all(
    allUrls.map(async (url): Promise<AgentTimePayload | null> => {
      const machineLabel = labels[url] || new URL(url).hostname
      const controller = new AbortController()
      let timer = setTimeout(() => controller.abort(), CONNECT_TIMEOUT_MS)
      try {
        const response = await fetch(url, {
          cache: "no-store",
          signal: controller.signal,
          headers: process.env.AGENT_TIME_API_KEY
            ? { Authorization: `Bearer ${process.env.AGENT_TIME_API_KEY}` }
            : undefined,
        })
        clearTimeout(timer)
        timer = setTimeout(() => controller.abort(), BODY_TIMEOUT_MS)
        if (response.ok) {
          const payload = payloadFromUnknown(await response.json())
          const tagged = { ...payload, intervals: payload.intervals.map((interval) => ({ ...interval, hostUrl: url, machineLabel, t3EnvironmentId: payload.t3EnvironmentId || undefined })) }
          lastGood.set(url, { payload: tagged, at: Date.now() })
          return tagged
        }
      } catch {
        // One machine being off or slow must not hide the others.
      } finally {
        clearTimeout(timer)
      }
      const cached = lastGood.get(url)
      if (cached && Date.now() - cached.at < LAST_GOOD_MAX_AGE_MS) return cached.payload
      offline.push(machineLabel)
      return null
    })
  )

  const validPayloads = payloads.filter(
    (p): p is AgentTimePayload => p !== null
  )
  if (validPayloads.length === 0) {
    throw new Error(
      "Agent Time responded with an error or could not be reached."
    )
  }

  return {
    now: validPayloads[0].now,
    timezone: validPayloads[0].timezone,
    projects: [...new Set(validPayloads.flatMap((p) => p.projects))],
    t3Projects: [...new Map(validPayloads.flatMap((p) => p.t3Projects).map((project) => [project.name, project])).values()],
    intervals: validPayloads.flatMap((p) => p.intervals),
    offline,
  }
}

export function parseGapMinutes(value: string | null): number {
  if (value === null || value.trim() === "")
    return DEFAULT_AGENT_TIME_GAP_MINUTES

  const minutes = Number(value)
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > MAX_GAP_MINUTES) {
    throw new Error(
      `gapMinutes must be a whole number between 0 and ${MAX_GAP_MINUTES}.`
    )
  }

  return minutes
}

export function parseDateBoundary(
  value: string | null,
  boundary: "start" | "end"
): number | null {
  if (value === null || value === "") return null
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(
      `${boundary === "start" ? "from" : "to"} must use YYYY-MM-DD.`
    )
  }

  const date = new Date(`${value}T00:00:00`)
  if (Number.isNaN(date.getTime())) {
    throw new Error(
      `${boundary === "start" ? "from" : "to"} must be a valid date.`
    )
  }

  if (boundary === "end") date.setDate(date.getDate() + 1)
  return date.getTime() / 1000
}

function unionSeconds(intervals: AgentTimeInterval[]): number {
  const sorted = [...intervals].sort((a, b) => a.start - b.start)
  let total = 0
  let start = 0
  let end = 0

  for (const interval of sorted) {
    if (interval.start > end) {
      total += end - start
      start = interval.start
      end = interval.end
    } else {
      end = Math.max(end, interval.end)
    }
  }

  return total + end - start
}

function blockId(project: string, start: number, end: number): string {
  // Stable across refreshes; it is suitable for selection keys, not as a security token.
  let hash = 2166136261
  for (const char of `${project}:${start}:${end}`) {
    hash ^= char.charCodeAt(0)
    hash = Math.imul(hash, 16777619)
  }
  return `agent-time-${(hash >>> 0).toString(36)}`
}

export function toImportData(
  payload: AgentTimePayload,
  options: {
    project: string | null
    from: number | null
    to: number | null
    gapMinutes: number
    includeLive: boolean
    /** Keep only T3 Code activity, and list only T3 Code projects. */
    t3Only?: boolean
  }
): AgentTimeImportData {
  const gapSeconds = options.gapMinutes * 60
  const filtered = payload.intervals
    .filter((interval) => !options.t3Only || interval.source === BILLABLE_AGENT_SOURCE)
    .filter(
      (interval) => !options.project || interval.project === options.project
    )
    .filter((interval) => options.includeLive || !interval.live)
    .filter((interval) => options.from === null || interval.end > options.from)
    .filter((interval) => options.to === null || interval.start < options.to)
    .map((interval) => ({
      ...interval,
      start: Math.max(interval.start, options.from ?? -Infinity),
      end: Math.min(interval.end, options.to ?? Infinity),
    }))
    .filter((interval) => interval.end > interval.start)
    .sort((a, b) => a.project.localeCompare(b.project) || a.start - b.start)

  const blocks: Array<{
    project: string
    start: number
    end: number
    intervals: AgentTimeInterval[]
  }> = []
  for (const interval of filtered) {
    const current = blocks.at(-1)
    if (
      current &&
      current.project === interval.project &&
      interval.start <= current.end + gapSeconds
    ) {
      current.end = Math.max(current.end, interval.end)
      current.intervals.push(interval)
    } else {
      blocks.push({
        project: interval.project,
        start: interval.start,
        end: interval.end,
        intervals: [interval],
      })
    }
  }

  return {
    fetchedAt: new Date().toISOString(),
    timezone: payload.timezone,
    projects: [...new Set(options.t3Only
      ? [...payload.t3Projects.map((project) => project.name), ...payload.intervals.filter((interval) => interval.source === BILLABLE_AGENT_SOURCE).map((interval) => interval.project)]
      : [...payload.projects, ...payload.t3Projects.map((project) => project.name)])].sort((a, b) => a.localeCompare(b)),
    t3Projects: [...payload.t3Projects].sort((a, b) => a.name.localeCompare(b.name)),
    gapMinutes: options.gapMinutes,
    offline: payload.offline ?? [],
    intervals: blocks
      .map((block) => ({
        id: blockId(block.project, block.start, block.end),
        project: block.project,
        start: new Date(block.start * 1000).toISOString(),
        end: new Date(block.end * 1000).toISOString(),
        durationSeconds: Math.round(block.end - block.start),
        activitySeconds: Math.round(unionSeconds(block.intervals)),
        agents: [
          ...new Set(block.intervals.map((interval) => interval.agent)),
        ].sort(),
        sources: [
          ...new Set(block.intervals.map((interval) => interval.source)),
        ].sort(),
        sourceIntervals: block.intervals.map((interval) => ({
          start: new Date(interval.start * 1000).toISOString(),
          end: new Date(interval.end * 1000).toISOString(),
          durationSeconds: Math.round(interval.end - interval.start),
          agent: interval.agent,
          source: interval.source,
          model: interval.model,
          conversationId: interval.conversation_id,
          conversationTitle: interval.conversation_title,
          canonicalConversationId: interval.canonical_conversation_id,
          conversationSummary: interval.conversation_summary,
          hostUrl: interval.hostUrl,
          machineLabel: interval.machineLabel,
          live: interval.live,
          t3EnvironmentId: interval.t3EnvironmentId,
        })),
        live: block.intervals.some((interval) => interval.live),
      }))
      .filter((block) => block.durationSeconds > 0),
  }
}
