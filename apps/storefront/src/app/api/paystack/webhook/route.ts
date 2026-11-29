import { NextResponse, type NextRequest } from "next/server"
import { confirmPaystackTransaction, paystack } from "@maktabah/db"
import { db } from "@/lib/db"
import { notifyConfirmedOrder } from "@/lib/order-notifications"
import { paystackSecret } from "@/lib/payments"

export const dynamic = "force-dynamic"

/**
 * Paystack's webhook (Settings > API Keys & Webhooks). The body is signed
 * with the secret key (x-paystack-signature, HMAC-SHA512) and nothing
 * unsigned is accepted. Even a signed event is not trusted for the amount:
 * the transaction is verified again with Paystack before it can place an
 * order. A shopper who closes the tab after paying still gets their order.
 *
 * Answers 200 once handled (or deliberately ignored) and 5xx when it could not
 * be processed, so Paystack retries. Replays are harmless.
 */
export async function POST(request: NextRequest) {
  const secret = paystackSecret()
  if (!secret) return NextResponse.json({ error: "Not configured" }, { status: 503 })

  const body = await request.text()
  if (body.length > 100_000 || !(await paystack.verifyWebhookSignature(secret, body, request.headers.get("x-paystack-signature")))) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 })
  }

  let event: { event?: string; data?: { reference?: string } }
  try {
    event = JSON.parse(body)
  } catch {
    return NextResponse.json({ received: true })
  }
  const reference = String(event.data?.reference || "")
  if (event.event !== "charge.success" || !reference) {
    return NextResponse.json({ received: true })
  }

  try {
    const database = await db()
    const tx = await paystack.verifyTransaction(secret, reference)
    const result = await confirmPaystackTransaction(database, tx)
    if (result.ok) {
      await notifyConfirmedOrder(database, result.orderId)
    } else if (result.reason !== "not_paid") {
      console.error("Paystack payment could not become an order", reference, result)
    }
    return NextResponse.json({ received: true })
  } catch (error) {
    console.error("Paystack webhook could not be processed", reference, error)
    return NextResponse.json({ error: "Could not process" }, { status: 503 })
  }
}
