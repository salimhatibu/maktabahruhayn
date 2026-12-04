import type { Metadata } from "next"
import Link from "next/link"
import { redirect } from "next/navigation"
import { LIBRARY_PATH, TAARUF_CARDS_PATH, getLibrary, type LibraryFormat, type LibraryItem } from "@maktabah/db"
import { BookCover } from "@/components/book-cover"
import { getCustomer } from "@/lib/auth"
import { db } from "@/lib/db"
import { ResendVerificationForm } from "../forms"

export const metadata: Metadata = { title: "Digital Products", robots: { index: false, follow: false } }
export const dynamic = "force-dynamic"
export const revalidate = 0

const FORMAT_LABEL: Record<LibraryFormat, string> = {
  pdf: "eBook",
  epub: "eBook",
  audio: "Audiobook",
  video: "Video",
  file: "Download",
  cards: "Cards",
}

const ACTION_LABEL: Record<LibraryFormat, string> = {
  pdf: "Read",
  epub: "Read",
  audio: "Listen",
  video: "Watch",
  file: "Open",
  cards: "Open deck",
}

const hrefFor = (item: LibraryItem) =>
  item.format === "cards" ? TAARUF_CARDS_PATH : `${LIBRARY_PATH}/${encodeURIComponent(item.handle)}`

function progressLabel(item: LibraryItem) {
  if (item.format === "cards" || item.format === "file") return null
  if (!item.lastReadAt || item.percent <= 0) return "New"
  if (item.percent >= 99) return "Finished"
  return `${Math.round(item.percent)}% ${item.format === "audio" ? "listened" : item.format === "video" ? "watched" : "read"}`
}

function Shelf({ items }: { items: LibraryItem[] }) {
  return (
    <ul className="lib-grid">
      {items.map((item) => {
        const progress = progressLabel(item)
        return (
          <li key={item.productId} className="lib-item">
            <Link href={hrefFor(item)} className="lib-cover-link" aria-label={`${ACTION_LABEL[item.format]} ${item.title}`}>
              <BookCover book={{ handle: item.handle, title: item.title, author: item.author, cover: item.thumbnail }} />
              <span className="lib-badge">{FORMAT_LABEL[item.format]}</span>
            </Link>
            <div className="lib-meta">
              <Link href={hrefFor(item)} className="lib-title">
                {item.title}
              </Link>
              {item.author ? <p className="lib-author">{item.author}</p> : null}
              {progress ? (
                <div className="lib-progress" aria-label={progress}>
                  <span className="lib-bar">
                    <span style={{ width: `${Math.min(100, item.percent)}%` }} />
                  </span>
                  <span className="lib-progress-text">{progress}</span>
                </div>
              ) : null}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

export default async function LibraryPage({ searchParams }: { searchParams: Promise<{ verified?: string }> }) {
  const { verified } = await searchParams
  const customer = await getCustomer().catch(() => null)
  if (!customer) redirect(`/account/login?next=${LIBRARY_PATH}`)

  const { items, awaiting } = await getLibrary(await db(), customer.id)
  // Nothing bought, nothing waiting: there is no library to show.
  if (!items.length && !awaiting.length) redirect("/account")

  const current = items.find((item) => item.lastReadAt && item.percent > 0 && item.percent < 99 && item.format !== "cards")

  return (
    <main className="wrap section-pad lib-page">
      <p className="lib-back">
        <Link href="/account">&larr; My Account</Link>
      </p>
      <header className="lib-head">
        <div>
          <p className="hero-kicker">Your library</p>
          <h1 className="serif-title page-title">Digital Products</h1>
          <p className="muted">
            {items.length} {items.length === 1 ? "title" : "titles"} licensed to {customer.email}. Read them here on any
            device; they are not downloadable.
          </p>
        </div>
      </header>

      {verified && items.length ? (
        <p className="form-success" role="status">
          Your email is confirmed. Everything bought with it is now in your library.
        </p>
      ) : null}

      {awaiting.length ? (
        <section className="panel lib-notice" aria-labelledby="lib-verify-title">
          <h2 id="lib-verify-title" className="panel-title">
            {awaiting.length === 1 ? "One more title is" : `${awaiting.length} more titles are`} waiting for you
          </h2>
          <p className="muted">
            {awaiting.map((item) => item.title).join(", ")} {awaiting.length === 1 ? "was" : "were"} bought with{" "}
            <strong>{customer.email}</strong> before you signed in. Confirm the address is yours and{" "}
            {awaiting.length === 1 ? "it opens" : "they open"} here.
          </p>
          <ResendVerificationForm label="Send verification link" />
        </section>
      ) : null}

      {current ? (
        <section className="lib-continue" aria-labelledby="lib-continue-title">
          <Link href={hrefFor(current)} className="lib-continue-cover" tabIndex={-1} aria-hidden="true">
            <BookCover book={{ handle: current.handle, title: current.title, author: current.author, cover: current.thumbnail }} priority />
          </Link>
          <div className="lib-continue-body">
            <p className="lib-eyebrow" id="lib-continue-title">
              Continue {current.format === "audio" ? "listening" : current.format === "video" ? "watching" : "reading"}
            </p>
            <h2 className="lib-continue-title">{current.title}</h2>
            {current.author ? <p className="lib-author">{current.author}</p> : null}
            <div className="lib-progress lib-progress-lg">
              <span className="lib-bar">
                <span style={{ width: `${current.percent}%` }} />
              </span>
              <span className="lib-progress-text">{Math.round(current.percent)}%</span>
            </div>
            <Link href={hrefFor(current)} className="btn btn-primary">
              {ACTION_LABEL[current.format]}
            </Link>
          </div>
        </section>
      ) : null}

      {items.length ? (
        <section aria-labelledby="lib-all-title">
          <h2 id="lib-all-title" className="lib-section-title">
            All titles
          </h2>
          <Shelf items={items} />
        </section>
      ) : null}
    </main>
  )
}
