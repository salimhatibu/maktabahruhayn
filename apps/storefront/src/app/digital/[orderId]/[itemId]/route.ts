import { LIBRARY_PATH, TAARUF_CARDS_PATH, isCardHandle } from "@maktabah/db"
import { db } from "@/lib/db"

export const dynamic = "force-dynamic"

/**
 * Links from older delivery emails. They used to serve the file to anyone
 * holding the link; now they only point at the book in the signed-in
 * library, which checks ownership itself. A forwarded email unlocks nothing.
 */
export async function GET(request: Request, { params }: { params: Promise<{ orderId: string; itemId: string }> }) {
  const { orderId, itemId } = await params
  const row = await (await db()).prepare(
    `SELECT p.handle FROM "order" o
     JOIN order_item oi ON oi.order_id = o.id
     JOIN variant v ON v.id = oi.variant_id
     JOIN product p ON p.id = v.product_id
     WHERE o.id = ?1 AND oi.id = ?2 AND o.payment_status = 'captured'
       AND o.status != 'cancelled' AND p.delivery_type = 'digital'`
  ).bind(orderId, itemId).first<{ handle: string }>()
  if (!row) return new Response("Digital product not found.", { status: 404, headers: { "Cache-Control": "private, no-store" } })

  const path = isCardHandle(row.handle) ? TAARUF_CARDS_PATH : `${LIBRARY_PATH}/${encodeURIComponent(row.handle)}`
  return new Response(null, {
    status: 303,
    headers: { Location: new URL(path, request.url).toString(), "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
  })
}
