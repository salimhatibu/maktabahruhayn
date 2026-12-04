import { cookies } from "next/headers"
import {
  addLine as dbAddLine,
  applyPromotion as dbApplyPromotion,
  beginMpesaCheckout,
  beginPaystackPayment,
  cancelUnsentMpesaCheckout,
  cartTitlesNotShippingTo,
  convertBetween,
  INTERNATIONAL_FLAT_RATE,
  INTERNATIONAL_SHIPPING,
  luluCartLines,
  notShippingMessage,
  quoteLuluShipping,
  variantShipsTo,
  confirmPaystackTransaction,
  CartError,
  convert,
  createCart,
  DIGITAL_DELIVERY_ID,
  finalizeMpesaCheckout,
  findLatestManualMpesaPayment,
  hasUnresolvedManualMpesaPayment as dbHasUnresolvedManualMpesaPayment,
  getCart as dbGetCart,
  getFxRates,
  getSettings,
  listShippingOptions as dbListShippingOptions,
  latestMpesaCheckout,
  markMpesaCheckoutSent,
  newId,
  recordManualMpesaSubmission,
  reviewMpesaCheckout,
  removeLine as dbRemoveLine,
  refreshCart,
  repriceCart,
  setCartFields,
  setMpesaCheckoutAmount,
  settlePayment,
  STANDARD_SHIPPING_ID,
  toMajor,
  toMinor,
  updateLine as dbUpdateLine,
  type CartRow,
  type D1,
} from "@maktabah/db"
import { HOUSE_PUBLISHER, isEastAfrica, resolveRegion } from "@maktabah/shared"
import { luluConfig } from "./lulu"
import { getAuthToken } from "./auth"
import { AFFILIATE_COOKIE, CART_COOKIE, LAST_ORDER_COOKIE, mediaUrl, siteUrl } from "./config"
import { db } from "./db"
import { mpesa, mpesaConfig, paystack, paystackSecret } from "./payments"
import { currentRegion } from "./region-context"
import { notifyConfirmedOrder } from "./order-notifications"

/**
 * The shopping cart, stored in D1.
 *
 * Money crosses this boundary in major units, as the cart page, drawer and
 * checkout forms expect, while the database keeps integer minor units.
 */

export type CartLine = {
  id: string
  title?: string
  product_id?: string | null
  product_title?: string | null
  product_handle?: string | null
  product_subtitle?: string | null
  variant_title?: string | null
  variant_id?: string | null
  thumbnail?: string | null
  quantity: number
  unit_price?: number
  compare_at_unit_price?: number | null
  /** The price the shopper first saw, when the shop has changed it since. */
  price_was?: number | null
  subtotal?: number
  variant?: {
    inventory_quantity?: number | null
    manage_inventory?: boolean | null
    allow_backorder?: boolean | null
  } | null
}

export type Address = {
  first_name?: string | null
  last_name?: string | null
  address_1?: string | null
  address_2?: string | null
  city?: string | null
  postal_code?: string | null
  country_code?: string | null
  phone?: string | null
  province?: string | null
}

export type PaymentSession = {
  id: string
  provider_id: string
  status: string
  data?: Record<string, unknown>
}

export type Cart = {
  id: string
  email?: string | null
  customer_id?: string | null
  currency_code?: string
  region_id?: string
  metadata?: Record<string, unknown> | null
  items?: CartLine[]
  promotions?: { id: string; code?: string | null }[]
  shipping_address?: Address | null
  shipping_methods?: { name?: string; amount?: number; shipping_option_id?: string }[]
  payment_collection?: { id: string; payment_sessions?: PaymentSession[] } | null
  total?: number
  subtotal?: number
  item_subtotal?: number
  shipping_total?: number
  tax_total?: number
  discount_total?: number
  /** Books taken out because they are no longer for sale. */
  removed_titles?: string[]
}

/** Serializable cart snapshot for client components (drawer, badge). */
export type CartSummary = {
  id: string
  count: number
  currency: string
  subtotal: number
  items: {
    id: string
    title: string
    handle: string | null
    variantTitle: string | null
    thumbnail: string | null
    quantity: number
    unitPrice: number
    compareAt: number | null
    /** The price the shopper first saw, when it has changed since. */
    priceWas: number | null
  }[]
  /** Books taken out because they are no longer for sale. */
  removedTitles: string[]
}

