import type { D1, D1Statement } from "./client"
import type { DeliveryType } from "./library"
import { BASE_CURRENCY, convert, convertBetween, convertToBase } from "./money"
import { getFxRates } from "./catalogue"
import { newId } from "./writes"
import { HOUSE_PUBLISHER, isEastAfrica, shipsTo } from "@maktabah/shared"

export type CartLineRow = {
  id: string
  variantId: string
  productId: string
  productHandle: string
  productTitle: string
  /** physical ships; digital is read in the library. */
  deliveryType: DeliveryType
  productSubtitle: string | null
  variantTitle: string
  thumbnail: string | null
  quantity: number
  unitPriceMinor: number
  /** The price the shopper first saw, when the shop has changed it since. */
  priceWasMinor: number | null
  subtotalMinor: number
  /** What is actually on the shelf, for the "only 2 left" messages. */
  available: number
  manageInventory: boolean
  allowBackorder: boolean
  /** Centimetres and grams, for rating a parcel. */
  dimensions: { length: number; width: number; height: number; weight: number }
}

export type CartTotals = {
  itemSubtotalMinor: number
  discountMinor: number
  shippingMinor: number
  freeShipping: boolean
  taxMinor: number
  totalMinor: number
}

export type CartRow = {
  id: string
  customerId: string | null
  email: string | null
  currency: string
  countryCode: string | null
  shippingAddress: Record<string, unknown> | null
  billingAddress: Record<string, unknown> | null
  shippingOptionId: string | null
  promotionCode: string | null
  giftNote: string | null
  completedOrderId: string | null
  /** Books taken out because they are no longer for sale, until the shopper next changes the cart. */
  removedTitles: string[]
  lines: CartLineRow[]
  requiresShipping: boolean
  totals: CartTotals
}

export const DIGITAL_DELIVERY_ID = "digital-delivery"

// Any change the shopper makes also clears the note about books that were taken out.
const touch = (db: D1, cartId: string) =>
  db
    .prepare(`UPDATE cart SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), removed_titles = NULL WHERE id = ?1`)
    .bind(cartId)

export async function createCart(
  db: D1,
  input: { currency: string; countryCode?: string | null; customerId?: string | null; email?: string | null }
): Promise<string> {
  const id = newId("cart")
  await db
    .prepare(
      `INSERT INTO cart (id, customer_id, email, currency_code, country_code)
       VALUES (?1, ?2, ?3, ?4, ?5)`
    )
    .bind(id, input.customerId ?? null, input.email ?? null, input.currency.toLowerCase(), input.countryCode ?? null)
    .run()
  return id
}

type PromoRow = {
  code: string
  type: string
  value: number
  currency_code: string | null
  min_subtotal_minor: number | null
  usage_limit: number | null
  used_count: number
}

const NO_DISCOUNT = { minor: 0, freeShipping: false }

/** What one promotion takes off a cart, in minor units of the cart's currency. */
async function applyRow(
  db: D1,
  promo: PromoRow,
  subtotalMinor: number,
  currency: string
): Promise<{ minor: number; freeShipping: boolean }> {
  if (promo.usage_limit !== null && promo.used_count >= promo.usage_limit) {
    return NO_DISCOUNT
  }
  const into = async (amount: number) => {
    const from = promo.currency_code || BASE_CURRENCY
    if (from === currency) return amount
    const rates = await getFxRates(db)
    return convert(convertToBase(amount, from, rates), currency, rates)
  }
  // Amounts are set in the promotion's currency and compared in the cart's.
  if (promo.min_subtotal_minor && subtotalMinor < (await into(promo.min_subtotal_minor))) {
    return NO_DISCOUNT
  }
  if (promo.type === "free_shipping") {
    return { minor: 0, freeShipping: true }
  }
  if (promo.type === "percentage") {
    return { minor: Math.round((subtotalMinor * Math.min(promo.value, 100)) / 100), freeShipping: false }
  }
  return { minor: Math.min(await into(promo.value), subtotalMinor), freeShipping: false }
}

const LIVE_PROMO = `is_active = 1
  AND (starts_at IS NULL OR starts_at <= ?1)
  AND (ends_at IS NULL OR ends_at >= ?1)`

