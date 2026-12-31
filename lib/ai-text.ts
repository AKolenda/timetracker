import "server-only"
import Anthropic from "@anthropic-ai/sdk"
import { spawn } from "node:child_process"
import { tmpdir } from "node:os"
import { T3SignedOut, T3Unavailable, askT3, t3Catalog, t3Configured } from "./t3-agent"
import { EFFORTS, type AiModel, type AiModelCatalog, type AiModelProvider, type Effort, type ModelPick } from "./ai-models"

export type TextProvider = "codex" | "claude" | "api"

/** Runs a CLI with stdin closed; Codex otherwise waits for more input from the pipe. */
export function run(command: string, args: string[], timeoutMs = 90_000, signal?: AbortSignal) {
  return new Promise<{ stdout: string }>((resolve, reject) => {
    const child = spawn(command, args, { cwd: tmpdir(), stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NO_COLOR: "1" } })
    let stdout = ""
    let stderr = ""
    const stop = () => child.kill("SIGKILL")
    const timer = setTimeout(() => { stop(); reject(new Error(`${command} timed out`)) }, timeoutMs)
    signal?.addEventListener("abort", stop, { once: true })
    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString() })
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString() })
    child.on("error", (error) => { clearTimeout(timer); reject(error) })
    child.on("close", (code) => {
      clearTimeout(timer)
      signal?.removeEventListener("abort", stop)
      if (code === 0) resolve({ stdout })
      else reject(new Error(signal?.aborted ? "Stopped" : `${command} exited with ${code}: ${stderr.trim().slice(-300)}`))
    })
  })
}

export function isMissingCommand(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "ENOENT"
}

// The same machine logins Agent Time summaries use, in the same order. Override with env vars.
const ORDER = (process.env.INVOICE_CHAT_PROVIDERS || process.env.AGENT_SUMMARY_PROVIDERS || "codex,claude")
  .split(",").map((value) => value.trim()).filter((value): value is TextProvider => value === "codex" || value === "claude" || value === "api")
const CODEX_MODEL = process.env.INVOICE_CHAT_CODEX_MODEL || process.env.AGENT_SUMMARY_CODEX_MODEL || "gpt-6.1-terra"
const CODEX_EFFORT = process.env.INVOICE_CHAT_CODEX_EFFORT || "medium"
const CLAUDE_CLI_MODEL = process.env.INVOICE_CHAT_CLAUDE_MODEL || "claude-sonnet-5-6"
const API_MODEL = process.env.INVOICE_CHAT_API_MODEL || "claude-sonnet-5-6"
const CLAUDE_EFFORT: Effort = "medium"
// The higher levels can think for several minutes over a long time log.
const timeoutFor = (effort: Effort) => (effort === "xhigh" || effort === "max" ? 600_000 : 180_000)

const unavailable = new Set<TextProvider>()

type Choice = { model: string; effort: Effort }

async function viaCodex(system: string, prompt: string, { model, effort }: Choice, signal?: AbortSignal) {
  const { stdout } = await run("codex", [
    "exec", "--model", model, "-c", `model_reasoning_effort=${JSON.stringify(effort)}`,
    "--sandbox", "read-only", "--skip-git-repo-check", "--ephemeral", "--ignore-rules", "--color", "never", "-o", "-",
    `${system}\n\n${prompt}`,
  ], timeoutFor(effort), signal)
  return stdout
}

async function viaClaude(system: string, prompt: string, { model, effort }: Choice, signal?: AbortSignal) {
  const { stdout } = await run("claude", [
    // No tools: the chat only reads what it is given and answers in JSON.
    "-p", "--model", model, "--effort", effort, "--output-format", "text", "--no-session-persistence", "--tools", "",
    "--append-system-prompt", system, prompt,
  ], timeoutFor(effort), signal)
  return stdout
}

const hasApiKey = () => Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN)

async function viaApi(system: string, prompt: string, { model, effort }: Choice, signal?: AbortSignal) {
  if (!hasApiKey()) throw Object.assign(new Error("No Anthropic credentials"), { code: "ENOENT" })
  // Streamed so a long think doesn't hit the request timeout; thinking counts toward max_tokens.
  const response = await new Anthropic().messages
    .stream({ model, max_tokens: 64_000, output_config: { effort }, system, messages: [{ role: "user", content: prompt }] }, { signal })
    .finalMessage()
  if (response.stop_reason === "refusal") throw new Error("The model declined to answer. Try another model.")
  return response.content.find((block) => block.type === "text")?.text ?? ""
}

const providers = { codex: viaCodex, claude: viaClaude, api: viaApi }

const codexEffort = EFFORTS.find((effort) => effort === CODEX_EFFORT) ?? "medium"
const DEFAULTS: Record<TextProvider, Choice> = {
  codex: { model: CODEX_MODEL, effort: codexEffort },
  claude: { model: CLAUDE_CLI_MODEL, effort: CLAUDE_EFFORT },
  api: { model: API_MODEL, effort: CLAUDE_EFFORT },
}

const textProviders = () => ORDER.filter((provider) => !unavailable.has(provider))

/** Whether anything on this server can answer. */
export const aiConfigured = () => t3Configured() || textProviders().length > 0

/**
 * Asks T3 Code: the pick, or its default and then its backup. Returns null when T3 isn't set up or
 * can't be reached, so the CLIs on this server can answer instead.
 */
