import { NextResponse, type NextRequest } from "next/server"
import { completePaystackReturn } from "@/lib/cart"
import { siteUrl } from "@/lib/config"

export const dynamic = "force-dynamic"

/**
 * Where Paystack sends the shopper back (?reference=...). The reference only
 * says which attempt to look up: whether it was paid is asked of Paystack
 * with the secret key, and the order is created only from that answer.
 */
export async function GET(request: NextRequest) {
  const reference = request.nextUrl.searchParams.get("reference") || request.nextUrl.searchParams.get("trxref") || ""
  const to = (path: string) => NextResponse.redirect(new URL(path, siteUrl()), 303)
  if (!/^[A-Za-z0-9.=-]{1,100}$/.test(reference)) return to("/checkout?step=delivery&payment=failed")

  const result = await completePaystackReturn(reference)
  if (result.type === "order") return to(`/checkout/complete?order=${encodeURIComponent(result.orderId)}`)
  if (result.type === "pending") return to("/checkout?step=delivery&payment=pending")
  return to(/finish the order/.test(result.message) ? "/checkout?step=delivery&payment=review" : "/checkout?step=delivery&payment=failed")
}
