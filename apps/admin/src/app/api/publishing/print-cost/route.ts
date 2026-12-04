import { NextResponse, type NextRequest } from "next/server"
import { calculatePrintJobCost } from "@maktabah/db"
import { luluConfig } from "@/lib/lulu"

// A real GB address, so Lulu will cost the job; only the print cost is read, not shipping.
const QUOTE_ADDRESS = {
  street1: "1 Test Street",
  city: "London",
  country_code: "GB",
  postcode: "EC1A 1BB",
  phone_number: "+44 20 7946 0000",
}

/** POST /api/publishing/print-cost - Lulu's per-book print cost for a package and page count. */
export async function POST(request: NextRequest) {
  const config = luluConfig()
  if (!config) {
    return NextResponse.json({ message: "Lulu API is not configured." }, { status: 503 })
  }
  const body = (await request.json()) as { podPackageId?: string; pageCount?: number }
  const podPackageId = String(body.podPackageId || "").trim()
  const pageCount = Number(body.pageCount)
  if (!podPackageId || !Number.isInteger(pageCount) || pageCount <= 0) {
    return NextResponse.json({ message: "A package ID and page count are required." }, { status: 400 })
  }

  try {
    const result = await calculatePrintJobCost(config, {
      line_items: [{ pod_package_id: podPackageId, quantity: 1, page_count: pageCount }],
      shipping_address: QUOTE_ADDRESS,
      shipping_option: "MAIL",
    })
    const unit = Number(result.line_item_costs?.[0]?.total_cost_incl_tax)
    if (!Number.isFinite(unit)) {
      return NextResponse.json({ message: "Lulu returned no print cost." }, { status: 502 })
    }
    return NextResponse.json({ unitCost: unit, currency: (result.currency || "USD").toUpperCase() })
  } catch (err) {
    return NextResponse.json({ message: (err as Error).message }, { status: 502 })
  }
}
