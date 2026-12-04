"use server"

import { isValidPhoneNumber } from "libphonenumber-js"
import { revalidatePath } from "next/cache"
import { cookies } from "next/headers"
import { redirect } from "next/navigation"
import {
  addLine,
  activeMpesaCheckout,
  applyPromotion,
  cardCurrencySupported,
  getCart,
  listPaymentChoices,
  moveCartToRegion,
  removeLine,
  removePromotion,
  selectShipping,
  setGiftOptions,
  submitManualMpesaPayment,
  hasUnresolvedManualMpesaPayment,
  manualMpesaStatus,
  mpesaCheckoutStatus,
  startMpesaCheckout,
  startPaystackCheckout,
  summarizeCart,
  updateCartAddress,
  updateLine,
  type CartSummary,
} from "@/lib/cart"
import { saveCustomerAddress } from "@/lib/auth"
import { REGION_COOKIE } from "@/lib/config"
import { LIMITS, throttle } from "@/lib/rate-limit"
import { currentRegion } from "@/lib/region-context"
import { CartError, cartTitlesNotShippingTo, clampQuantity, findCountyTown, mpesa, notShippingMessage } from "@maktabah/db"
import { db } from "@/lib/db"
import { resolveRegion } from "@maktabah/shared"
import { manualRegion } from "@/lib/region"
import { findKenyaCounty, findKenyaSubCounty } from "@maktabah/shared"

const EMAIL = /^[^@\s<>"]{1,64}@[^@\s<>"]{1,190}\.[^@\s<>".]{2,}$/

/** A region the shopper picked stays picked; see middleware.ts. */
async function rememberRegion(country: string) {
  const jar = await cookies()
  jar.set(REGION_COOKIE, JSON.stringify(manualRegion(country)), {
    path: "/",
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 30,
  })
}

export type CartActionResult =
  | { ok: true; cart: CartSummary }
  | { ok: false; error: string }

/** Shows the shopper a message we wrote for them, never an internal one. */
function publicError(error: unknown, fallback: string) {
  return error instanceof CartError && error.message ? error.message : fallback
}

export async function addToCartAction(variantId: string, quantity = 1): Promise<CartActionResult> {
  // Server action arguments arrive from the network as-is: check their types.
  if (typeof variantId !== "string" || !variantId || variantId.length > 100) {
    return { ok: false, error: "This edition is not available." }
  }
  try {
    const cart = await addLine(variantId, clampQuantity(quantity))
    revalidatePath("/cart")
    return { ok: true, cart: summarizeCart(cart)! }
  } catch (error) {
    console.error(error)
    return { ok: false, error: publicError(error, "We could not add this book to your cart.") }
  }
}

export async function updateQuantityAction(formData: FormData) {
  const lineId = String(formData.get("line_id") || "")
  const quantity = Number(formData.get("quantity"))
  if (lineId && Number.isFinite(quantity)) {
    try {
      await updateLine(lineId, Math.max(0, Math.min(Math.round(quantity), 99)))
    } catch (error) {
      console.error(error)
    }
  }
  revalidatePath("/", "layout")
}

export async function removeLineAction(formData: FormData) {
  const lineId = String(formData.get("line_id") || "")
  if (lineId) {
    await removeLine(lineId)
  }
  revalidatePath("/", "layout")
}

/** Used by the drawer, which needs the updated summary back. */
export async function removeLineFromDrawerAction(lineId: string): Promise<CartActionResult> {
  try {
    const cart = await removeLine(lineId)
    revalidatePath("/", "layout")
    return {
      ok: true,
      cart: summarizeCart(cart) || { id: "", count: 0, currency: "usd", subtotal: 0, items: [], removedTitles: [] },
    }
  } catch (error) {
    return { ok: false, error: publicError(error, "Could not remove the item.") }
  }
}

export async function setRegionAction(formData: FormData) {
  const country = String(formData.get("country") || "").toUpperCase()
  const region = resolveRegion(country)
  if (!region.served) {
    return
  }

  await rememberRegion(country)

  try {
    await moveCartToRegion(region.currency)
  } catch (error) {
    console.error(error)
  }

  revalidatePath("/", "layout")
}

export type FormState = { error: string | null; message?: string | null }

export async function applyPromoAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const code = String(formData.get("code") || "").trim().slice(0, 40)
  if (!code) {
    return { error: "Enter a promo code." }
  }
  // Codes are short; without a limit they could be guessed by brute force.
  const limited = await throttle("promo", LIMITS.promo.ip)
  if (limited) {
    return { error: limited }
  }
  try {
    const { applied } = await applyPromotion(code)
    revalidatePath("/", "layout")
    return applied
      ? { error: null, message: `Code ${code.toUpperCase()} applied.` }
      : { error: `${code.toUpperCase()} is not valid for this cart.` }
  } catch (error) {
    return { error: publicError(error, "That code could not be applied.") }
  }
}

