"use client"

import Link from "next/link"
import { useCallback, useEffect, useRef, useState } from "react"
import { saveReadingStateAction } from "@/app/actions/library"
import { EpubEngine } from "./epub-engine"
import { MediaEngine } from "./media-engine"
import { PdfEngine } from "./pdf-engine"
import { DEFAULT_SETTINGS, type EngineHandle, type ReaderPosition, type ReaderSettings, type TocEntry } from "./types"

type Bookmark = { location: string; label: string; createdAt: string }

export type ReaderBook = {
  productId: string
  title: string
  author: string | null
  cover: string | null
  format: "pdf" | "epub" | "audio" | "video" | "file"
  src: string
}

type Props = {
  book: ReaderBook
  initial: { location: string; percent: number; bookmarks: Bookmark[] }
  licensee: { name: string; email: string }
}

const LIBRARY = "/account/library"
const SETTINGS_KEY = "mr-reader-settings"

type IconName = "back" | "list" | "bookmark" | "bookmarked" | "type" | "expand" | "close" | "prev" | "next"

function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, React.ReactNode> = {
    back: <path d="M15 18l-6-6 6-6" />,
    list: <path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" />,
    bookmark: <path d="M6 3h12v18l-6-4.5L6 21z" />,
    bookmarked: <path d="M6 3h12v18l-6-4.5L6 21z" fill="currentColor" />,
    type: <path d="M4 20l5-14 5 14M6 15h6M15 20l3-8 3 8M16 17.5h4" />,
    expand: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
    close: <path d="M6 6l12 12M18 6L6 18" />,
    prev: <path d="M15 18l-6-6 6-6" />,
    next: <path d="M9 18l6-6-6-6" />,
  }
  return (
    <svg className="rd-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {paths[name]}
    </svg>
  )
}

function readSettings(): ReaderSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") as Partial<ReaderSettings>
    return { ...DEFAULT_SETTINGS, ...saved }
  } catch {
    return DEFAULT_SETTINGS
  }
}

/** A faint repeated line naming the licensee, over every page; screenshots carry it. */
function Watermark({ licensee }: { licensee: Props["licensee"] }) {
  const line = `Licensed to ${licensee.name} · ${licensee.email}`
  return (
    <div className="rd-watermark" aria-hidden="true">
      <div className="rd-watermark-inner">
        {Array.from({ length: 24 }, (_, i) => (
          <span key={i}>{line}</span>
        ))}
      </div>
    </div>
  )
}

