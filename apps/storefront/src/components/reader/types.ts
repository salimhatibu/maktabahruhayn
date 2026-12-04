export type ReaderTheme = "light" | "sepia" | "dark"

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
}

export const DEFAULT_SETTINGS: ReaderSettings = {
  theme: "light",
  fontSize: 100,
  fontFamily: "serif",
  lineHeight: 1.6,
  fit: "page",
  spread: true,
}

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
}
