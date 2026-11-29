import type { D1 } from "./client"
import { finalizePaidCart, recordPendingPayment, settlePayment, type FinalizeResult } from "./orders"
import type { PaystackTransaction } from "./payments/paystack"

/**
 * Card checkout through Paystack, on the same rails as M-Pesa: the attempt is
 * recorded against the cart before the shopper leaves for Paystack, and the
 * order is only created through finalizePaidCart once Paystack itself
 * confirms the money, for the amount and currency that was asked for.
 */
export async function beginPaystackPayment(
  db: D1,
  input: { cartId: string; reference: string; amountMinor: number; currency: string }
): Promise<void> {
  await recordPendingPayment(db, { ...input, provider: "paystack" })
}

export type PaystackConfirmation =
  | FinalizeResult
  | { ok: false; reason: "unknown_reference" | "not_paid" | "payment_mismatch"; detail?: string }

/** Paystack statuses that end an attempt without money. */
const FAILED = new Set(["failed", "abandoned", "reversed"])

/**
 * Applies a transaction as Paystack reported it (from Verify Transaction,
 * never from the browser). Safe to call any number of times, from the
 * shopper's return and the webhook alike: the order is made once.
 */
export async function confirmPaystackTransaction(db: D1, tx: PaystackTransaction): Promise<PaystackConfirmation> {
  const row = await db
    .prepare(`SELECT cart_id, order_id, amount_minor, currency_code, status FROM payment WHERE provider = 'paystack' AND reference = ?1`)
    .bind(tx.reference)
    .first<{ cart_id: string | null; order_id: string | null; amount_minor: number; currency_code: string; status: string }>()
  if (!row || !row.cart_id) return { ok: false, reason: "unknown_reference" }

  if (tx.status !== "success") {
    if (FAILED.has(tx.status)) {
      await settlePayment(db, { provider: "paystack", reference: tx.reference, status: "failed", raw: tx })
    }
    return { ok: false, reason: "not_paid", detail: tx.status }
  }

  // The amount and currency are the ones recorded when the payment started.
  // Anything else is kept for a person to look at, never turned into an order.
  if (tx.currency !== row.currency_code || !Number.isSafeInteger(tx.amountMinor) || tx.amountMinor !== Number(row.amount_minor)) {
    await db
      .prepare(`UPDATE payment SET raw = ?2, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE provider = 'paystack' AND reference = ?1 AND order_id IS NULL`)
      .bind(tx.reference, JSON.stringify({ mismatch: true, transaction: tx }))
      .run()
    return {
      ok: false,
      reason: "payment_mismatch",
      detail: `paid ${tx.amountMinor} ${tx.currency}, expected ${row.amount_minor} ${row.currency_code}`,
    }
  }

  await settlePayment(db, { provider: "paystack", reference: tx.reference, status: "captured", raw: tx })
  return finalizePaidCart(db, {
    cartId: row.cart_id,
    provider: "paystack",
    reference: tx.reference,
    paidMinor: tx.amountMinor,
    currency: tx.currency,
  })
}
