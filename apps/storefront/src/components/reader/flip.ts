/**
 * The page-turn animation: a leaf hinged at the spine swings over, like a page in a printed book.
 *
 * It works from snapshots, so the engines can change the real page underneath freely:
 * 1. Before the turn, the visible pages are captured and laid over the stage, so nothing seems to move.
 * 2. The engine turns and draws the new pages beneath.
 * 3. The new pages are captured onto the hidden side of the leaf, and the leaf swings over.
 *
 * In a two-page spread the leaf's front is the right-hand page and its back the next left-hand page.
 * On a single page, the leaf swings off to the left (forward) or in from the left (back).
 */

export type SnapshotPage = {
  /** Where the page is on screen. */
  rect: DOMRect
  /** A new element showing this page as it was when captured, sized to fill its parent. */
  make(): HTMLElement
}

export type Snapshot = { pages: SnapshotPage[] }

type TurnOptions = {
  stage: HTMLElement
  direction: "next" | "prev"
  /** The visible pages now; null when a flip doesn't fit (zoomed, scrolling, nothing to show). */
  capture(): Snapshot | null
  /** Turns the page; resolves once the new page is drawn. False when there was nothing to turn to. */
  turn(): Promise<boolean>
}

const DURATION = 620
const EASE = "cubic-bezier(0.37, 0.01, 0.24, 1)"

let running: { finish(): void } | null = null

export function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
}

/** Waits for any snapshot iframes (EPUB pages) to finish loading, but never long. */
function loaded(root: HTMLElement) {
  const frames = [...root.querySelectorAll("iframe")]
  return Promise.race([
    Promise.all(
      frames.map(
        (frame) =>
          new Promise<void>((resolve) => {
            if (frame.dataset.loaded) return resolve()
            frame.addEventListener("load", () => resolve(), { once: true })
          })
      )
    ),
    new Promise((resolve) => setTimeout(resolve, 400)),
  ])
}

const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(null)))

function place(el: HTMLElement, rect: DOMRect, origin: DOMRect) {
  el.style.left = `${rect.left - origin.left}px`
  el.style.top = `${rect.top - origin.top}px`
  el.style.width = `${rect.width}px`
  el.style.height = `${rect.height}px`
}

function face(className: string, content: HTMLElement | null) {
  const el = document.createElement("div")
  el.className = `rd-flip-face ${className}`
  if (content) el.appendChild(content)
  else el.classList.add("rd-flip-blank")
  const shade = document.createElement("div")
  shade.className = "rd-flip-shade"
  el.appendChild(shade)
  return el
}

const close = (a: DOMRect, b: DOMRect) =>
  Math.abs(a.left - b.left) < 3 && Math.abs(a.top - b.top) < 3 && Math.abs(a.width - b.width) < 3 && Math.abs(a.height - b.height) < 3

export async function turnWithFlip({ stage, direction, capture, turn }: TurnOptions): Promise<void> {
  running?.finish()
  const before = capture()
  if (!before || !before.pages.length || before.pages.length > 2) {
    await turn()
    return
  }

  const origin = stage.getBoundingClientRect()
  const spread = before.pages.length === 2
  const next = direction === "next"
  // The leaf sits over the right-hand page (or the only page), hinged on its left edge.
  const leafRect = spread ? before.pages[1].rect : before.pages[0].rect

  const overlay = document.createElement("div")
  overlay.className = "rd-flip"
  overlay.setAttribute("aria-hidden", "true")
  overlay.style.perspectiveOrigin = `${leafRect.left - origin.left}px 50%`

  // Pages that stay still while the leaf moves, from before the turn. Elsewhere the real new page shows.
  const still: HTMLElement[] = []
  const addStill = (page: SnapshotPage, side: "left" | "right") => {
    const el = document.createElement("div")
    el.className = `rd-flip-still rd-flip-still-${side}`
    place(el, page.rect, origin)
    el.appendChild(page.make())
    overlay.appendChild(el)
    still.push(el)
  }
  if (spread) addStill(next ? before.pages[0] : before.pages[1], next ? "left" : "right")
  else if (!next) addStill(before.pages[0], "right")

  const leaf = document.createElement("div")
  leaf.className = "rd-flip-leaf"
  place(leaf, leafRect, origin)
  // Forward: the front is the page being turned away. Back: the back is the left page being covered.
  const front = face("rd-flip-front", next ? (spread ? before.pages[1] : before.pages[0]).make() : null)
  const back = face("rd-flip-back", !next && spread ? before.pages[0].make() : null)
  leaf.append(front, back)
  leaf.style.transform = `rotateY(${next ? 0 : -180}deg)`
  overlay.appendChild(leaf)

  stage.appendChild(overlay)
  await loaded(overlay)

  let cancelled = false
  let animations: Animation[] = []
  const cleanup = () => {
    cancelled = true
    for (const a of animations) a.cancel()
    overlay.remove()
    if (running === controller) running = null
  }
  const controller = { finish: cleanup }
  running = controller

  let changed = false
  try {
    changed = await turn()
  } catch {
    changed = false
  }
  if (cancelled) return
  if (!changed) {
    cleanup()
    return
  }
  await frame()
  if (cancelled) return

  const after = capture()
  const sameLayout =
    after && after.pages.length === before.pages.length && after.pages.every((p, i) => close(p.rect, before.pages[i].rect))
  if (!after || !sameLayout) {
    // The layout changed (the cover, a page of another size): fade the old page away instead.
    const fade = overlay.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, easing: "ease-out" })
    animations = [fade]
    fade.onfinish = cleanup
    return
  }

  // The new pages go on the hidden side of the leaf.
  if (next && spread) back.prepend(after.pages[0].make())
  if (!next) {
    front.classList.remove("rd-flip-blank")
    front.prepend((spread ? after.pages[1] : after.pages[0]).make())
  }
  if (next && spread) back.classList.remove("rd-flip-blank")
  await loaded(overlay)
  if (cancelled) return

  const from = next ? 0 : -180
  const to = next ? -180 : 0
  const timing: KeyframeAnimationOptions = { duration: DURATION, easing: EASE, fill: "forwards" }
  // A slight lift towards the reader at mid-turn reads as paper bending, not a card spinning.
  const turnLeaf = leaf.animate(
    [
      { transform: `rotateY(${from}deg)` },
      { transform: `rotateY(${(from + to) / 2}deg) translateZ(14px)`, offset: 0.5 },
      { transform: `rotateY(${to}deg)` },
    ],
    timing
  )
  // Light falls off as the leaf rises and returns as it lands.
  const shadeFrames = [{ opacity: 0 }, { opacity: 0.55, offset: 0.5 }, { opacity: 0 }]
  const shades = [...leaf.querySelectorAll<HTMLElement>(".rd-flip-shade")].map((el) => el.animate(shadeFrames, timing))
  animations = [turnLeaf, ...shades]
  if (!spread) {
    // On a single page the leaf leaves the page entirely; it fades as it goes (or arrives).
    animations.push(
      leaf.animate(next ? [{ opacity: 1 }, { opacity: 1, offset: 0.55 }, { opacity: 0 }] : [{ opacity: 0 }, { opacity: 1, offset: 0.45 }, { opacity: 1 }], timing)
    )
  }
  for (const el of still) {
    // The page under the leaf darkens a little where the leaf's shadow falls.
    const shadow = document.createElement("div")
    shadow.className = "rd-flip-cast"
    el.appendChild(shadow)
    animations.push(shadow.animate([{ opacity: next ? 0.0 : 0.35 }, { opacity: 0.25, offset: 0.5 }, { opacity: next ? 0.35 : 0 }], timing))
  }
  turnLeaf.onfinish = cleanup
}