/** Discount for a code a customer entered. Automatic promotions cannot be entered. */
async function discountFor(
  db: D1,
  code: string | null,
  subtotalMinor: number,
  currency: string
): Promise<{ minor: number; freeShipping: boolean }> {
  if (!code) {
    return NO_DISCOUNT
  }
  const promo = await db
    .prepare(
      `SELECT code, type, value, currency_code, min_subtotal_minor, usage_limit, used_count
         FROM promotion
        WHERE code = ?2 COLLATE NOCASE AND automatic = 0 AND ${LIVE_PROMO}`
    )
    .bind(new Date().toISOString(), code)
    .first<PromoRow>()
  return promo ? applyRow(db, promo, subtotalMinor, currency) : NO_DISCOUNT
}

/** The most generous automatic promotion that currently applies, if any. */
async function automaticDiscount(
  db: D1,
  subtotalMinor: number,
  currency: string
): Promise<{ code: string; minor: number; freeShipping: boolean } | null> {
  const { results } = await db
    .prepare(
      `SELECT code, type, value, currency_code, min_subtotal_minor, usage_limit, used_count
         FROM promotion WHERE automatic = 1 AND ${LIVE_PROMO}`
    )
    .bind(new Date().toISOString())
    .all<PromoRow>()
  let best: { code: string; minor: number; freeShipping: boolean } | null = null
  for (const promo of results) {
    const found = await applyRow(db, promo, subtotalMinor, currency)
    if (!found.minor && !found.freeShipping) continue
    // Free shipping is worth little next to a real discount; prefer the larger cut.
    if (!best || found.minor > best.minor) best = { code: promo.code, ...found }
  }
  return best
}

function parseTitles(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw) return []
  try {
    const list = JSON.parse(raw)
    return Array.isArray(list) ? list.filter((t): t is string => typeof t === "string") : []
  } catch {
    return []
  }
}

export async function getCart(db: D1, cartId: string): Promise<CartRow | null> {
  const cart = await db
    .prepare(`SELECT * FROM cart WHERE id = ?1`)
    .bind(cartId)
    .first<Record<string, any>>()
  if (!cart) {
    return null
  }

  const { results: lines } = await db
    .prepare(
      `SELECT ci.id, ci.variant_id, ci.quantity, ci.unit_price_minor, ci.price_was_minor, ci.title, ci.subtitle, ci.thumbnail,
              v.title AS variant_title, v.manage_inventory, v.allow_backorder,
              v.length_cm, v.width_cm, v.height_cm, v.weight_g,
              p.id AS product_id, p.handle AS product_handle, v.delivery_type,
              (SELECT COALESCE(SUM(stocked_quantity - reserved_quantity), 0)
                 FROM inventory_level WHERE variant_id = v.id) AS available
         FROM cart_item ci
         JOIN variant v ON v.id = ci.variant_id
         JOIN product p ON p.id = v.product_id
        WHERE ci.cart_id = ?1
        ORDER BY ci.rowid`
    )
    .bind(cartId)
    .all<Record<string, any>>()

  const mapped: CartLineRow[] = lines.map((line) => ({
    id: line.id,
    variantId: line.variant_id,
    productId: line.product_id,
    productHandle: line.product_handle,
    productTitle: line.title,
    deliveryType: line.delivery_type,
    productSubtitle: line.subtitle ?? null,
    variantTitle: line.variant_title,
    thumbnail: line.thumbnail ?? null,
    quantity: Number(line.quantity),
    unitPriceMinor: Number(line.unit_price_minor),
    priceWasMinor: line.price_was_minor === null || line.price_was_minor === undefined ? null : Number(line.price_was_minor),
    subtotalMinor: Number(line.unit_price_minor) * Number(line.quantity),
    available: Number(line.available || 0),
    manageInventory: line.manage_inventory === 1,
    allowBackorder: line.allow_backorder === 1,
    dimensions: {
      length: Number(line.length_cm || 0),
      width: Number(line.width_cm || 0),
      height: Number(line.height_cm || 0),
      weight: Number(line.weight_g || 0),
    },
  }))

  const itemSubtotalMinor = mapped.reduce((sum, line) => sum + line.subtotalMinor, 0)
  let promotionCode: string | null = cart.promotion_code ?? null
  let discount = await discountFor(db, promotionCode, itemSubtotalMinor, cart.currency_code)
  if (!discount.minor && !discount.freeShipping) {
    const auto = await automaticDiscount(db, itemSubtotalMinor, cart.currency_code)
    if (auto) {
      promotionCode = auto.code
      discount = auto
    }
  }
  const requiresShipping = mapped.some((line) => line.deliveryType !== "digital")
  const digitalOnly = mapped.length > 0 && !requiresShipping
  const shippingOptionId = digitalOnly
    ? cart.shipping_option_id === DIGITAL_DELIVERY_ID ? DIGITAL_DELIVERY_ID : null
    : cart.shipping_option_id === DIGITAL_DELIVERY_ID ? null : cart.shipping_option_id ?? null
  const shippingMinor = digitalOnly || discount.freeShipping ? 0 : Number(cart.shipping_total || 0)

  return {
    id: cart.id,
    customerId: cart.customer_id ?? null,
    email: cart.email ?? null,
    currency: cart.currency_code,
    countryCode: cart.country_code ?? null,
    shippingAddress: cart.shipping_address ? JSON.parse(cart.shipping_address) : null,
    billingAddress: cart.billing_address ? JSON.parse(cart.billing_address) : null,
    shippingOptionId,
    promotionCode,
    giftNote: cart.gift_note ?? null,
    completedOrderId: cart.completed_order_id ?? null,
    removedTitles: parseTitles(cart.removed_titles),
    lines: mapped,
    requiresShipping,
    totals: {
      itemSubtotalMinor,
      discountMinor: discount.minor,
      shippingMinor,
      freeShipping: discount.freeShipping,
      taxMinor: 0,
      totalMinor: Math.max(itemSubtotalMinor - discount.minor + shippingMinor, 0),
    },
  }
}

