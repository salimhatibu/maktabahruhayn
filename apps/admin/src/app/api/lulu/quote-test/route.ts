import { NextResponse, type NextRequest } from "next/server"
import { calculatePrintJobCost, type LuluPrintJobInput } from "@maktabah/db"
import { luluConfig } from "@/lib/lulu"

const LEVELS: LuluPrintJobInput["shipping_level"][] = ["MAIL", "PRIORITY_MAIL", "GROUND", "EXPEDITED", "EXPRESS"]

/**
 * POST /api/lulu/quote-test - raw Lulu shipping and print cost for one package
 * to one address, across shipping levels. Shows exactly what Lulu returns so a
 * checkout quote can be compared against it.
 */
export async function POST(request: NextRequest) {
  const config = luluConfig()
  if (!config) return NextResponse.json({ message: "Lulu API is not configured." }, { status: 503 })

  const b = (await request.json()) as {
    podPackageId?: string
    pageCount?: number
    quantity?: number
    country?: string
    postcode?: string
    city?: string
    levels?: string[]
  }
  const podPackageId = String(b.podPackageId || "").trim()
  const pageCount = Number(b.pageCount)
  const quantity = Math.max(1, Number(b.quantity) || 1)
  const country = String(b.country || "").trim().toUpperCase()
  if (!podPackageId || !Number.isInteger(pageCount) || pageCount <= 0 || country.length !== 2) {
    return NextResponse.json({ message: "A package ID, page count and 2-letter country are required." }, { status: 400 })
  }

  const address = {
    street1: "1 Test Street",
    city: String(b.city || "Test City"),
    country_code: country,
    postcode: String(b.postcode || "").trim(),
    phone_number: "+1 202 555 0100",
  }
  const wanted = (b.levels?.length ? b.levels : ["MAIL", "EXPRESS"]).filter((l) => LEVELS.includes(l as never))

  const quotes = await Promise.all(
    wanted.map(async (level) => {
      try {
        const r = await calculatePrintJobCost(config, {
          line_items: [{ pod_package_id: podPackageId, quantity, page_count: pageCount }],
          shipping_address: address,
          shipping_option: level as LuluPrintJobInput["shipping_level"],
        })
        return {
          level,
          currency: (r.currency || "").toUpperCase(),
          shippingExcl: Number(r.shipping_cost?.total_cost_excl_tax),
          shippingIncl: Number(r.shipping_cost?.total_cost_incl_tax),
          printExcl: Number(r.line_item_costs?.[0]?.total_cost_excl_tax),
          printIncl: Number(r.line_item_costs?.[0]?.total_cost_incl_tax),
          totalIncl: Number(r.total_cost_incl_tax),
        }
      } catch (err) {
        return { level, error: (err as Error).message }
      }
    })
  )

  return NextResponse.json({ quotes })
}
