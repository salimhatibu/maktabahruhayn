import type { Metadata } from "next"
import Link from "next/link"
import { BookCover } from "@/components/book-cover"
import { PromoStrip } from "@/components/site-header"
import { publishedReadingLists } from "@/lib/reading-lists"

export const metadata: Metadata = {
  title: "Reading Lists",
  description: "Reading lists chosen by scholars and teachers: what to read before your nikah, first books for new Muslims, and more.",
}

export default async function ReadingListsPage() {
  const lists = await publishedReadingLists()
  return (
    <main>
      <PromoStrip />
      <div className="wrap section-pad">
        <header className="reading-lists-head">
          <p className="eyebrow">Chosen by scholars</p>
          <h1 className="serif-title page-title">Reading Lists</h1>
          <p className="muted">
            Short lists of books our scholars and teachers recommend for a stage of life or a subject, each with a note on why.
          </p>
        </header>
        {lists.length ? (
          <ul className="reading-list-index">
            {lists.map((list) => (
              <li key={list.id}>
                <Link href={`/lists/${list.slug}`} className="reading-list-tile">
                  <span className="reading-list-stack" aria-hidden="true">
                    {list.books.slice(0, 3).map((book) => (
                      <span key={book.handle}>
                        <BookCover book={book} />
                      </span>
                    ))}
                  </span>
                  <span className="reading-list-tile-text">
                    <strong className="serif-title">{list.title}</strong>
                    {list.curatorName ? (
                      <span className="muted">
                        Chosen by {list.curatorName}
                        {list.curatorTitle ? `, ${list.curatorTitle}` : ""}
                      </span>
                    ) : null}
                    <span className="small">
                      {list.books.length} book{list.books.length === 1 ? "" : "s"}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <section className="panel empty-state">
            <h2>The first lists are on their way</h2>
            <Link href="/books" className="btn btn-primary">
              Browse All Books
            </Link>
          </section>
        )}
      </div>
    </main>
  )
}