export async function removePromoAction(formData: FormData) {
  const code = String(formData.get("code") || "")
  if (code) {
    await removePromotion(code)
  }
  revalidatePath("/", "layout")
}

export async function saveGiftOptionsAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const isGift = formData.get("is_gift") === "on"
  try {
    await setGiftOptions({
      is_gift: isGift,
      gift_message: String(formData.get("gift_message") || ""),
      gift_wrap: formData.get("gift_wrap") === "on",
    })
    revalidatePath("/cart")
    return { error: null, message: isGift ? "Gift options saved." : "Gift options removed." }
  } catch (error) {
    return { error: publicError(error, "Could not save gift options.") }
  }
}

export async function saveAddressAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const LIMITS: Record<string, number> = { email: 254, first_name: 80, last_name: 80, city: 100, province: 100, postal_code: 20, phone: 32, country_code: 2 }
  const field = (name: string) => String(formData.get(name) || "").trim().slice(0, LIMITS[name] ?? 200)
  const phone = field("phone")
  const enteredAddress = {
    email: field("email"),
    first_name: field("first_name"),
    last_name: field("last_name"),
    address_1: field("address_1"),
    address_2: field("address_2"),
    city: field("city"),
    province: field("province"),
    postal_code: field("postal_code"),
    country_code: field("country_code").toLowerCase(),
    phone,
  }
  const kenyaCounty = enteredAddress.country_code === "ke" ? findKenyaCounty(enteredAddress.province) : null
  const kenyaSubCounty =
    enteredAddress.country_code === "ke" && kenyaCounty
      ? findKenyaSubCounty(kenyaCounty, enteredAddress.city) ||
        (await findCountyTown(await db(), kenyaCounty.code, enteredAddress.city))
      : null
  const address = {
    ...enteredAddress,
    province: kenyaCounty?.code || enteredAddress.province,
    city: kenyaSubCounty || enteredAddress.city,
  }

  const required = ["email", "first_name", "last_name", "address_1", "city", "country_code", "phone"] as const
  const missing = required.filter((key) => !address[key]).map((key) => key.replace("_1", "").replace(/_/g, " ").replace("country code", "country"))
  if (missing.length) {
    return { error: `Please fill in: ${missing.join(", ")}.` }
  }
  if (address.country_code === "ke" && (!kenyaCounty || !kenyaSubCounty)) {
    return { error: "Choose a valid Kenyan county and town." }
  }
  if (!EMAIL.test(address.email)) {
    return { error: "Enter a valid email address." }
  }
  if (!isValidPhoneNumber(phone)) {
    return { error: "Check the phone number and its country code." }
  }

  // Shipping to a country in another currency region moves the cart (and the
  // shopper's region) there, so prices and payment methods follow.
  const current = await currentRegion()
  const target = resolveRegion(address.country_code)
  if (!target.canShip) {
    return { error: "We don't ship to that country yet. Contact us and we'll try to help." }
  }
  const cart = await getCart()
  const blocked = cart ? await cartTitlesNotShippingTo(await db(), cart.id, address.country_code) : []
  if (blocked.length) {
    return { error: notShippingMessage(blocked) }
  }

  try {
    if (target.currency !== current.currency) {
      await moveCartToRegion(target.currency)
    }
    await updateCartAddress(address)
  } catch (error) {
    console.error(error)
    return { error: publicError(error, "We could not save your address. Please try again.") }
  }

  if (target.currency !== current.currency) {
    await rememberRegion(address.country_code)
  }

  if (formData.get("save_address") === "on") {
    await saveCustomerAddress({
      firstName: address.first_name,
      lastName: address.last_name,
      address1: address.address_1,
      address2: address.address_2,
      city: address.city,
      province: address.province,
      postalCode: address.postal_code,
      countryCode: address.country_code,
      phone: address.phone,
    }).catch((error) => console.error(error))
  }

  revalidatePath("/", "layout")
  redirect("/checkout?step=delivery")
}