/** Most copies of one edition a single cart line can hold. */
export const MAX_LINE_QUANTITY = 99

/** A whole number of copies in 1..MAX_LINE_QUANTITY; anything unreadable is 1. */
export function clampQuantity(quantity: unknown): number {
  const n = Math.round(Number(quantity))
  return Number.isFinite(n) ? Math.min(Math.max(n, 1), MAX_LINE_QUANTITY) : 1
}

export class CartError extends Error {}

/** Whether a variant can be delivered to a country; see `shipsTo`. */
export async function variantShipsTo(db: D1, variantId: string, country: string): Promise<boolean> {
  if (isEastAfrica(country)) return true
  const row = await db
    .prepare(
      `SELECT v.delivery_type, b.publisher
         FROM variant v JOIN product p ON p.id = v.product_id
         LEFT JOIN book b ON b.product_id = p.id
        WHERE v.id = ?1`
    )
    .bind(variantId)
    .first<{ delivery_type: string | null; publisher: string | null }>()
  return !row || shipsTo(country, { publisher: row.publisher, digital: row.delivery_type === "digital" })
}

/** Titles in a cart that cannot be delivered to a country. */
export async function cartTitlesNotShippingTo(db: D1, cartId: string, country: string): Promise<string[]> {
  if (isEastAfrica(country)) return []
  const { results } = await db
    .prepare(
      `SELECT ci.title, v.delivery_type, b.publisher
         FROM cart_item ci
         JOIN variant v ON v.id = ci.variant_id
         JOIN product p ON p.id = v.product_id
         LEFT JOIN book b ON b.product_id = p.id
        WHERE ci.cart_id = ?1`
    )
    .bind(cartId)
    .all<{ title: string; delivery_type: string | null; publisher: string | null }>()
  return results
    .filter((row) => !shipsTo(country, { publisher: row.publisher, digital: row.delivery_type === "digital" }))
    .map((row) => row.title)
}

export function notShippingMessage(titles: string[]): string {
  const list = titles.map((title) => `"${title}"`).join(", ")
  return `Outside East Africa we can only send books published by ${HOUSE_PUBLISHER}. Please remove ${list} from your cart, or deliver to an East African address.`
}

/**
 * Adds a variant to the cart, or increases the quantity if it is already
 * there. The line keeps a copy of the title, cover and price; refreshCart
 * brings that copy up to date while the shopper is still shopping.
 */
