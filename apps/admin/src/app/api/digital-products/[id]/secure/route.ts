import { NextResponse, type NextRequest } from "next/server"
import { getCloudflareContext } from "@opennextjs/cloudflare"
import { PRIVATE_FILE_SCHEME, digitalFileKey } from "@maktabah/db"
import { db } from "@/lib/db"

type R2Object = { body: ReadableStream<Uint8Array>; size: number; httpMetadata?: { contentType?: string; contentDisposition?: string } }
type Bucket = {
  get(key: string): Promise<R2Object | null>
  put(key: string, value: ArrayBuffer, options?: { httpMetadata?: R2Object["httpMetadata"] }): Promise<unknown>
  delete(key: string): Promise<void>
}

/**
 * POST /api/digital-products/:id/secure - moves a file uploaded before the
 * private library existed out of the public media bucket, so its old public
 * address stops working.
 */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { env } = await getCloudflareContext({ async: true })
  const { LIBRARY, MEDIA } = env as unknown as { LIBRARY?: Bucket; MEDIA?: Bucket }
  if (!LIBRARY || !MEDIA) {
    return NextResponse.json({ message: "The LIBRARY bucket is not configured. Create it and redeploy the admin." }, { status: 503 })
  }

  const database = await db()
  const product = await database
    .prepare(`SELECT digital_file_url FROM product WHERE id = ?1 AND delivery_type = 'digital' AND deleted_at IS NULL`)
    .bind(id)
    .first<{ digital_file_url: string | null }>()
  if (!product?.digital_file_url) return NextResponse.json({ message: "This product has no file." }, { status: 404 })
  const publicKey = digitalFileKey(product.digital_file_url, process.env.R2_PUBLIC_URL || "")
  if (!publicKey) return NextResponse.json({ message: "This file is already private or is not in the media bucket." }, { status: 400 })

  const source = await MEDIA.get(publicKey)
  if (!source) return NextResponse.json({ message: "The public file is missing; upload it again." }, { status: 404 })
  const key = `library/${publicKey.slice("digital/".length).replace(/[^A-Za-z0-9._-]/g, "-")}`
  await LIBRARY.put(key, await new Response(source.body).arrayBuffer(), { httpMetadata: source.httpMetadata })

  await database
    .prepare(`UPDATE product SET digital_file_url = ?2, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?1 AND digital_file_url = ?3`)
    .bind(id, `${PRIVATE_FILE_SCHEME}${key}`, product.digital_file_url)
    .run()
  // Only once the product points at the private copy is the public one removed.
  await MEDIA.delete(publicKey)
  return NextResponse.json({ ok: true })
}