export function summarizeCart(cart: Cart | null): CartSummary | null {
  if (!cart) {
    return null
  }
  const items = (cart.items || []).map((item) => ({
    id: item.id,
    title: item.product_title || item.title || "Book",
    handle: item.product_handle || null,
    variantTitle: item.variant_title || null,
    thumbnail: mediaUrl(item.thumbnail),
    quantity: item.quantity,
    unitPrice: item.unit_price || 0,
    compareAt:
      item.compare_at_unit_price && item.compare_at_unit_price > (item.unit_price || 0)
        ? item.compare_at_unit_price
        : null,
    priceWas: typeof item.price_was === "number" && item.price_was !== item.unit_price ? item.price_was : null,
  }))
  return {
    id: cart.id,
    count: items.reduce((sum, item) => sum + item.quantity, 0),
    currency: cart.currency_code || "usd",
    subtotal:
      typeof cart.item_subtotal === "number"
        ? cart.item_subtotal
        : items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0),
    items,
    removedTitles: cart.removed_titles || [],
  }
}


/** Gift details ride along on the cart and are copied onto the order. */
type GiftMetadata = { is_gift?: boolean; gift_message?: string; gift_wrap?: boolean; affiliate_code?: string }

function parseGift(note: string | null): GiftMetadata {
  if (!note) {
    return {}
  }
  try {
    return JSON.parse(note) as GiftMetadata
  } catch {
    return {}
  }
}

function toCart(row: CartRow): Cart {
  const metadata = parseGift(row.giftNote)
  return {
    id: row.id,
    email: row.email,
    customer_id: row.customerId,
    currency_code: row.currency,
    region_id: row.currency,
    metadata,
    items: row.lines.map((line) => ({
      id: line.id,
      title: line.productTitle,
      product_id: line.productId,
      product_title: line.productTitle,
      product_handle: line.productHandle,
      product_subtitle: line.productSubtitle,
      variant_title: line.variantTitle,
      variant_id: line.variantId,
      thumbnail: line.thumbnail,
      quantity: line.quantity,
      unit_price: toMajor(line.unitPriceMinor),
      price_was: line.priceWasMinor === null ? null : toMajor(line.priceWasMinor),
      subtotal: toMajor(line.subtotalMinor),
      variant: {
        inventory_quantity: line.available,
        manage_inventory: line.manageInventory,
        allow_backorder: line.allowBackorder,
      },
    })),
    promotions: row.promotionCode ? [{ id: row.promotionCode, code: row.promotionCode }] : [],
    shipping_address: (row.shippingAddress as Address) || null,
    shipping_methods: row.shippingOptionId
      ? [{ shipping_option_id: row.shippingOptionId, amount: toMajor(row.totals.shippingMinor) }]
      : [],
    payment_collection: null,
    item_subtotal: toMajor(row.totals.itemSubtotalMinor),
    subtotal: toMajor(row.totals.itemSubtotalMinor),
    discount_total: toMajor(row.totals.discountMinor),
    shipping_total: toMajor(row.totals.shippingMinor),
    tax_total: toMajor(row.totals.taxMinor),
    total: toMajor(row.totals.totalMinor),
    removed_titles: row.removedTitles,
  }
}

async function cartId(): Promise<string | null> {
  return (await cookies()).get(CART_COOKIE)?.value || null
}

/**
 * A started card payment holds the cart's prices, so a shopper who left
 * Paystack's page would otherwise keep the old prices for a day. Paystack is
 * asked, never assumed: only an attempt it reports as unpaid is let go.
 */
async function releaseAbandonedCardPayments(database: D1, id: string) {
  const secret = paystackSecret()
  if (!secret) return
  const { results } = await database
    .prepare(`SELECT reference FROM payment WHERE cart_id = ?1 AND provider = 'paystack' AND status = 'pending' AND order_id IS NULL`)
    .bind(id)
    .all<{ reference: string }>()
  for (const { reference } of results) {
    try {
      const tx = await paystack.verifyTransaction(secret, reference)
      if (tx.status !== "success") await confirmPaystackTransaction(database, tx)
    } catch (error) {
      console.error("Could not check a card payment with Paystack", reference, error)
    }
  }
}