export async function addLine(
  db: D1,
  cartId: string,
  variantId: string,
  quantity = 1,
  currency = BASE_CURRENCY
): Promise<void> {
  // Only something a shopper could see on the shelf can go in the cart: a
  // draft, deleted or scheduled product, or one with no price, cannot.
  const row = await db
    .prepare(
      `SELECT p.title, p.subtitle, p.thumbnail, v.title AS variant_title,
              (SELECT amount_minor FROM variant_price WHERE variant_id = v.id AND kind = 'base' AND currency_code = ?2) AS price_cur,
              (SELECT amount_minor FROM variant_price WHERE variant_id = v.id AND kind = 'base' AND currency_code = ?3) AS price_base
         FROM variant v JOIN product p ON p.id = v.product_id
        WHERE v.id = ?1 AND p.status = 'published' AND p.deleted_at IS NULL
          AND (p.publish_at IS NULL OR p.publish_at <= ?4)`
    )
    .bind(variantId, currency.toLowerCase(), BASE_CURRENCY, new Date().toISOString())
    .first<{
      title: string
      subtitle: string | null
      thumbnail: string | null
      variant_title: string
      price_cur: number | null
      price_base: number | null
    }>()
  if (!row) {
    throw new CartError("This edition is not available.")
  }

  const rates = await getFxRates(db)
  const unitPrice =
    row.price_cur ?? (row.price_base === null ? 0 : convert(row.price_base, currency, rates))
  if (!(unitPrice > 0)) {
    throw new CartError("This edition is not available.")
  }

  await db.batch([
    db
      .prepare(
        `INSERT INTO cart_item (id, cart_id, variant_id, quantity, unit_price_minor, title, subtitle, thumbnail)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT (cart_id, variant_id) DO UPDATE SET quantity = MIN(quantity + excluded.quantity, ?9)`
      )
      .bind(
        newId("li"),
        cartId,
        variantId,
        clampQuantity(quantity),
        unitPrice,
        row.title,
        row.subtitle,
        row.thumbnail,
        MAX_LINE_QUANTITY
      ),
    touch(db, cartId),
  ])
}

export async function updateLine(db: D1, cartId: string, lineId: string, quantity: number): Promise<void> {
  const n = Math.round(Number(quantity))
  if (!Number.isFinite(n)) {
    return
  }
  if (n <= 0) {
    await removeLine(db, cartId, lineId)
    return
  }
  await db.batch([
    db
      .prepare(`UPDATE cart_item SET quantity = ?3 WHERE id = ?2 AND cart_id = ?1`)
      .bind(cartId, lineId, clampQuantity(n)),
    touch(db, cartId),
  ])
}

export async function removeLine(db: D1, cartId: string, lineId: string): Promise<void> {
  await db.batch([
    db.prepare(`DELETE FROM cart_item WHERE id = ?2 AND cart_id = ?1`).bind(cartId, lineId),
    touch(db, cartId),
  ])
}

export async function setCartFields(
  db: D1,
  cartId: string,
  fields: {
    email?: string | null
    customerId?: string | null
    shippingAddress?: Record<string, unknown> | null
    billingAddress?: Record<string, unknown> | null
    shippingOptionId?: string | null
    shippingTotalMinor?: number | null
    promotionCode?: string | null
    giftNote?: string | null
    currency?: string
    countryCode?: string | null
  }
): Promise<void> {
  const columns: Record<string, unknown> = {}
  const set = (column: string, value: unknown) => {
    if (value !== undefined) {
      columns[column] = value
    }
  }
  set("email", fields.email)
  set("customer_id", fields.customerId)
  set("shipping_address", fields.shippingAddress === undefined ? undefined : fields.shippingAddress ? JSON.stringify(fields.shippingAddress) : null)
  set("billing_address", fields.billingAddress === undefined ? undefined : fields.billingAddress ? JSON.stringify(fields.billingAddress) : null)
  set("shipping_option_id", fields.shippingOptionId)
  set("shipping_total", fields.shippingTotalMinor)
  set("promotion_code", fields.promotionCode)
  set("gift_note", fields.giftNote)
  set("currency_code", fields.currency?.toLowerCase())
  set("country_code", fields.countryCode)

  const names = Object.keys(columns)
  if (!names.length) {
    return
  }
  const assignments = names.map((name, i) => `${name} = ?${i + 2}`).join(", ")
  await db
    .prepare(
      `UPDATE cart SET ${assignments}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?1`
    )
    .bind(cartId, ...names.map((name) => columns[name]))
    .run()
}

/** Checks a code is usable and stores it on the cart. */
export async function applyPromotion(db: D1, cartId: string, code: string): Promise<boolean> {
  const cart = await getCart(db, cartId)
  if (!cart) {
    return false
  }
  const trimmed = code.trim().toUpperCase().slice(0, 40)
  if (!trimmed) {
    return false
  }
  const discount = await discountFor(db, trimmed, cart.totals.itemSubtotalMinor, cart.currency)
  if (!discount.minor && !discount.freeShipping) {
    return false
  }
  await setCartFields(db, cartId, { promotionCode: trimmed })
  return true
}

/**
 * Re-prices every line in the shopper's new currency. Called when the cart
 * moves region: the snapshot that protects a cart from price changes would
 * otherwise leave it quoting the old currency's figures.
 */
