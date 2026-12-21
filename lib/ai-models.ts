/** The models the AI chats can answer with. The server lists what its own logins offer; the browser keeps the choice. */

export type ModelProviderId = "codex" | "claude"
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const
export type Effort = (typeof EFFORTS)[number]
export const EFFORT_LABEL: Record<Effort, string> = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" }

export type ModelPick = { provider: ModelProviderId; model: string; effort: Effort }
export type AiModel = { slug: string; name: string; efforts: Effort[]; defaultEffort: Effort; /** Superseded; kept out of the way in the picker. */ legacy?: boolean }
export type AiModelProvider = { id: ModelProviderId; name: string; models: AiModel[] }
export type AiModelCatalog = {
  providers: AiModelProvider[]
  /** What answers until the person picks a model; null when nothing is set up. */
  fallback: ModelPick | null
}

export const modelKey = (pick: { provider: string; model: string }) => `${pick.provider}:${pick.model}`

export function findModel(catalog: AiModelCatalog, provider: unknown, model: unknown) {
  return catalog.providers.find((entry) => entry.id === provider)?.models.find((entry) => entry.slug === model)
}

/** The pick if the server still offers it, with an effort the model takes. */
export function validPick(catalog: AiModelCatalog, value: unknown): ModelPick | null {
  const pick = value as Partial<ModelPick> | null | undefined
  const model = pick && findModel(catalog, pick.provider, pick.model)
  if (!model) return null
  return { provider: pick.provider!, model: model.slug, effort: model.efforts.find((effort) => effort === pick.effort) ?? model.defaultEffort }
}
