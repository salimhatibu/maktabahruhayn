export type ReaderTheme = "light" | "sepia" | "dark" | "book"

/** The "book" theme's surround: the cloth cover the pages sit on. */
export type BookCover = "brown" | "white"

/**
 * The "book" theme's paper and ink: warm, low in blue light, like an uncoated printed page.
 * Pages are shown in these two tones only, as if printed in black on cream stock.
 */
export const BOOK_PAPER = "#f1e8d4"
export const BOOK_INK = "#2a241d"

export type ReaderSettings = {
  theme: ReaderTheme
  /** EPUB text size, percent. */
  fontSize: number
  fontFamily: "serif" | "sans"
  lineHeight: number
  /** PDF page fit. */
  fit: "page" | "width"
  /** Two pages side by side on wide screens. */
  spread: boolean
  cover: BookCover
  /** Page turns: a printed page flipping over, or an instant change. */
  pageTurn: "flip" | "none"
}

export const DEFAULT_SETTINGS: ReaderSettings = {
  theme: "light",
  fontSize: 100,
  fontFamily: "serif",
  lineHeight: 1.6,
  fit: "page",
  spread: true,
  cover: "brown",
  pageTurn: "flip",
}

/** PDF zoom, relative to the chosen page fit. */
export const ZOOM_MIN = 0.5
export const ZOOM_MAX = 4

export type TocEntry = { label: string; location: string; depth: number }

export type ReaderPosition = {
  location: string
  percent: number
  /** "Page 12 of 240", "Location 34%", "12:04 / 3:40:00". */
  label: string
  chapter?: string
}

export type EngineHandle = {
  next(): void
  prev(): void
  goTo(location: string): void
  goToPercent(percent: number): void
}

export type EngineProps = {
  src: string
  initialLocation: string
  settings: ReaderSettings
  onReady(handle: EngineHandle, toc: TocEntry[]): void
  onPosition(position: ReaderPosition): void
  onError(message: string): void
  /** A tap in the middle of the page: show or hide the reader's bars. */
  onToggleChrome(): void
  /** PDF zoom (1 = the page fit). EPUBs zoom by text size instead. */
  zoom: number
  /** A pinch: zoom by this factor (PDF), or change text size by it (EPUB). */
  onZoom(factor: number): void
}