async function viaT3(text: string, pick: ModelPick | null | undefined, signal?: AbortSignal) {
  if (!t3Configured()) return null
  try {
    if (pick) return await askT3(text, pick, timeoutFor(pick.effort), signal)
    const { fallback, backup } = await t3Catalog()
    try {
      return await askT3(text, fallback!, timeoutFor(fallback!.effort), signal)
    } catch (error) {
      if (!backup || signal?.aborted || (error instanceof T3Unavailable && !(error instanceof T3SignedOut))) throw error
      return await askT3(text, backup, timeoutFor(backup.effort), signal)
    }
  } catch (error) {
    if (error instanceof T3Unavailable) return null
    throw error
  }
}

/**
 * Answers with the picked model, or with the server's default. T3 Code answers when it is running;
 * otherwise the CLIs and API key set up here do, in order. A provider
 * whose CLI or key is missing is skipped from then on. A Claude pick runs on whichever Claude login
 * this server has; it never falls back to a model the person didn't choose.
 */
export async function generateText(system: string, prompt: string, { signal, pick }: { signal?: AbortSignal; pick?: ModelPick | null } = {}): Promise<{ text: string; provider: TextProvider | "t3" }> {
  const answer = (await viaT3(`${system}\n\n${prompt}`, pick, signal))?.trim()
  if (answer) return { text: answer, provider: "t3" }
  let lastError: unknown = new Error("No AI provider is set up on this server.")
  for (const provider of textProviders()) {
    if (pick && (provider === "codex") !== (pick.provider === "codex")) continue
    try {
      const text = (await providers[provider](system, prompt, pick ?? DEFAULTS[provider], signal)).trim()
      if (text) return { text, provider }
    } catch (error) {
      if (signal?.aborted) throw error
      lastError = error
      if (isMissingCommand(error) || error instanceof Anthropic.AuthenticationError) unavailable.add(provider)
    }
  }
  throw lastError
}

const claudeModel = (slug: string, name: string, defaultEffort: Effort = "medium"): AiModel => ({ slug, name, efforts: [...EFFORTS], defaultEffort })
const CLAUDE_MODELS = [
  claudeModel("claude-opus-5-6", "Claude Opus 5.6"),
  claudeModel("claude-sonnet-5-6", "Claude Sonnet 5.6"),
  claudeModel("claude-fable-5-2", "Claude Fable 5.2"),
  claudeModel("claude-haiku-5-5", "Claude Haiku 5.5"),
]

/** Codex names its own models and the thinking levels each takes, so new ones show up after a CLI update. */
async function codexModels(): Promise<AiModel[]> {
  const { stdout } = await run("codex", ["debug", "models"], 15_000)
  const { models } = JSON.parse(stdout) as { models: { slug: string; display_name?: string; visibility?: string; priority?: number; default_reasoning_level?: string; supported_reasoning_levels?: { effort: string }[] }[] }
  return models
    .filter((model) => model.visibility === "list" || model.slug === CODEX_MODEL)
    .sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0))
    .flatMap((model): AiModel[] => {
      const efforts = EFFORTS.filter((effort) => model.supported_reasoning_levels?.some((level) => level.effort === effort))
      if (!efforts.length) return []
      return [{ slug: model.slug, name: (model.display_name || model.slug).replace(/^(GPT-[\d.]+)-/, "$1 "), efforts, defaultEffort: efforts.find((effort) => effort === model.default_reasoning_level) ?? efforts[0] }]
    })
}

/** Keeps a configured model pickable even when the provider's list leaves it out. */
const withDefault = (models: AiModel[], { model, effort }: Choice): AiModel[] =>
  models.some((entry) => entry.slug === model) ? models : [...models, { slug: model, name: model, efforts: [...EFFORTS], defaultEffort: effort }]

async function loadCatalog(): Promise<AiModelCatalog> {
  if (t3Configured()) {
    try {
      const { providers, fallback } = await t3Catalog()
      return { providers, fallback }
    } catch (error) {
      if (!(error instanceof T3Unavailable)) console.error("T3 Code model list:", error)
    }
  }
  const listed: AiModelProvider[] = []
  let fallback: ModelPick | null = null
  for (const provider of textProviders()) {
    const id = provider === "codex" ? "codex" : "claude"
    if (listed.some((entry) => entry.id === id)) continue
    let models = CLAUDE_MODELS
    try {
      if (provider === "codex") models = await codexModels()
      else if (provider === "claude") await run("claude", ["--version"], 15_000)
      else if (!hasApiKey()) continue
    } catch (error) {
      if (isMissingCommand(error)) continue
      // An older CLI that can't list its models still answers with the configured one.
      if (provider === "codex") models = []
    }
    listed.push({ id, name: id === "codex" ? "Codex" : "Claude", models: withDefault(models, DEFAULTS[provider]) })
    fallback ??= { provider: id, ...DEFAULTS[provider] }
  }
  return { providers: listed, fallback }
}

let catalog: { at: number; value: Promise<AiModelCatalog> } | null = null

/** The models this server can use, re-read every minute so a new sign-in or CLI update shows up. */
export function modelCatalog() {
  if (!catalog || Date.now() - catalog.at > 60_000) catalog = { at: Date.now(), value: loadCatalog() }
  return catalog.value
}
