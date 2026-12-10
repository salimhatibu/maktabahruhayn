import { NextResponse } from "next/server"
import { isCardHandle, isPrivateFile, libraryFormat } from "@maktabah/db"
import { db } from "@/lib/db"

type Row = {
  id: string
  product_id: string
  title: string
  format_name: string
  handle: string
  status: string
  thumbnail: string | null
  digital_file_url: string | null
  updated_at: string
  buyers: number
  opened: number
}

/** GET /api/digital-products - every digital format, where its file lives, and how many have bought it. */
export async function GET() {
  const { results } = await (await db())
    .prepare(
      `SELECT v.id, p.id AS product_id, p.title, v.option_value AS format_name, p.handle, p.status,
              COALESCE(v.image, p.thumbnail) AS thumbnail, v.digital_file_url, p.updated_at,
              (SELECT COUNT(DISTINCT lower(trim(o.email))) FROM "order" o
                 JOIN order_item oi ON oi.order_id = o.id
                WHERE oi.variant_id = v.id AND o.payment_status = 'captured' AND o.status != 'cancelled') AS buyers,
              (SELECT COUNT(*) FROM library_progress lp WHERE lp.product_id = p.id) AS opened
         FROM variant v
         JOIN product p ON p.id = v.product_id
        WHERE p.deleted_at IS NULL AND v.delivery_type = 'digital'
        ORDER BY p.updated_at DESC, v.rank`
    )
    .all<Row>()

  const products = results.map((row) => {
    const cards = isCardHandle(row.handle)
    return {
      id: row.id,
      productId: row.product_id,
      title: row.title,
      formatName: row.format_name,
      handle: row.handle,
      status: row.status,
      thumbnail: row.thumbnail,
      format: libraryFormat(row.handle, row.digital_file_url),
      fileName: row.digital_file_url ? decodeURIComponent(row.digital_file_url.split("/").pop() || "").replace(/^[0-9a-f-]{36}-/, "") : null,
      storage: cards ? "built-in" : !row.digital_file_url ? "missing" : isPrivateFile(row.digital_file_url) ? "private" : "public",
      buyers: Number(row.buyers) || 0,
      opened: Number(row.opened) || 0,
      updatedAt: row.updated_at,
    }
  })
  return NextResponse.json({ products })
}
