import type { D1 } from "./client"

/**
 * Ta'aruf Cards: question decks read online in the account, never as a file.
 *
 * Access comes from paid orders, not from a separate grant: a reader owns a
 * deck while they have an order for it that is captured and neither
 * cancelled nor refunded. Ownership follows the order's account, or the
 * order's email for someone who checked out as a guest and signed up later
 * with the same address, matching who may see the order itself.
 */
export type CardDeck = "him" | "her"

export const CARD_DECKS: readonly CardDeck[] = ["him", "her"]

/** Product handles, and the decks each one unlocks. */
export const TAARUF_CARD_PRODUCTS: Readonly<Record<string, readonly CardDeck[]>> = {
  "taaruf-cards-for-him": ["him"],
  "taaruf-cards-for-her": ["her"],
  "taaruf-cards-bundle": ["him", "her"],
}

export const TAARUF_CARD_HANDLES = Object.keys(TAARUF_CARD_PRODUCTS)

/** The product page for a deck sold on its own. */
export const DECK_PRODUCT_HANDLE: Readonly<Record<CardDeck, string>> = {
  him: "taaruf-cards-for-him",
  her: "taaruf-cards-for-her",
}

export const isCardHandle = (handle: string | null | undefined) =>
  Boolean(handle && Object.prototype.hasOwnProperty.call(TAARUF_CARD_PRODUCTS, handle))

export const isCardDeck = (value: unknown): value is CardDeck => value === "him" || value === "her"

/** `?n, ?n+1, ...` for the handles, bound after the query's own parameters. */
const handleList = (first: number) => TAARUF_CARD_HANDLES.map((_, i) => `?${i + first}`).join(", ")

function decksFrom(handles: string[]): CardDeck[] {
  const owned = new Set<CardDeck>()
  for (const handle of handles) {
    for (const deck of TAARUF_CARD_PRODUCTS[handle] || []) owned.add(deck)
  }
  return CARD_DECKS.filter((deck) => owned.has(deck))
}

/** The decks a signed-in customer has paid for. */
export async function getOwnedCardDecks(
  db: D1,
  owner: { customerId: string; email?: string | null }
): Promise<CardDeck[]> {
  if (!owner.customerId) return []
  const email = (owner.email || "").trim().toLowerCase()
  const { results } = await db
    .prepare(
      `SELECT DISTINCT p.handle FROM "order" o
         JOIN order_item oi ON oi.order_id = o.id
         JOIN variant v ON v.id = oi.variant_id
         JOIN product p ON p.id = v.product_id
        WHERE (o.customer_id = ?1 OR (?2 != '' AND lower(trim(o.email)) = ?2))
          AND o.payment_status = 'captured' AND o.status != 'cancelled'
          AND p.handle IN (${handleList(3)})`
    )
    .bind(owner.customerId, email, ...TAARUF_CARD_HANDLES)
    .all<{ handle: string }>()
  return decksFrom(results.map((row) => row.handle))
}

/** The decks an order contains, paid or not; for links on the order page and in email. */
export async function cardDecksInOrder(db: D1, orderId: string): Promise<CardDeck[]> {
  const { results } = await db
    .prepare(
      `SELECT DISTINCT p.handle FROM order_item oi
         JOIN variant v ON v.id = oi.variant_id
         JOIN product p ON p.id = v.product_id
        WHERE oi.order_id = ?1 AND p.handle IN (${handleList(2)})`
    )
    .bind(orderId, ...TAARUF_CARD_HANDLES)
    .all<{ handle: string }>()
  return decksFrom(results.map((row) => row.handle))
}

export type CardProgress = Record<CardDeck, number[]>

function parseAsked(json: string | null | undefined): number[] {
  try {
    const value = JSON.parse(json || "[]")
    return Array.isArray(value) ? value.filter((n) => Number.isSafeInteger(n) && n > 0) : []
  } catch {
    return []
  }
}

/** Card numbers (1-based) the customer has marked as asked, per deck. */
export async function getCardProgress(db: D1, customerId: string): Promise<CardProgress> {
  const progress: CardProgress = { him: [], her: [] }
  const { results } = await db
    .prepare(`SELECT deck, asked_json FROM customer_card_progress WHERE customer_id = ?1`)
    .bind(customerId)
    .all<{ deck: string; asked_json: string }>()
  for (const row of results) {
    if (isCardDeck(row.deck)) progress[row.deck] = parseAsked(row.asked_json)
  }
  return progress
}

/**
 * Replaces the asked set for one deck. Numbers outside 1..deckSize are
 * dropped, so a tampered request can only ever store a valid set. Ownership
 * is the caller's check.
 */
export async function saveCardProgress(
  db: D1,
  customerId: string,
  deck: CardDeck,
  asked: unknown,
  deckSize: number
): Promise<number[]> {
  const clean = [...new Set(Array.isArray(asked) ? asked : [])]
    .filter((n): n is number => Number.isSafeInteger(n) && n >= 1 && n <= deckSize)
    .sort((a, b) => a - b)
  await db
    .prepare(
      `INSERT INTO customer_card_progress (customer_id, deck, asked_json) VALUES (?1, ?2, ?3)
       ON CONFLICT (customer_id, deck) DO UPDATE SET asked_json = excluded.asked_json,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`
    )
    .bind(customerId, deck, JSON.stringify(clean))
    .run()
  return clean
}