/** Copies a canvas, keeping its look (filters for the Sepia, Dark and Book themes). */
export function canvasSnapshot(source: HTMLCanvasElement): SnapshotPage | null {
  if (!source.width || !source.height) return null
  const copy = document.createElement("canvas")
  copy.width = source.width
  copy.height = source.height
  const ctx = copy.getContext("2d")
  if (!ctx) return null
  ctx.drawImage(source, 0, 0)
  const filter = getComputedStyle(source).filter
  const rect = source.getBoundingClientRect()
  let used = false
  return {
    rect,
    make() {
      // The first use takes the copy itself; later uses copy it again.
      let canvas = copy
      if (used) {
        canvas = document.createElement("canvas")
        canvas.width = copy.width
        canvas.height = copy.height
        canvas.getContext("2d")?.drawImage(copy, 0, 0)
      }
      used = true
      canvas.className = "rd-flip-canvas"
      if (filter && filter !== "none") canvas.style.filter = filter
      return canvas
    },
  }
}

/**
 * Captures EPUB pages: each page's iframe is copied as static HTML (no scripts) and shifted so the same
 * column shows. `halves` splits the area into a left and right page for two-page spreads.
 */
export function frameSnapshot(host: HTMLElement, halves: boolean, background: string): Snapshot | null {
  const area = host.getBoundingClientRect()
  if (!area.width || !area.height) return null
  const frames: { html: string; rect: DOMRect }[] = []
  for (const frameEl of host.querySelectorAll("iframe")) {
    const doc = frameEl.contentDocument
    if (!doc?.documentElement) continue
    const rect = frameEl.getBoundingClientRect()
    if (rect.right <= area.left || rect.left >= area.right) continue
    frames.push({ html: `<!DOCTYPE html>${doc.documentElement.outerHTML}`, rect })
  }
  if (!frames.length) return null
  const pageRects = halves
    ? [new DOMRect(area.left, area.top, area.width / 2, area.height), new DOMRect(area.left + area.width / 2, area.top, area.width / 2, area.height)]
    : [area]
  return {
    pages: pageRects.map((rect) => ({
      rect,
      make() {
        const box = document.createElement("div")
        box.className = "rd-flip-html"
        box.style.background = background
        for (const f of frames) {
          const copy = document.createElement("iframe")
          copy.setAttribute("sandbox", "allow-same-origin")
          copy.setAttribute("tabindex", "-1")
          copy.addEventListener("load", () => (copy.dataset.loaded = "1"), { once: true })
          copy.srcdoc = f.html
          copy.style.left = `${f.rect.left - rect.left}px`
          copy.style.top = `${f.rect.top - rect.top}px`
          copy.style.width = `${f.rect.width}px`
          copy.style.height = `${f.rect.height}px`
          box.appendChild(copy)
        }
        return box
      },
    })),
  }
}

/** Ends any running page turn at once (before zooming, resizing, or jumping elsewhere). */
export function finishFlip() {
  running?.finish()
}