export async function getCart(): Promise<Cart | null> {
  const id = await cartId()
  if (!id) {
    return null
  }
  const database = await db()
  await releaseAbandonedCardPayments(database, id)
  // The cart follows the catalogue while the shopper is still shopping.
  await refreshCart(database, id).catch((error) => console.error("Could not bring the cart up to date", id, error))
  const row = await dbGetCart(database, id)
  // A completed cart is history; the shopper starts a new one.
  if (!row || row.completedOrderId) {
    return null
  }
  return toCart(row)
}

async function setCartCookie(id: string) {
  const jar = await cookies()
  jar.set(CART_COOKIE, id, {
    path: "/",
    sameSite: "lax",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24 * 14,
  })
}

/** Creates a cart when needed. Only callable from server actions. */
export async function ensureCart(): Promise<Cart> {
  const existing = await getCart()
  if (existing) {
    return existing
  }
  const [database, region, jar] = await Promise.all([db(), currentRegion(), cookies()])
  const affiliate = jar.get(AFFILIATE_COOKIE)?.value
  // A cart started while signed in belongs to that account from the start.
  const { getCustomer } = await import("./auth")
  const customer = await getCustomer().catch(() => null)
  const id = await createCart(database, {
    currency: region.currency,
    countryCode: region.country,
    customerId: customer?.id ?? null,
    email: customer?.email ?? null,
  })
  if (affiliate) {
    // Carried onto the order, where the admin credits the affiliate.
    await setCartFields(database, id, { giftNote: JSON.stringify({ affiliate_code: affiliate }) })
  }
  await setCartCookie(id)
  const row = await dbGetCart(database, id)
  return toCart(row as CartRow)
}

export async function addLine(variantId: string, quantity = 1) {
  const database = await db()
  const existing = await getCart()
  const country = String(existing?.shipping_address?.country_code || (await currentRegion()).country)
  if (!(await variantShipsTo(database, variantId, country))) {
    throw new CartError(`Outside East Africa we can only send books published by ${HOUSE_PUBLISHER}.`)
  }
  const cart = existing || (await ensureCart())
  await dbAddLine(database, cart.id, variantId, quantity, cart.currency_code || "usd")
  return getCart()
}

export async function updateLine(lineId: string, quantity: number) {
  const cart = await ensureCart()
  await dbUpdateLine(await db(), cart.id, lineId, quantity)
  return getCart()
}

export async function removeLine(lineId: string) {
  const cart = await ensureCart()
  await dbRemoveLine(await db(), cart.id, lineId)
  return getCart()
}

/** Moves the cart to another currency, re-pricing what is already in it. */
export async function moveCartToRegion(regionId: string) {
  const cart = await getCart()
  if (!cart || cart.currency_code === regionId) {
    return cart
  }
  await repriceCart(await db(), cart.id, regionId)
  return getCart()
}

/**
 * Links the current cart to the signed-in customer, so the order lands in
 * their account and their reviews count as verified purchases.
 */
export async function attachCartToCustomer() {
  const [cart, token] = await Promise.all([getCart(), getAuthToken()])
  if (!cart || !token) {
    return
  }
  const { getCustomer } = await import("./auth")
  const customer = await getCustomer().catch(() => null)
  if (customer && cart.customer_id !== customer.id) {
    await setCartFields(await db(), cart.id, { customerId: customer.id, email: cart.email || customer.email })
  }
}

export async function applyPromotion(code: string): Promise<{ applied: boolean; cart: Cart | null }> {
  const cart = await ensureCart()
  const applied = await dbApplyPromotion(await db(), cart.id, code)
  return { applied, cart: await getCart() }
}

export async function removePromotion(code: string) {
  const cart = await ensureCart()
  // Only clear the code the shopper actually asked to remove.
  if (cart.promotions?.some((promotion) => promotion.code === code)) {
    await setCartFields(await db(), cart.id, { promotionCode: null })
  }
  return getCart()
}

