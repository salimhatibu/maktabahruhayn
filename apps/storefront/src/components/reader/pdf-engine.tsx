"use client"

import { useEffect, useRef, useState } from "react"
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

/** The pages on screen for a page number: the cover alone, then facing pairs (2-3, 4-5, ...). */
function pagesFor(page: number, total: number, spread: boolean): number[] {
  if (!spread || page <= 1) return [Math.min(Math.max(1, page), total)]
  const left = page % 2 === 0 ? page : page - 1
  return left + 1 <= total ? [left, left + 1] : [left]
}

export function PdfEngine({ src, initialLocation, settings, onReady, onPosition, onError, onToggleChrome }: EngineProps) {
  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRefs = useRef<(HTMLCanvasElement | null)[]>([])
  const [pdf, setPdf] = useState<PdfDocument | null>(null)
  const [page, setPage] = useState(() => Math.max(1, Number.parseInt(initialLocation, 10) || 1))
  const [box, setBox] = useState({ width: 0, height: 0 })
  const touch = useRef<{ x: number; y: number } | null>(null)

  const callbacks = useRef({ onReady, onPosition, onError })
  callbacks.current = { onReady, onPosition, onError }

  const spread = settings.spread && settings.fit === "page" && box.width >= 900 && box.width > box.height * 1.15
  const total = pdf?.numPages ?? 0
  const shown = total ? pagesFor(page, total, spread) : []
  const state = useRef({ page, total, shown, spread })
  state.current = { page, total, shown, spread }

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
      const go = (n: number) => setPage(Math.min(Math.max(1, n), doc.numPages))
      callbacks.current.onReady(
        {
          next: () => {
            const { shown: s } = state.current
            go((s[s.length - 1] ?? state.current.page) + 1)
          },
          prev: () => {
            const { shown: s, spread: sp } = state.current
            const first = s[0] ?? state.current.page
            go(sp && first > 2 ? first - 2 : first - 1)
          },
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

  // Render the visible pages.
  useEffect(() => {
    if (!pdf || !box.width || !box.height) return
    let cancelled = false
    const tasks: { cancel(): void }[] = []
    const pad = box.width < 640 ? 12 : 32
    const availW = (box.width - pad * 2 - (shown.length - 1) * 4) / shown.length
    const availH = box.height - pad * 2
    const ratio = Math.min(window.devicePixelRatio || 1, 2.5)
    ;(async () => {
      for (const [i, number] of shown.entries()) {
        const pdfPage = await pdf.getPage(number)
        if (cancelled) return
        const base = pdfPage.getViewport({ scale: 1 })
        const scale =
          settings.fit === "width" ? Math.min(availW, 1100) / base.width : Math.min(availW / base.width, availH / base.height)
        const viewport = pdfPage.getViewport({ scale: scale * ratio })
        const canvas = canvasRefs.current[i]
        if (!canvas) continue
        canvas.width = Math.floor(viewport.width)
        canvas.height = Math.floor(viewport.height)
        canvas.style.width = `${Math.floor(viewport.width / ratio)}px`
        canvas.style.height = `${Math.floor(viewport.height / ratio)}px`
        const task = pdfPage.render({ canvas, canvasContext: canvas.getContext("2d")!, viewport })
        tasks.push(task)
        await task.promise.catch(() => undefined)
      }
      // Warm the next page so turning feels instant.
      const after = shown[shown.length - 1] + 1
      if (!cancelled && after <= pdf.numPages) void pdf.getPage(after).catch(() => undefined)
    })()
    return () => {
      cancelled = true
      for (const task of tasks) task.cancel()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdf, shown.join(","), box.width, box.height, settings.fit])

  useEffect(() => {
    if (settings.fit === "width") stageRef.current?.scrollTo({ top: 0 })
  }, [page, settings.fit])

  return (
    <div
      ref={stageRef}
      className={`rd-pdf ${settings.fit === "width" ? "rd-pdf-scroll" : ""}`}
      onClick={(event) => {
        if (event.detail === 1) onToggleChrome()
      }}
      onTouchStart={(event) => {
        const t = event.touches[0]
        touch.current = t ? { x: t.clientX, y: t.clientY } : null
      }}
      onTouchEnd={(event) => {
        const start = touch.current
        const t = event.changedTouches[0]
        touch.current = null
        if (!start || !t || settings.fit === "width") return
        const dx = t.clientX - start.x
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(t.clientY - start.y)) {
          event.preventDefault()
          const n = state.current
          if (dx < 0) setPage(Math.min((n.shown[n.shown.length - 1] ?? n.page) + 1, n.total))
          else setPage(Math.max(1, n.spread && (n.shown[0] ?? 1) > 2 ? n.shown[0] - 2 : (n.shown[0] ?? 1) - 1))
        }
      }}
    >
      <div className="rd-pdf-pages">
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
