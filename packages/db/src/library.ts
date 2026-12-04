import type { D1 } from "./client"
import { isCardHandle } from "./taaruf-cards"

/**
 * The Digital Products library. As with Ta'aruf Cards, access is never a
 * stored grant: a customer owns a digital product while they have an order
 * for it that is captured and not cancelled. Orders placed while signed in
 * to the account count at once; orders that only match by email count once
 * the account has verified that address.
 */

export type LibraryFormat = "pdf" | "epub" | "audio" | "video" | "file" | "cards"

export type LibraryItem = {
  productId: string
  handle: string
  title: string
  subtitle: string | null
  author: string | null
  thumbnail: string | null
  format: LibraryFormat
  /** Where the file is stored; never sent to the browser. */
  fileUrl: string | null
  purchasedAt: string
  percent: number
  lastReadAt: string | null
}

/** A private-bucket file is stored as `library:<key>`; anything else is a legacy public URL. */
export const PRIVATE_FILE_SCHEME = "library:"

export const isPrivateFile = (url: string | null | undefined) => Boolean(url && url.startsWith(PRIVATE_FILE_SCHEME))

export function privateFileKey(url: string | null | undefined): string | null {
  if (!url || !url.startsWith(PRIVATE_FILE_SCHEME)) return null
  const key = url.slice(PRIVATE_FILE_SCHEME.length)
  return /^library\/[A-Za-z0-9._-]+$/.test(key) ? key : null
}

export function libraryFormat(handle: string, fileUrl: string | null | undefined): LibraryFormat {
  if (isCardHandle(handle)) return "cards"
  const ext = (fileUrl || "").split("?")[0].toLowerCase().split(".").pop() || ""
  if (ext === "pdf") return "pdf"
  if (ext === "epub") return "epub"
  if (ext === "mp3" || ext === "m4a") return "audio"
  if (ext === "mp4") return "video"
  return "file"
}

type OwnedRow = {
  product_id: string
  handle: string
  title: string
  subtitle: string | null
  author: string | null
  thumbnail: string | null
  digital_file_url: string | null
  purchased_at: string
  by_account: number
  percent: number | null
  last_read_at: string | null
}

async function digitalOrderRows(db: D1, customerId: string, productId?: string) {
  const { results } = await db
    .prepare(
      `SELECT p.id AS product_id, p.handle, p.title, p.subtitle, b.author, p.thumbnail, p.digital_file_url,
              MIN(o.created_at) AS purchased_at, MAX(o.customer_id = c.id) AS by_account,
              lp.percent, lp.updated_at AS last_read_at
         FROM customer c
         JOIN "order" o ON o.customer_id = c.id OR lower(trim(o.email)) = lower(trim(c.email))
         JOIN order_item oi ON oi.order_id = o.id
         JOIN variant v ON v.id = oi.variant_id
         JOIN product p ON p.id = v.product_id
         LEFT JOIN book b ON b.product_id = p.id
         LEFT JOIN library_progress lp ON lp.customer_id = c.id AND lp.product_id = p.id
        WHERE c.id = ?1
          AND o.payment_status = 'captured' AND o.status != 'cancelled'
          AND p.delivery_type = 'digital'
          AND (?2 IS NULL OR p.id = ?2 OR p.handle = ?2)
        GROUP BY p.id`
    )
    .bind(customerId, productId ?? null)
    .all<OwnedRow>()
  return results
}

async function isVerified(db: D1, customerId: string) {
  const row = await db
    .prepare(`SELECT email_verified_at FROM customer WHERE id = ?1`)
    .bind(customerId)
    .first<{ email_verified_at: string | null }>()
  return Boolean(row?.email_verified_at)
}

const toItem = (row: OwnedRow): LibraryItem => ({
  productId: row.product_id,
  handle: row.handle,
  title: row.title,
  subtitle: row.subtitle,
  author: row.author,
  thumbnail: row.thumbnail,
  format: libraryFormat(row.handle, row.digital_file_url),
  fileUrl: row.digital_file_url,
  purchasedAt: row.purchased_at,
  percent: Math.max(0, Math.min(100, Number(row.percent) || 0)),
  lastReadAt: row.last_read_at,
})

/** Splits rows into owned and waiting-on-verification. */
async function partition(db: D1, customerId: string, rows: OwnedRow[]) {
  const verified = rows.some((row) => !Number(row.by_account)) && (await isVerified(db, customerId))
  const owned = rows.filter((row) => Number(row.by_account) || verified)
  const awaiting = verified ? [] : rows.filter((row) => !Number(row.by_account))
  return { owned, awaiting }
}

