"use client"

import { useEffect, useRef, useState } from "react"
import { canvasSnapshot, finishFlip, prefersReducedMotion, turnWithFlip, type Snapshot } from "./flip"
import type { EngineProps, TocEntry } from "./types"

type Pdfjs = typeof import("pdfjs-dist/legacy/build/pdf.mjs")
type PdfDocument = Awaited<ReturnType<Pdfjs["getDocument"]>["promise"]>
type OutlineItem = { title: string; dest: string | unknown[] | null; items: OutlineItem[] }

let workerPort: Worker | null = null

async function loadPdfjs(): Promise<Pdfjs> {
  // The legacy build runs on older phones' browsers, which many readers use.
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs")
  if (!workerPort) {
    workerPort = new Worker(new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url), { type: "module" })
    pdfjs.GlobalWorkerOptions.workerPort = workerPort
  }
  return pdfjs
}

async function readOutline(pdf: PdfDocument): Promise<TocEntry[]> {
  const outline = (await pdf.getOutline().catch(() => null)) as OutlineItem[] | null
  const entries: TocEntry[] = []
  const walk = async (items: OutlineItem[], depth: number) => {
    for (const item of items) {
      try {
        let dest = item.dest
        if (typeof dest === "string") dest = await pdf.getDestination(dest)
        if (Array.isArray(dest) && dest[0] != null) {
          const ref = dest[0]
          const index = typeof ref === "object" ? await pdf.getPageIndex(ref as Parameters<PdfDocument["getPageIndex"]>[0]) : Number(ref)
          if (Number.isInteger(index)) entries.push({ label: item.title || `Page ${index + 1}`, location: String(index + 1), depth })
        }
      } catch {
        // A broken outline entry is skipped, not fatal.
      }
      if (item.items?.length && depth < 3) await walk(item.items, depth + 1)
    }
  }
  if (outline?.length) await walk(outline, 0)
  return entries
}

/** Canvas area browsers will draw reliably (iOS stops near 16.7M pixels). */
const MAX_CANVAS_PIXELS = 12_000_000

/** The pages on screen for a page number: the cover alone, then facing pairs (2-3, 4-5, ...). */
function pagesFor(page: number, total: number, spread: boolean): number[] {
  if (!spread || page <= 1) return [Math.min(Math.max(1, page), total)]
  const left = page % 2 === 0 ? page : page - 1
  return left + 1 <= total ? [left, left + 1] : [left]
}

