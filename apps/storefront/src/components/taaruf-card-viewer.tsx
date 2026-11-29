"use client"

import Link from "next/link"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { CardDeck } from "@maktabah/db"
import { saveCardProgressAction } from "@/app/actions/cards"
import type { Card } from "@/lib/taaruf-cards/cards"

type Props = {
  decks: Partial<Record<CardDeck, Card[]>>
  titles: Record<CardDeck, string>
  productHandles: Record<CardDeck, string>
  progress: Record<CardDeck, number[]>
  licensee: { name: string; email: string }
}

const DECKS: CardDeck[] = ["him", "her"]
const ALL = "all"
const SAVE_DELAY_MS = 800
const lastCardKey = (deck: CardDeck) => `taaruf-cards:last:${deck}`
const LAST_DECK_KEY = "taaruf-cards:deck"

const pad = (n: number) => String(n).padStart(2, "0")

/** Steps the back's text down for the longest cards, so it never overflows. */
function backSize(card: Card) {
  const length = card.question.length + card.when.length + card.tip.length
  if (length > 210) return "is-long"
  if (length > 150) return "is-mid"
  return ""
}

/** Steps the question down so long ones still fit the card. */
function questionSize(text: string) {
  if (text.length > 120) return "is-xlong"
  if (text.length > 90) return "is-long"
  if (text.length > 60) return "is-mid"
  return ""
}

const LEAF = "M0 0 C5 -9 15 -9 17 0 C15 9 5 9 0 0Z"

function Sprig({ className }: { className?: string }) {
  const leaves: [number, number, number, string][] = [
    [30, 10, -150, "#f0527a"],
    [44, 22, -110, "#ff8fab"],
    [40, 38, -60, "#d42a50"],
    [56, 34, -130, "#ffb3c6"],
    [62, 50, -80, "#e8436b"],
    [24, 26, 170, "#ff8fab"],
  ]
  return (
    <svg className={className} viewBox="0 0 90 80" aria-hidden="true" focusable="false">
      <path d="M86 76 C70 60 52 42 38 26 C30 17 26 12 18 6" fill="none" stroke="#6e3346" strokeWidth="1.6" strokeLinecap="round" />
      {leaves.map(([x, y, rotate, fill], i) => (
        <path key={i} d={LEAF} fill={fill} transform={`translate(${x} ${y}) rotate(${rotate})`} />
      ))}
    </svg>
  )
}

function FloatingLeaves() {
  const spots: [string, string, number, string, number][] = [
    ["6%", "18%", 30, "#ff8fab", 1.4],
    ["88%", "12%", -40, "#f0527a", 1.1],
    ["12%", "72%", 120, "#ffb3c6", 1.6],
    ["84%", "64%", 200, "#e8436b", 1.2],
    ["48%", "92%", 80, "#ff8fab", 1],
    ["70%", "36%", -100, "#ffb3c6", 0.9],
  ]
  return (
    <div className="tc-bg-leaves" aria-hidden="true">
      {spots.map(([left, top, rotate, fill, scale], i) => (
        <svg key={i} style={{ left, top, transform: `rotate(${rotate}deg) scale(${scale})` }} viewBox="-2 -10 22 20">
          <path d={LEAF} fill={fill} />
        </svg>
      ))}
    </div>
  )
}

function Watermark({ text }: { text: string }) {
  return (
    <div className="tc-watermark" aria-hidden="true">
      {Array.from({ length: 18 }, (_, i) => (
        <span key={i}>{text}</span>
      ))}
    </div>
  )
}

