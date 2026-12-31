import "server-only"
import { EFFORTS, type AiModelCatalog, type AiModelProvider, type ModelPick, type ModelProviderId } from "./ai-models"

/**
 * T3 Code running in the background, behind the same agent server NovaPro's ERP uses
 * (its docs/novapro/CONTRACT.md). It holds the Codex and Claude sign-ins, keeps their CLIs up to
 * date and names the models they offer. Chats run there locked down: no shell, no files.
 */

const config = () => {
  const { AGENT_SERVER_URL: url, AGENT_SERVER_TOKEN: token, AGENT_AUTOMATION_URL: automationUrl, AGENT_AUTOMATION_TOKEN: automationToken } = process.env
  return url && token && automationUrl && automationToken ? { url, token, automationUrl, automationToken } : null
}

export const t3Configured = () => config() !== null

/** T3 couldn't be reached or is still starting, so another way of asking the same model may work. */
export class T3Unavailable extends Error {}

/** T3 runs, but the account for this model is signed out. Another account may still answer. */
export class T3SignedOut extends T3Unavailable {}

type Selection = { provider: string; model: string; options?: Record<string, unknown> | null }
type Listing = {
  defaults: (Selection & { backup?: Selection | null }) | null
  providers: {
    id: string
    driver: string
    name: string
    isDefault: boolean
    auth?: { status?: string }
    models: { slug: string; name: string; isLegacy?: boolean; options?: { id: string; options?: { id: string; isDefault?: boolean }[] }[] }[]
  }[]
}

// The tracker names providers by driver; T3 by account. Each has one account here, with T3's own id.
const ACCOUNT: Record<ModelProviderId, string> = { codex: "codex", claude: "claudeAgent" }
const EFFORT_OPTION: Record<ModelProviderId, string> = { codex: "reasoningEffort", claude: "effort" }
const providerOf = (account: string) => (Object.keys(ACCOUNT) as ModelProviderId[]).find((id) => ACCOUNT[id] === account)

async function call(url: string, token: string, init: RequestInit) {
  let response: Response
  try {
    response = await fetch(url, { ...init, cache: "no-store", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...init.headers } })
  } catch (error) {
    if (init.signal?.aborted) throw error
    throw new T3Unavailable("T3 Code isn't running on this server.")
  }
  const body = await response.json().catch(() => null) as Record<string, unknown> | null
  if (response.ok) return body
  const message = typeof body?.error === "string" ? body.error : `T3 Code answered ${response.status}.`
  if (body?.code === "not_signed_in") throw new T3SignedOut(message)
  throw response.status === 503 ? new T3Unavailable(message) : new Error(message)
}

function toPick(selection: Selection | null | undefined): ModelPick | null {
  const provider = selection && providerOf(selection.provider)
  if (!provider) return null
  return { provider, model: selection.model, effort: EFFORTS.find((effort) => effort === selection.options?.[EFFORT_OPTION[provider]]) ?? "medium" }
}

/** The signed-in accounts' models, the default set on the agent server, and what stands in when that fails. */
export async function t3Catalog(): Promise<AiModelCatalog & { backup: ModelPick | null }> {
  const { url, token } = config()!
  const user = Buffer.from(JSON.stringify({ id: 1, name: "TimeTracker", drivers: ["codex", "claude"], canSeeAll: false, canManage: false, linkedMachines: false })).toString("base64url")
  const listing = await call(`${url}/v1/providers`, token, { headers: { "X-Erp-User": user }, signal: AbortSignal.timeout(15_000) }) as unknown as Listing
  const providers = listing.providers.flatMap((account): AiModelProvider[] => {
    const id = providerOf(account.id)
    if (!id || account.auth?.status === "unauthenticated") return []
    const models = account.models.flatMap((model) => {
      const levels = model.options?.find((option) => option.id === EFFORT_OPTION[id])?.options ?? []
      const efforts = EFFORTS.filter((effort) => levels.some((level) => level.id === effort))
      if (!efforts.length) return []
      return [{ slug: model.slug, name: model.name.replace(/^(GPT-[\d.]+)-/, "$1 "), efforts, defaultEffort: efforts.find((effort) => levels.some((level) => level.id === effort && level.isDefault)) ?? efforts[0], legacy: Boolean(model.isLegacy) }]
    })
    return models.length ? [{ id, name: id === "codex" ? "Codex" : "Claude", models }] : []
  })
  if (!providers.length) throw new T3Unavailable("No account is signed in to T3 Code on this server.")
  const first = providers[0].models[0]
  return {
    providers,
    fallback: toPick(listing.defaults) ?? { provider: providers[0].id, model: first.slug, effort: first.defaultEffort },
    backup: toPick(listing.defaults?.backup),
  }
}

/** One answer from the picked model, in a chat T3 deletes afterwards. */
export async function askT3(text: string, pick: ModelPick, timeoutMs: number, signal?: AbortSignal) {
  const { automationUrl, automationToken } = config()!
  const body = await call(`${automationUrl}/v1/automation/complete`, automationToken, {
    method: "POST",
    signal,
    body: JSON.stringify({ text, provider: ACCOUNT[pick.provider], model: pick.model, options: { [EFFORT_OPTION[pick.provider]]: pick.effort }, timeoutMs, title: "TimeTracker" }),
  })
  return typeof body?.text === "string" ? body.text : ""
}
