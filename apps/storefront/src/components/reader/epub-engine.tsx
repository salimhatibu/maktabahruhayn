"use client"

import { useEffect, useRef } from "react"
import { finishFlip, frameSnapshot, prefersReducedMotion, turnWithFlip } from "./flip"
import { BOOK_INK, BOOK_PAPER, type EngineProps, type ReaderSettings, type TocEntry } from "./types"

type Book = import("epubjs").Book
type Rendition = import("epubjs").Rendition
type NavItem = { label: string; href: string; subitems?: NavItem[] }
type Location = {
  start: { cfi: string; href: string; percentage: number; displayed: { page: number; total: number } }
  end: { cfi: string }
  atEnd?: boolean
}

const THEMES: Record<ReaderSettings["theme"], { color: string; background: string; link: string }> = {
  light: { color: "#1d1a17", background: "#ffffff", link: "#7a3a4f" },
  sepia: { color: "#3b2f22", background: "#f4ecd8", link: "#7a4a2a" },
  dark: { color: "#d9d4cc", background: "#141414", link: "#d7a6b6" },
  // Printed: ink on cream paper. Links are ink too, as in a printed book.
  book: { color: BOOK_INK, background: BOOK_PAPER, link: BOOK_INK },
}

/** Inside the book's pages: pictures print in ink tones in the "book" theme. */
const PRINT_CLASS = "rd-printed"
const PRINT_CSS = `html.${PRINT_CLASS} img,html.${PRINT_CLASS} svg image,html.${PRINT_CLASS} video{filter:grayscale(1) sepia(0.22) contrast(1.04) brightness(0.96);mix-blend-mode:multiply}html.${PRINT_CLASS} a{text-decoration-thickness:1px;text-underline-offset:2px}`

function markPrinted(doc: Document, settings: ReaderSettings) {
  doc.documentElement.classList.toggle(PRINT_CLASS, settings.theme === "book")
}

const FONTS = {
  serif: `"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, "Amiri", serif`,
  sans: `"Jost", "Segoe UI", system-ui, -apple-system, "Noto Sans Arabic", sans-serif`,
}

function flatten(items: NavItem[], depth = 0, out: TocEntry[] = []): TocEntry[] {
  for (const item of items) {
    out.push({ label: (item.label || "").trim() || "Untitled", location: item.href, depth })
    if (item.subitems?.length && depth < 3) flatten(item.subitems, depth + 1, out)
  }
  return out
}

function applySettings(rendition: Rendition, settings: ReaderSettings) {
  const theme = THEMES[settings.theme]
  rendition.themes.override("color", theme.color, true)
  rendition.themes.override("background", theme.background, true)
  rendition.themes.override("font-family", FONTS[settings.fontFamily], true)
  rendition.themes.override("line-height", String(settings.lineHeight), true)
  rendition.themes.fontSize(`${settings.fontSize}%`)
  const contents = rendition.getContents() as unknown as { document: Document }[]
  for (const content of contents) markPrinted(content.document, settings)
}

