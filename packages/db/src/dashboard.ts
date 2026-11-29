import type { D1 } from "./client"

/**
 * The dashboard's sales figures, from the same orders the Orders list shows.
 *
 * An order counts as a sale when its payment is captured and it has not
 * been cancelled; refunded orders have payment_status 'refunded' and so drop
 * out too. Deleted orders are gone from the table and cannot count. Every
 * figure (total, number of orders, average, last days, chart) comes from
 * this one set, so they always agree with each other and with the list.
 *
 * Money is summed per currency and never mixed: the main figures are in the
 * reporting currency, and orders paid in any other currency (USD card
 * payments) are reported beside them, unconverted.
 */
export const SALE = `payment_status = 'captured' AND status != 'cancelled'`

export type CurrencySales = { currency: string; revenueMinor: number; orders: number }

export type SalesSummary = {
  currency: string
  revenueMinor: number
  paidOrders: number
  /** Rounded to the minor unit. */
  averageMinor: number
  /** One entry per day from `sinceDay` to `untilDay` inclusive, oldest first. */
  daily: { day: string; revenueMinor: number }[]
  recentMinor: number
  /** Sales in other currencies, kept apart. */
  other: CurrencySales[]
  /** Display numbers of the orders counted, newest first, so the figure can be checked against the list. */
  countedDisplayIds: number[]
}

export async function salesSummary(
  db: D1,
  input: { currency: string; sinceDay: string; untilDay: string }
): Promise<SalesSummary> {
  const currency = input.currency.toLowerCase()
  const [byCurrency, daily, counted] = await db.batch<Record<string, string | number | null>>([
    db.prepare(
      `SELECT currency_code, COALESCE(SUM(total_minor), 0) AS revenue_minor, COUNT(*) AS orders
         FROM "order" WHERE ${SALE} GROUP BY currency_code`
    ),
    db
      .prepare(
        `SELECT substr(created_at, 1, 10) AS day, COALESCE(SUM(total_minor), 0) AS revenue_minor
           FROM "order" WHERE ${SALE} AND currency_code = ?1 AND substr(created_at, 1, 10) BETWEEN ?2 AND ?3
          GROUP BY day`
      )
      .bind(currency, input.sinceDay, input.untilDay),
    db
      .prepare(`SELECT display_id FROM "order" WHERE ${SALE} AND currency_code = ?1 ORDER BY created_at DESC LIMIT 200`)
      .bind(currency),
  ])

  const rows = byCurrency.results.map((r) => ({
    currency: String(r.currency_code).toLowerCase(),
    revenueMinor: Number(r.revenue_minor || 0),
    orders: Number(r.orders || 0),
  }))
  const main = rows.find((r) => r.currency === currency) || { currency, revenueMinor: 0, orders: 0 }
  const perDay = new Map(daily.results.map((r) => [String(r.day), Number(r.revenue_minor || 0)]))
  const days: { day: string; revenueMinor: number }[] = []
  for (let t = Date.parse(`${input.sinceDay}T00:00:00Z`); t <= Date.parse(`${input.untilDay}T00:00:00Z`); t += 86_400_000) {
    const day = new Date(t).toISOString().slice(0, 10)
    days.push({ day, revenueMinor: perDay.get(day) || 0 })
  }
  return {
    currency,
    revenueMinor: main.revenueMinor,
    paidOrders: main.orders,
    averageMinor: main.orders ? Math.round(main.revenueMinor / main.orders) : 0,
    daily: days,
    recentMinor: days.reduce((sum, d) => sum + d.revenueMinor, 0),
    other: rows.filter((r) => r.currency !== currency && r.orders > 0).sort((a, b) => b.revenueMinor - a.revenueMinor),
    countedDisplayIds: counted.results.map((r) => Number(r.display_id)),
  }
}
