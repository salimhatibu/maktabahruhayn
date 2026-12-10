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
 * POST /api/digital-products/:variantId/secure - moves a file uploaded before the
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
    .prepare(
      `SELECT v.digital_file_url FROM variant v JOIN product p ON p.id = v.product_id
        WHERE v.id = ?1 AND v.delivery_type = 'digital' AND p.deleted_at IS NULL`
    )
    .bind(id)
    .first<{ digital_file_url: string | null }>()
  if (!product?.digital_file_url) return NextResponse.json({ message: "This format has no file." }, { status: 404 })
  const publicKey = digitalFileKey(product.digital_file_url, process.env.R2_PUBLIC_URL || "")
  if (!publicKey) return NextResponse.json({ message: "This file is already private or is not in the media bucket." }, { status: 400 })

  const source = await MEDIA.get(publicKey)
  if (!source) return NextResponse.json({ message: "The public file is missing; upload it again." }, { status: 404 })
  const key = `library/${publicKey.slice("digital/".length).replace(/[^A-Za-z0-9._-]/g, "-")}`
  await LIBRARY.put(key, await new Response(source.body).arrayBuffer(), { httpMetadata: source.httpMetadata })

  // Every format (and the product summary) that used this file now points at the private copy.
  const privateUrl = `${PRIVATE_FILE_SCHEME}${key}`
  await database.batch([
    database.prepare(`UPDATE variant SET digital_file_url = ?2 WHERE digital_file_url = ?1`).bind(product.digital_file_url, privateUrl),
    database.prepare(`UPDATE product SET digital_file_url = ?2 WHERE digital_file_url = ?1`).bind(product.digital_file_url, privateUrl),
  ])
  // Only once nothing points at the public copy is it removed.
  await MEDIA.delete(publicKey)
  return NextResponse.json({ ok: true })
}