export function TaarufCardViewer({ decks, titles, productHandles, progress, licensee }: Props) {
  const owned = DECKS.filter((deck) => decks[deck]?.length)
  const [deck, setDeck] = useState<CardDeck>(owned[0])
  const [section, setSection] = useState(ALL)
  const [hideAsked, setHideAsked] = useState(false)
  const [flipped, setFlipped] = useState(false)
  const [asked, setAsked] = useState<Record<CardDeck, Set<number>>>(() => ({
    him: new Set(progress.him),
    her: new Set(progress.her),
  }))
  const [current, setCurrent] = useState<Record<CardDeck, number>>({ him: 1, her: 1 })
  const [saveError, setSaveError] = useState<string | null>(null)
  const timers = useRef<Partial<Record<CardDeck, ReturnType<typeof setTimeout>>>>({})
  const pending = useRef<Partial<Record<CardDeck, number[]>>>({})
  const touchStart = useRef<{ x: number; y: number } | null>(null)

  const cards = useMemo(() => decks[deck] || [], [decks, deck])
  const askedHere = asked[deck]

  // Restore the last deck and card after mount, so the server render matches.
  useEffect(() => {
    try {
      const savedDeck = localStorage.getItem(LAST_DECK_KEY)
      if ((savedDeck === "him" || savedDeck === "her") && decks[savedDeck]?.length) setDeck(savedDeck)
      const restored = { him: 1, her: 1 }
      for (const d of DECKS) {
        const n = Number(localStorage.getItem(lastCardKey(d)))
        if (Number.isInteger(n) && n >= 1 && n <= (decks[d]?.length || 0)) restored[d] = n
      }
      setCurrent(restored)
    } catch {
      // Storage can be unavailable (private mode); start from the first card.
    }
  }, [decks])

  useEffect(() => {
    try {
      localStorage.setItem(LAST_DECK_KEY, deck)
      localStorage.setItem(lastCardKey(deck), String(current[deck]))
    } catch {
      // Not remembered, which is fine.
    }
  }, [deck, current])

  const sections = useMemo(() => {
    const counts = new Map<string, number>()
    for (const card of cards) counts.set(card.section, (counts.get(card.section) || 0) + 1)
    return [...counts.entries()]
  }, [cards])

  const visible = useMemo(
    () => cards.filter((card) => (section === ALL || card.section === section) && (!hideAsked || !askedHere.has(card.n))),
    [cards, section, hideAsked, askedHere]
  )

  const position = Math.max(0, visible.findIndex((card) => card.n === current[deck]))
  const card = visible[position] as Card | undefined

  // Keep the current card inside the filtered view.
  useEffect(() => {
    if (visible.length && !visible.some((c) => c.n === current[deck])) {
      setCurrent((prev) => ({ ...prev, [deck]: visible[0].n }))
    }
  }, [visible, current, deck])

  const go = useCallback(
    (step: number) => {
      if (!visible.length) return
      const next = visible[(position + step + visible.length) % visible.length]
      setFlipped(false)
      setCurrent((prev) => ({ ...prev, [deck]: next.n }))
    },
    [visible, position, deck]
  )

  const flush = useCallback(async (d: CardDeck) => {
    const list = pending.current[d]
    if (!list) return
    delete pending.current[d]
    const result = await saveCardProgressAction(d, list).catch(() => ({ ok: false as const, error: "Progress could not be saved." }))
    setSaveError(result.ok ? null : result.error)
  }, [])

  const queueSave = useCallback(
    (d: CardDeck, set: Set<number>) => {
      pending.current[d] = [...set]
      clearTimeout(timers.current[d])
      timers.current[d] = setTimeout(() => void flush(d), SAVE_DELAY_MS)
    },
    [flush]
  )

  useEffect(() => {
    const saveNow = () => {
      for (const d of DECKS) {
        if (pending.current[d]) {
          clearTimeout(timers.current[d])
          void flush(d)
        }
      }
    }
    window.addEventListener("pagehide", saveNow)
    return () => {
      window.removeEventListener("pagehide", saveNow)
      saveNow()
    }
  }, [flush])

  const toggleAsked = () => {
    if (!card) return
    const next = new Set(askedHere)
    const marking = !next.has(card.n)
    if (marking) next.add(card.n)
    else next.delete(card.n)
    setAsked((prev) => ({ ...prev, [deck]: next }))
    queueSave(deck, next)
    // With asked cards hidden, the one just marked leaves the view: move on.
    if (marking && hideAsked && visible.length > 1) {
      const following = visible[(position + 1) % visible.length]
      setFlipped(false)
      setCurrent((prev) => ({ ...prev, [deck]: following.n }))
    }
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return
      if (event.key === "ArrowRight") {
        event.preventDefault()
        go(1)
      } else if (event.key === "ArrowLeft") {
        event.preventDefault()
        go(-1)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [go])

  const switchDeck = (d: CardDeck) => {
    setDeck(d)
    setSection(ALL)
    setFlipped(false)
  }

  const onTouchStart = (event: React.TouchEvent) => {
    const touch = event.touches[0]
    touchStart.current = { x: touch.clientX, y: touch.clientY }
  }
  const onTouchEnd = (event: React.TouchEvent) => {
    const start = touchStart.current
    touchStart.current = null
    if (!start) return
    const touch = event.changedTouches[0]
    const dx = touch.clientX - start.x
    const dy = touch.clientY - start.y
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.3) {
      event.preventDefault()
      go(dx < 0 ? 1 : -1)
    }
  }

  const block = (event: React.SyntheticEvent) => event.preventDefault()
  const license = `Licensed to ${licensee.name} · ${licensee.email}`
  const deckLabel = titles[deck].toUpperCase()
  const askedCount = askedHere.size
  const total = cards.length

  return (
    <div className="tc-viewer" onContextMenu={block} onCopy={block} onCut={block} onDragStart={block}>
      <FloatingLeaves />
      <header className="tc-head">
        <p className="tc-wordmark">
          <span className="tc-script">Ta&rsquo;aruf</span>
          <span className="tc-caps">Cards</span>
        </p>
        <nav className="tc-tabs" aria-label="Decks">
          {DECKS.map((d) =>
            decks[d]?.length ? (
              <button
                key={d}
                type="button"
                className={`tc-tab${d === deck ? " is-active" : ""}`}
                aria-pressed={d === deck}
                onClick={() => switchDeck(d)}
              >
                {titles[d]}
              </button>
            ) : (
              <Link key={d} className="tc-tab is-locked" href={`/books/${productHandles[d]}`}>
                {titles[d]} <span className="tc-tab-get">Get</span>
              </Link>
            )
          )}
        </nav>
      </header>

      <div className="tc-controls">
        <label className="tc-select">
          <span className="tc-sr">Section</span>
          <select
            value={section}
            onChange={(event) => {
              setSection(event.target.value)
              setFlipped(false)
            }}
          >
            <option value={ALL}>All sections ({total})</option>
            {sections.map(([name, count]) => (
              <option key={name} value={name}>
                {name} ({count})
              </option>
            ))}
          </select>
        </label>
        <label className="tc-check">
          <input type="checkbox" checked={hideAsked} onChange={(event) => setHideAsked(event.target.checked)} />
          Hide asked
        </label>
      </div>

      <div className="tc-progress" aria-label={`${askedCount} of ${total} asked`}>
        <div className="tc-progress-bar">
          <span style={{ width: `${total ? (askedCount / total) * 100 : 0}%` }} />
        </div>
        <p className="tc-progress-text">
          {askedCount} of {total} asked
        </p>
      </div>

      {card ? (
        <>
          <div className="tc-stage" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
            <div
              className={`tc-card${flipped ? " is-flipped" : ""}`}
              role="button"
              tabIndex={0}
              aria-pressed={flipped}
              aria-label={flipped ? "Show the question" : "Show when to ask and the tip"}
              onClick={() => setFlipped((f) => !f)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault()
                  setFlipped((f) => !f)
                }
              }}
            >
              <div className="tc-face tc-front" aria-hidden={flipped}>
                <Watermark text={licensee.name} />
                <Sprig className="tc-sprig" />
                <p className="tc-kicker">
                  {deckLabel} · {card.section.toUpperCase()}
                </p>
                <p className="tc-number">{pad(card.n)}</p>
                <p className={`tc-question ${questionSize(card.question)}`}>{card.question}</p>
                {card.bothAsk ? <span className="tc-pill">Both ask</span> : null}
                <p className="tc-hint">Tap for the tip</p>
                <p className="tc-license">{license}</p>
              </div>
              <div className={`tc-face tc-back ${backSize(card)}`} aria-hidden={!flipped}>
                <Watermark text={licensee.name} />
                <p className="tc-back-brand">Maktabah Ruhayn</p>
                <div className="tc-back-tree">
                  {/* eslint-disable-next-line @next/next/no-img-element -- a fixed decorative image, not worth the optimiser */}
                  <img src="/taaruf/tree-back.webp" alt="" width={760} height={520} draggable={false} />
                </div>
                <div className="tc-back-body">
                  <p className="tc-back-kicker">
                    {pad(card.n)} · {card.section}
                  </p>
                  <p className="tc-back-question">{card.question}</p>
                  <div className="tc-back-divider" aria-hidden="true">
                    <svg viewBox="-1 -6 19 12">
                      <path d="M0 0 C5 -9 15 -9 17 0 C15 9 5 9 0 0Z" />
                    </svg>
                  </div>
                  <p className="tc-label">When</p>
                  <p className="tc-back-text">{card.when}</p>
                  <p className="tc-label">Tip</p>
                  <p className="tc-back-text">{card.tip}</p>
                </div>
                <div className="tc-back-foot">
                  <span className="tc-back-arabic" lang="ar" dir="rtl">تعارف</span>
                  <span className="tc-back-script">Ta&lsquo;aruf</span>
                  <span className="tc-back-deck">Cards · {deck === "him" ? "Him" : "Her"}</span>
                  <p className="tc-license">{license}</p>
                </div>
              </div>
            </div>
          </div>

          <div className="tc-nav">
            <button type="button" className="tc-round" onClick={() => go(-1)} aria-label="Previous card">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5 8 12l7 7" /></svg>
            </button>
            <p className="tc-count">
              {position + 1} / {visible.length}
            </p>
            <button type="button" className="tc-round" onClick={() => go(1)} aria-label="Next card">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>
            </button>
          </div>

          <div className="tc-mark-row">
            <button
              type="button"
              className={`tc-mark${askedHere.has(card.n) ? " is-asked" : ""}`}
              aria-pressed={askedHere.has(card.n)}
              onClick={toggleAsked}
            >
              {askedHere.has(card.n) ? "✓ Asked" : "Mark as asked"}
            </button>
          </div>
          {saveError ? <p className="tc-error" role="status">{saveError}</p> : null}
        </>
      ) : (
        <div className="tc-empty">
          <p>Every card in this view is marked as asked.</p>
          <button type="button" className="tc-btn" onClick={() => setHideAsked(false)}>
            Show asked cards
          </button>
        </div>
      )}

      <footer className="tc-foot">Maktabah Ruhayn Publishers · Please don&rsquo;t share your account</footer>
    </div>
  )
}
