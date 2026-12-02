import type { CardDeck } from "@maktabah/db"
import data from "./cards.json"

/**
 * Ta'aruf Cards content. Server-only by use: only the cards page imports it,
 * and it passes a client component just the decks the reader has paid for.
 * Never move this into public/ or the media bucket, and never import it from
 * a client component, or every visitor's bundle would carry both decks.
 */
export type Card = {
  /**
   * Stable across edits to the deck: saved progress refers to cards by id, so
   * adding, removing or reordering cards never moves anyone's "asked" marks.
   * Cards from the first edition keep their original number as their id.
   */
  id: number
  /** 1-based position in the deck, as printed on the card. */
  n: number
  section: string
  question: string
  when: string
  tip: string
  bothAsk: boolean
}

type RawCard = { id: number; s: string; q: string; w: string; t: string; b?: number }

const raw = data as Record<CardDeck, RawCard[]>

const toCards = (cards: RawCard[]): Card[] =>
  cards.map((card, index) => ({
    id: card.id,
    n: index + 1,
    section: card.s,
    question: card.q,
    when: card.w,
    tip: card.t,
    bothAsk: card.b === 1,
  }))

export const DECK_TITLES: Record<CardDeck, string> = { him: "For Him", her: "For Her" }

export function deckCards(deck: CardDeck): Card[] {
  return toCards(raw[deck])
}

export function deckSize(deck: CardDeck): number {
  return raw[deck].length
}

/** The card ids of a deck, for checking saved progress. */
export function deckIds(deck: CardDeck): Set<number> {
  return new Set(raw[deck].map((card) => card.id))
}