export type GiftOptions = { is_gift: boolean; gift_message: string; gift_wrap: boolean }

export function readGiftOptions(cart: Cart | null): GiftOptions {
  const meta = cart?.metadata || {}
  return {
    is_gift: meta.is_gift === true,
    gift_message: typeof meta.gift_message === "string" ? meta.gift_message : "",
    gift_wrap: meta.gift_wrap === true,
  }
}

/** Gift details travel with the order on the cart. */
export async function setGiftOptions(options: GiftOptions) {
  const cart = await ensureCart()
  const metadata: GiftMetadata = {
    ...(cart.metadata as GiftMetadata),
    is_gift: options.is_gift,
    gift_message: options.is_gift ? options.gift_message.slice(0, 300) : "",
    gift_wrap: options.is_gift && options.gift_wrap,
  }
  await setCartFields(await db(), cart.id, { giftNote: JSON.stringify(metadata) })
  return getCart()
}

export async function updateCartAddress(input: {
  email: string
  first_name: string
  last_name: string
  address_1: string
  address_2?: string
  city: string
  postal_code: string
  country_code: string
  phone: string
  province?: string
}) {
  const cart = await ensureCart()
  const address = {
    first_name: input.first_name,
    last_name: input.last_name,
    address_1: input.address_1,
    address_2: input.address_2 || "",
    city: input.city,
    postal_code: input.postal_code,
    country_code: input.country_code.toLowerCase(),
    phone: input.phone,
    province: input.province || input.city,
  }
  const database = await db()
  await setCartFields(database, cart.id, {
    email: input.email,
    shippingAddress: address,
    billingAddress: address,
    countryCode: address.country_code,
  })
  // A delivery address in another currency region re-prices the cart.
  const region = resolveRegion(address.country_code)
  if (region.currency !== cart.currency_code) {
    await repriceCart(database, cart.id, region.currency)
  }
  return getCart()
}

export type ShippingOption = {
  id: string
  name: string
  amount?: number
  price_type?: string
}

export async function listShippingOptions(id: string): Promise<ShippingOption[]> {
  const database = await db()
  const row = await dbGetCart(database, id)
  if (!row) {
    return []
  }
  if (row.lines.length && !row.requiresShipping) {
    return [{ id: DIGITAL_DELIVERY_ID, name: "Digital delivery (no shipping)", amount: 0, price_type: "flat" }]
  }
  if (row.countryCode && !isEastAfrica(row.countryCode)) {
    return internationalOptions(database, row)
  }
  const options = await dbListShippingOptions(database, {
    countryCode: row.countryCode,
    currency: row.currency,
    subtotalMinor: row.totals.itemSubtotalMinor,
    countyCode: (row.shippingAddress as Record<string, string> | null)?.province,
  })

  const flat: ShippingOption[] = options.map((option) => ({
    id: option.id,
    name: option.free ? `${option.name} (free)` : option.name,
    amount: row.totals.freeShipping ? 0 : toMajor(option.amountMinor),
    price_type: "flat",
  }))
  // Nothing set up for this destination: offer standard delivery at the
  // admin's fallback rate, so a shopper is never left with no way to check out.
  if (!flat.length) {
    const fallback = await standardDelivery(database, row)
    flat.push(row.totals.freeShipping ? { ...fallback, amount: 0 } : fallback)
  }

  return flat
}

/**
 * Outside East Africa our own titles are printed and shipped by Lulu, so the
 * shopper pays what Lulu charges to ship them. When Lulu cannot quote (a book
 * without a Lulu package, an incomplete address, Lulu unreachable) the flat
 * international rate applies instead.
 */
