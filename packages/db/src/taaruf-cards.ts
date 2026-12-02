import type { D1 } from "./client"

/**
 * Ta'aruf Cards: question decks read online in the account, never as a file.
 *
 * Access comes from paid orders, not from a separate grant: a reader owns a
 * deck while they have an order for it that is captured and neither
 * cancelled nor refunded. Ownership follows the order's account, or the
 * order's email once the account has verified that address (someone who
 * checked out as a guest and signed up later).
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

type DeckRow = { handle: string; by_account: number }

/**
 * Card orders linked to a customer: by account (placed while signed in) or
 * by the account's email address (a guest checkout, or another account).
 */
async function cardOrderHandles(db: D1, customerId: string) {
  const { results } = await db
    .prepare(
      `SELECT p.handle, MAX(o.customer_id = c.id) AS by_account
         FROM customer c
         JOIN "order" o ON o.customer_id = c.id OR lower(trim(o.email)) = lower(trim(c.email))
         JOIN order_item oi ON oi.order_id = o.id
         JOIN variant v ON v.id = oi.variant_id
         JOIN product p ON p.id = v.product_id
        WHERE c.id = ?1
          AND o.payment_status = 'captured' AND o.status != 'cancelled'
          AND p.handle IN (${handleList(2)})
        GROUP BY p.handle`
    )
    .bind(customerId, ...TAARUF_CARD_HANDLES)
    .all<DeckRow>()
  return results
}

async function isVerified(db: D1, customerId: string) {
  const row = await db.prepare(`SELECT email_verified_at FROM customer WHERE id = ?1`).bind(customerId).first<{ email_verified_at: string | null }>()
  return Boolean(row?.email_verified_at)
}

/**
 * The decks a signed-in customer has paid for. An order placed while signed
 * in to this account always counts: paying is proof enough. An order that
 * only matches by email counts once the address is verified, so registering
 * with someone else's address unlocks nothing.
 */
export async function getOwnedCardDecks(db: D1, owner: { customerId: string }): Promise<CardDeck[]> {
  if (!owner.customerId) return []
  const rows = await cardOrderHandles(db, owner.customerId)
  const verified = rows.some((row) => !Number(row.by_account)) && (await isVerified(db, owner.customerId))
  return decksFrom(rows.filter((row) => Number(row.by_account) || verified).map((row) => row.handle))
}

/** Decks that verifying the email address would unlock: paid for under this email, not owned yet. */
export async function cardDecksAwaitingVerification(db: D1, customerId: string): Promise<CardDeck[]> {
  if (!customerId || (await isVerified(db, customerId))) return []
  const rows = await cardOrderHandles(db, customerId)
  const owned = new Set(decksFrom(rows.filter((row) => Number(row.by_account)).map((row) => row.handle)))
  return decksFrom(rows.filter((row) => !Number(row.by_account)).map((row) => row.handle)).filter((deck) => !owned.has(deck))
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
 * Replaces the asked set for one deck. Saved values are card ids, which stay
 * the same when the deck is edited; anything that is not a card of this deck
 * is dropped, so a tampered request can only ever store a valid set.
 * Ownership is the caller's check.
 */
export async function saveCardProgress(
  db: D1,
  customerId: string,
  deck: CardDeck,
  asked: unknown,
  cardIds: ReadonlySet<number>
): Promise<number[]> {
  const clean = [...new Set(Array.isArray(asked) ? asked : [])]
    .filter((n): n is number => Number.isSafeInteger(n) && cardIds.has(n))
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
