"use server"

import { getOwnedLibraryItem, saveReadingState, type ReadingState } from "@maktabah/db"
import { getCustomer } from "@/lib/auth"
import { db } from "@/lib/db"
import { LIMITS, throttle } from "@/lib/rate-limit"

export type ReadingStateResult = { ok: true; state: ReadingState } | { ok: false; error: string }

/**
 * Saves the reader's place and bookmarks in one book. Only the signed-in
 * owner can write it, checked against paid orders on every call; the values
 * are cleaned in saveReadingState, so a tampered request stores nothing else.
 */
export async function saveReadingStateAction(productId: unknown, state: unknown): Promise<ReadingStateResult> {
  if (typeof productId !== "string" || !productId || productId.length > 100 || !state || typeof state !== "object") {
    return { ok: false, error: "Your place could not be saved." }
  }
  const customer = await getCustomer().catch(() => null)
  if (!customer) return { ok: false, error: "Please sign in again." }
  const limited = await throttle("library_progress", LIMITS.libraryProgress.ip, { ...LIMITS.libraryProgress.key, key: customer.id })
  if (limited) return { ok: false, error: limited }
  const database = await db()
  const item = await getOwnedLibraryItem(database, customer.id, productId)
  if (!item || item.productId !== productId) return { ok: false, error: "This title is not in your library." }
  return { ok: true, state: await saveReadingState(database, customer.id, item.productId, state as Record<string, unknown>) }
}
