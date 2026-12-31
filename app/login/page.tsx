"use client"

import { useState, type FormEvent } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

export default function LoginPage() {
  const [password, setPassword] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function signIn(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const response = await fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }) })
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || "Couldn't sign in. Try again.")
      // A full load, so the app starts with the new session.
      window.location.assign("/tracker")
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Couldn't sign in. Try again.")
      setBusy(false)
    }
  }

  return (
    <main className="grid min-h-svh place-items-center p-4">
      <form onSubmit={signIn} className="grid w-full max-w-xs gap-4">
        <div className="flex items-center gap-2">
          <span className="grid size-5 place-items-center rounded-[5px] bg-primary text-[11px] font-semibold text-primary-foreground">T</span>
          <h1 className="text-sm font-medium">Sign in to TimeTracker</h1>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="password">Password</Label>
          <Input id="password" type="password" autoComplete="current-password" autoFocus required value={password} onChange={(event) => setPassword(event.target.value)} aria-invalid={Boolean(error) || undefined} aria-describedby={error ? "password-error" : undefined} className="max-sm:h-11" />
          {error && <p id="password-error" role="alert" className="text-xs text-destructive">{error}</p>}
        </div>
        <Button type="submit" disabled={busy} className="max-sm:h-11">{busy ? "Signing in…" : "Sign in"}</Button>
      </form>
    </main>
  )
}
