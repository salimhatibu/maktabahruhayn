import { listBooks, listReadingLists, type BookSummary } from "@maktabah/db"
import { NextResponse, type NextRequest } from "next/server"
import { siteUrl } from "@/lib/config"
import { db } from "@/lib/db"

/**
 * GET /api/catalogue?books=a,b&lists=x,y&currency=kes
 *
 * The public details of published books and reading lists, by handle and
 * slug: title, author, cover and price. Arruhayn uses it to show the books its
 * scholars recommend. Drafts and books off sale are never returned.
 */
const HANDLE = /^[a-z0-9][a-z0-9-]{0,119}$/

const absolute = (url: string | null) => (url && url.startsWith("/") ? `${siteUrl()}${url}` : url)

const publicBook = (book: BookSummary) => ({
  handle: book.handle,
  title: book.title,
  author: book.author,
  cover: absolute(book.thumbnail),
  url: `${siteUrl()}/books/${book.handle}`,
  price: book.priceMinor ? { amount: book.priceMinor / 100, currency: book.currency } : null,
})

const listParam = (value: string | null) =>
  [...new Set((value ?? "").split(",").map((s) => s.trim().toLowerCase()))].filter((s) => HANDLE.test(s)).slice(0, 20)

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams
  const handles = listParam(params.get("books"))
  const slugs = listParam(params.get("lists"))
  const currency = /^[a-z]{3}$/i.test(params.get("currency") ?? "") ? params.get("currency")!.toLowerCase() : undefined
  const database = await db()
  const [books, lists] = await Promise.all([
    handles.length ? listBooks(database, { handle: handles, currency, limit: 20 }).then((r) => r.books) : [],
    slugs.length ? listReadingLists(database, { slugs, currency }) : [],
  ])
  return NextResponse.json(
    {
      books: books.map(publicBook),
      lists: lists.map((list) => ({
        slug: list.slug,
        title: list.title,
        url: `${siteUrl()}/lists/${list.slug}`,
        curator: list.curatorName,
        books: list.books.slice(0, 12).map(publicBook),
      })),
    },
    { headers: { "cache-control": "public, max-age=600" } }
  )
}
