import type { D1 } from "./client"
import { listBooks } from "./catalogue"
import { BASE_CURRENCY } from "./money"
import type { BookSummary } from "./types"
import { newId } from "./writes"

// Reading lists chosen by a named scholar or teacher: "Reading before your
// nikah", "First books for new Muslims". Only published books are ever shown
// on a list, so a book taken off sale quietly drops out of it.

export type ReadingListRow = {
  id: string
  slug: string
  title: string
  intro: string | null
  curatorName: string | null
  curatorTitle: string | null
  curatorNote: string | null
  status: "draft" | "published"
  rank: number
  updatedAt: string
}

export type ReadingListItem = { productId: string; handle: string; title: string; note: string | null; rank: number }

export type ReadingList = ReadingListRow & {
  /** Books on the list that are on sale now, in the list's order, each with its note. */
  books: (BookSummary & { note: string | null })[]
}

const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/

const toRow = (r: Record<string, any>): ReadingListRow => ({
  id: r.id,
  slug: r.slug,
  title: r.title,
  intro: r.intro ?? null,
  curatorName: r.curator_name ?? null,
  curatorTitle: r.curator_title ?? null,
  curatorNote: r.curator_note ?? null,
  status: r.status === "published" ? "published" : "draft",
  rank: Number(r.rank ?? 100),
  updatedAt: r.updated_at,
})

/** Every list, for the admin, with how many books each holds. */
export async function listReadingListsForAdmin(db: D1): Promise<(ReadingListRow & { count: number })[]> {
  const { results } = await db
    .prepare(
      `SELECT l.*, (SELECT COUNT(*) FROM reading_list_item i WHERE i.list_id = l.id) AS count
         FROM reading_list l ORDER BY l.rank, l.title`
    )
    .all<Record<string, any>>()
  return results.map((r) => ({ ...toRow(r), count: Number(r.count || 0) }))
}

/** One list for the admin, drafts included, with every book on it whatever its state. */
export async function getReadingListForAdmin(
  db: D1,
  id: string
): Promise<(ReadingListRow & { items: ReadingListItem[] }) | null> {
  const row = await db.prepare(`SELECT * FROM reading_list WHERE id = ?1`).bind(id).first<Record<string, any>>()
  if (!row) return null
  const { results } = await db
    .prepare(
      `SELECT i.product_id, i.note, i.rank, p.handle, p.title
         FROM reading_list_item i JOIN product p ON p.id = i.product_id
        WHERE i.list_id = ?1 ORDER BY i.rank, p.title`
    )
    .bind(id)
    .all<Record<string, any>>()
  return {
    ...toRow(row),
    items: results.map((r) => ({
      productId: r.product_id,
      handle: r.handle,
      title: r.title,
      note: r.note ?? null,
      rank: Number(r.rank || 0),
    })),
  }
}

export class ReadingListError extends Error {}

export type ReadingListInput = {
  slug: string
  title: string
  intro?: string | null
  curatorName?: string | null
  curatorTitle?: string | null
  curatorNote?: string | null
  status?: "draft" | "published"
  rank?: number
  items: { productId: string; note?: string | null }[]
}

const clean = (value: string | null | undefined, max: number) => {
  const text = (value ?? "").trim()
  return text ? text.slice(0, max) : null
}

