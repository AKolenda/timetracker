import "server-only"
import type { SupabaseClient } from "@supabase/supabase-js"
import { contractorEntryId } from "./contractor"
import { selfHostedClient, supabase } from "./supabase"

/** What is copied from the contractor's entry; the rate is always this app's own project rate. */
const FIELDS = ["project_id", "description", "start_time", "end_time", "duration", "billable", "bill_factor", "date"] as const
type Entry = Record<(typeof FIELDS)[number], unknown> & { id: string }
type Fields = Partial<Omit<Entry, "id">>
type Page = PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>

export type MergeResult = { added: number; updated: number; removed: number }

/** Every row of a query; the database hands back at most 1,000 at a time. */
async function allRows<T>(page: (from: number, to: number) => Page): Promise<T[]> {
  const rows: T[] = []
  for (;;) {
    const { data, error } = await page(rows.length, rows.length + 999)
    if (error) throw new Error(error.message)
    if (!data?.length) return rows
    rows.push(...(data as T[]))
  }
}

async function check(result: PromiseLike<{ error: { message: string } | null }>) {
  const { error } = await result
  if (error) throw new Error(error.message)
}

function contractorDatabase(): SupabaseClient | null {
  const { CONTRACTOR_DATA_URL: url, CONTRACTOR_DATA_KEY: key } = process.env
  return url && key ? selfHostedClient(url, key) : null
}

/** An entry never bills more time than passed between its start and end. */
function fieldsOf(entry: Entry): Omit<Entry, "id"> {
  const { id: _id, ...fields } = entry
  void _id
  const span = entry.end_time ? (Date.parse(entry.end_time as string) - Date.parse(entry.start_time as string)) / 1000 : Infinity
  return { ...fields, duration: Math.max(0, Math.min(Number(entry.duration), Math.round(span))) }
}

async function invoicedEntryIds() {
  const lines = await allRows<{ source_id: string | null; source_ids: string[] | null }>((from, to) =>
    supabase.from("invoice_line_items").select("id, source_id, source_ids").eq("type", "time").order("id").range(from, to))
  return new Set(lines.flatMap((line) => [...(line.source_id ? [line.source_id] : []), ...(line.source_ids ?? [])]))
}

async function merge(contractor: SupabaseClient): Promise<MergeResult> {
  const result: MergeResult = { added: 0, updated: 0, removed: 0 }
  const projects = await allRows<{ id: string }>((from, to) => supabase.from("projects").select("id").order("id").range(from, to))
  // Both sites give a shared project the same ID. Work on any other project is only between the contractor and you.
  const shared = new Set(projects.map((project) => project.id))
  const entries = (await allRows<Entry>((from, to) => contractor.from("time_entries").select(["id", ...FIELDS].join(", ")).order("id").range(from, to)))
    .filter((entry) => shared.has(entry.project_id as string))
  // What was last copied, kept beside the originals. Comparing with it leaves alone anything edited or deleted here.
  const merged = new Map((await allRows<{ entry_id: string; fields: Fields }>((from, to) => contractor.from("merged_entries").select("entry_id, fields").order("entry_id").range(from, to)))
    .map((row) => [row.entry_id, row.fields]))
  const remember = (entry_id: string, fields: Fields) => check(contractor.from("merged_entries").upsert({ entry_id, fields }))

  let invoiced: Set<string> | null = null
  const isInvoiced = async (id: string) => (invoiced ??= await invoicedEntryIds()).has(id)

  for (const entry of entries) {
    const id = contractorEntryId(entry.id)
    const fields = fieldsOf(entry)
    const last = merged.get(entry.id)
    merged.delete(entry.id)
    if (!last) {
      // The database refuses an entry with the same project, start and end as another, but two people can
      // work the same hours. It only checks entries that have an end, so the end is filled in right after.
      const { error } = await supabase.from("time_entries").insert({ id, ...fields, end_time: null })
      // Already there when a merge stopped halfway; the update completes it.
      if (error && error.code !== "23505") throw new Error(error.message)
      await check(supabase.from("time_entries").update(fields).eq("id", id))
      await remember(entry.id, fields)
      result.added++
      continue
    }
    const changed = Object.fromEntries(FIELDS.filter((field) => fields[field] !== last[field]).map((field) => [field, fields[field]]))
    // A client's invoice keeps the hours it was sent with.
    if (!Object.keys(changed).length || await isInvoiced(id)) continue
    await check(supabase.from("time_entries").update(changed).eq("id", id))
    await remember(entry.id, fields)
    result.updated++
  }

  // What is left was deleted on the contractor's site.
  for (const entryId of merged.keys()) {
    const id = contractorEntryId(entryId)
    if (await isInvoiced(id)) continue
    await check(supabase.from("time_entries").delete().eq("id", id))
    await check(contractor.from("merged_entries").delete().eq("entry_id", entryId))
    result.removed++
  }
  return result
}

let running: Promise<MergeResult> | null = null

/** Copies new and changed hours from the contractor's site, or returns null when there is none set up. */
export function mergeContractorHours(): Promise<MergeResult> | null {
  const contractor = contractorDatabase()
  if (!contractor) return null
  running ??= merge(contractor).finally(() => { running = null })
  return running
}