export function PdfEngine({ src, initialLocation, settings, zoom, onReady, onPosition, onError, onToggleChrome, onZoom }: EngineProps) {
  const stageRef = useRef<HTMLDivElement>(null)
  const pagesRef = useRef<HTMLDivElement>(null)
  const canvasRefs = useRef<(HTMLCanvasElement | null)[]>([])
  const [pdf, setPdf] = useState<PdfDocument | null>(null)
  const [page, setPage] = useState(() => Math.max(1, Number.parseInt(initialLocation, 10) || 1))
  const [box, setBox] = useState({ width: 0, height: 0 })
  const touch = useRef<{ x: number; y: number } | null>(null)
  const pinch = useRef<{ distance: number; ratio: number } | null>(null)
  // Callers waiting for a set of pages ("4,5") to finish drawing.
  const drawn = useRef(new Map<string, (() => void)[]>())
  // Where the reader is looking in a zoomed page, as a share of its width and height.
  const focus = useRef({ x: 0.5, y: 0 })
  const lastZoom = useRef(zoom)

  const callbacks = useRef({ onReady, onPosition, onError, onZoom })
  callbacks.current = { onReady, onPosition, onError, onZoom }

  const spread = settings.spread && settings.fit === "page" && box.width >= 900 && box.width > box.height * 1.15
  const total = pdf?.numPages ?? 0
  const shown = total ? pagesFor(page, total, spread) : []
  const state = useRef({ page, total, shown, spread, zoom, settings })
  state.current = { page, total, shown, spread, zoom, settings }

  /** Turns to a page, with the page-flip when it fits: whole pages, not zoomed, motion allowed. */
  const turnTo = useRef(async (target: number, direction: "next" | "prev") => {
    const n = state.current
    const clamped = Math.min(Math.max(1, target), n.total || 1)
    const nextShown = pagesFor(clamped, n.total, n.spread)
    if (!n.total || nextShown.join(",") === n.shown.join(",")) return
    const stage = stageRef.current?.closest<HTMLElement>(".rd-stage")
    const flip = stage && n.settings.pageTurn === "flip" && n.settings.fit === "page" && n.zoom === 1 && !prefersReducedMotion()
    if (!stage || !flip) {
      finishFlip()
      setPage(clamped)
      return
    }
    await turnWithFlip({
      stage,
      direction,
      turn: () =>
        new Promise<boolean>((resolve) => {
          const key = nextShown.join(",")
          const timer = setTimeout(() => resolve(true), 2500)
          drawn.current.set(key, [...(drawn.current.get(key) ?? []), () => (clearTimeout(timer), resolve(true))])
          setPage(clamped)
        }),
      capture: (): Snapshot | null => {
        const pages = canvasRefs.current.slice(0, state.current.shown.length).map((c) => (c ? canvasSnapshot(c) : null))
        return pages.length && pages.every((p) => p !== null) ? { pages: pages as NonNullable<(typeof pages)[number]>[] } : null
      },
    })
  })
  const forward = () => {
    const { shown: s, page: p } = state.current
    void turnTo.current((s[s.length - 1] ?? p) + 1, "next")
  }
  const backward = () => {
    const { shown: s, spread: sp, page: p } = state.current
    const first = s[0] ?? p
    void turnTo.current(sp && first > 2 ? first - 2 : first - 1, "prev")
  }

  // Load the document once per file.
  useEffect(() => {
    let cancelled = false
    let task: ReturnType<Pdfjs["getDocument"]> | null = null
    ;(async () => {
      const pdfjs = await loadPdfjs()
      task = pdfjs.getDocument({
        url: src,
        withCredentials: true,
        // Larger chunks: fewer requests for a whole book.
        rangeChunkSize: 1 << 20,
        disableAutoFetch: true,
        enableXfa: false,
      })
      const doc = await task.promise
      if (cancelled) return
      setPdf(doc)
      setPage((p) => Math.min(p, doc.numPages))
      const go = (n: number) => {
        finishFlip()
        setPage(Math.min(Math.max(1, n), doc.numPages))
      }
      callbacks.current.onReady(
        {
          next: () => forward(),
          prev: () => backward(),
          goTo: (location) => go(Number.parseInt(location, 10) || 1),
          goToPercent: (percent) => go(Math.round((percent / 100) * doc.numPages) || 1),
        },
        await readOutline(doc)
      )
    })().catch((error: Error & { status?: number }) => {
      if (cancelled) return
      console.error("PDF failed to open", error)
      callbacks.current.onError(
        error?.status === 401 ? "Your session has ended. Please sign in again." : "This book could not be opened. Please try again."
      )
    })
    return () => {
      cancelled = true
      void task?.destroy()
    }
  }, [src])

  // Track the stage size so pages fit it.
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setBox((b) => (Math.abs(b.width - width) < 2 && Math.abs(b.height - height) < 2 ? b : { width, height }))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // Report the position whenever the page changes.
  useEffect(() => {
    if (!total) return
    const last = shown[shown.length - 1]
    const label = shown.length > 1 ? `Pages ${shown[0]}–${last} of ${total}` : `Page ${shown[0]} of ${total}`
    callbacks.current.onPosition({ location: String(shown[0]), percent: (last / total) * 100, label })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [total, shown.join(",")])

  // Render the visible pages. Each is drawn off screen first and then copied in whole,
  // so a page never shows blank while it draws (turning, zooming, resizing).
  const tight = spread && settings.theme === "book"
  useEffect(() => {
    if (!pdf || !box.width || !box.height) return
    let cancelled = false
    const tasks: { cancel(): void }[] = []
    const key = shown.join(",")
    const pad = box.width < 640 ? 12 : 32
    const availW = (box.width - pad * 2 - (shown.length - 1) * (tight ? 0 : 4)) / shown.length
    const availH = box.height - pad * 2
    ;(async () => {
      for (const [i, number] of shown.entries()) {
        const pdfPage = await pdf.getPage(number)
        if (cancelled) return
        const base = pdfPage.getViewport({ scale: 1 })
        const fit =
          settings.fit === "width" ? Math.min(availW, 1100) / base.width : Math.min(availW / base.width, availH / base.height)
        const scale = fit * zoom
        // Sharp on high-density screens, within what the browser can hold for one canvas.
        const cssArea = base.width * scale * base.height * scale
        const ratio = Math.max(0.5, Math.min(window.devicePixelRatio || 1, 2.5, Math.sqrt(MAX_CANVAS_PIXELS / cssArea)))
        const viewport = pdfPage.getViewport({ scale: scale * ratio })
        const scratch = document.createElement("canvas")
        scratch.width = Math.floor(viewport.width)
        scratch.height = Math.floor(viewport.height)
        const task = pdfPage.render({ canvas: scratch, canvasContext: scratch.getContext("2d")!, viewport })
        tasks.push(task)
        const ok = await task.promise.then(() => true).catch(() => false)
        if (cancelled || !ok) return
        const canvas = canvasRefs.current[i]
        if (!canvas) continue
        canvas.width = scratch.width
        canvas.height = scratch.height
        canvas.style.width = `${Math.floor(viewport.width / ratio)}px`
        canvas.style.height = `${Math.floor(viewport.height / ratio)}px`
        canvas.getContext("2d")?.drawImage(scratch, 0, 0)
        scratch.width = 0
      }
      if (cancelled) return
      // Keep the same spot in view after a zoom.
      const el = stageRef.current
      if (el && lastZoom.current !== zoom) {
        lastZoom.current = zoom
        if (zoom !== 1) {
          el.scrollLeft = focus.current.x * el.scrollWidth - el.clientWidth / 2
          el.scrollTop = focus.current.y * el.scrollHeight - el.clientHeight / 2
        }
      }
      for (const done of drawn.current.get(key) ?? []) done()
      drawn.current.delete(key)
      // Warm the next page so turning feels instant.
      const after = shown[shown.length - 1] + 1
      if (after <= pdf.numPages) void pdf.getPage(after).catch(() => undefined)
    })()
    return () => {
      cancelled = true
      for (const task of tasks) task.cancel()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdf, shown.join(","), box.width, box.height, settings.fit, zoom, tight])

  // Remember the middle of the view, to come back to it after zooming.
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const remember = () => {
      if (!el.scrollWidth || !el.scrollHeight) return
      focus.current = {
        x: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth,
        y: (el.scrollTop + el.clientHeight / 2) / el.scrollHeight,
      }
    }
    el.addEventListener("scroll", remember, { passive: true })
    return () => el.removeEventListener("scroll", remember)
  }, [])

  useEffect(() => {
    if (settings.fit === "width" || zoom !== 1) stageRef.current?.scrollTo({ top: 0 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, settings.fit])

  useEffect(() => {
    finishFlip()
    if (zoom === 1) stageRef.current?.scrollTo({ top: 0, left: 0 })
  }, [zoom])

  const distance = (touches: React.TouchList) => Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY)

  return (
    <div
      ref={stageRef}
      className={`rd-pdf${settings.fit === "width" ? " rd-pdf-scroll" : ""}${zoom !== 1 ? " rd-pdf-zoomed" : ""}`}
      onClick={(event) => {
        if (event.detail === 1) onToggleChrome()
      }}
      onTouchStart={(event) => {
        if (event.touches.length === 2) {
          // Pinch to zoom: previewed by scaling what is drawn, redrawn sharp when the fingers lift.
          touch.current = null
          pinch.current = { distance: distance(event.touches), ratio: 1 }
          return
        }
        const t = event.touches[0]
        touch.current = t && !pinch.current ? { x: t.clientX, y: t.clientY } : null
      }}
      onTouchMove={(event) => {
        const p = pinch.current
        if (!p || event.touches.length !== 2) return
        const z = state.current.zoom
        p.ratio = Math.min(Math.max(distance(event.touches) / p.distance, 0.5 / z), 4 / z)
        if (pagesRef.current) pagesRef.current.style.transform = `scale(${p.ratio})`
      }}
      onTouchEnd={(event) => {
        const p = pinch.current
        if (p) {
          if (event.touches.length) return
          pinch.current = null
          if (pagesRef.current) pagesRef.current.style.transform = ""
          if (Math.abs(p.ratio - 1) > 0.04) callbacks.current.onZoom(p.ratio)
          return
        }
        const start = touch.current
        const t = event.changedTouches[0]
        touch.current = null
        // Swipes turn pages only with the whole page in view; zoomed in, a swipe moves around the page.
        if (!start || !t || settings.fit === "width" || state.current.zoom > 1) return
        const dx = t.clientX - start.x
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(t.clientY - start.y)) {
          event.preventDefault()
          if (dx < 0) forward()
          else backward()
        }
      }}
    >
      <div ref={pagesRef} className={`rd-pdf-pages${shown.length > 1 ? " is-spread" : ""}`}>
        {shown.map((number, i) => (
          <canvas
            key={`${i}-${shown.length}`}
            ref={(el) => {
              canvasRefs.current[i] = el
            }}
            className="rd-pdf-page"
            aria-label={`Page ${number}`}
            role="img"
          />
        ))}
      </div>
    </div>
  )
}