export async function repriceCart(db: D1, cartId: string, currency: string): Promise<void> {
  const code = currency.toLowerCase()
  const { results: lines } = await db
    .prepare(
      `SELECT ci.id, ci.variant_id,
              (SELECT amount_minor FROM variant_price WHERE variant_id = ci.variant_id AND kind = 'base' AND currency_code = ?2) AS price_cur,
              (SELECT amount_minor FROM variant_price WHERE variant_id = ci.variant_id AND kind = 'base' AND currency_code = ?3) AS price_base
         FROM cart_item ci WHERE ci.cart_id = ?1`
    )
    .bind(cartId, code, BASE_CURRENCY)
    .all<{ id: string; price_cur: number | null; price_base: number | null }>()
  if (!lines.length) {
    await setCartFields(db, cartId, { currency: code })
    return
  }
  const rates = await getFxRates(db)
  await db.batch([
    ...lines.map((line) =>
      db
        .prepare(`UPDATE cart_item SET unit_price_minor = ?2, price_was_minor = NULL WHERE id = ?1`)
        .bind(line.id, line.price_cur ?? (line.price_base === null ? 0 : convert(line.price_base, code, rates)))
    ),
    db.prepare(`UPDATE cart SET currency_code = ?2 WHERE id = ?1`).bind(cartId, code),
  ])
}

export type CartChange =
  | { kind: "price"; title: string; fromMinor: number; toMinor: number }
  | { kind: "details"; title: string }
  | { kind: "removed"; title: string }

/**
 * Whether a payment for this cart may be under way. While one is, the cart is
 * left exactly as it is: the amount asked for was worked out from it, and the
 * payment is matched against it when it arrives. A card payment that was
 * started and abandoned stops counting after a day.
 */
