import {
  ArrowUpRightOnBox,
  BellAlert,
  BuildingStorefront,
  Envelope,
  Plus,
  ShoppingCart,
  Star,
  Tag,
  Users,
} from "@medusajs/icons"
import Link from "next/link"
import { getSettings, salesSummary, SALE } from "@maktabah/db"
import { db } from "@/lib/db"

const DAYS = 14

const money = (minor: number, currency: string) =>
  new Intl.NumberFormat("en", {
    style: "currency",
    currency: currency.toUpperCase(),
    maximumFractionDigits: currency.toLowerCase() === "kes" ? 0 : 2,
  }).format(minor / 100)

const PAYMENT: Record<string, [string, string]> = {
  captured: ["Paid", "ok"],
  authorized: ["Authorised", "info"],
  awaiting: ["Awaiting", "warn"],
  failed: ["Failed", "bad"],
  refunded: ["Refunded", "muted"],
}

/**
 * Dashboard. The figures the previous one led with: what has sold, what is in
 * the catalogue, and what needs attention.
 */
export default async function DashboardPage() {
  const database = await db()
  const today = new Date().toISOString().slice(0, 10)
  const since = new Date(Date.now() - (DAYS - 1) * 86_400_000).toISOString().slice(0, 10)
  const settings = await getSettings<{ reporting?: { currency?: string } }>(database)
  const currency = (settings.reporting?.currency || "kes").toLowerCase()

  // The sales figures all come from one helper, so they agree with each other
  // and with the Orders list: paid, not cancelled or refunded, per currency.
  const [sales, [totals, recent, lowStock]] = await Promise.all([
    salesSummary(database, { currency, sinceDay: since, untilDay: today }),
    database.batch<Record<string, number | string | null>>([
      database.prepare(`
        SELECT
          (SELECT COUNT(*) FROM "order") AS orders,
          (SELECT COUNT(*) FROM "order" WHERE ${SALE} AND fulfillment_status = 'not_fulfilled') AS to_fulfil,
          (SELECT COUNT(*) FROM product WHERE status = 'published' AND deleted_at IS NULL) AS published,
          (SELECT COUNT(*) FROM product WHERE status != 'published' AND deleted_at IS NULL) AS drafts,
          (SELECT COUNT(*) FROM customer) AS customers,
          (SELECT COUNT(*) FROM review WHERE status = 'pending') AS pending_reviews,
          (SELECT COUNT(*) FROM newsletter_subscriber) AS subscribers,
          (SELECT COUNT(*) FROM cart WHERE completed_order_id IS NULL) AS open_carts
      `),
      database.prepare(
        `SELECT id, display_id, email, total_minor, currency_code, payment_status, created_at
           FROM "order" ORDER BY created_at DESC LIMIT 6`
      ),
      database.prepare(
        `SELECT p.id, p.title, v.title AS variant, il.stocked_quantity - il.reserved_quantity AS available
           FROM inventory_level il
           JOIN variant v ON v.id = il.variant_id
           JOIN product p ON p.id = v.product_id
          WHERE p.deleted_at IS NULL AND v.manage_inventory = 1
            AND il.stocked_quantity - il.reserved_quantity <= COALESCE(v.low_stock_threshold, 5)
          ORDER BY available ASC LIMIT 6`
      ),
    ]),
  ])

  const row = totals.results[0] || {}
  const n = (key: string) => Number(row[key] ?? 0)
  const show = (minor: number) => money(minor, currency)

  const series = sales.daily.map((d) => ({
    key: d.day,
    label: new Date(`${d.day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short" }),
    value: d.revenueMinor,
  }))
  const peak = Math.max(1, ...series.map((s) => s.value))
  const counted = sales.countedDisplayIds.length
    ? `Counts orders ${sales.countedDisplayIds.slice(0, 12).map((id) => `#${id}`).join(", ")}${sales.countedDisplayIds.length > 12 ? " and more" : ""}: paid, not cancelled or refunded.`
    : "No paid orders yet."

  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`

  const kpis = [
    { label: "Orders", value: n("orders"), note: `${n("to_fulfil")} waiting to ship`, href: "/orders", icon: ShoppingCart, tone: "green" },
    { label: "Customers", value: n("customers"), note: plural(n("open_carts"), "open cart"), href: "/customers", icon: Users, tone: "plum" },
    { label: "Books on sale", value: n("published"), note: plural(n("drafts"), "draft"), href: "/products", icon: Tag, tone: "gold" },
    { label: "Subscribers", value: n("subscribers"), note: "Newsletter list", href: "/newsletter", icon: Envelope, tone: "teal" },
  ]

  const attention = [
    { label: "Orders to fulfil", value: n("to_fulfil"), href: "/orders", icon: ShoppingCart },
    { label: "Reviews awaiting approval", value: n("pending_reviews"), href: "/reviews", icon: Star },
    { label: "Books running low", value: lowStock.results.length, href: "/stock-alerts", icon: BellAlert },
    { label: "Draft books", value: n("drafts"), href: "/products?view=draft", icon: Tag },
  ]

  return (
    <div className="mr-dash">
      <section className="mr-welcome">
        <div>
          <h1>Assalamu alaikum.</h1>
          <p>Here is how Maktabah Ruhayn is doing today.</p>
        </div>
        <div className="mr-health">
          <span className="mr-dot" aria-hidden="true" />
          <span>
            The shop is live
            <small>{n("published")} books published</small>
          </span>
        </div>
      </section>

      <div className="mr-bento">
        <section className="mr-card mr-card-hero" aria-labelledby="revenue-title">
          <div className="mr-card-head">
            <h2 id="revenue-title">Captured revenue</h2>
            <span className="mr-hero-chip">All time</span>
          </div>
          <p className="mr-hero-figure" title={counted}>{show(sales.revenueMinor)}</p>
          <dl className="mr-hero-stats">
            <div>
              <dt>Paid orders</dt>
              <dd>{sales.paidOrders}</dd>
            </div>
            <div>
              <dt>Average order</dt>
              <dd>{show(sales.averageMinor)}</dd>
            </div>
            <div>
              <dt>Last {DAYS} days</dt>
              <dd>{show(sales.recentMinor)}</dd>
            </div>
          </dl>
          <div className="mr-hero-chart" role="img" aria-label={`Revenue for each of the last ${DAYS} days`}>
            {series.map((s, i) => (
              <span
                key={s.key}
                className={i === series.length - 1 ? "is-today" : ""}
                style={{ height: `${Math.max(4, (s.value / peak) * 100)}%` }}
                title={`${s.label}: ${show(s.value)}`}
              />
            ))}
          </div>
          <div className="mr-hero-axis">
            <span>{series[0].label}</span>
            <span>Today</span>
          </div>
          <p className="mr-hero-note">
            {counted}
            {sales.other.length
              ? ` Also paid in other currencies, not included above: ${sales.other
                  .map((o) => `${money(o.revenueMinor, o.currency)} (${o.orders} order${o.orders === 1 ? "" : "s"})`)
                  .join(", ")}.`
              : ""}
          </p>
        </section>

        {kpis.map((k) => (
          <Link key={k.label} href={k.href} className="mr-card mr-kpi">
            <span className={`mr-chip mr-tone-${k.tone}`} aria-hidden="true">
              <k.icon />
            </span>
            <span className="mr-kpi-label">{k.label}</span>
            <span className="mr-kpi-value">{k.value.toLocaleString("en")}</span>
            <span className="mr-kpi-note">{k.note}</span>
          </Link>
        ))}

        <section className="mr-card mr-card-attention" aria-labelledby="attention-title">
          <div className="mr-card-head">
            <h2 id="attention-title">Needs attention</h2>
          </div>
          <ul className="mr-rows">
            {attention.map((a) => (
              <li key={a.label}>
                <Link href={a.href} className="mr-row-link">
                  <span className="mr-row-icon" aria-hidden="true">
                    <a.icon />
                  </span>
                  <span className="mr-row-label">{a.label}</span>
                  <span className={`mr-count ${a.value ? "is-hot" : ""}`}>{a.value}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <section className="mr-card mr-card-orders" aria-labelledby="recent-title">
          <div className="mr-card-head">
            <h2 id="recent-title">Recent orders</h2>
            <Link href="/orders" className="mr-link">
              View all
            </Link>
          </div>
          {recent.results.length ? (
            <ul className="mr-rows">
              {recent.results.map((o) => {
                const [label, tone] = PAYMENT[String(o.payment_status)] || [String(o.payment_status), "muted"]
                return (
                  <li key={String(o.id)}>
                    <Link href={`/orders/${o.id}`} className="mr-row-link">
                      <span className="mr-order-no">#{String(o.display_id)}</span>
                      <span className="mr-row-label">
                        {String(o.email)}
                        <small>{new Date(String(o.created_at)).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Nairobi" })}</small>
                      </span>
                      <span className={`mr-pill mr-pill-${tone}`}>{label}</span>
                      <span className="mr-row-amount">
                        {money(Number(o.total_minor), String(o.currency_code))}
                      </span>
                    </Link>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="mr-card-empty">No orders yet. They will appear here as soon as someone checks out.</p>
          )}
        </section>

        <section className="mr-card mr-card-stock" aria-labelledby="stock-title">
          <div className="mr-card-head">
            <h2 id="stock-title">Low stock</h2>
            <Link href="/stock-alerts" className="mr-link">
              Alerts
            </Link>
          </div>
          {lowStock.results.length ? (
            <ul className="mr-rows">
              {lowStock.results.map((item) => (
                <li key={`${item.id}-${item.variant}`}>
                  <Link href={`/products/${item.id}`} className="mr-row-link">
                    <span className="mr-row-label">
                      {String(item.title)}
                      <small>{String(item.variant)}</small>
                    </span>
                    <span className={`mr-pill ${Number(item.available) <= 0 ? "mr-pill-bad" : "mr-pill-warn"}`}>
                      {Number(item.available) <= 0 ? "Out of stock" : `${item.available} left`}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mr-card-empty">Nothing is running low.</p>
          )}
        </section>
      </div>

      <section className="mr-actions" aria-labelledby="actions-title">
        <div className="mr-actions-intro">
          <span className="mr-chip mr-tone-green" aria-hidden="true">
            <BuildingStorefront />
          </span>
          <div>
            <h2 id="actions-title">Quick actions</h2>
            <p>The things you do most often.</p>
          </div>
        </div>
        <div className="mr-actions-list">
          <Link href="/products/new" className="mr-action is-primary">
            <Plus /> Add a book
          </Link>
          <Link href="/orders" className="mr-action">
            <ShoppingCart /> Fulfil orders
          </Link>
          <Link href="/reviews" className="mr-action">
            <Star /> Moderate reviews
          </Link>
          <Link href="/storefront" className="mr-action">
            <ArrowUpRightOnBox /> Edit storefront
          </Link>
        </div>
      </section>
    </div>
  )
}
