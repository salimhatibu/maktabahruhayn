import { NextResponse, type NextRequest } from "next/server"
import { getCloudflareContext } from "@opennextjs/cloudflare"
import { digitalFileKey, isCardHandle, privateFileKey } from "@maktabah/db"
import { db } from "@/lib/db"

type Bucket = { delete(key: string): Promise<void>; head(key: string): Promise<unknown | null> }

/**
 * PUT /api/digital-products/:variantId { fileUrl } - attaches an uploaded file
 * to a digital format. Only a file this admin uploaded is accepted: a private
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
    .prepare(
      `SELECT p.id AS product_id, p.handle, v.digital_file_url FROM variant v JOIN product p ON p.id = v.product_id
        WHERE v.id = ?1 AND v.delivery_type = 'digital' AND p.deleted_at IS NULL`
    )
    .bind(id)
    .first<{ product_id: string; handle: string; digital_file_url: string | null }>()
  if (!product) return NextResponse.json({ message: "Digital product not found." }, { status: 404 })
  if (isCardHandle(product.handle)) return NextResponse.json({ message: "Ta'aruf Cards are built in and take no file." }, { status: 400 })

  await database.batch([
    database.prepare(`UPDATE variant SET digital_file_url = ?2 WHERE id = ?1`).bind(id, fileUrl),
    database
      .prepare(`UPDATE product SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?1`)
      .bind(product.product_id),
  ])

  // The replaced private file is removed once no other format still uses it.
  const oldKey = privateFileKey(product.digital_file_url)
  if (oldKey && oldKey !== privateKey && LIBRARY) {
    const shared = await database
      .prepare(`SELECT COUNT(*) AS n FROM variant WHERE digital_file_url = ?1`)
      .bind(product.digital_file_url)
      .first<{ n: number }>()
    if (!Number(shared?.n)) await LIBRARY.delete(oldKey).catch(() => undefined)
  }
  return NextResponse.json({ ok: true })
}