async function internationalOptions(database: D1, row: CartRow): Promise<ShippingOption[]> {
  const rates = await getFxRates(database)
  const inCart = (minor: number, currency: string) => convertBetween(minor, currency, row.currency, rates)
  const priced = (id: string, minor: number | null): ShippingOption | null =>
    minor === null
      ? null
      : { id, name: INTERNATIONAL_SHIPPING[id].name, amount: row.totals.freeShipping ? 0 : toMajor(minor), price_type: "flat" }

  const config = luluConfig()
  const lines = config ? await luluCartLines(database, row.id) : null
  const address = (row.shippingAddress || {}) as Record<string, string>
  if (config && lines) {
    const province = String(address.province || "").trim()
    const quotes = await Promise.all(
      (["lulu-mail", "lulu-express"] as const).map(async (id) => {
        try {
          const quote = await quoteLuluShipping(config, {
            line_items: lines,
            shipping_address: {
              street1: String(address.address_1 || "").slice(0, 30),
              city: String(address.city || ""),
              country_code: String(row.countryCode).toUpperCase(),
              postcode: String(address.postal_code || ""),
              phone_number: String(address.phone || ""),
              ...(/^[A-Za-z0-9]{1,3}$/.test(province) ? { state_code: province.toUpperCase() } : {}),
            },
            shipping_option: INTERNATIONAL_SHIPPING[id].level,
          })
          return priced(id, inCart(quote.amountMinor, quote.currency))
        } catch (error) {
          console.error("Lulu could not quote shipping", row.id, id, error)
          return null
        }
      })
    )
    const offered = quotes.filter((option): option is ShippingOption => Boolean(option))
    if (offered.length) return offered
  }

  const flat = priced("intl-flat", inCart(INTERNATIONAL_FLAT_RATE.amountMinor, INTERNATIONAL_FLAT_RATE.currency))
  return flat ? [flat] : [await standardDelivery(database, row)]
}

/**
 * The fallback option: the admin's Shipping settings give a KES and a USD
 * rate and free-shipping thresholds; other currencies convert the USD ones.
 */
async function standardDelivery(database: D1, row: CartRow): Promise<ShippingOption> {
  const settings = await getSettings<{
    shipping?: { fallbackUsd?: number; fallbackKes?: number; freeThresholdUsd?: number; freeThresholdKes?: number }
  }>(database)
  const s = settings.shipping || {}
  const inCurrency = async (kes: number | undefined, usd: number | undefined) => {
    if (row.currency === "kes" && Number(kes) > 0) return toMinor(Number(kes))
    if (!(Number(usd) > 0)) return 0
    return row.currency === "usd" ? toMinor(Number(usd)) : convert(toMinor(Number(usd)), row.currency, await getFxRates(database))
  }
  const rate = await inCurrency(s.fallbackKes, s.fallbackUsd)
  const threshold = await inCurrency(s.freeThresholdKes, s.freeThresholdUsd)
  const free = threshold > 0 && row.totals.itemSubtotalMinor >= threshold
  return {
    id: STANDARD_SHIPPING_ID,
    name: free || !rate ? "Standard delivery (free)" : "Standard delivery",
    amount: free ? 0 : toMajor(rate),
    price_type: "flat",
  }
}

export async function selectShipping(optionId: string) {
  const cart = await ensureCart()
  const options = await listShippingOptions(cart.id)
  // Only an option we actually offer, at our price: an unknown id must not
  // become free delivery.
  const chosen = options.find((option) => option.id === optionId)
  if (!chosen) {
    throw new CartError("Choose a delivery option.")
  }
  await setCartFields(await db(), cart.id, {
    shippingOptionId: chosen.id,
    shippingTotalMinor: toMinor(chosen.amount || 0),
  })
  return getCart()
}

/** What still stands between this cart and taking payment, in the shopper's words. */
function notReadyForPayment(cart: Cart): string | null {
  if (!cart.items?.length) return "Your cart is empty."
  if (!cart.email || !cart.shipping_address?.address_1) return "Add your delivery address first."
  if (!cart.shipping_methods?.length) return "Choose a delivery option."
  if (!((cart.total || 0) > 0)) return "Your cart total is zero."
  // Checked before any money moves, so nobody pays for a book that is gone.
  const short = cart.items.find(
    (item) =>
      item.variant?.manage_inventory &&
      !item.variant.allow_backorder &&
      item.quantity > Number(item.variant.inventory_quantity ?? 0)
  )
  if (short) {
    const left = Math.max(0, Number(short.variant?.inventory_quantity ?? 0))
    return left
      ? `Only ${left} of "${short.product_title || short.title}" left. Please update your cart.`
      : `"${short.product_title || short.title}" just sold out. Please remove it from your cart.`
  }
  return null
}

