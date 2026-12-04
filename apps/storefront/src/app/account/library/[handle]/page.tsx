import type { Metadata } from "next"
import { notFound, redirect } from "next/navigation"
import { LIBRARY_PATH, TAARUF_CARDS_PATH, getOwnedLibraryItem, getReadingState } from "@maktabah/db"
import { Reader } from "@/components/reader/reader"
import { getCustomer } from "@/lib/auth"
import { db } from "@/lib/db"

export const metadata: Metadata = { title: "Reader", robots: { index: false, follow: false } }
export const dynamic = "force-dynamic"
export const revalidate = 0

export default async function ReaderPage({ params }: { params: Promise<{ handle: string }> }) {
  const { handle } = await params
  const customer = await getCustomer().catch(() => null)
  if (!customer) redirect(`/account/login?next=${encodeURIComponent(`${LIBRARY_PATH}/${handle}`)}`)

  const database = await db()
  const item = await getOwnedLibraryItem(database, customer.id, decodeURIComponent(handle))
  // Not owned (or no longer: a cancelled or deleted order) looks the same as not existing.
  if (!item) notFound()
  if (item.format === "cards") redirect(TAARUF_CARDS_PATH)
  if (!item.fileUrl) notFound()

  const state = await getReadingState(database, customer.id, item.productId)
  const name = [customer.first_name, customer.last_name].filter((part) => part?.trim()).join(" ").trim()

  return (
    <Reader
      book={{
        productId: item.productId,
        title: item.title,
        author: item.author,
        cover: item.thumbnail,
        format: item.format,
        // The file's real location never reaches the browser, only this owner-checked route.
        src: `/api/library/${encodeURIComponent(item.handle)}/file`,
      }}
      initial={state}
      licensee={{ name: name || customer.email, email: customer.email }}
    />
  )
}
