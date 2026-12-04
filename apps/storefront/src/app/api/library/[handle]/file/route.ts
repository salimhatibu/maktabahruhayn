import { getOwnedLibraryItem } from "@maktabah/db"
import { getCustomer } from "@/lib/auth"
import { db } from "@/lib/db"
import { locateDigitalFile, type R2Range } from "@/lib/library-files"
import { LIMITS, throttle } from "@/lib/rate-limit"

export const dynamic = "force-dynamic"

const PRIVATE = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  "Cross-Origin-Resource-Policy": "same-origin",
  // If the bytes were ever rendered as a page, nothing in them could run.
  "Content-Security-Policy": "default-src 'none'; sandbox",
}

const FALLBACK_TYPE: Record<string, string> = {
  pdf: "application/pdf",
  epub: "application/epub+zip",
  audio: "audio/mpeg",
  video: "video/mp4",
  file: "application/octet-stream",
}

const deny = (status: number, message: string) =>
  new Response(message, { status, headers: { ...PRIVATE, "Content-Type": "text/plain; charset=utf-8" } })

/** `bytes=a-b`, `bytes=a-` or `bytes=-n`; null when absent, "invalid" when unsatisfiable. */
function parseRange(header: string | null, size: number): R2Range | null | "invalid" {
  if (!header) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match || (!match[1] && !match[2])) return "invalid"
  if (!match[1]) {
    const suffix = Number(match[2])
    return suffix > 0 ? { suffix: Math.min(suffix, size) } : "invalid"
  }
  const start = Number(match[1])
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
  if (start >= size || end < start) return "invalid"
  return { offset: start, length: end - start + 1 }
}

/**
 * GET /api/library/:handle/file - the file behind a digital product, for its
 * signed-in owner only. Ownership is re-derived from paid orders on every
 * request, so a cancelled or deleted order stops access immediately.
 *
 * Books (PDF, EPUB) are only handed to the in-site reader: a request the
 * browser makes to show a page, frame or embed is refused, so pasting this
 * address into a tab shows nothing. Requests from other sites are refused.
 */
export async function GET(request: Request, { params }: { params: Promise<{ handle: string }> }) {
  const { handle } = await params
  const site = request.headers.get("sec-fetch-site")
  if (site && site !== "same-origin") return deny(403, "Not available.")

  const customer = await getCustomer().catch(() => null)
  if (!customer) return deny(401, "Please sign in.")

  const database = await db()
  const item = await getOwnedLibraryItem(database, customer.id, handle)
  if (!item || item.format === "cards" || !item.fileUrl) return deny(404, "Not in your library.")

  const dest = request.headers.get("sec-fetch-dest")
  const isBook = item.format === "pdf" || item.format === "epub"
  if (isBook && dest && dest !== "empty") return deny(403, "Open this title from your library.")

  const rangeHeader = request.headers.get("range")
  const firstRequest = !rangeHeader || /^bytes=0-/.test(rangeHeader.trim())
  if (firstRequest) {
    const limited = await throttle("library_file", LIMITS.libraryFile.ip, { ...LIMITS.libraryFile.key, key: customer.id })
    if (limited) return deny(429, limited)
  }

  const found = await locateDigitalFile(item.fileUrl)
  if (!found) return deny(503, "This title is not available right now.")
  const head = await found.bucket.head(found.key)
  if (!head) return deny(404, "This title is not available right now.")

  const range = parseRange(rangeHeader, head.size)
  if (range === "invalid") {
    return new Response(null, { status: 416, headers: { ...PRIVATE, "Content-Range": `bytes */${head.size}` } })
  }
  const file = await found.bucket.get(found.key, range ? { range } : undefined)
  if (!file) return deny(404, "This title is not available right now.")

  const headers: Record<string, string> = {
    ...PRIVATE,
    "Content-Type": head.httpMetadata?.contentType || FALLBACK_TYPE[item.format] || "application/octet-stream",
    "Accept-Ranges": "bytes",
    "Content-Disposition":
      item.format === "file"
        ? `attachment; filename="${item.title.replace(/[^a-zA-Z0-9 \-_]/g, "").trim().slice(0, 80) || "download"}.${(item.fileUrl.split(".").pop() || "bin").replace(/[^a-z0-9]/gi, "").slice(0, 5)}"`
        : "inline",
  }
  if (range) {
    const start = "suffix" in range ? head.size - range.suffix : range.offset
    const length = "suffix" in range ? range.suffix : (range.length ?? head.size - start)
    headers["Content-Range"] = `bytes ${start}-${start + length - 1}/${head.size}`
    headers["Content-Length"] = String(length)
    return new Response(file.body, { status: 206, headers })
  }
  headers["Content-Length"] = String(head.size)
  return new Response(file.body, { status: 200, headers })
}