async function paymentUnderWay(db: D1, cartId: string): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT
         EXISTS (SELECT 1 FROM mpesa_checkout
                  WHERE cart_id = ?1 AND status IN ('starting', 'pending', 'confirmed', 'review'))
         OR EXISTS (SELECT 1 FROM payment
                     WHERE cart_id = ?1 AND order_id IS NULL
                       AND status IN ('pending', 'authorized', 'captured')
                       AND (provider = 'manual' OR created_at > ?2)) AS busy`
    )
    .bind(cartId, new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
    .first<{ busy: number }>()
  return Boolean(row?.busy)
}

/**
 * Brings the copy each cart line keeps (title, subtitle, cover and price) up
 * to date with the catalogue, and takes out books that are no longer for
 * sale. Nothing is written when nothing changed, and nothing at all while a
 * payment is under way or after the order is placed. Returns what changed.
 */
export async function refreshCart(db: D1, cartId: string): Promise<CartChange[]> {
  const cart = await db
    .prepare(`SELECT currency_code, completed_order_id, removed_titles FROM cart WHERE id = ?1`)
    .bind(cartId)
    .first<{ currency_code: string; completed_order_id: string | null; removed_titles: string | null }>()
  if (!cart || cart.completed_order_id) return []

  const currency = cart.currency_code.toLowerCase()
  const { results: lines } = await db
    .prepare(
      `SELECT ci.id, ci.unit_price_minor, ci.price_was_minor, ci.title, ci.subtitle, ci.thumbnail,
              p.title AS now_title, p.subtitle AS now_subtitle, p.thumbnail AS now_thumbnail,
              (p.status = 'published' AND p.deleted_at IS NULL
                 AND (p.publish_at IS NULL OR p.publish_at <= ?4)) AS on_sale,
              (SELECT amount_minor FROM variant_price WHERE variant_id = v.id AND kind = 'base' AND currency_code = ?2) AS price_cur,
              (SELECT amount_minor FROM variant_price WHERE variant_id = v.id AND kind = 'base' AND currency_code = ?3) AS price_base
         FROM cart_item ci
         JOIN variant v ON v.id = ci.variant_id
         JOIN product p ON p.id = v.product_id
        WHERE ci.cart_id = ?1`
    )
    .bind(cartId, currency, BASE_CURRENCY, new Date().toISOString())
    .all<{
      id: string
      unit_price_minor: number
      price_was_minor: number | null
      title: string
      subtitle: string | null
      thumbnail: string | null
      now_title: string
      now_subtitle: string | null
      now_thumbnail: string | null
      on_sale: number
      price_cur: number | null
      price_base: number | null
    }>()
  if (!lines.length) return []

  const rates = lines.some((l) => l.price_cur === null && l.price_base !== null) ? await getFxRates(db) : null
  const changes: CartChange[] = []
  const statements: D1Statement[] = []
  const removed: string[] = []
  for (const line of lines) {
    const price = line.price_cur ?? (line.price_base === null || !rates ? 0 : convert(line.price_base, currency, rates))
    if (!line.on_sale || !(price > 0)) {
      removed.push(line.title)
      changes.push({ kind: "removed", title: line.title })
      statements.push(db.prepare(`DELETE FROM cart_item WHERE id = ?1`).bind(line.id))
      continue
    }
    const unit = Number(line.unit_price_minor)
    const detailsChanged =
      line.title !== line.now_title ||
      (line.subtitle ?? null) !== (line.now_subtitle ?? null) ||
      (line.thumbnail ?? null) !== (line.now_thumbnail ?? null)
    if (price === unit && !detailsChanged) continue
    if (price !== unit) {
      changes.push({ kind: "price", title: line.now_title, fromMinor: unit, toMinor: price })
    } else {
      changes.push({ kind: "details", title: line.now_title })
    }
    // The first price the shopper saw is kept; it is dropped once the price is back to it.
    const was = line.price_was_minor ?? (price !== unit ? unit : null)
    statements.push(
      db
        .prepare(
          `UPDATE cart_item SET unit_price_minor = ?2, price_was_minor = ?3, title = ?4, subtitle = ?5, thumbnail = ?6
            WHERE id = ?1`
        )
        .bind(line.id, price, was === price ? null : was, line.now_title, line.now_subtitle, line.now_thumbnail)
    )
  }
  if (!statements.length) return []
  // Checked last, just before writing, to keep the window with a payment starting small.
  if (await paymentUnderWay(db, cartId)) return []
  if (removed.length) {
    const titles = [...new Set([...parseTitles(cart.removed_titles), ...removed])]
    statements.push(db.prepare(`UPDATE cart SET removed_titles = ?2 WHERE id = ?1`).bind(cartId, JSON.stringify(titles)))
  }
  try {
    await db.batch(statements)
  } catch (error) {
    // An M-Pesa payment that started a moment ago locks the cart; leave it as it is.
    if (/M-Pesa payment is being processed/.test(String(error))) return []
    throw error
  }
  return changes
}

/** Shipping options a cart's destination can use, priced in its currency. */
export async function listShippingOptions(
  db: D1,
  input: { countryCode: string | null; currency: string; subtotalMinor: number; countyCode?: string | null }
): Promise<{ id: string; name: string; provider: string; amountMinor: number; free: boolean }[]> {
  const { results } = await db
    .prepare(`SELECT * FROM shipping_option WHERE is_active = 1 ORDER BY rank, name`)
    .all<Record<string, any>>()
  const country = (input.countryCode || "").toLowerCase()
  const county = (input.countyCode || "").toLowerCase()
  const rates = await getFxRates(db)

  return results
    .filter((option) => {
      const countries = JSON.parse(option.countries || "[]") as string[]
      if (countries.length && !countries.includes(country)) {
        return false
      }
      if (option.county_prices_json && option.county_prices_json !== "{}") {
        const countyPrices = JSON.parse(option.county_prices_json) as Record<string, number>
        return country === "ke" && Object.prototype.hasOwnProperty.call(countyPrices, county)
      }
      return true
    })
    .map((option) => {
      const countyPrices =
        option.county_prices_json && option.county_prices_json !== "{}"
          ? (JSON.parse(option.county_prices_json) as Record<string, number>)
          : null
      const base = countyPrices ? Number(countyPrices[county]) : Number(option.amount_minor || 0)
      const currency = countyPrices ? "kes" : option.currency_code || BASE_CURRENCY
      // convert() only reads base-currency amounts; a rate set in KES is not USD.
      const inCartCurrency = (minor: number) =>
        currency === input.currency
          ? minor
          : currency === BASE_CURRENCY
            ? convert(minor, input.currency, rates)
            : convertBetween(minor, currency, input.currency, rates) ?? minor
      const amount = inCartCurrency(base)
      const threshold = option.free_above_minor ? inCartCurrency(Number(option.free_above_minor)) : null
      const free = threshold !== null && input.subtotalMinor >= threshold
      return {
        id: option.id,
        name: option.name,
        provider: option.provider,
        amountMinor: free ? 0 : amount,
        free,
      }
    })
}