export type Library = { items: LibraryItem[]; awaiting: LibraryItem[] }

/** Everything digital the customer owns, most recently read or bought first. */
export async function getLibrary(db: D1, customerId: string): Promise<Library> {
  if (!customerId) return { items: [], awaiting: [] }
  const { owned, awaiting } = await partition(db, customerId, await digitalOrderRows(db, customerId))
  const recent = (item: LibraryItem) => item.lastReadAt || item.purchasedAt
  return {
    items: owned.map(toItem).sort((a, b) => recent(b).localeCompare(recent(a))),
    awaiting: awaiting.map(toItem),
  }
}

/** One owned product by id or handle; null unless this customer owns it right now. */
export async function getOwnedLibraryItem(db: D1, customerId: string, idOrHandle: string): Promise<LibraryItem | null> {
  if (!customerId || !idOrHandle) return null
  const rows = await digitalOrderRows(db, customerId, idOrHandle)
  const { owned } = await partition(db, customerId, rows)
  return owned[0] ? toItem(owned[0]) : null
}

/** True when the customer has anything in the library, or waiting for them once they verify. */
export async function hasLibrary(db: D1, customerId: string): Promise<boolean> {
  if (!customerId) return false
  return (await digitalOrderRows(db, customerId)).length > 0
}

export type Bookmark = { location: string; label: string; createdAt: string }

export type ReadingState = { location: string; percent: number; bookmarks: Bookmark[] }

function parseBookmarks(json: string | null | undefined): Bookmark[] {
  try {
    const value = JSON.parse(json || "[]")
    return Array.isArray(value) ? cleanBookmarks(value) : []
  } catch {
    return []
  }
}

/** Keeps at most 200 well-formed bookmarks with short strings; anything else is dropped. */
export function cleanBookmarks(value: unknown): Bookmark[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const out: Bookmark[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue
    const { location, label, createdAt } = raw as Record<string, unknown>
    if (typeof location !== "string" || !location || location.length > 300 || seen.has(location)) continue
    seen.add(location)
    out.push({
      location,
      label: typeof label === "string" ? label.slice(0, 120) : "",
      createdAt: typeof createdAt === "string" && createdAt.length <= 40 ? createdAt : new Date().toISOString(),
    })
    if (out.length >= 200) break
  }
  return out
}

export async function getReadingState(db: D1, customerId: string, productId: string): Promise<ReadingState> {
  const row = await db
    .prepare(`SELECT location, percent, bookmarks_json FROM library_progress WHERE customer_id = ?1 AND product_id = ?2`)
    .bind(customerId, productId)
    .first<{ location: string; percent: number; bookmarks_json: string }>()
  return {
    location: row?.location || "",
    percent: Math.max(0, Math.min(100, Number(row?.percent) || 0)),
    bookmarks: parseBookmarks(row?.bookmarks_json),
  }
}

/** Saves where the reader is. Ownership is the caller's check. */
export async function saveReadingState(
  db: D1,
  customerId: string,
  productId: string,
  state: { location?: unknown; percent?: unknown; bookmarks?: unknown }
): Promise<ReadingState> {
  const location = typeof state.location === "string" ? state.location.slice(0, 300) : ""
  const percent = Math.max(0, Math.min(100, Number(state.percent) || 0))
  const bookmarks = cleanBookmarks(state.bookmarks)
  await db
    .prepare(
      `INSERT INTO library_progress (customer_id, product_id, location, percent, bookmarks_json) VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT (customer_id, product_id) DO UPDATE SET location = excluded.location, percent = excluded.percent,
         bookmarks_json = excluded.bookmarks_json, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`
    )
    .bind(customerId, productId, location, percent, JSON.stringify(bookmarks))
    .run()
  return { location, percent, bookmarks }
}

/** How many digital products an order contains, paid or not; for links on order pages. */
export async function digitalItemsInOrder(db: D1, orderId: string): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(DISTINCT p.id) AS n FROM order_item oi
         JOIN variant v ON v.id = oi.variant_id
         JOIN product p ON p.id = v.product_id
        WHERE oi.order_id = ?1 AND p.delivery_type = 'digital'`
    )
    .bind(orderId)
    .first<{ n: number }>()
  return Number(row?.n) || 0
}
