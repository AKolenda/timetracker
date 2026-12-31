import { NextResponse, type NextRequest } from "next/server"
import { managedSite } from "@/lib/site"
import { SESSION_COOKIE, validSession } from "@/lib/site-login"

/** Open without signing in: the sign-in itself and the commit ID the updater checks. */
const PUBLIC_PATHS = new Set(["/login", "/api/login", "/deploy-version.txt"])

/** Everything on a managed site, its database included, is behind the password. Other copies are untouched. */
export function proxy(request: NextRequest) {
  if (!managedSite) return NextResponse.next()
  const { pathname } = request.nextUrl
  if (PUBLIC_PATHS.has(pathname)) return NextResponse.next()
  // The server's own timers sign in with the cron secret instead.
  const cron = process.env.CRON_SECRET
  if (cron && pathname.startsWith("/api/cron/") && request.headers.get("authorization") === `Bearer ${cron}`) return NextResponse.next()
  if (!validSession(request.cookies.get(SESSION_COOKIE)?.value)) {
    if (pathname.startsWith("/api/") || pathname.startsWith("/db/")) return NextResponse.json({ error: "Sign in again." }, { status: 401 })
    const login = request.nextUrl.clone()
    login.pathname = "/login"
    login.search = ""
    return NextResponse.redirect(login)
  }
  // The email key belongs to the server's owner.
  if (pathname === "/api/set-resend-key") return NextResponse.json({ error: "Email is set up by the site's owner." }, { status: 403 })
  return NextResponse.next()
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|icon).*)"] }
