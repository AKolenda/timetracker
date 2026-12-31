import "server-only"
import { createHmac, scryptSync, timingSafeEqual } from "node:crypto"

export const SESSION_COOKIE = "timetracker-session"
export const SESSION_DAYS = 90

const same = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b)

/** Checks a password against SITE_PASSWORD_HASH, stored as `<salt hex>:<scrypt hash hex>`. */
export function passwordMatches(password: string) {
  const [salt, hash] = (process.env.SITE_PASSWORD_HASH || "").split(":")
  if (!salt || !hash) return false
  return same(scryptSync(password, Buffer.from(salt, "hex"), 32), Buffer.from(hash, "hex"))
}

// The password hash is part of the signature, so changing the password signs everyone out.
function sign(expires: string) {
  const secret = process.env.SITE_SESSION_SECRET
  if (!secret || !process.env.SITE_PASSWORD_HASH) return null
  return createHmac("sha256", secret).update(`${expires}:${process.env.SITE_PASSWORD_HASH}`).digest("base64url")
}

export function newSession() {
  const expires = String(Date.now() + SESSION_DAYS * 86_400_000)
  const signature = sign(expires)
  return signature && `${expires}.${signature}`
}

export function validSession(token: string | undefined) {
  const [expires, signature] = (token || "").split(".")
  if (!expires || !signature || !(Number(expires) > Date.now())) return false
  const expected = sign(expires)
  return expected !== null && same(Buffer.from(signature), Buffer.from(expected))
}
