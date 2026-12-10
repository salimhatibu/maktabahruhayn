import { getReadingList, listReadingLists, type ReadingList } from "@maktabah/db"
import { summaryToCard, withCatalogueRatings } from "./catalogue"
import { db } from "./db"
import { refreshRatesIfStale } from "./pricing"
import { currentRegion } from "./region-context"
import type { CardBook } from "./view-types"

/** A published reading list, its books priced in the visitor's region. */
export type ListView = Omit<ReadingList, "books"> & { books: (CardBook & { note: string | null })[] }

async function priced(lists: ReadingList[]): Promise<ListView[]> {
  return Promise.all(
    lists.map(async (list) => {
      const cards = await withCatalogueRatings(list.books.map(summaryToCard))
      return { ...list, books: cards.map((card, i) => ({ ...card, note: list.books[i].note })) }
    })
  )
}

export async function publishedReadingLists(): Promise<ListView[]> {
  const [database, region] = await Promise.all([db(), currentRegion()])
  await refreshRatesIfStale(database)
  return priced(await listReadingLists(database, { currency: region.currency }))
}

export async function publishedReadingList(slug: string): Promise<ListView | null> {
  const [database, region] = await Promise.all([db(), currentRegion()])
  await refreshRatesIfStale(database)
  const list = await getReadingList(database, slug, region.currency)
  return list ? (await priced([list]))[0] : null
}
