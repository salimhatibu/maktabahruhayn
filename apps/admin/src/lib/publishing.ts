import type { PublicationInput } from "@maktabah/db"

/** Checks a publication form, returning the cleaned input or a message for the admin. */
export function readPublication(body: Record<string, unknown>): PublicationInput | string {
  const text = (value: unknown) => String(value ?? "").trim()
  const title = text(body.title)
  if (!title) return "Give the publication a title."
  const url = (value: unknown) => {
    const link = text(value)
    return link && /^https:\/\//i.test(link) ? link : null
  }
  const pages = Number(body.pageCount)
  const podPackageId = text(body.podPackageId).replace(/\s+/g, "")
  return {
    title,
    productId: text(body.productId) || null,
    coverUrl: url(body.coverUrl),
    interiorUrl: url(body.interiorUrl),
    podPackageId: podPackageId || null,
    pageCount: Number.isInteger(pages) && pages > 0 ? pages : null,
  }
}
