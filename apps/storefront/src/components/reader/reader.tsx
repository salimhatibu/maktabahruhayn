"use client"

import Link from "next/link"
import { useCallback, useEffect, useRef, useState } from "react"
import { saveReadingStateAction } from "@/app/actions/library"
import { EpubEngine } from "./epub-engine"
import { MediaEngine } from "./media-engine"
import { PdfEngine } from "./pdf-engine"
import { finishFlip } from "./flip"
import {
  BOOK_INK,
  BOOK_PAPER,
  DEFAULT_SETTINGS,
  ZOOM_MAX,
  ZOOM_MIN,
  type EngineHandle,
  type ReaderPosition,
  type ReaderSettings,
  type TocEntry,
} from "./types"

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

type IconName = "back" | "list" | "bookmark" | "bookmarked" | "type" | "expand" | "close" | "prev" | "next" | "minus" | "plus" | "lock"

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
    minus: <path d="M5 12h14" />,
    plus: <path d="M12 5v14M5 12h14" />,
    lock: <path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" />,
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
    const merged = { ...DEFAULT_SETTINGS, ...saved }
    if (!THEMES.some((t) => t.id === merged.theme)) merged.theme = DEFAULT_SETTINGS.theme
    if (merged.cover !== "brown" && merged.cover !== "white") merged.cover = DEFAULT_SETTINGS.cover
    if (merged.pageTurn !== "flip" && merged.pageTurn !== "none") merged.pageTurn = DEFAULT_SETTINGS.pageTurn
    return merged
  } catch {
    return DEFAULT_SETTINGS
  }
}

const THEMES = [
  { id: "light", label: "White" },
  { id: "sepia", label: "Sepia" },
  { id: "dark", label: "Dark" },
  { id: "book", label: "Book" },
] as const

/** Splits a #rrggbb colour into 0-1 channels. */
const channels = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)

/**
 * The "book" theme's print filter: every PDF pixel becomes a tone between the ink and the paper,
 * by its brightness. Colour is dropped and white turns cream, like black ink on uncoated stock.
 */
function PrintFilter() {
  const paper = channels(BOOK_PAPER)
  const ink = channels(BOOK_INK)
  const luma = [0.2126, 0.7152, 0.0722]
  const rows = paper.map((p, c) => [...luma.map((l) => ((p - ink[c]) * l).toFixed(4)), "0", ink[c].toFixed(4)].join(" "))
  return (
    <svg className="rd-print-defs" aria-hidden="true" focusable="false">
      <filter id="rd-print" colorInterpolationFilters="sRGB">
        <feColorMatrix type="matrix" values={`${rows.join(" ")} 0 0 0 1 0`} />
      </filter>
    </svg>
  )
}

/** PDF zoom steps for the buttons and keys; pinching can land anywhere between. */
const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4]
const FONT_MIN = 70
const FONT_MAX = 220