/* ------------------------------------------------------------------ */
/* Payment                                                             */
/* ------------------------------------------------------------------ */

export type PaymentStart =
  | { kind: "error"; error: string }
  | { kind: "done"; orderId: string }
  | { kind: "submitted"; alreadyPending: boolean }
  | { kind: "mpesa" }
  | { kind: "redirect"; url: string }

async function prepare(optionId: string, providerId: string) {
  if (await activeMpesaCheckout()) {
    return "An M-Pesa payment is already being processed. Please wait or contact us."
  }
  if (!optionId) {
    return "Choose a delivery option."
  }
  const choices = await listPaymentChoices()
  if (!choices.some((c) => c.id === providerId)) {
    return "Choose a payment method."
  }
  if (providerId !== "manual_mpesa" && (await hasUnresolvedManualMpesaPayment())) {
    return "Your M-Pesa payment is awaiting verification. You cannot start another payment yet."
  }
  await selectShipping(optionId)
  return null
}

/**
 * Starts payment for the chosen method.
 */
export async function startPaymentAction(input: {
  optionId: string
  providerId: string
  message?: string
  phone?: string
}): Promise<PaymentStart> {
  try {
    if (input.providerId === "pp_daraja_daraja" && await activeMpesaCheckout()) {
      return { kind: "mpesa" }
    }
    // Paystack charges only KES, so paying by card moves any other cart to
    // Kenyan shillings first; delivery is then re-priced in KES as well.
    if (input.providerId === "paystack") {
      const cart = await getCart()
      if (cart?.currency_code && !cardCurrencySupported(cart.currency_code)) {
        await moveCartToRegion("kes")
      }
    }
    const problem = await prepare(input.optionId, input.providerId)
    if (problem) {
      return { kind: "error", error: problem }
    }

    if (input.providerId === "manual_mpesa") {
      if (typeof input.message !== "string" || input.message.trim().length < 10 || input.message.length > 1000) {
        return { kind: "error", error: "Paste the full M-Pesa confirmation message (10 to 1000 characters)." }
      }
      const limited = await throttle("manual_mpesa", LIMITS.manualMpesa.ip)
      if (limited) {
        return { kind: "error", error: limited }
      }
      const submission = await submitManualMpesaPayment(input.message)
      return { kind: "submitted", alreadyPending: submission.alreadyPending }
    }

    if (input.providerId === "pp_daraja_daraja") {
      if (typeof input.phone !== "string" || !mpesa.isKenyanMobile(input.phone)) {
        return { kind: "error", error: "Enter a valid Kenyan M-Pesa phone number." }
      }
      const limited = await throttle("stk", LIMITS.stk.ip, {
        ...LIMITS.stk.key, key: mpesa.normalizePhone(input.phone),
      })
      if (limited) return { kind: "error", error: limited }
      await startMpesaCheckout(input.phone)
      return { kind: "mpesa" }
    }

    if (input.providerId === "paystack") {
      const limited = await throttle("card", LIMITS.card.ip)
      if (limited) return { kind: "error", error: limited }
      return { kind: "redirect", url: await startPaystackCheckout() }
    }

    return { kind: "error", error: "Choose a payment method." }
  } catch (error) {
    console.error(error)
    return { kind: "error", error: publicError(error, "We could not start your payment.") }
  }
}

export async function manualMpesaStatusAction() {
  const result = await manualMpesaStatus()
  if (result.kind === "done") {
    revalidatePath("/", "layout")
  }

  return result
}

export async function mpesaCheckoutStatusAction() {
  const result = await mpesaCheckoutStatus()
  if (result.kind === "done") revalidatePath("/", "layout")
  return result
}

