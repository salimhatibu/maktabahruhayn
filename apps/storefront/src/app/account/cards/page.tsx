import type { Metadata } from "next"
import localFont from "next/font/local"
import Link from "next/link"
import {
  DECK_PRODUCT_HANDLE,
  cardDecksAwaitingVerification,
  getCardProgress,
  getOwnedCardDecks,
  type CardDeck,
} from "@maktabah/db"
import { AddToCartButton } from "@/components/add-to-cart-button"
import { TaarufCardViewer } from "@/components/taaruf-card-viewer"
import { FloatingLeaves, Sprig } from "@/components/taaruf-ornaments"
import { getCustomer } from "@/lib/auth"
import { getCatalogueBook } from "@/lib/catalogue"
import { db } from "@/lib/db"
import { formatMoney } from "@/lib/format"
import { getSiteConfig, whatsappLink } from "@/lib/site-config"
import { DECK_TITLES, deckCards, deckSize, type Card } from "@/lib/taaruf-cards/cards"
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
const NEXT = "/account/cards"
const LEAF = "M0 0 C5 -9 15 -9 17 0 C15 9 5 9 0 0Z"

type Offer = {
  key: CardDeck | "both"
  handle: string
  title: string
  count: number
  line: string
  price: { amount: number; currency: string } | null
  variantId: string | null
}

/** The three products, priced in the shopper's currency from the catalogue. */
async function offers(): Promise<Offer[]> {
  const [him, her, both] = await Promise.all(
    [DECK_PRODUCT_HANDLE.him, DECK_PRODUCT_HANDLE.her, BUNDLE_HANDLE].map((handle) => getCatalogueBook(handle).catch(() => null))
  )
  const priced = (book: Awaited<ReturnType<typeof getCatalogueBook>>) => {
    const format = book?.formats[0]
    return {
      price: format?.price ? { amount: format.price.amount, currency: format.price.currency } : null,
      variantId: format?.variantId ?? null,
    }
  }
  return [
    { key: "him", handle: DECK_PRODUCT_HANDLE.him, title: "For Him", count: deckSize("him"), line: "For a brother preparing to propose.", ...priced(him) },
    { key: "her", handle: DECK_PRODUCT_HANDLE.her, title: "For Her", count: deckSize("her"), line: "For a sister considering a proposal.", ...priced(her) },
    { key: "both", handle: BUNDLE_HANDLE, title: "Both decks", count: deckSize("him") + deckSize("her"), line: "Both sides of the conversation.", ...priced(both) },
  ]
}

function SampleStack() {
  return (
    <div className="tc-stack" aria-hidden="true">
      <div className="tc-mock tc-mock-back">
        <span className="tc-mock-script">For Her</span>
      </div>
      <div className="tc-mock tc-mock-mid">
        <span className="tc-mock-script">For Him</span>
      </div>
      <div className="tc-mock tc-mock-front">
        <Sprig className="tc-mock-sprig" />
        <span className="tc-mock-kicker">Sample · Getting to know</span>
        <span className="tc-mock-number">01</span>
        <span className="tc-mock-question">What does a peaceful home look like to you?</span>
        <span className="tc-mock-hint">Tap for the tip</span>
      </div>
    </div>
  )
}

function Icon({ name }: { name: "phone" | "user" | "devices" | "mail" | "lock" }) {
  const paths = {
    phone: <path d="M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm3 17h2" />,
    user: <path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 9a7 7 0 0 1 14 0" />,
    devices: <path d="M3 5h13v9H3zM1 18h17M18 9h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-3a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1Z" />,
    mail: <path d="M3 6h18v12H3zM3 7l9 6 9-6" />,
    lock: <path d="M6 11h12v10H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" />,
  }
  return (
    <svg className="tc-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {paths[name]}
    </svg>
  )
}

function HowItWorks() {
  return (
    <section className="tc-how" aria-labelledby="tc-how-title">
      <h2 id="tc-how-title" className="tc-section-title">How it works</h2>
      <ol className="tc-steps">
        <li>
          <Icon name="phone" />
          <strong>Buy with M-Pesa</strong>
          <span>Choose a deck and pay in a minute at checkout.</span>
        </li>
        <li>
          <Icon name="user" />
          <strong>Sign in</strong>
          <span>Use the same email address you gave at checkout.</span>
        </li>
        <li>
          <Icon name="devices" />
          <strong>Read on any device</strong>
          <span>Flip each card for when to ask it and what to listen for.</span>
        </li>
      </ol>
      <p className="tc-privacy">
        <Icon name="lock" />
        Watermarked to your account. Please don&rsquo;t share.
      </p>
    </section>
  )
}

