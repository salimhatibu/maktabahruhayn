"use server"

import { getOwnedCardDecks, isCardDeck, saveCardProgress } from "@maktabah/db"
import { getCustomer } from "@/lib/auth"
import { db } from "@/lib/db"
import { LIMITS, throttle } from "@/lib/rate-limit"
import { deckSize } from "@/lib/taaruf-cards/cards"

export type CardProgressResult = { ok: true; asked: number[] } | { ok: false; error: string }

/**
 * Saves which cards of one deck the reader has marked as asked. Only the
 * signed-in owner of the deck can write it; the numbers are re-validated
 * against the deck so nothing else can be stored.
 */
export async function saveCardProgressAction(deck: unknown, asked: unknown): Promise<CardProgressResult> {
  if (!isCardDeck(deck) || !Array.isArray(asked) || asked.length > 500) {
    return { ok: false, error: "That progress could not be saved." }
  }
  const customer = await getCustomer().catch(() => null)
  if (!customer) {
    return { ok: false, error: "Please sign in again." }
  }
  const limited = await throttle("card_progress", LIMITS.cardProgress.ip, { ...LIMITS.cardProgress.key, key: customer.id })
  if (limited) {
    return { ok: false, error: limited }
  }
  const database = await db()
  const owned = await getOwnedCardDecks(database, { customerId: customer.id, email: customer.email })
  if (!owned.includes(deck)) {
    return { ok: false, error: "This deck is not on your account." }
  }
  return { ok: true, asked: await saveCardProgress(database, customer.id, deck, asked, deckSize(deck)) }
}
