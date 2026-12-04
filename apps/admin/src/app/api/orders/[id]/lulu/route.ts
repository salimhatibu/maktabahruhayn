import { NextResponse, type NextRequest } from "next/server"
import {
  createPrintJob,
  getPrintJob,
  cancelPrintJob,
  getLuluPrintJobByOrder,
  insertLuluPrintJob,
  rejectionReasons,
  suggestLuluPrintJob,
  updateLuluPrintJobStatus,
  type LuluPrintJobInput,
} from "@maktabah/db"
import { db } from "@/lib/db"
import { luluConfig } from "@/lib/lulu"
import { newId } from "@maktabah/db"

function requireLulu() {
  const config = luluConfig()
  if (!config) {
    return { error: NextResponse.json({ message: "Lulu API is not configured." }, { status: 503 }) }
  }
  return { config }
}

/** GET /api/orders/:id/lulu - the order's latest Lulu job, synced with Lulu, and a draft for sending it. */
export async function GET(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  const database = await db()
  const row = await getLuluPrintJobByOrder(database, id)
  const lulu = luluConfig()

  if (row && lulu && row.status !== "CANCELED") {
    try {
      const job = await getPrintJob(lulu, row.luluJobId)
      const reasons = job.status.name === "REJECTED" ? rejectionReasons(job) : null
      const error = reasons || job.status.message || null
      if (job.status.name !== row.status || (error && error !== row.error)) {
        await updateLuluPrintJobStatus(database, row.luluJobId, job.status.name, error ? { error } : undefined)
        row.status = job.status.name
        row.error = error || row.error
      }
    } catch (err) {
      console.error("Could not sync Lulu job", row.luluJobId, err)
    }
  }

  const resendable = !row || ["CANCELED", "REJECTED"].includes(row.status)
  return NextResponse.json({
    printJob: row,
    configured: Boolean(lulu),
    suggestion: resendable ? await suggestLuluPrintJob(database, id) : undefined,
  })
}

/** POST /api/orders/:id/lulu - send to Lulu; books, packages and print files come from each book's publication. */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  const { config, error } = requireLulu()
  if (error) return error

  const body = (await request.json()) as {
    shipping_level?: LuluPrintJobInput["shipping_level"]
    contact_email?: string
  }

  const database = await db()

  const existing = await getLuluPrintJobByOrder(database, id)
  if (existing && !["CANCELED", "REJECTED"].includes(existing.status)) {
    return NextResponse.json({ message: "A Lulu print job already exists for this order." }, { status: 409 })
  }

  const order = await database
    .prepare(`SELECT id, email, shipping_address FROM "order" WHERE id = ?1`)
    .bind(id)
    .first<{ id: string; email: string; shipping_address: string }>()
  if (!order) {
    return NextResponse.json({ message: "Order not found." }, { status: 404 })
  }

  const suggestion = await suggestLuluPrintJob(database, id)
  if (!suggestion.lineItems.length) {
    return NextResponse.json({ message: "This order has no printed books." }, { status: 400 })
  }
  const lineItems: LuluPrintJobInput["line_items"] = []
  for (const item of suggestion.lineItems) {
    if (!item.podPackageId || !item.coverUrl || !item.interiorUrl) {
      return NextResponse.json(
        { message: `"${item.title}" needs a publication with a POD package ID, cover and interior. Set it up in Publishing.` },
        { status: 400 }
      )
    }
    lineItems.push({
      title: item.title,
      quantity: item.quantity,
      pod_package_id: item.podPackageId,
      cover: item.coverUrl,
      interior: item.interiorUrl,
      external_id: item.id,
    })
  }

  const addr = JSON.parse(order.shipping_address || "{}") as Record<string, string>
  const shippingLevel = body.shipping_level || suggestion.shippingLevel

  const input: LuluPrintJobInput = {
    line_items: lineItems,
    shipping_address: {
      name: [addr.first_name, addr.last_name].filter(Boolean).join(" "),
      street1: addr.address_1 || "",
      street2: addr.address_2 || undefined,
      city: addr.city || "",
      country_code: (addr.country_code || "").toUpperCase(),
      postcode: addr.postal_code || "",
      phone_number: addr.phone || "",
    },
    contact_email: body.contact_email || order.email,
    shipping_level: shippingLevel,
    external_id: id,
  }

  try {
    const job = await createPrintJob(config, input)
    const rowId = newId("lulu")
    await insertLuluPrintJob(database, rowId, id, job.id, shippingLevel)
    return NextResponse.json({ printJob: { id: rowId, luluJobId: job.id, status: job.status.name } })
  } catch (err) {
    return NextResponse.json({ message: (err as Error).message }, { status: 502 })
  }
}

/** DELETE /api/orders/:id/lulu — cancel the Lulu print job. */
export async function DELETE(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { config, error } = requireLulu()
  if (error) return error

  const { id } = await context.params
  const database = await db()
  const row = await getLuluPrintJobByOrder(database, id)
  if (!row) {
    return NextResponse.json({ message: "No Lulu print job for this order." }, { status: 404 })
  }
  if (row.status !== "UNPAID") {
    return NextResponse.json({ message: "Only unpaid Lulu jobs can be cancelled." }, { status: 400 })
  }

  try {
    await cancelPrintJob(config, row.luluJobId)
    await updateLuluPrintJobStatus(database, row.luluJobId, "CANCELED")
    return NextResponse.json({ cancelled: true })
  } catch (err) {
    return NextResponse.json({ message: (err as Error).message }, { status: 502 })
  }
}