export function Reader({ book, initial, licensee }: Props) {
  const isBook = book.format === "pdf" || book.format === "epub"
  const [settings, setSettings] = useState<ReaderSettings>(DEFAULT_SETTINGS)
  const [chrome, setChrome] = useState(true)
  const [panel, setPanel] = useState<null | "contents" | "settings">(null)
  const [tab, setTab] = useState<"contents" | "bookmarks">("contents")
  const [toc, setToc] = useState<TocEntry[]>([])
  const [ready, setReady] = useState(book.format === "file")
  const [error, setError] = useState<string | null>(null)
  const [position, setPosition] = useState<ReaderPosition>({ location: initial.location, percent: initial.percent, label: "" })
  const [bookmarks, setBookmarks] = useState<Bookmark[]>(initial.bookmarks)
  const [scrub, setScrub] = useState<number | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const engine = useRef<EngineHandle | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => setSettings(readSettings()), [])
  const updateSettings = (patch: Partial<ReaderSettings>) =>
    setSettings((current) => {
      const next = { ...current, ...patch }
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(next))
      } catch {
        // Private browsing: settings last for this visit only.
      }
      return next
    })

  // Saving: shortly after the reader stops turning pages, and when the tab is hidden.
  const latest = useRef({ position, bookmarks, dirty: false })
  latest.current = { ...latest.current, position, bookmarks }
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const save = useCallback(async () => {
    if (!latest.current.dirty) return
    latest.current.dirty = false
    const { position: p, bookmarks: b } = latest.current
    const result = await saveReadingStateAction(book.productId, { location: p.location, percent: p.percent, bookmarks: b }).catch(() => null)
    setSaveError(result && !result.ok ? result.error : null)
  }, [book.productId])
  const scheduleSave = useCallback(() => {
    latest.current.dirty = true
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => void save(), 1500)
  }, [save])
  useEffect(() => {
    const flush = () => {
      if (document.visibilityState === "hidden") void save()
    }
    document.addEventListener("visibilitychange", flush)
    window.addEventListener("pagehide", flush)
    return () => {
      document.removeEventListener("visibilitychange", flush)
      window.removeEventListener("pagehide", flush)
      void save()
    }
  }, [save])

  const onPosition = useCallback(
    (next: ReaderPosition) => {
      setPosition(next)
      scheduleSave()
    },
    [scheduleSave]
  )
  const onReady = useCallback((handle: EngineHandle, entries: TocEntry[]) => {
    engine.current = handle
    setToc(entries)
    setReady(true)
  }, [])
  const onError = useCallback((message: string) => setError(message), [])

  // The bars fade away while reading and come back on a tap in the middle.
  const showChrome = useCallback(() => {
    setChrome(true)
    if (hideTimer.current) clearTimeout(hideTimer.current)
    if (isBook) hideTimer.current = setTimeout(() => setChrome(false), 4000)
  }, [isBook])
  const toggleChrome = useCallback(() => {
    setChrome((visible) => !visible)
    if (hideTimer.current) clearTimeout(hideTimer.current)
  }, [])
  useEffect(() => {
    if (ready && isBook) showChrome()
  }, [ready, isBook, showChrome])

  // Keyboard: page turns, closing panels, and no printing, saving or copying.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase()
      if ((event.ctrlKey || event.metaKey) && ["p", "s", "c", "a", "u"].includes(key)) {
        event.preventDefault()
        return
      }
      const target = event.target as HTMLElement | null
      if (target && /^(input|select|textarea)$/i.test(target.tagName)) return
      if (key === "escape") setPanel(null)
      if (!isBook) return
      if (["arrowright", "pagedown", " "].includes(key)) {
        event.preventDefault()
        engine.current?.next()
      } else if (["arrowleft", "pageup"].includes(key)) {
        event.preventDefault()
        engine.current?.prev()
      }
    }
    window.addEventListener("keydown", onKey)
    const beforePrint = () => document.documentElement.classList.add("rd-printing")
    const afterPrint = () => document.documentElement.classList.remove("rd-printing")
    window.addEventListener("beforeprint", beforePrint)
    window.addEventListener("afterprint", afterPrint)
    // The site's own scroll would move behind the reader.
    document.documentElement.classList.add("rd-open")
    return () => {
      window.removeEventListener("keydown", onKey)
      window.removeEventListener("beforeprint", beforePrint)
      window.removeEventListener("afterprint", afterPrint)
      document.documentElement.classList.remove("rd-open")
    }
  }, [isBook])

  const marked = bookmarks.some((b) => b.location === position.location)
  const toggleBookmark = () => {
    if (!position.location) return
    setBookmarks((current) =>
      marked
        ? current.filter((b) => b.location !== position.location)
        : [
            ...current,
            {
              location: position.location,
              label: [position.chapter, position.label].filter(Boolean).join(" · ") || "Bookmark",
              createdAt: new Date().toISOString(),
            },
          ]
    )
    scheduleSave()
  }

  const goTo = (location: string) => {
    engine.current?.goTo(location)
    setPanel(null)
  }

  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void rootRef.current?.requestFullscreen?.().catch(() => undefined)
  }

  const engineProps = {
    src: book.src,
    initialLocation: initial.location,
    settings,
    onReady,
    onPosition,
    onError,
    onToggleChrome: toggleChrome,
  }

  const shownPercent = scrub ?? position.percent

  return (
    <div
      ref={rootRef}
      className={`rd rd-${settings.theme} rd-is-${book.format}${chrome || !isBook ? " rd-chrome" : ""}`}
      onContextMenu={(event) => event.preventDefault()}
      onCopy={(event) => event.preventDefault()}
      onDragStart={(event) => event.preventDefault()}
    >
      <header className="rd-top">
        <Link href={LIBRARY} className="rd-btn rd-back" prefetch={false}>
          <Icon name="back" />
          <span>Library</span>
        </Link>
        <div className="rd-heading">
          <p className="rd-title">{book.title}</p>
          {book.author ? <p className="rd-author">{book.author}</p> : null}
        </div>
        <div className="rd-actions">
          {isBook ? (
            <>
              <button
                type="button"
                className={`rd-btn${panel === "contents" ? " is-on" : ""}`}
                aria-label="Contents and bookmarks"
                aria-expanded={panel === "contents"}
                onClick={() => setPanel(panel === "contents" ? null : "contents")}
              >
                <Icon name="list" />
              </button>
              <button type="button" className={`rd-btn${marked ? " is-on" : ""}`} aria-label={marked ? "Remove bookmark" : "Bookmark this page"} aria-pressed={marked} onClick={toggleBookmark}>
                <Icon name={marked ? "bookmarked" : "bookmark"} />
              </button>
            </>
          ) : null}
          <button
            type="button"
            className={`rd-btn${panel === "settings" ? " is-on" : ""}`}
            aria-label="Display settings"
            aria-expanded={panel === "settings"}
            onClick={() => setPanel(panel === "settings" ? null : "settings")}
          >
            <Icon name="type" />
          </button>
          <button type="button" className="rd-btn rd-hide-sm" aria-label="Full screen" onClick={fullscreen}>
            <Icon name="expand" />
          </button>
        </div>
      </header>

      <div className="rd-stage">
        {book.format === "pdf" ? <PdfEngine {...engineProps} /> : null}
        {book.format === "epub" ? <EpubEngine {...engineProps} /> : null}
        {book.format === "audio" || book.format === "video" ? (
          <MediaEngine {...engineProps} kind={book.format} title={book.title} cover={book.cover} />
        ) : null}
        {book.format === "file" ? (
          <div className="rd-file">
            <p className="rd-file-title">{book.title}</p>
            <p>This product is a file to keep. It is licensed to you personally; please don&rsquo;t share it.</p>
            <a className="btn btn-primary" href={book.src}>
              Download
            </a>
          </div>
        ) : null}

        {isBook ? (
          <>
            <button type="button" className="rd-zone rd-zone-prev" aria-label="Previous page" onClick={() => engine.current?.prev()}>
              <Icon name="prev" />
            </button>
            <button type="button" className="rd-zone rd-zone-next" aria-label="Next page" onClick={() => engine.current?.next()}>
              <Icon name="next" />
            </button>
          </>
        ) : null}
        {book.format !== "file" ? <Watermark licensee={licensee} /> : null}

        {!ready && !error ? (
          <div className="rd-status" role="status">
            <span className="rd-spinner" aria-hidden="true" />
            Opening {book.title}&hellip;
          </div>
        ) : null}
        {error ? (
          <div className="rd-status rd-status-error" role="alert">
            <p>{error}</p>
            <div className="rd-status-actions">
              <button type="button" className="btn btn-primary btn-sm" onClick={() => window.location.reload()}>
                Try again
              </button>
              <Link href={LIBRARY} className="btn btn-outline btn-sm">
                Back to library
              </Link>
            </div>
          </div>
        ) : null}
      </div>

      {isBook ? (
        <footer className="rd-bottom">
          <p className="rd-chapter">{position.chapter || " "}</p>
          <input
            className="rd-scrub"
            type="range"
            min={0}
            max={100}
            step={0.1}
            value={shownPercent}
            aria-label="Position in book"
            style={{ ["--rd-progress" as string]: `${shownPercent}%` }}
            onChange={(event) => setScrub(Number(event.target.value))}
            onPointerUp={() => {
              if (scrub !== null) engine.current?.goToPercent(scrub)
              setScrub(null)
            }}
            onKeyUp={() => {
              if (scrub !== null) engine.current?.goToPercent(scrub)
              setScrub(null)
            }}
          />
          <p className="rd-meta">
            <span>{scrub !== null ? `${Math.round(scrub)}%` : position.label}</span>
            <span className="rd-licence">
              {saveError ? saveError : `Licensed to ${licensee.name}`}
            </span>
          </p>
        </footer>
      ) : (
        <footer className="rd-bottom rd-bottom-plain">
          <p className="rd-meta">
            <span>{position.label}</span>
            <span className="rd-licence">{saveError ? saveError : `Licensed to ${licensee.name}`}</span>
          </p>
        </footer>
      )}

      {panel === "contents" ? (
        <>
          <button type="button" className="rd-scrim" aria-label="Close" onClick={() => setPanel(null)} />
          <aside className="rd-drawer" aria-label="Contents and bookmarks">
            <div className="rd-drawer-head">
              <div className="rd-drawer-book">
                {book.cover ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={book.cover} alt="" />
                ) : null}
                <div>
                  <p className="rd-title">{book.title}</p>
                  {book.author ? <p className="rd-author">{book.author}</p> : null}
                  <p className="rd-author">{Math.round(position.percent)}% complete</p>
                </div>
              </div>
              <button type="button" className="rd-btn" aria-label="Close" onClick={() => setPanel(null)}>
                <Icon name="close" />
              </button>
            </div>
            <div className="rd-tabs" role="tablist">
              <button type="button" role="tab" aria-selected={tab === "contents"} onClick={() => setTab("contents")}>
                Contents
              </button>
              <button type="button" role="tab" aria-selected={tab === "bookmarks"} onClick={() => setTab("bookmarks")}>
                Bookmarks{bookmarks.length ? ` (${bookmarks.length})` : ""}
              </button>
            </div>
            {tab === "contents" ? (
              toc.length ? (
                <ol className="rd-toc">
                  {toc.map((entry, i) => (
                    <li key={`${entry.location}-${i}`} style={{ paddingInlineStart: `${entry.depth * 1}rem` }}>
                      <button
                        type="button"
                        className={entry.label === position.chapter ? "is-current" : ""}
                        onClick={() => goTo(entry.location)}
                      >
                        <span>{entry.label}</span>
                        {book.format === "pdf" ? <span className="rd-toc-page">{entry.location}</span> : null}
                      </button>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="rd-empty">This title has no table of contents. Use the slider below to move through it.</p>
              )
            ) : bookmarks.length ? (
              <ol className="rd-toc">
                {bookmarks.map((mark) => (
                  <li key={mark.location} className="rd-mark">
                    <button type="button" onClick={() => goTo(mark.location)}>
                      <span>{mark.label}</span>
                      <span className="rd-toc-page">{new Date(mark.createdAt).toLocaleDateString("en", { dateStyle: "medium" })}</span>
                    </button>
                    <button
                      type="button"
                      className="rd-mark-remove"
                      aria-label={`Remove bookmark ${mark.label}`}
                      onClick={() => {
                        setBookmarks((current) => current.filter((b) => b.location !== mark.location))
                        scheduleSave()
                      }}
                    >
                      <Icon name="close" />
                    </button>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="rd-empty">No bookmarks yet. Tap the bookmark at the top to save your place.</p>
            )}
          </aside>
        </>
      ) : null}

      {panel === "settings" ? (
        <>
          <button type="button" className="rd-scrim rd-scrim-clear" aria-label="Close" onClick={() => setPanel(null)} />
          <div className="rd-settings" role="dialog" aria-label="Display settings">
            <p className="rd-settings-label">Theme</p>
            <div className="rd-swatches">
              {(["light", "sepia", "dark"] as const).map((theme) => (
                <button
                  key={theme}
                  type="button"
                  className={`rd-swatch rd-swatch-${theme}${settings.theme === theme ? " is-on" : ""}`}
                  aria-pressed={settings.theme === theme}
                  onClick={() => updateSettings({ theme })}
                >
                  {theme === "light" ? "White" : theme === "sepia" ? "Sepia" : "Dark"}
                </button>
              ))}
            </div>

            {book.format === "epub" ? (
              <>
                <p className="rd-settings-label">Text size</p>
                <div className="rd-stepper">
                  <button type="button" aria-label="Smaller text" onClick={() => updateSettings({ fontSize: Math.max(70, settings.fontSize - 10) })}>
                    <span style={{ fontSize: "0.8rem" }}>A</span>
                  </button>
                  <span>{settings.fontSize}%</span>
                  <button type="button" aria-label="Larger text" onClick={() => updateSettings({ fontSize: Math.min(220, settings.fontSize + 10) })}>
                    <span style={{ fontSize: "1.25rem" }}>A</span>
                  </button>
                </div>
                <p className="rd-settings-label">Font</p>
                <div className="rd-segment">
                  {(["serif", "sans"] as const).map((font) => (
                    <button key={font} type="button" className={settings.fontFamily === font ? "is-on" : ""} onClick={() => updateSettings({ fontFamily: font })}>
                      {font === "serif" ? "Serif" : "Sans"}
                    </button>
                  ))}
                </div>
                <p className="rd-settings-label">Line spacing</p>
                <div className="rd-segment">
                  {[1.4, 1.6, 1.9].map((value, i) => (
                    <button key={value} type="button" className={settings.lineHeight === value ? "is-on" : ""} onClick={() => updateSettings({ lineHeight: value })}>
                      {["Compact", "Normal", "Airy"][i]}
                    </button>
                  ))}
                </div>
              </>
            ) : null}

            {book.format === "pdf" ? (
              <>
                <p className="rd-settings-label">Page fit</p>
                <div className="rd-segment">
                  <button type="button" className={settings.fit === "page" ? "is-on" : ""} onClick={() => updateSettings({ fit: "page" })}>
                    Whole page
                  </button>
                  <button type="button" className={settings.fit === "width" ? "is-on" : ""} onClick={() => updateSettings({ fit: "width" })}>
                    Fit width
                  </button>
                </div>
              </>
            ) : null}

            {isBook ? (
              <>
                <p className="rd-settings-label">Layout</p>
                <div className="rd-segment">
                  <button type="button" className={!settings.spread ? "is-on" : ""} onClick={() => updateSettings({ spread: false })}>
                    One page
                  </button>
                  <button type="button" className={settings.spread ? "is-on" : ""} onClick={() => updateSettings({ spread: true })}>
                    Two pages
                  </button>
                </div>
                <p className="rd-settings-note">Two pages appear on wide screens.</p>
              </>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  )
}