export function EpubEngine({ src, initialLocation, settings, onReady, onPosition, onError, onToggleChrome, onZoom }: EngineProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const renditionRef = useRef<Rendition | null>(null)
  const callbacks = useRef({ onReady, onPosition, onError, onToggleChrome, onZoom })
  callbacks.current = { onReady, onPosition, onError, onToggleChrome, onZoom }
  const settingsRef = useRef(settings)
  settingsRef.current = settings

  /** Turns a page, with the page-flip unless it's switched off or motion is reduced. */
  const turn = useRef(async (direction: "next" | "prev") => {
    const rendition = renditionRef.current
    const host = hostRef.current
    if (!rendition || !host) return
    const step = () => (direction === "next" ? rendition.next() : rendition.prev())
    const stage = host.closest<HTMLElement>(".rd-stage")
    if (!stage || settingsRef.current.pageTurn !== "flip" || prefersReducedMotion()) {
      finishFlip()
      await step()
      return
    }
    const where = () => (rendition.currentLocation() as unknown as Location | undefined)?.start?.cfi
    const divisor = (rendition as unknown as { _layout?: { divisor?: number } })._layout?.divisor ?? 1
    await turnWithFlip({
      stage,
      direction,
      capture: () => frameSnapshot(host, divisor === 2, THEMES[settingsRef.current.theme].background),
      turn: async () => {
        const before = where()
        const frameBefore = host.querySelector("iframe")
        await step()
        // epub.js has moved the page once its promise settles; give the browser a frame to paint it,
        // and a little longer when a new chapter was loaded into a new frame.
        await new Promise((resolve) => requestAnimationFrame(() => resolve(null)))
        if (host.querySelector("iframe") !== frameBefore) await new Promise((resolve) => setTimeout(resolve, 90))
        return where() !== before
      },
    })
  })

  useEffect(() => {
    let cancelled = false
    let book: Book | null = null
    ;(async () => {
      const response = await fetch(src, { credentials: "same-origin", cache: "no-store" })
      if (!response.ok) {
        throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status })
      }
      const data = await response.arrayBuffer()
      if (cancelled || !hostRef.current) return
      const ePub = (await import("epubjs")).default
      // Resources are inlined as data: URLs from the book itself; scripts in the book never run.
      book = ePub(data as unknown as string, { replacements: "base64" } as never)
      const rendition = book.renderTo(hostRef.current, {
        width: "100%",
        height: "100%",
        flow: "paginated",
        spread: settingsRef.current.spread ? "auto" : "none",
        minSpreadWidth: 900,
        allowScriptedContent: false,
      } as never)
      renditionRef.current = rendition
      applySettings(rendition, settingsRef.current)

      rendition.hooks.content.register((contents: { document: Document }) => {
        const doc = contents.document
        const block = (event: Event) => event.preventDefault()
        for (const type of ["contextmenu", "copy", "cut", "dragstart", "selectstart"]) doc.addEventListener(type, block)
        const style = doc.createElement("style")
        style.textContent = `html,body{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;touch-action:pan-x pan-y}img{max-width:100%;height:auto}${PRINT_CSS}`
        doc.head.appendChild(style)
        markPrinted(doc, settingsRef.current)
        // Keys pressed while the page has focus still turn pages.
        for (const type of ["keydown", "keyup"] as const) {
          doc.addEventListener(type, (event) => {
            const forwarded = new KeyboardEvent(type, { key: event.key, code: event.code, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, altKey: event.altKey, cancelable: true })
            window.dispatchEvent(forwarded)
            if (forwarded.defaultPrevented) event.preventDefault()
            if ((event.ctrlKey || event.metaKey) && ["p", "s", "c", "a"].includes(event.key.toLowerCase())) event.preventDefault()
          })
        }
        // Focus leaving the book's page (to another app) is reported like the window losing focus.
        doc.defaultView?.addEventListener("blur", () => window.dispatchEvent(new Event("rd-frame-blur")))
        doc.addEventListener("wheel", (event) => {
          if (!event.ctrlKey) return
          event.preventDefault()
          window.dispatchEvent(new WheelEvent("rd-frame-zoom", { deltaY: event.deltaY }))
        }, { passive: false })
        doc.addEventListener("click", (event) => {
          if ((event.target as Element | null)?.closest?.("a")) return
          callbacks.current.onToggleChrome()
        })
        let start: { x: number; y: number } | null = null
        // Pinching the text makes it larger or smaller.
        let pinch: { distance: number; ratio: number } | null = null
        const apart = (touches: TouchList) => Math.hypot(touches[0].screenX - touches[1].screenX, touches[0].screenY - touches[1].screenY)
        doc.addEventListener("touchstart", (event) => {
          if (event.touches.length === 2) {
            start = null
            pinch = { distance: apart(event.touches), ratio: 1 }
            return
          }
          const t = event.touches[0]
          start = t && !pinch ? { x: t.screenX, y: t.screenY } : null
        }, { passive: true })
        doc.addEventListener("touchmove", (event) => {
          if (pinch && event.touches.length === 2) pinch.ratio = apart(event.touches) / pinch.distance
        }, { passive: true })
        doc.addEventListener("touchend", (event) => {
          if (pinch) {
            if (event.touches.length) return
            if (Math.abs(pinch.ratio - 1) > 0.08) callbacks.current.onZoom(pinch.ratio)
            pinch = null
            return
          }
          const t = event.changedTouches[0]
          if (!start || !t) return
          const dx = t.screenX - start.x
          if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(t.screenY - start.y)) void turn.current(dx < 0 ? "next" : "prev")
          start = null
        })
      })

      const navigation = await book.loaded.navigation
      const toc = flatten((navigation.toc || []) as NavItem[])
      const chapterFor = (href: string) => {
        const path = href.split("#")[0]
        let found: TocEntry | undefined
        for (const entry of toc) if (entry.location.split("#")[0] === path) found = found ?? entry
        return found?.label
      }

      let percentReady = false
      rendition.on("relocated", (location: Location) => {
        const cfi = location.start.cfi
        const percent = percentReady
          ? (book!.locations.percentageFromCfi(cfi) || 0) * 100
          : (location.start.percentage || 0) * 100
        const page = location.start.displayed
        callbacks.current.onPosition({
          location: cfi,
          percent: location.atEnd ? 100 : percent,
          label: percentReady ? `${Math.round(location.atEnd ? 100 : percent)}% read` : `Page ${page.page} of ${page.total} in this chapter`,
          chapter: chapterFor(location.start.href),
        })
      })

      await rendition.display(initialLocation || undefined).catch(() => rendition.display())
      if (cancelled) return
      callbacks.current.onReady(
        {
          next: () => void turn.current("next"),
          prev: () => void turn.current("prev"),
          goTo: (location) => {
            finishFlip()
            void rendition.display(location)
          },
          goToPercent: (percent) => {
            if (!percentReady) return
            const cfi = book!.locations.cfiFromPercentage(Math.min(Math.max(percent, 0), 100) / 100)
            if (!cfi) return
            finishFlip()
            void rendition.display(cfi)
          },
        },
        toc
      )
      // Locations make whole-book percentages; generated after the first page shows.
      await book.locations.generate(1600)
      if (cancelled) return
      percentReady = true
      const current = rendition.currentLocation() as unknown as Location | undefined
      if (current?.start) rendition.emit("relocated", current)
    })().catch((error: Error & { status?: number }) => {
      if (cancelled) return
      console.error("EPUB failed to open", error)
      callbacks.current.onError(
        error?.status === 401 ? "Your session has ended. Please sign in again." : "This book could not be opened. Please try again."
      )
    })
    return () => {
      cancelled = true
      finishFlip()
      renditionRef.current = null
      book?.destroy()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src])

  useEffect(() => {
    const rendition = renditionRef.current
    if (!rendition) return
    applySettings(rendition, settings)
  }, [settings.theme, settings.fontFamily, settings.fontSize, settings.lineHeight])

  useEffect(() => {
    renditionRef.current?.spread(settings.spread ? "auto" : "none", 900)
  }, [settings.spread])

  return <div ref={hostRef} className="rd-epub" />
}
