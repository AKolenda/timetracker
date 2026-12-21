import { NextResponse } from "next/server"
import { modelCatalog } from "@/lib/ai-text"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** The models the AI chats can answer with on this server. */
export async function GET() {
  return NextResponse.json(await modelCatalog(), { headers: { "Cache-Control": "no-store" } })
}
