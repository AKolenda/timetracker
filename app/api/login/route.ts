import { NextResponse, type NextRequest } from "next/server"
import { SESSION_COOKIE, SESSION_DAYS, newSession, passwordMatches } from "@/lib/site-login"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const cookie = (request: NextRequest) => ({
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  secure: (request.headers.get("x-forwarded-proto") || request.nextUrl.protocol).startsWith("https"),
})

export async function POST(request: NextRequest) {
  const { password } = (await request.json().catch(() => ({}))) as { password?: unknown }
  const session = typeof password === "string" && password.length <= 200 && passwordMatches(password) ? newSession() : null
  if (!session) {
    // Slows down guessing.
    await new Promise((resolve) => setTimeout(resolve, 1000))
    return NextResponse.json({ error: "That password isn't right." }, { status: 401 })
  }
  const response = NextResponse.json({ success: true })
  response.cookies.set(SESSION_COOKIE, session, { ...cookie(request), maxAge: SESSION_DAYS * 86_400 })
  return response
}

/** Signs out. */
export async function DELETE(request: NextRequest) {
  const response = NextResponse.json({ success: true })
  response.cookies.set(SESSION_COOKIE, "", { ...cookie(request), maxAge: 0 })
  return response
}
