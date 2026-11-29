import type { Metadata } from "next"
import { Great_Vibes } from "next/font/google"
import Link from "next/link"
import { redirect } from "next/navigation"
import { DECK_PRODUCT_HANDLE, getCardProgress, getOwnedCardDecks, type CardDeck } from "@maktabah/db"
import { TaarufCardViewer } from "@/components/taaruf-card-viewer"
import { getCustomer } from "@/lib/auth"
import { db } from "@/lib/db"
import { DECK_TITLES, deckCards, type Card } from "@/lib/taaruf-cards/cards"

export const metadata: Metadata = { title: "Ta'aruf Cards", robots: { index: false, follow: false } }
export const dynamic = "force-dynamic"
export const revalidate = 0

const script = Great_Vibes({ variable: "--font-script", subsets: ["latin"], weight: "400", display: "swap" })

const BUNDLE_HANDLE = "taaruf-cards-bundle"

export default async function TaarufCardsPage() {
  const customer = await getCustomer().catch(() => null)
  if (!customer) {
    redirect("/account/login?next=/account/cards")
  }
  const database = await db()
  const owned = await getOwnedCardDecks(database, { customerId: customer.id, email: customer.email })

  if (!owned.length) {
    return (
      <main className={`tc-page ${script.variable}`}>
        <section className="tc-locked">
          <p className="tc-wordmark">
            <span className="tc-script">Ta&rsquo;aruf</span>
            <span className="tc-caps">Cards</span>
          </p>
          <h1 className="tc-locked-title">Unlock Ta&rsquo;aruf Cards</h1>
          <p className="tc-locked-text">
            Question cards for the meetings before marriage: what to ask, when to ask it, and what to listen for. Read
            them here, on any device, once you have bought a deck with this account&rsquo;s email address.
          </p>
          <div className="tc-locked-actions">
            <Link className="tc-btn tc-btn-solid" href={`/books/${BUNDLE_HANDLE}`}>
              Get both decks
            </Link>
            <Link className="tc-btn" href={`/books/${DECK_PRODUCT_HANDLE.him}`}>
              For Him
            </Link>
            <Link className="tc-btn" href={`/books/${DECK_PRODUCT_HANDLE.her}`}>
              For Her
            </Link>
          </div>
          <p className="tc-locked-note">
            Bought as a guest? Sign in or register with the email address you used at checkout, and your cards will
            appear here. <Link href="/account">Back to My Account</Link>
          </p>
        </section>
      </main>
    )
  }

  const progress = await getCardProgress(database, customer.id)
  // Only the decks this reader owns leave the server.
  const decks = {} as Partial<Record<CardDeck, Card[]>>
  for (const deck of owned) decks[deck] = deckCards(deck)
  const name = [customer.first_name, customer.last_name].filter((part) => part?.trim()).join(" ").trim() || customer.email

  return (
    <main className={`tc-page ${script.variable}`}>
      <TaarufCardViewer
        decks={decks}
        titles={DECK_TITLES}
        productHandles={DECK_PRODUCT_HANDLE}
        progress={{ him: owned.includes("him") ? progress.him : [], her: owned.includes("her") ? progress.her : [] }}
        licensee={{ name, email: customer.email }}
      />
    </main>
  )
}
