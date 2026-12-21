"use client"

import { useEffect, useRef, useState } from "react"
import { Check, ChevronDown, ChevronRight, Star } from "lucide-react"

import { SourceLogo } from "@/components/entry-chat-audit"
import { Button } from "@/components/ui/button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { EFFORT_LABEL, findModel, modelKey, validPick, type AiModel, type AiModelCatalog, type Effort, type ModelPick, type ModelProviderId } from "@/lib/ai-models"
import { cn } from "@/lib/utils"

const PICK_KEY = "timetracker-ai-model"
const FAVORITES_KEY = "timetracker-ai-model-favorites"

function readStored(key: string): unknown {
  try {
    return typeof window === "undefined" ? null : JSON.parse(localStorage.getItem(key) ?? "null")
  } catch {
    return null
  }
}

function store(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // The choice still applies until this page is refreshed.
  }
}

/** The server's models and this browser's choice, shared by every AI chat. `pick` stays null until a model is chosen. */
export function useModelPick() {
  const [catalog, setCatalog] = useState<AiModelCatalog | null>(null)
  const [stored, setStored] = useState<unknown>(() => readStored(PICK_KEY))
  const [favorites, setFavorites] = useState<string[]>(() => {
    const saved = readStored(FAVORITES_KEY)
    return Array.isArray(saved) ? saved.filter((key): key is string => typeof key === "string") : []
  })
  useEffect(() => {
    let cancelled = false
    void fetch("/api/ai-models")
      .then((response) => (response.ok ? (response.json() as Promise<AiModelCatalog>) : null))
      .then((value) => { if (!cancelled && value) setCatalog(value) })
      .catch(() => undefined) // Without a list the chat still answers with the server's own choice.
    return () => { cancelled = true }
  }, [])
  return {
    catalog,
    pick: catalog ? validPick(catalog, stored) : null,
    /** What a message is sent with. Before the list arrives that's the saved choice, which the server checks. */
    sendPick: catalog ? validPick(catalog, stored) : stored,
    onPick: (next: ModelPick) => { setStored(next); store(PICK_KEY, next) },
    favorites,
    onToggleFavorite: (key: string) => {
      const next = favorites.includes(key) ? favorites.filter((item) => item !== key) : [...favorites, key]
      setFavorites(next)
      store(FAVORITES_KEY, next)
    },
  }
}

const Logo = ({ provider, className }: { provider: ModelProviderId; className?: string }) => <SourceLogo source={provider === "claude" ? "Claude" : "Codex"} agent="" className={className} />

