import { NextRequest, NextResponse } from "next/server"
import { getDataProvider } from "@/lib/db"
import { summarizeAgentFolders } from "@/lib/agent-import-projects"
import {
  fetchAgentTime,
  parseDateBoundary,
  parseGapMinutes,
  toImportData,
} from "@/lib/agent-time"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * Returns import-ready Agent Time blocks from the local desktop service.
 * Query: project, from=YYYY-MM-DD, to=YYYY-MM-DD, gapMinutes=0..1440,
 * includeLive=true, t3Only=true (T3 Code activity and projects only), and withLive=true (adds running turns as a separate `live` list).
 * The default gap is 15 minutes.
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = request.nextUrl
    if (process.env.NEXT_PUBLIC_E2E_FIXTURES === "true" && searchParams.get("fixture") === "demo") {
      const day = 86_400_000
      const folders = ["customer-portal", "customer-portal-api", "analytics-dashboard", "harbor-labs-etl", "summit-site", "notes"]
      return NextResponse.json({
        projects: folders,
        folders: summarizeAgentFolders(folders, folders.slice(0, 5).map((project, i) => ({
          project,
          end: new Date(Date.now() - i * day).toISOString(),
          durationSeconds: (5 - i) * 5400,
        }))),
        intervals: [],
      })
    }
    if (
      process.env.NEXT_PUBLIC_E2E_FIXTURES === "true" &&
      searchParams.get("fixture") === "mobile"
    ) {
      const start = new Date()
      start.setHours(13, 40, 0, 0)
      const end = new Date()
      end.setHours(15, 35, 0, 0)
      const codexFirstEnd = new Date()
      codexFirstEnd.setHours(13, 50, 0, 0)
      const claudeStart = new Date()
      claudeStart.setHours(13, 54, 0, 0)
      const claudeEnd = new Date()
      claudeEnd.setHours(13, 58, 0, 0)
      const t3Start = new Date()
      t3Start.setHours(13, 58, 0, 0)
      const t3End = new Date()
      t3End.setHours(14, 12, 0, 0)
      const codexSecondStart = new Date()
      codexSecondStart.setHours(14, 15, 0, 0)
      const liveStart = new Date(Date.now() - 12 * 60_000)
      return NextResponse.json({
        projects: ["Fixture Project"],
        live: [
          {
            id: "fixture-agent-time-live",
            start: liveStart.toISOString(),
            end: new Date().toISOString(),
            project: "Fixture Project",
            agents: ["Claude"],
            sources: ["T3 Code"],
            durationSeconds: 720,
            activitySeconds: 720,
            live: true,
            sourceIntervals: [
              {
                start: liveStart.toISOString(),
                end: new Date().toISOString(),
                durationSeconds: 720,
                agent: "Claude",
                source: "T3 Code",
                model: "claude-opus-5-5",
                hostUrl: "http://vm.example:8080/api/data",
                machineLabel: "Development VM",
                conversationId: "fixture-live-chat",
                conversationTitle: "Send agent time to the tracker live",
              },
            ],
          },
          {
            id: "fixture-agent-time-live-unlinked",
            start: new Date(Date.now() - 4 * 60_000).toISOString(),
            end: new Date().toISOString(),
            project: "fixture-side-project",
            agents: ["Claude"],
            sources: ["T3 Code"],
            durationSeconds: 240,
            activitySeconds: 240,
            live: true,
            sourceIntervals: [
              {
                start: new Date(Date.now() - 4 * 60_000).toISOString(),
                end: new Date().toISOString(),
                durationSeconds: 240,
                agent: "Claude",
                source: "T3 Code",
                model: "claude-opus-5-5",
                hostUrl: "http://vm.example:8080/api/data",
                machineLabel: "Development VM",
                conversationId: "fixture-live-chat-unlinked",
                conversationTitle: "Sketch a side project",
              },
            ],
          },
        ],
        intervals: [
          {
            id: "fixture-agent-time",
            start: start.toISOString(),
            end: end.toISOString(),
            project: "Fixture Project",
            agents: ["Claude", "Codex"],
            sources: ["Claude", "Codex", "T3 Code"],
            durationSeconds: 6900,
            activitySeconds: 6480,
            live: false,
            sourceIntervals: [
              {
                start: start.toISOString(),
                end: codexFirstEnd.toISOString(),
                durationSeconds: 600,
                agent: "Codex",
                source: "Codex",
                model: "gpt-5.6-sol",
                hostUrl: "http://workstation.example:8080/api/data",
                machineLabel: "Workstation",
                conversationId: "fixture-codex-chat",
                conversationTitle: "Fix the mobile Agent Time import review",
              },
              {
                start: claudeStart.toISOString(),
                end: claudeEnd.toISOString(),
                durationSeconds: 240,
                agent: "Claude",
                source: "Claude",
                model: "claude-opus-5",
                conversationId: "fixture-claude-chat",
                conversationTitle: "Review the tracker import experience",
              },
              {
                start: t3Start.toISOString(),
                end: t3End.toISOString(),
                durationSeconds: 840,
                agent: "Codex",
                source: "T3 Code",
                model: "Codex",
                hostUrl: "http://vm.example:8080/api/data",
                machineLabel: "Development VM",
                conversationId: "fixture-t3-chat",
                conversationTitle: "Funding tracker mobile polish",
              },
              {
                start: codexSecondStart.toISOString(),
                end: end.toISOString(),
                durationSeconds: 4800,
                agent: "Codex",
                source: "Codex",
                model: "gpt-5.6-sol",
                hostUrl: "http://workstation.example:8080/api/data",
                machineLabel: "Workstation",
                conversationId: "fixture-codex-chat",
                conversationTitle: "Fix the mobile Agent Time import review",
              },
            ],
          },
        ],
      })
    }
    const project = searchParams.get("project") || null
    const from = parseDateBoundary(searchParams.get("from"), "start")
    const to = parseDateBoundary(searchParams.get("to"), "end")
    const gapMinutes = parseGapMinutes(searchParams.get("gapMinutes"))
    const includeLive = searchParams.get("includeLive") === "true"
    // Billing callers (tracker, project folders) only use T3 Code work; activity stats keep everything.
    const t3Only = searchParams.get("t3Only") === "true"

    if (from !== null && to !== null && from >= to) {
      return NextResponse.json(
        { error: "from must be before to." },
        { status: 400 }
      )
    }

    const settings = await getDataProvider().getAgentTimeHostSettings({ includeLabels: true })
    const payload = await fetchAgentTime(settings.agentTimeHosts || [], settings.agentTimeHostLabels || {})
    const data = toImportData(payload, {
      project,
      from,
      to,
      gapMinutes,
      includeLive,
      t3Only,
    })

    // The Projects page only needs folder names, not every interval.
    if (searchParams.get("foldersOnly") === "true") {
      return NextResponse.json(
        { projects: data.projects, t3Projects: data.t3Projects, folders: summarizeAgentFolders(data.projects, data.intervals) },
        { headers: { "Cache-Control": "no-store" } }
      )
    }
    // Turns still running stay out of the drafts, but the tracker shows them as they happen.
    const live = searchParams.get("withLive") === "true"
      ? toImportData({ ...payload, intervals: payload.intervals.filter((interval) => interval.live) }, {
        project,
        from,
        to,
        gapMinutes,
        includeLive: true,
        t3Only,
      }).intervals
      : undefined
    return NextResponse.json(live ? { ...data, live } : data, {
      headers: { "Cache-Control": "no-store" },
    })
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unable to reach Agent Time."
    const status =
      message.includes("must ") || message.includes("valid date") ? 400 : 503
    return NextResponse.json({ error: message }, { status })
  }
}