export type PaymentChoice = { id: string; label: string; hint: string }

const PAYMENT_LABELS: Record<string, Omit<PaymentChoice, "id">> = {
  pp_daraja_daraja: {
    label: "M-Pesa",
    hint: "Receive a payment prompt on your phone and enter your M-Pesa PIN.",
  },
  manual_mpesa: {
    label: "M-Pesa",
    hint: "Pay using your M-Pesa app, then paste the confirmation message for manual verification.",
  },
  paystack: {
    label: "Card (Visa, Mastercard, Amex)",
    hint: "Pay securely on Paystack's page. Cards from any country are accepted.",
  },
}

/** Whether card payment works for this cart's currency (the Paystack account charges KES only). */
export function cardCurrencySupported(currency: string) {
  return (paystack.PAYSTACK_CURRENCIES as readonly string[]).includes(currency.toLowerCase())
}

/** Kenyan shillings per unit of `currency`, for showing what a card payment comes to in KES; null if not needed. */
export async function cardKesRate(currency: string): Promise<number | null> {
  if (cardCurrencySupported(currency)) return null
  const rates = await getFxRates(await db())
  const code = currency.toLowerCase()
  const from = code === "usd" ? 1 : rates[code]
  const kes = rates.kes
  return from > 0 && kes > 0 && Number.isFinite(from) && Number.isFinite(kes) ? kes / from : null
}

/** Payment methods the shopper's region offers, from configuration. */
export async function listPaymentChoices(): Promise<PaymentChoice[]> {
  const [region, cart] = await Promise.all([currentRegion(), getCart()])
  const currency = cart?.currency_code || region.currency
  const ids = [
    ...(region.mpesa && currency.toLowerCase() === "kes" && mpesaConfig() ? ["pp_daraja_daraja"] : []),
    ...(paystackSecret() && (cardCurrencySupported(currency) || (await cardKesRate(currency))) ? ["paystack"] : []),
  ]
  return ids.map((id) => ({ id, ...PAYMENT_LABELS[id] }))
}

export async function activeMpesaCheckout() {
  const id = await cartId()
  if (!id) return false
  const attempt = await latestMpesaCheckout(await db(), id)
  return Boolean(attempt && ["starting", "pending", "confirmed", "review"].includes(attempt.status))
}

export async function completedMpesaCheckout() {
  const id = await cartId()
  if (!id) return false
  const database = await db()
  const [cart, attempt] = await Promise.all([dbGetCart(database, id), latestMpesaCheckout(database, id)])
  return Boolean(cart?.completedOrderId && attempt?.status === "confirmed")
}

export async function startMpesaCheckout(phone: string) {
  const config = mpesaConfig()
  if (!config) throw new CartError("M-Pesa is unavailable right now.")
  if (!mpesa.isKenyanMobile(phone)) throw new CartError("Enter a valid Kenyan M-Pesa phone number.")
  const id = await cartId()
  if (!id) throw new CartError("Your cart has expired. Please add your books again.")
  const database = await db()
  await confirmCartBeforePaying(database, id)
  const attempt = await beginMpesaCheckout(database, id, phone)
  if (!attempt) throw new CartError("A payment is already in progress for this cart. Please contact us before trying again.")

  let amountMinor: number
  try {
    const row = await dbGetCart(database, id)
    if (!row || row.currency !== "kes") throw new CartError("M-Pesa is only available for orders in Kenyan shillings.")
    const problem = notReadyForPayment(toCart(row))
    if (problem) throw new CartError(problem)
    amountMinor = Math.ceil(row.totals.totalMinor / 100) * 100
    await setMpesaCheckoutAmount(database, attempt.id, amountMinor)
  } catch (error) {
    await cancelUnsentMpesaCheckout(database, attempt.id)
    throw error
  }

  const callbackUrl = new URL(config.callbackUrl)
  callbackUrl.searchParams.set("attempt", attempt.id)
  try {
    const result = await mpesa.stkPush(config, {
      phone: attempt.phone,
      amount: amountMinor / 100,
      accountReference: attempt.id.slice(-12),
      description: "Maktabah Ruhayn order",
      callbackUrl: callbackUrl.toString(),
    })
    await markMpesaCheckoutSent(database, attempt.id, result.checkoutRequestId)
  } catch (error) {
    console.error("M-Pesa prompt outcome is uncertain", attempt.id, error)
    if (error instanceof mpesa.MpesaRequestNotSentError) {
      await cancelUnsentMpesaCheckout(database, attempt.id)
      throw new CartError("M-Pesa is unavailable right now. Please try again later.")
    }
    await reviewMpesaCheckout(database, attempt.id)
  }
}

