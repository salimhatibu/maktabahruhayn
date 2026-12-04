import { NextResponse, type NextRequest } from "next/server"
import { getCloudflareContext } from "@opennextjs/cloudflare"
import { digitalFileKey, isCardHandle, privateFileKey } from "@maktabah/db"
import { db } from "@/lib/db"

type Bucket = { delete(key: string): Promise<void>; head(key: string): Promise<unknown | null> }

/**
 * PUT /api/digital-products/:id { fileUrl } - attaches an uploaded file to a
 * digital product. Only a file this admin uploaded is accepted: a private
 * `library:` key, or a key under the public bucket's digital/ folder.
 */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { fileUrl } = (await request.json().catch(() => ({}))) as { fileUrl?: unknown }
  if (typeof fileUrl !== "string") return NextResponse.json({ message: "A file is required." }, { status: 400 })

  const { env } = await getCloudflareContext({ async: true })
  const { LIBRARY, MEDIA } = env as unknown as { LIBRARY?: Bucket; MEDIA?: Bucket }
  const privateKey = privateFileKey(fileUrl)
  const publicKey = privateKey ? null : digitalFileKey(fileUrl, process.env.R2_PUBLIC_URL || "")
  const bucket = privateKey ? LIBRARY : MEDIA
  if ((!privateKey && !publicKey) || !bucket || !(await bucket.head((privateKey || publicKey)!))) {
    return NextResponse.json({ message: "Upload the file first; that file was not found in storage." }, { status: 400 })
  }

  const database = await db()
  const product = await database
    .prepare(`SELECT handle, digital_file_url FROM product WHERE id = ?1 AND delivery_type = 'digital' AND deleted_at IS NULL`)
    .bind(id)
    .first<{ handle: string; digital_file_url: string | null }>()
  if (!product) return NextResponse.json({ message: "Digital product not found." }, { status: 404 })
  if (isCardHandle(product.handle)) return NextResponse.json({ message: "Ta'aruf Cards are built in and take no file." }, { status: 400 })

  await database
    .prepare(`UPDATE product SET digital_file_url = ?2, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?1`)
    .bind(id, fileUrl)
    .run()

  // The replaced private file is no longer reachable by anyone; remove it.
  const oldKey = privateFileKey(product.digital_file_url)
  if (oldKey && oldKey !== privateKey && LIBRARY) await LIBRARY.delete(oldKey).catch(() => undefined)
  return NextResponse.json({ ok: true })
}