const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z * 20) / 20))
const clampFont = (size: number) => Math.min(FONT_MAX, Math.max(FONT_MIN, Math.round(size / 10) * 10))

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

  const [zoom, setZoom] = useState(1)

  useEffect(() => setSettings(readSettings()), [])
  const updateSettings = (patch: Partial<ReaderSettings> | ((current: ReaderSettings) => Partial<ReaderSettings>)) =>
    setSettings((current) => {
      const next = { ...current, ...(typeof patch === "function" ? patch(current) : patch) }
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

  // Zoom. PDFs scale the page; EPUBs are reflowed text, so zooming changes the text size (as on a Kindle).
  const zoomBy = useCallback(
    (factor: number) => {
      finishFlip()
      if (book.format === "pdf") setZoom((z) => clampZoom(z * factor))
      else if (book.format === "epub") updateSettings((current) => ({ fontSize: clampFont(current.fontSize * factor) }))
    },
    [book.format]
  )
  const zoomStep = useCallback(
    (direction: 1 | -1) => {
      finishFlip()
      if (book.format === "pdf") {
        setZoom((z) => {
          const steps = direction > 0 ? ZOOM_STEPS.filter((s) => s > z + 0.01) : ZOOM_STEPS.filter((s) => s < z - 0.01).reverse()
          return steps[0] ?? z
        })
      } else if (book.format === "epub") {
        updateSettings((current) => ({ fontSize: clampFont(current.fontSize + direction * 10) }))
      }
    },
    [book.format]
  )
  const zoomReset = useCallback(() => {
    finishFlip()
    if (book.format === "pdf") setZoom(1)
    else updateSettings({ fontSize: 100 })
  }, [book.format])

  // Ctrl + scroll wheel (and trackpad pinch, which browsers report the same way) zooms the book, not the site.
  useEffect(() => {
    if (!isBook) return
    let lastStep = 0
    const onWheel = (event: WheelEvent) => {
      if (event.type === "wheel" && !event.ctrlKey) return
      event.preventDefault()
      if (book.format === "pdf") {
        zoomBy(Math.exp(-event.deltaY * 0.01))
        return
      }
      const now = Date.now()
      if (now - lastStep < 160) return
      lastStep = now
      zoomStep(event.deltaY < 0 ? 1 : -1)
    }
    const root = rootRef.current
    root?.addEventListener("wheel", onWheel, { passive: false })
    window.addEventListener("rd-frame-zoom", onWheel as EventListener)
    return () => {
      root?.removeEventListener("wheel", onWheel)
      window.removeEventListener("rd-frame-zoom", onWheel as EventListener)
    }
  }, [isBook, book.format, zoomBy, zoomStep])

  // The screen shield: the page is covered whenever it could be captured without the reader looking at it,
  // or while a screenshot shortcut is being pressed. Browsers offer no way to block screenshots outright;
  // this hides the book from most shortcut and snipping-tool captures, and the watermark marks the rest.
  // The class is set on the element directly, not through React, so it lands before the shortcut completes.
  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const reasons = { away: false, keys: false, pulse: false }
    let pulseTimer: ReturnType<typeof setTimeout> | null = null
    const apply = () => root.classList.toggle("rd-shielded", reasons.away || reasons.keys || reasons.pulse)
    const checkFocus = () =>
      setTimeout(() => {
        reasons.away = document.hidden || !document.hasFocus()
        apply()
      }, 0)
    const onVisibility = () => {
      reasons.away = document.hidden || !document.hasFocus()
      apply()
    }
    // Screenshot shortcuts start with these held: Cmd+Shift (Mac), Win (Windows: Win+Shift+S, Win+PrtSc,
    // Win+Alt+PrtSc), Ctrl+Shift (ChromeOS).
    const held = (event: KeyboardEvent) =>
      (event.key !== "Meta" || event.type === "keydown") &&
      (event.metaKey || event.key === "Meta" || event.key === "OS" || (event.ctrlKey && event.shiftKey))
    const onKeyDown = (event: KeyboardEvent) => {
      reasons.keys = held(event)
      if (event.key === "PrintScreen") reasons.keys = true
      apply()
    }
    const onKeyUp = (event: KeyboardEvent) => {
      reasons.keys = event.key === "Meta" || event.key === "OS" ? false : held(event)
      if (event.key === "PrintScreen") {
        // Windows reports Print Screen only once the picture is taken: cover the page and try to replace
        // the copied picture on the clipboard.
        reasons.pulse = true
        if (pulseTimer) clearTimeout(pulseTimer)
        pulseTimer = setTimeout(() => {
          reasons.pulse = false
          apply()
        }, 1500)
        void navigator.clipboard?.writeText("").catch(() => undefined)
      }
      apply()
    }
    const onFocus = () => {
      reasons.away = document.hidden
      reasons.keys = false
      apply()
    }
    document.addEventListener("visibilitychange", onVisibility)
    window.addEventListener("blur", checkFocus)
    window.addEventListener("rd-frame-blur", checkFocus)
    window.addEventListener("focus", onFocus)
    window.addEventListener("pagehide", onVisibility)
    window.addEventListener("keydown", onKeyDown, true)
    window.addEventListener("keyup", onKeyUp, true)
    // A key release can be missed (switching apps mid-shortcut); touching the page clears it.
    const onPointer = (event: PointerEvent) => {
      reasons.keys = event.metaKey || (event.ctrlKey && event.shiftKey)
      apply()
    }
    root.addEventListener("pointerdown", onPointer, true)
    onVisibility()
    return () => {
      if (pulseTimer) clearTimeout(pulseTimer)
      document.removeEventListener("visibilitychange", onVisibility)
      window.removeEventListener("blur", checkFocus)
      window.removeEventListener("rd-frame-blur", checkFocus)
      window.removeEventListener("focus", onFocus)
      window.removeEventListener("pagehide", onVisibility)
      window.removeEventListener("keydown", onKeyDown, true)
      window.removeEventListener("keyup", onKeyUp, true)
      root.removeEventListener("pointerdown", onPointer, true)
    }
  }, [])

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
      if (["+", "=", "-", "_", "0"].includes(event.key)) {
        event.preventDefault()
        if (event.key === "0") zoomReset()
        else zoomStep(event.key === "+" || event.key === "=" ? 1 : -1)
        return
      }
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
  }, [isBook, zoomStep, zoomReset])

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
    zoom,
    onZoom: zoomBy,
  }

  const shownPercent = scrub ?? position.percent

  return (
    <div
      ref={rootRef}
      className={`rd rd-${settings.theme}${settings.theme === "book" ? ` rd-cover-${settings.cover}` : ""}${settings.spread ? " rd-spread" : ""} rd-is-${book.format}${chrome || !isBook ? " rd-chrome" : ""}`}
      onContextMenu={(event) => event.preventDefault()}
      onCopy={(event) => event.preventDefault()}
      onDragStart={(event) => event.preventDefault()}
    >
      {settings.theme === "book" ? <PrintFilter /> : null}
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

        {isBook && ready ? (
          <div className="rd-zoom" role="group" aria-label={book.format === "pdf" ? "Zoom" : "Text size"}>
            <button type="button" className="rd-btn" aria-label={book.format === "pdf" ? "Zoom out" : "Smaller text"} onClick={() => zoomStep(-1)}>
              <Icon name="minus" />
            </button>
            <button type="button" className="rd-zoom-level" title="Reset" onClick={zoomReset}>
              {book.format === "pdf" ? Math.round(zoom * 100) : settings.fontSize}%
            </button>
            <button type="button" className="rd-btn" aria-label={book.format === "pdf" ? "Zoom in" : "Larger text"} onClick={() => zoomStep(1)}>
              <Icon name="plus" />
            </button>
          </div>
        ) : null}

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

      <div className="rd-shield" aria-hidden="true">
        <Icon name="lock" />
        <p className="rd-shield-title">Reading paused</p>
        <p>This book is hidden while you&rsquo;re away from it or a screenshot key is pressed. Click or tap to keep reading.</p>
      </div>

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
              {THEMES.map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  className={`rd-swatch rd-swatch-${id}${id === "book" ? ` rd-swatch-cover-${settings.cover}` : ""}${settings.theme === id ? " is-on" : ""}`}
                  aria-pressed={settings.theme === id}
                  onClick={() => updateSettings({ theme: id })}
                >
                  <span>{label}</span>
                </button>
              ))}
            </div>
            {settings.theme === "book" ? (
              <>
                <p className="rd-settings-label">Cover</p>
                <div className="rd-segment">
                  <button type="button" className={settings.cover === "brown" ? "is-on" : ""} onClick={() => updateSettings({ cover: "brown" })}>
                    Brown cloth
                  </button>
                  <button type="button" className={settings.cover === "white" ? "is-on" : ""} onClick={() => updateSettings({ cover: "white" })}>
                    White linen
                  </button>
                </div>
                <p className="rd-settings-note">Printed in black on warm, cream paper, with blue light taken out.</p>
              </>
            ) : null}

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
                <p className="rd-settings-label">Page turn</p>
                <div className="rd-segment">
                  <button type="button" className={settings.pageTurn === "flip" ? "is-on" : ""} onClick={() => updateSettings({ pageTurn: "flip" })}>
                    Flip
                  </button>
                  <button type="button" className={settings.pageTurn === "none" ? "is-on" : ""} onClick={() => updateSettings({ pageTurn: "none" })}>
                    Instant
                  </button>
                </div>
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