export async function mpesaCheckoutStatus(): Promise<
  { kind: "pending" | "review" | "failed" | "missing" } | { kind: "done"; orderId: string }
> {
  const id = await cartId()
  if (!id) return { kind: "missing" }
  const database = await db()
  const cart = await dbGetCart(database, id)
  if (!cart) return { kind: "missing" }
  if (cart.completedOrderId) {
    const result = await orderPlaced(cart.completedOrderId)
    return result.type === "order" ? { kind: "done", orderId: result.orderId } : { kind: "missing" }
  }
  const attempt = await latestMpesaCheckout(database, id)
  if (!attempt) return { kind: "missing" }
  if (attempt.status === "failed") return { kind: "failed" }
  if (attempt.status === "review") return { kind: "review" }
  if (attempt.status === "confirmed") {
    const result = await finalizeMpesaCheckout(database, attempt.id)
    if (result.ok) {
      const completed = await orderPlaced(result.orderId)
      return completed.type === "order" ? { kind: "done", orderId: completed.orderId } : { kind: "review" }
    }
    console.error("Confirmed M-Pesa checkout could not create an order", attempt.id, result)
    return { kind: "review" }
  }
  return { kind: "pending" }
}

/**
 * Brings the cart up to date just before a payment starts. If anything in it
 * changed, the shopper is sent back to look before paying a different amount.
 */
async function confirmCartBeforePaying(database: Awaited<ReturnType<typeof db>>, id: string) {
  const changes = await refreshCart(database, id)
  if (changes.some((c) => c.kind !== "details")) {
    throw new CartError("Something in your cart changed: a price was updated or a book is no longer available. Please check your cart before paying.")
  }
  const row = await dbGetCart(database, id)
  const country = String(row?.shippingAddress?.country_code || row?.countryCode || "")
  const blocked = row ? await cartTitlesNotShippingTo(database, id, country) : []
  if (blocked.length) throw new CartError(notShippingMessage(blocked))
}

/**
 * Starts a card payment: records the attempt against the cart for exactly
 * the current total, then asks Paystack for its payment page. Returns the
 * page to send the shopper to.
 */
export async function startPaystackCheckout(): Promise<string> {
  const secret = paystackSecret()
  if (!secret) throw new CartError("Card payments are unavailable right now.")
  const id = await cartId()
  if (!id) throw new CartError("Your cart has expired. Please add your books again.")
  const database = await db()
  await confirmCartBeforePaying(database, id)
  const row = await dbGetCart(database, id)
  if (!row) throw new CartError("Your cart has expired. Please add your books again.")
  const problem = notReadyForPayment(toCart(row))
  if (problem) throw new CartError(problem)
  if (!row.email) throw new CartError("Add your email address first.")
  if (!cardCurrencySupported(row.currency)) {
    throw new CartError("Card payments are charged in Kenyan shillings. Please try again.")
  }

  const reference = paystack.paystackReference(newId("card"))
  try {
    await beginPaystackPayment(database, {
      cartId: id,
      reference,
      amountMinor: row.totals.totalMinor,
      currency: row.currency,
    })
  } catch (error) {
    if (/M-Pesa payment is being processed/.test(String(error))) {
      throw new CartError("An M-Pesa payment is already being processed. Please wait or contact us.")
    }
    throw error
  }
  try {
    const page = await paystack.initializeTransaction(secret, {
      email: row.email,
      amountMinor: row.totals.totalMinor,
      currency: row.currency,
      reference,
      callbackUrl: `${siteUrl()}/api/paystack/callback`,
      metadata: { cart_id: id, cancel_action: `${siteUrl()}/checkout?step=delivery` },
    })
    return page.authorizationUrl
  } catch (error) {
    console.error("Paystack could not start a payment", reference, error)
    await settlePayment(database, { provider: "paystack", reference, status: "failed" })
    throw new CartError("Card payment is unavailable right now. Please try again or pay with M-Pesa.")
  }
}

