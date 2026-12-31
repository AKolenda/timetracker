import { createClient } from "@supabase/supabase-js"

const publicUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!

/** A self-hosted PostgREST answers at its root, without the /rest/v1 that Supabase puts in front. */
export const selfHostedClient = (url: string, key: string) =>
  createClient(url, key, {
    auth: { persistSession: false },
    global: { fetch: (input, init) => fetch(String(input).replace(`${url}/rest/v1`, url), init) },
  })

// With a path such as "/db" the browser stays on this site, behind its sign-in (see `rewrites` in
// next.config.mjs), while the server reads the same database directly.
export const supabase =
  typeof window === "undefined" && process.env.SUPABASE_SERVER_URL
    ? selfHostedClient(process.env.SUPABASE_SERVER_URL, supabaseAnonKey)
    : createClient(typeof window === "undefined" ? publicUrl : new URL(publicUrl, window.location.origin).toString(), supabaseAnonKey)