/** Creates a list (no id) or replaces one, books included, in one go. Returns its id. */
export async function saveReadingList(db: D1, input: ReadingListInput, id?: string): Promise<string> {
  const slug = input.slug.trim().toLowerCase()
  const title = clean(input.title, 160)
  if (!SLUG.test(slug)) throw new ReadingListError("Use lowercase letters, numbers and dashes for the link, for example before-your-nikah.")
  if (!title) throw new ReadingListError("Give the list a title.")
  const items = input.items.filter((item, i, all) => item.productId && all.findIndex((x) => x.productId === item.productId) === i)
  if (items.length > 60) throw new ReadingListError("A list can hold at most 60 books.")
  const taken = await db
    .prepare(`SELECT id FROM reading_list WHERE slug = ?1 AND id != ?2`)
    .bind(slug, id ?? "")
    .first<{ id: string }>()
  if (taken) throw new ReadingListError("Another list already uses that link.")
  if (items.length) {
    const { results } = await db
      .prepare(`SELECT id FROM product WHERE id IN (${items.map((_, i) => `?${i + 1}`).join(", ")}) AND deleted_at IS NULL`)
      .bind(...items.map((i) => i.productId))
      .all<{ id: string }>()
    if (results.length !== items.length) throw new ReadingListError("One of the books could not be found. Reload and try again.")
  }

  const listId = id ?? newId("rl")
  const fields = [
    slug,
    title,
    clean(input.intro, 2000),
    clean(input.curatorName, 120),
    clean(input.curatorTitle, 160),
    clean(input.curatorNote, 2000),
    input.status === "published" ? "published" : "draft",
    Number.isFinite(input.rank) ? Math.round(input.rank as number) : 100,
  ]
  const head = id
    ? db
        .prepare(
          `UPDATE reading_list SET slug = ?2, title = ?3, intro = ?4, curator_name = ?5, curator_title = ?6,
                  curator_note = ?7, status = ?8, rank = ?9, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE id = ?1`
        )
        .bind(listId, ...fields)
    : db
        .prepare(
          `INSERT INTO reading_list (id, slug, title, intro, curator_name, curator_title, curator_note, status, rank)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`
        )
        .bind(listId, ...fields)
  await db.batch([
    head,
    db.prepare(`DELETE FROM reading_list_item WHERE list_id = ?1`).bind(listId),
    ...items.map((item, rank) =>
      db
        .prepare(`INSERT INTO reading_list_item (list_id, product_id, note, rank) VALUES (?1, ?2, ?3, ?4)`)
        .bind(listId, item.productId, clean(item.note, 600), rank)
    ),
  ])
  return listId
}

export async function deleteReadingList(db: D1, id: string): Promise<void> {
  await db.prepare(`DELETE FROM reading_list WHERE id = ?1`).bind(id).run()
}

/** Published lists, each with its books on sale now. */
export async function listReadingLists(
  db: D1,
  options: { currency?: string; slugs?: string[] } = {}
): Promise<ReadingList[]> {
  const slugs = (options.slugs ?? []).filter((s) => SLUG.test(s)).slice(0, 20)
  const where = slugs.length ? `AND slug IN (${slugs.map((_, i) => `?${i + 1}`).join(", ")})` : ""
  const { results } = await db
    .prepare(`SELECT * FROM reading_list WHERE status = 'published' ${where} ORDER BY rank, title`)
    .bind(...slugs)
    .all<Record<string, any>>()
  if (!results.length) return []
  const lists = results.map(toRow)
  const { results: items } = await db
    .prepare(
      `SELECT i.list_id, i.note, i.rank, p.handle
         FROM reading_list_item i JOIN product p ON p.id = i.product_id
        WHERE i.list_id IN (${lists.map((_, i) => `?${i + 1}`).join(", ")})
        ORDER BY i.rank`
    )
    .bind(...lists.map((l) => l.id))
    .all<{ list_id: string; note: string | null; rank: number; handle: string }>()
  const handles = [...new Set(items.map((i) => i.handle))]
  const { books } = handles.length
    ? await listBooks(db, { handle: handles, currency: options.currency || BASE_CURRENCY, limit: 100 })
    : { books: [] as BookSummary[] }
  const byHandle = new Map(books.map((b) => [b.handle, b]))
  return lists.map((list) => ({
    ...list,
    books: items
      .filter((i) => i.list_id === list.id && byHandle.has(i.handle))
      .map((i) => ({ ...byHandle.get(i.handle)!, note: i.note ?? null })),
  }))
}

export async function getReadingList(db: D1, slug: string, currency?: string): Promise<ReadingList | null> {
  if (!SLUG.test(slug)) return null
  const [list] = await listReadingLists(db, { slugs: [slug], currency })
  return list ?? null
}
