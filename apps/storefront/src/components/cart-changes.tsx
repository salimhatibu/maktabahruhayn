import { formatMoney } from "@/lib/format"
import type { CartSummary } from "@/lib/cart"

/**
 * Tells the shopper what the shop changed in their cart since they added it:
 * books no longer for sale that were taken out, and prices that moved.
 */
export function CartChanges({ summary }: { summary: CartSummary | null }) {
  const removed = summary?.removedTitles || []
  const repriced = (summary?.items || []).filter((item) => item.priceWas !== null)
  if (!removed.length && !repriced.length) return null
  return (
    <div className="cart-changes" role="status">
      {removed.length ? (
        <p>
          {removed.length === 1
            ? `“${removed[0]}” is no longer available, so it was taken out of your cart.`
            : `These books are no longer available, so they were taken out of your cart: ${removed.map((t) => `“${t}”`).join(", ")}.`}
        </p>
      ) : null}
      {repriced.length ? (
        <p>
          {repriced.length === 1 ? "A price in your cart has changed" : "Some prices in your cart have changed"} since you
          added {repriced.length === 1 ? "it" : "them"}. The cart shows the current price.
        </p>
      ) : null}
    </div>
  )
}

/** The earlier price beside a line whose price changed. */
export function PriceWas({ was, quantity, currency }: { was: number | null; quantity: number; currency: string }) {
  if (was === null) return null
  return <small className="price-was">Was {formatMoney(was * quantity, currency)}</small>
}