/** Applies Paystack's verdict for a reference and, when paid, hands this browser its order. */
export async function completePaystackReturn(reference: string): Promise<CompleteResult> {
  const secret = paystackSecret()
  if (!secret) return { type: "error", message: "Card payments are unavailable right now." }
  const database = await db()
  let tx
  try {
    tx = await paystack.verifyTransaction(secret, reference)
  } catch (error) {
    console.error("Paystack verification failed", reference, error)
    return { type: "pending", message: "We are still confirming your card payment." }
  }
  const result = await confirmPaystackTransaction(database, tx)
  if (result.ok) return orderPlaced(result.orderId)
  if (result.reason === "not_paid") {
    return tx.status === "ongoing" || tx.status === "pending" || tx.status === "processing" || tx.status === "queued"
      ? { type: "pending", message: "We are still confirming your card payment." }
      : { type: "error", message: "The card payment was not completed. You can try again." }
  }
  console.error("Paystack payment could not become an order", reference, result)
  return { type: "error", message: "We received your card payment but could not finish the order automatically. We will contact you." }
}

export async function hasUnresolvedManualMpesaPayment(): Promise<boolean> {
  const id = await cartId()
  return id ? dbHasUnresolvedManualMpesaPayment(await db(), id) : false
}

export async function manualMpesaStatus(): Promise<
  { kind: "pending" } | { kind: "rejected" } | { kind: "missing" } | { kind: "done"; orderId: string }
> {
  const id = await cartId()
  if (!id) {
    return { kind: "missing" }
  }
  const database = await db()
  const cart = await dbGetCart(database, id)
  if (!cart) {
    return { kind: "missing" }
  }
  if (cart.completedOrderId) {
    const result = await orderPlaced(cart.completedOrderId)
    return result.type === "order" ? { kind: "done", orderId: result.orderId } : { kind: "missing" }
  }
  const payment = await findLatestManualMpesaPayment(database, cart.id)
  if (!payment) {
    return { kind: "missing" }
  }
  return payment.status === "failed" || payment.status === "cancelled" ? { kind: "rejected" } : { kind: "pending" }
}

export async function submitManualMpesaPayment(message: string) {
  const id = await cartId()
  if (!id) {
    throw new CartError("Your cart has expired. Please add your books again.")
  }
  const database = await db()
  await confirmCartBeforePaying(database, id)
  const cart = await dbGetCart(database, id)
  if (!cart) {
    throw new CartError("Your cart has expired. Please add your books again.")
  }
  const problem = notReadyForPayment(toCart(cart))
  if (problem) {
    throw new CartError(problem)
  }
  if (cart.currency !== "kes") {
    throw new CartError("M-Pesa is only available for orders in Kenyan shillings.")
  }
  return recordManualMpesaSubmission(database, { cartId: cart.id, message })
}

export type CompleteResult =
  | { type: "order"; orderId: string }
  | { type: "pending"; message: string }
  | { type: "error"; message: string }

/** Hands the browser its order: the cart is spent, and the confirmation page may show this one. */
async function orderPlaced(orderId: string): Promise<CompleteResult> {
  const database = await db()
  const order = await database.prepare(`SELECT id FROM "order" WHERE id = ?1`).bind(orderId).first<{ id: string }>()
  if (!order) return { type: "error", message: "This order is no longer available. Please contact us." }
  await notifyConfirmedOrder(database, orderId)
  const jar = await cookies()
  jar.delete(CART_COOKIE)
  jar.set(LAST_ORDER_COOKIE, orderId, {
    path: "/",
    sameSite: "lax",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24,
  })
  return { type: "order", orderId }
}