/** T3 Code's model picker in the message box: search, starred models first, and the thinking level under the list. */
export function ModelPicker({ catalog, pick, onPick, favorites, onToggleFavorite }: Omit<ReturnType<typeof useModelPick>, "sendPick">) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [older, setOlder] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  // Enter picks and closes; a click keeps the list open so the thinking level can be set too.
  const byKeyboard = useRef(false)

  // T3 Code's shortcut.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey || event.key.toLowerCase() !== "m" || !trigger.current?.getClientRects().length) return
      event.preventDefault()
      setOpen((value) => !value)
      setQuery("")
      setOlder(false)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])

  const current = pick ?? catalog?.fallback ?? null
  const model = catalog && current ? findModel(catalog, current.provider, current.model) : undefined
  // Keeps the row's height while the list loads, or when there is nothing to choose.
  if (!catalog || !current || !model) return <span aria-hidden />

  const rows = catalog.providers.flatMap((provider) => provider.models.map((entry) => ({ provider: provider.id, entry, key: modelKey({ provider: provider.id, model: entry.slug }) })))
  // Superseded models stay folded unless one is in use, starred or searched for.
  const folded = (row: (typeof rows)[number]) => Boolean(row.entry.legacy) && !query.trim() && !favorites.includes(row.key) && row.key !== modelKey(current)
  const starred = rows.filter((row) => favorites.includes(row.key))
  const groups = [
    { name: "Favorites", rows: starred },
    ...catalog.providers.map((provider) => ({ name: provider.name, rows: rows.filter((row) => row.provider === provider.id && !favorites.includes(row.key) && !folded(row)) })),
    ...(older ? [{ name: "Older models", rows: rows.filter(folded) }] : []),
  ].filter((group) => group.rows.length)

  function choose(provider: ModelProviderId, entry: AiModel) {
    const effort = entry.efforts.includes(current!.effort) ? current!.effort : entry.defaultEffort
    onPick({ provider, model: entry.slug, effort })
    if (byKeyboard.current) setOpen(false)
  }

  return <Popover modal open={open} onOpenChange={(value) => { setOpen(value); setQuery(""); setOlder(false) }}>
    <PopoverTrigger asChild>
      <Button ref={trigger} type="button" variant="ghost" size="sm" data-testid="model-picker" aria-label={`Model: ${model.name}, ${EFFORT_LABEL[current.effort]} thinking`} title="Choose a model (Ctrl+Shift+M)" className="min-w-0 shrink px-1.5 text-xs font-normal text-muted-foreground">
        <Logo provider={current.provider} className="size-4" />
        <span className="min-w-0 truncate"><span className="text-foreground">{model.name}</span> · {EFFORT_LABEL[current.effort]}</span>
        <ChevronDown className="size-3" />
      </Button>
    </PopoverTrigger>
    <PopoverContent align="start" side="top" sideOffset={8} collisionPadding={12} data-testid="model-picker-list" className="w-[min(22rem,calc(100vw-1.5rem))] gap-0 p-0">
      <Command defaultValue={modelKey(current)} onKeyDownCapture={(event) => { byKeyboard.current = event.key === "Enter" }} onPointerDownCapture={() => { byKeyboard.current = false }}>
        <CommandInput placeholder="Search models…" value={query} onValueChange={setQuery} />
        <CommandList>
          <CommandEmpty>No models found.</CommandEmpty>
          {groups.map((group) => <CommandGroup key={group.name} heading={group.name}>
            {group.rows.map(({ provider, entry, key }) => {
              const chosen = key === modelKey(current)
              const favorite = favorites.includes(key)
              return <CommandItem key={key} value={key} keywords={[entry.name, provider === "codex" ? "OpenAI ChatGPT Codex" : "Anthropic Claude"]} onSelect={() => choose(provider, entry)} className="py-1 pr-1 pointer-coarse:py-0 [&>svg:last-child]:hidden">
                <Logo provider={provider} className="size-4" />
                <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                {chosen && <Check className="size-4 text-primary" aria-label="Selected" />}
                <button type="button" tabIndex={-1} aria-pressed={favorite} aria-label={favorite ? `Remove ${entry.name} from favorites` : `Add ${entry.name} to favorites`} onClick={(event) => { event.stopPropagation(); onToggleFavorite(key) }} className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground pointer-coarse:size-11">
                  <Star className={cn("size-3.5!", favorite && "fill-warning text-warning")} />
                </button>
              </CommandItem>
            })}
          </CommandGroup>)}
          {!older && rows.some(folded) && <CommandGroup>
            <CommandItem value="older-models" onSelect={() => setOlder(true)} className="text-muted-foreground pointer-coarse:min-h-11 [&>svg:last-child]:hidden">
              <ChevronRight className="size-4" />Older models<span className="ml-auto pr-1.5 text-xs tabular-nums">{rows.filter(folded).length}</span>
            </CommandItem>
          </CommandGroup>}
        </CommandList>
      </Command>
      <div className="border-t p-2">
        <p id="model-effort" className="px-1 pb-1.5 text-xs font-medium text-muted-foreground">Thinking</p>
        <div role="group" aria-labelledby="model-effort" className="flex rounded-md border p-0.5">
          {model.efforts.map((effort: Effort) => <button key={effort} type="button" aria-pressed={effort === current.effort} onClick={() => onPick({ ...current, effort })} className={cn("h-6 flex-1 cursor-pointer rounded-[4px] px-1 text-xs whitespace-nowrap focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:h-11", effort === current.effort ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:text-foreground")}>{EFFORT_LABEL[effort]}</button>)}
        </div>
      </div>
    </PopoverContent>
  </Popover>
}
