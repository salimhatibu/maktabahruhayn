import type { Metadata } from "next"
import localFont from "next/font/local"
import Link from "next/link"
import { redirect } from "next/navigation"
import {
  DECK_PRODUCT_HANDLE,
  cardDecksAwaitingVerification,
  getCardProgress,
  getOwnedCardDecks,
  type CardDeck,
} from "@maktabah/db"
import { TaarufCardViewer } from "@/components/taaruf-card-viewer"
import { getCustomer } from "@/lib/auth"
import { db } from "@/lib/db"
import { DECK_TITLES, deckCards, type Card } from "@/lib/taaruf-cards/cards"
import { ResendVerificationForm } from "../forms"

export const metadata: Metadata = { title: "Ta'aruf Cards", robots: { index: false, follow: false } }
export const dynamic = "force-dynamic"
export const revalidate = 0

const script = localFont({
  variable: "--font-script",
  src: "../../fonts/great-vibes-latin.woff2",
  weight: "400",
  display: "swap",
  fallback: ["cursive"],
})

const BUNDLE_HANDLE = "taaruf-cards-bundle"

export default async function TaarufCardsPage() {
  const customer = await getCustomer().catch(() => null)
  if (!customer) {
    redirect("/account/login?next=/account/cards")
  }
  const database = await db()
  const [owned, awaiting] = await Promise.all([
    getOwnedCardDecks(database, { customerId: customer.id }),
    cardDecksAwaitingVerification(database, customer.id),
  ])
  const verifyPanel = awaiting.length ? (
    <section className="tc-verify" aria-labelledby="tc-verify-title">
      <h2 id="tc-verify-title" className="tc-verify-title">Verify your email to unlock your cards</h2>
      <p>
        We found {awaiting.length === 2 ? "both decks" : `the ${DECK_TITLES[awaiting[0]]} deck`} in an order placed as a guest
        with <strong>{customer.email}</strong>. Confirm that this address is yours, using the link we email you, and they
        will appear here.
      </p>
      <ResendVerificationForm label="Email me a verification link" className="tc-verify-form" />
    </section>
  ) : null

  if (!owned.length) {
    return (
      <main className={`tc-page ${script.variable}`}>
        {verifyPanel}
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
      {verifyPanel}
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