function DeckChooser({ items, owned, awaiting }: { items: Offer[]; owned: CardDeck[]; awaiting: CardDeck[] }) {
  const single = items.find((item) => item.key === "him")?.price
  return (
    <section className="tc-decks" aria-labelledby="tc-decks-title">
      <h2 id="tc-decks-title" className="tc-section-title">Choose your deck</h2>
      <div className="tc-deck-grid">
        {items.map((item) => {
          const decks: CardDeck[] = item.key === "both" ? ["him", "her"] : [item.key]
          const isOwned = decks.every((deck) => owned.includes(deck))
          const isWaiting = !isOwned && decks.every((deck) => owned.includes(deck) || awaiting.includes(deck))
          const saving =
            item.key === "both" && single && item.price && single.currency === item.price.currency
              ? single.amount * 2 - item.price.amount
              : 0
          return (
            <article key={item.key} className={`tc-deck${item.key === "both" ? " is-featured" : ""}`}>
              {item.key === "both" ? <span className="tc-ribbon">Best value</span> : null}
              <p className="tc-deck-script">{item.title}</p>
              <p className="tc-deck-count">{item.count} questions</p>
              <p className="tc-deck-line">{item.line}</p>
              <p className="tc-deck-price">
                {item.price ? formatMoney(item.price.amount, item.price.currency) : " "}
                {saving > 0 && item.price ? (
                  <span className="tc-deck-saving">Save {formatMoney(saving, item.price.currency)}</span>
                ) : null}
              </p>
              {isOwned ? (
                <Link className="tc-btn tc-btn-solid" href={NEXT}>
                  Open deck
                </Link>
              ) : isWaiting ? (
                <span className="tc-deck-status">In your order: confirm your email to open</span>
              ) : item.variantId && item.price ? (
                <AddToCartButton variantId={item.variantId} label="Add to cart" className="tc-btn tc-btn-solid" />
              ) : (
                <Link className="tc-btn tc-btn-solid" href={`/books/${item.handle}`}>
                  View deck
                </Link>
              )}
              <Link className="tc-deck-link" href={`/books/${item.handle}`}>
                See what&rsquo;s inside
              </Link>
            </article>
          )
        })}
      </div>
    </section>
  )
}

export default async function TaarufCardsPage() {
  const customer = await getCustomer().catch(() => null)
  const database = await db()
  const [owned, awaiting] = customer
    ? await Promise.all([
        getOwnedCardDecks(database, { customerId: customer.id }),
        cardDecksAwaitingVerification(database, customer.id),
      ])
    : [[] as CardDeck[], [] as CardDeck[]]

  const verifyNotice =
    customer && !customer.email_verified ? (
      <aside className="tc-notice" aria-labelledby="tc-notice-title">
        <span className="tc-notice-icon">
          <Icon name="mail" />
        </span>
        <div className="tc-notice-body">
          <h2 id="tc-notice-title" className="tc-notice-title">Confirm your email so we can match your purchases</h2>
          <p>
            {awaiting.length ? (
              <>
                Your {awaiting.length === 2 ? "For Him and For Her decks are" : `${DECK_TITLES[awaiting[0]]} deck is`} waiting in
                an order placed with <strong>{customer.email}</strong>. Confirm it&rsquo;s yours and the cards will open here.
              </>
            ) : (
              <>
                Anything you bought with <strong>{customer.email}</strong> before signing in will appear here once you confirm
                it.
              </>
            )}
          </p>
          <ResendVerificationForm label="Send verification link" className="tc-notice-form" />
        </div>
      </aside>
    ) : null

  if (customer && owned.length) {
    const progress = await getCardProgress(database, customer.id)
    // Only the decks this reader owns leave the server.
    const decks = {} as Partial<Record<CardDeck, Card[]>>
    for (const deck of owned) decks[deck] = deckCards(deck)
    const name = [customer.first_name, customer.last_name].filter((part) => part?.trim()).join(" ").trim() || customer.email
    return (
      <main className={`tc-page ${script.variable}`}>
        {awaiting.length ? <div className="tc-notice-wrap">{verifyNotice}</div> : null}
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

  const [items, site] = await Promise.all([offers(), getSiteConfig().catch(() => null)])
  const whatsapp = site ? whatsappLink(site.business.whatsapp, "Assalamu alaikum, I have a question about Ta'aruf Cards") : null

  return (
    <main className={`tc-page tc-landing ${script.variable}`}>
      <FloatingLeaves />
      <div className="tc-falling" aria-hidden="true">
        {Array.from({ length: 9 }, (_, i) => (
          <svg
            key={i}
            viewBox="-2 -10 22 20"
            style={{ left: `${(i * 37 + 7) % 100}%`, animationDelay: `${i * -2.3}s`, animationDuration: `${14 + (i % 4) * 3}s` }}
          >
            <path d={LEAF} />
          </svg>
        ))}
      </div>

      <div className="tc-shell">
        {verifyNotice}

        <section className="tc-hero">
          <div className="tc-hero-copy">
            <h1 className="tc-wordmark">
              <span className="tc-script">Ta&rsquo;aruf</span>
              <span className="tc-caps">Cards</span>
            </h1>
            <p className="tc-promise">Thoughtful questions to ask before you say yes.</p>
            <p className="tc-lede">
              {deckSize("him") + deckSize("her")} question cards for the meetings before marriage, arranged by section. Each
              one tells you when to ask it and what to listen for, so nothing important is left unsaid.
            </p>
            {customer ? null : (
              <div className="tc-signin">
                <p className="tc-signin-title">Already bought a deck?</p>
                <div className="tc-signin-actions">
                  <Link className="tc-btn tc-btn-solid" href={`/account/login?next=${NEXT}`}>
                    Sign in to read
                  </Link>
                  <Link className="tc-btn" href={`/account/register?next=${NEXT}`}>
                    Create an account
                  </Link>
                </div>
                <p className="tc-signin-note">Use the email address you gave at checkout.</p>
              </div>
            )}
          </div>
          <SampleStack />
        </section>

        <DeckChooser items={items} owned={owned} awaiting={awaiting} />
        <HowItWorks />

        <p className="tc-help">
          Questions about your order?{" "}
          {whatsapp ? (
            <a href={whatsapp} target="_blank" rel="noopener noreferrer">
              Message us on WhatsApp
            </a>
          ) : (
            <Link href="/help">Visit the help centre</Link>
          )}
          {customer ? (
            <>
              {" "}
              · <Link href="/account">Back to My Account</Link>
            </>
          ) : null}
        </p>
        <p className="tc-foot">Maktabah Ruhayn Publishers</p>
      </div>
    </main>
  )
}
