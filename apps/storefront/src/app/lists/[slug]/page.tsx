import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { cache } from "react"
import { BookCard } from "@/components/book-card"
import { PromoStrip } from "@/components/site-header"
import { publishedReadingList } from "@/lib/reading-lists"

type Props = { params: Promise<{ slug: string }> }

const load = cache((slug: string) => publishedReadingList(slug))

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const list = await load((await params).slug)
  if (!list) return {}
  const by = list.curatorName ? ` Chosen by ${list.curatorName}.` : ""
  return {
    title: list.title,
    description: `${list.intro || `A reading list from Maktabah Ruhayn.`}${by}`.slice(0, 300),
  }
}

export default async function ReadingListPage({ params }: Props) {
  const list = await load((await params).slug)
  if (!list) notFound()
  return (
    <main>
      <PromoStrip />
      <div className="wrap section-pad">
        <nav className="crumbs" aria-label="Breadcrumb">
          <Link href="/lists">Reading Lists</Link>
        </nav>
        <header className="reading-list-header">
          <h1 className="serif-title page-title">{list.title}</h1>
          {list.intro ? <p className="reading-list-intro">{list.intro}</p> : null}
        </header>
        {list.curatorName || list.curatorNote ? (
          <aside className="curator-note">
            {list.curatorNote ? <blockquote dir="auto">{list.curatorNote}</blockquote> : null}
            {list.curatorName ? (
              <p className="curator-name">
                <strong>{list.curatorName}</strong>
                {list.curatorTitle ? <span>{list.curatorTitle}</span> : null}
              </p>
            ) : null}
          </aside>
        ) : null}
        {list.books.length ? (
          <ol className="reading-list-books">
            {list.books.map((book, i) => (
              <li key={book.handle}>
                <BookCard book={book} priority={i < 4} />
                {book.note ? (
                  <p className="reading-list-why" dir="auto">
                    {book.note}
                  </p>
                ) : null}
              </li>
            ))}
          </ol>
        ) : (
          <p className="muted">The books on this list are being restocked. Please check back soon.</p>
        )}
      </div>
    </main>
  )
}
