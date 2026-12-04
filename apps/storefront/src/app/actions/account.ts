"use server"

import { isValidPhoneNumber } from "libphonenumber-js"
import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import {
  clearAuthToken,
  getAuthToken,
  getCustomer,
  login,
  makeDefaultAddress,
  register,
  removeCustomerAddress,
  saveCustomerAddress,
  saveProfile,
  signInAs,
} from "@/lib/auth"
import { attachCartToCustomer } from "@/lib/cart"
import { getCloudflareContext } from "@opennextjs/cloudflare"
import { changePassword, createReview, passwordProblem, resetPasswordWithToken, subscribeNewsletter, verifyEmailToken } from "@maktabah/db"
import { db } from "@/lib/db"
import { sendResetEmail, sendVerificationEmail } from "@/lib/email-verification"
import { LIMITS, clientIp, throttle } from "@/lib/rate-limit"

export type AccountFormState = { error: string | null; message?: string | null }

const EMAIL = /^[^@\s<>"]{1,64}@[^@\s<>"]{1,190}\.[^@\s<>".]{2,}$/

/**
 * Where to go after signing in: a path on this site only. "//host" and
 * "/\host" are both read by browsers as another site, so neither passes, and
 * nor does anything with control characters.
 */
function safeNext(value: FormDataEntryValue | null) {
  const next = String(value || "/account")
  return /^\/(?![/\\])[^\\\s]*$/.test(next) && next.length < 300 ? next : "/account"
}

export async function loginAction(_prev: AccountFormState, formData: FormData): Promise<AccountFormState> {
  const email = String(formData.get("email") || "").trim().toLowerCase().slice(0, 254)
  const password = String(formData.get("password") || "").slice(0, 200)
  if (!email || !password) {
    return { error: "Enter your email and password." }
  }
  // Per address and per visitor, so neither one password nor one account can
  // be hammered.
  const limited = await throttle("login", LIMITS.login.ip, { ...LIMITS.login.key, key: email })
  if (limited) {
    return { error: limited }
  }
  try {
    await login(email, password)
    await attachCartToCustomer()
  } catch {
    return { error: "That email and password don't match an account." }
  }
  revalidatePath("/", "layout")
  redirect(safeNext(formData.get("next")))
}

/** "+254712345678" when valid, "" when empty, null when invalid. */
function phoneField(formData: FormData, name: string): string | null {
  const value = String(formData.get(name) || "").trim()
  if (!value) {
    return ""
  }
  return isValidPhoneNumber(value) ? value : null
}

type AddressInput = {
  first_name: string
  last_name: string
  address_1: string
  address_2: string
  city: string
  province: string
  postal_code: string
  country_code: string
  phone: string
}

/** Reads an address from fields named `${prefix}city` etc. Returns an error message when incomplete. */
function addressFrom(
  formData: FormData,
  prefix = "",
  fallbackName?: { first_name: string; last_name: string }
): AddressInput | string {
  const f = (n: string) => String(formData.get(`${prefix}${n}`) || "").trim()
  const phone = phoneField(formData, `${prefix}phone`)
  if (phone === null) {
    return "Check the phone number and its country code."
  }
  const address = {
    first_name: f("first_name") || fallbackName?.first_name || "",
    last_name: f("last_name") || fallbackName?.last_name || "",
    address_1: f("address_1"),
    address_2: f("address_2"),
    city: f("city"),
    province: f("province"),
    postal_code: f("postal_code"),
    country_code: f("country_code").toLowerCase(),
    phone,
  }
  const missing = (["first_name", "last_name", "address_1", "city", "country_code"] as const).filter((k) => !address[k])
  if (missing.length) {
    return `Please fill in: ${missing.map((k) => k.replace("_1", "").replace(/_/g, " ").replace("country code", "country")).join(", ")}.`
  }
  return address
}

function paymentFrom(formData: FormData): { metadata: Record<string, unknown> } | string {
  const method = String(formData.get("preferred_payment") || "none")
  const mpesa = phoneField(formData, "mpesa_phone")
  if (mpesa === null || (mpesa && !/^\+2547\d{8}$|^\+2541\d{8}$/.test(mpesa))) {
    return "Enter a Safaricom number for M-Pesa, e.g. 0712 345 678."
  }
  return {
    metadata: {
      preferred_payment: method === "mpesa" ? method : null,
      mpesa_phone: mpesa || null,
    },
  }
}

export async function registerAction(_prev: AccountFormState, formData: FormData): Promise<AccountFormState> {
  const field = (n: string) => String(formData.get(n) || "").trim().slice(0, n === "email" ? 254 : 80)
  const email = field("email").toLowerCase()
  const password = String(formData.get("password") || "")
  if (!field("first_name") || !field("last_name") || !email) {
    return { error: "Please fill in your name and email." }
  }
  if (!EMAIL.test(email)) {
    return { error: "Enter a valid email address." }
  }
  if (password.length < 8) {
    return { error: "Use a password of at least 8 characters." }
  }
  if (password.length > 200) {
    return { error: "Use a password of at most 200 characters." }
  }
  const limited = await throttle("register", LIMITS.register.ip)
  if (limited) {
    return { error: limited }
  }
  const phone = phoneField(formData, "phone")
  if (phone === null) {
    return { error: "Check your phone number and its country code." }
  }

  // Optional extras: a shipping address and payment preferences.
  const wantsAddress = formData.get("add_address") === "on"
  const address = wantsAddress
    ? addressFrom(formData, "ship_", { first_name: field("first_name"), last_name: field("last_name") })
    : null
  if (typeof address === "string") {
    return { error: `Shipping address: ${address}` }
  }
  const wantsPayment = formData.get("add_payment") === "on"
  const payment = wantsPayment ? paymentFrom(formData) : null
  if (typeof payment === "string") {
    return { error: payment }
  }

  let customerId: string
  try {
    customerId = await register({
      email,
      password,
      first_name: field("first_name"),
      last_name: field("last_name"),
      phone: phone || undefined,
      metadata: payment?.metadata,
    })
    await attachCartToCustomer()
  } catch (error) {
    const message = error instanceof Error ? error.message : ""
    return {
      error: /exist/i.test(message)
        ? "An account with this email already exists. Sign in instead."
        : "We could not create your account. Please try again.",
    }
  }
  // The account works without it; verifying unlocks what was bought by email.
  await sendVerificationEmail(customerId).catch((error) => console.error("Verification email failed", error))

  if (address) {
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
    })
      .then((id) => makeDefaultAddress(id))
      .catch((error) => console.error(error))
  }
  if (formData.get("newsletter") === "on") {
    await subscribe({ email, name: `${field("first_name")} ${field("last_name")}`, phone: phone || undefined, source: "register" }).catch(
      () => undefined
    )
  }
  revalidatePath("/", "layout")
  redirect(safeNext(formData.get("next")))
}

export async function logoutAction() {
  // Deletes the session row as well as the cookie, so the token is dead even
  // if a copy of it is kept.
  await clearAuthToken()
  revalidatePath("/", "layout")
  redirect("/")
}

export async function updateProfileAction(_prev: AccountFormState, formData: FormData): Promise<AccountFormState> {
  const token = await getAuthToken()
  if (!token) {
    return { error: "Please sign in again." }
  }
  const first = String(formData.get("first_name") || "").trim()
  const last = String(formData.get("last_name") || "").trim()
  if (!first || !last) {
    return { error: "Enter your first and last name." }
  }
  const phone = phoneField(formData, "phone")
  if (phone === null) {
    return { error: "Check your phone number and its country code." }
  }
  try {
    await saveProfile({ first_name: first, last_name: last, phone: phone || null })
  } catch {
    return { error: "We could not update your details." }
  }
  revalidatePath("/account")
  return { error: null, message: "Your details are saved." }
}

export async function updatePaymentPreferenceAction(_prev: AccountFormState, formData: FormData): Promise<AccountFormState> {
  const token = await getAuthToken()
  const customer = await getCustomer().catch(() => null)
  if (!token || !customer) {
    return { error: "Please sign in again." }
  }
  const payment = paymentFrom(formData)
  if (typeof payment === "string") {
    return { error: payment }
  }
  try {
    const metadata = payment.metadata as { preferred_payment?: string | null; mpesa_phone?: string | null }
    await saveProfile({
      preferred_payment: metadata.preferred_payment ?? null,
      mpesa_phone: metadata.mpesa_phone ?? null,
    })
  } catch {
    return { error: "We could not save your payment preference." }
  }
  revalidatePath("/account")
  return { error: null, message: "Payment preference saved." }
}

export async function saveAddressBookAction(_prev: AccountFormState, formData: FormData): Promise<AccountFormState> {
  const token = await getAuthToken()
  if (!token) {
    return { error: "Please sign in again." }
  }
  const address = addressFrom(formData)
  if (typeof address === "string") {
    return { error: address }
  }
  const id = String(formData.get("address_id") || "")
  const isDefault = formData.get("is_default") === "on"
  try {
    const savedId = await saveCustomerAddress({
      id: id || null,
      firstName: address.first_name,
      lastName: address.last_name,
      address1: address.address_1,
      address2: address.address_2,
      city: address.city,
      province: address.province,
      postalCode: address.postal_code,
      countryCode: address.country_code,
      phone: address.phone,
    })
    if (isDefault) {
      await makeDefaultAddress(savedId)
    }
  } catch {
    return { error: "We could not save this address." }
  }
  revalidatePath("/account")
  return { error: null, message: id ? "Address updated." : "Address added." }
}

export async function deleteAddressAction(formData: FormData) {
  const token = await getAuthToken()
  const id = String(formData.get("address_id") || "")
  if (token && id) {
    await removeCustomerAddress(id).catch((error) => console.error(error))
  }
  revalidatePath("/account")
}

export async function setDefaultAddressAction(formData: FormData) {
  const token = await getAuthToken()
  const id = String(formData.get("address_id") || "")
  if (token && id) {
    await makeDefaultAddress(id).catch((error) => console.error(error))
  }
  revalidatePath("/account")
}

/* Reviews --------------------------------------------------------- */

const MAX_PHOTO_BYTES = 5 * 1024 * 1024

class PhotoError extends Error {}

/** The bytes decide the type, never the browser's claim; SVG and the like are refused. */
function sniffPhoto(bytes: Uint8Array): { type: string; ext: string } | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to))
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { type: "image/jpeg", ext: "jpg" }
  if (bytes[0] === 0x89 && ascii(1, 4) === "PNG") return { type: "image/png", ext: "png" }
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return { type: "image/webp", ext: "webp" }
  return null
}

async function storeReviewPhoto(file: File): Promise<string> {
  const { env } = await getCloudflareContext({ async: true })
  const bucket = (env as unknown as {
    MEDIA?: { put(key: string, value: ArrayBuffer, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown> }
  }).MEDIA
  const publicUrl = (process.env.R2_PUBLIC_URL || "").replace(/\/+$/, "")
  if (!bucket || !publicUrl) throw new PhotoError("Photo uploads are not available right now. Please post without one.")
  const body = await file.arrayBuffer()
  const image = sniffPhoto(new Uint8Array(body.slice(0, 16)))
  if (!image) throw new PhotoError("Please choose a JPEG, PNG or WebP photo.")
  const key = `reviews/${crypto.randomUUID()}.${image.ext}`
  await bucket.put(key, body, { httpMetadata: { contentType: image.type } })
  return `${publicUrl}/${key}`
}

export type ReviewFormState = { error: string | null; done?: boolean }

export async function submitReviewAction(_prev: ReviewFormState, formData: FormData): Promise<ReviewFormState> {
  const token = await getAuthToken()
  if (!token) {
    return { error: "Please sign in to write a review." }
  }
  const productId = String(formData.get("product_id") || "").slice(0, 100)
  const handle = String(formData.get("handle") || "").slice(0, 200)
  const rating = Number(formData.get("rating"))
  const content = String(formData.get("content") || "").trim()
  if (!(rating >= 1 && rating <= 5)) {
    return { error: "Choose a star rating." }
  }
  if (content.length < 10) {
    return { error: "Please write at least a sentence (10 characters)." }
  }
  if (content.length > 4000) {
    return { error: "Please keep your review under 4,000 characters." }
  }
  const photo = formData.get("photo")
  if (photo instanceof File && photo.size > MAX_PHOTO_BYTES) {
    return { error: "Please choose a photo under 5MB." }
  }
  const customer = await getCustomer().catch(() => null)
  if (!customer) {
    return { error: "Please sign in to write a review." }
  }
  const limited = await throttle("review", LIMITS.review.ip, { ...LIMITS.review.key, key: customer.id })
  if (limited) {
    return { error: limited }
  }
  try {
    const database = await db()
    const [product, previous] = await Promise.all([
      database
        .prepare(`SELECT id FROM product WHERE id = ?1 AND status = 'published' AND deleted_at IS NULL`)
        .bind(productId)
        .first(),
      database
        .prepare(`SELECT id FROM review WHERE product_id = ?1 AND customer_id = ?2 AND status != 'rejected'`)
        .bind(productId, customer.id)
        .first(),
    ])
    if (!product) {
      return { error: "This book is not available for reviews." }
    }
    if (previous) {
      return { error: "You have already reviewed this book. Thank you!" }
    }
    const photoUrl = photo instanceof File && photo.size ? await storeReviewPhoto(photo) : null
    await createReview(database, {
      productId,
      customerId: customer.id,
      authorName: [customer.first_name, customer.last_name].filter(Boolean).join(" ") || null,
      rating,
      title: String(formData.get("title") || "").trim().slice(0, 120) || null,
      body: content,
      photoUrl,
    })
  } catch (error) {
    if (error instanceof PhotoError) return { error: error.message }
    return { error: "We could not post your review." }
  }
  revalidatePath(`/books/${handle}`)
  return { error: null, done: true }
}

/* Newsletter ------------------------------------------------------ */

async function subscribe(input: { email: string; name?: string; phone?: string; source: string }) {
  await subscribeNewsletter(await db(), input)
}

export type NewsletterState = { error: string | null; done?: boolean }

export async function newsletterAction(_prev: NewsletterState, formData: FormData): Promise<NewsletterState> {
  const email = String(formData.get("email") || "").trim().slice(0, 254)
  const name = String(formData.get("name") || "").trim().slice(0, 120)
  const phone = phoneField(formData, "phone")
  if (!name) {
    return { error: "Enter your name." }
  }
  if (!EMAIL.test(email)) {
    return { error: "Enter a valid email address." }
  }
  if (!phone) {
    return { error: phone === null ? "Check your phone number and its country code." : "Enter your phone number." }
  }
  const limited = await throttle("newsletter", LIMITS.newsletter.ip)
  if (limited) {
    return { error: limited }
  }
  try {
    await subscribe({ email, name, phone, source: String(formData.get("source") || "footer").slice(0, 40) })
    return { error: null, done: true }
  } catch {
    return { error: "We could not sign you up. Please try again." }
  }
}

/** Sends a fresh verification link to the signed-in customer. */
export async function resendVerificationAction(): Promise<AccountFormState> {
  const customer = await getCustomer().catch(() => null)
  if (!customer) {
    return { error: "Please sign in again." }
  }
  if (customer.email_verified) {
    return { error: null, message: "Your email address is already verified." }
  }
  const limited = await throttle("verify_email", LIMITS.verifyEmail.ip, { ...LIMITS.verifyEmail.key, key: customer.id })
  if (limited) {
    return { error: limited }
  }
  const result = await sendVerificationEmail(customer.id).catch(() => ({ ok: false as const, reason: "send_failed" as const }))
  if (result.ok) {
    return { error: null, message: `We sent a new link to ${customer.email}. It works once and expires in 24 hours.` }
  }
  if (result.reason === "already_verified") {
    return { error: null, message: "Your email address is already verified." }
  }
  if (result.reason === "rate_limited") {
    return { error: "We sent a link a moment ago. Please check your inbox and spam folder, or try again in a minute." }
  }
  console.error(`Verification email not sent for ${customer.id}: ${result.reason}`)
  return { error: "We couldn't send the email just now. Please try again in a few minutes, or contact us on WhatsApp." }
}

export type VerifyEmailState = { error: string | null }

/**
 * Confirms an email from its link. A button press rather than the page load
 * does it, so mail scanners that open links cannot use up the token.
 */
export async function verifyEmailAction(_prev: VerifyEmailState, formData: FormData): Promise<VerifyEmailState> {
  const limited = await throttle("verify_email_token", LIMITS.verifyEmail.ip)
  if (limited) {
    return { error: limited }
  }
  const result = await verifyEmailToken(await db(), String(formData.get("token") || "").slice(0, 100))
  if (!result.ok) {
    return {
      error: result.reason === "expired"
        ? "This link has expired. Sign in and send yourself a new one from your account."
        : "This link is not valid or has already been used.",
    }
  }
  revalidatePath("/account", "layout")
  redirect("/account/library?verified=1")
}

const RESET_SENT =
  "If an account exists for that email, we've sent a link to reset your password. It works for one hour. Check your spam folder too."

/**
 * Sends a reset link. The answer is the same whether or not the address has
 * an account, and the email is sent after the response so its timing gives
 * nothing away either.
 */
export async function forgotPasswordAction(_prev: AccountFormState, formData: FormData): Promise<AccountFormState> {
  const email = String(formData.get("email") || "").trim().toLowerCase().slice(0, 254)
  if (!EMAIL.test(email)) {
    return { error: "Enter a valid email address." }
  }
  const limited = await throttle("password_reset", LIMITS.passwordReset.ip, { ...LIMITS.passwordReset.key, key: email })
  if (limited) {
    return { error: limited }
  }
  const ip = await clientIp()
  const send = sendResetEmail(email, ip)
    .then((result) => {
      if (!result.ok && result.reason !== "no_account") console.error(`Password reset email not sent: ${result.reason}`)
    })
    .catch((error) => console.error("Password reset email failed", error))
  try {
    const { ctx } = await getCloudflareContext({ async: true })
    ctx.waitUntil(send)
  } catch {
    await send
  }
  return { error: null, message: RESET_SENT }
}

/** Sets a new password from a reset link, signs this browser in and every other one out. */
export async function resetPasswordAction(_prev: AccountFormState, formData: FormData): Promise<AccountFormState> {
  const token = String(formData.get("token") || "").slice(0, 100)
  const password = String(formData.get("password") || "")
  if (password !== String(formData.get("confirm") || "")) {
    return { error: "The two passwords don't match." }
  }
  const weak = passwordProblem(password)
  if (weak) {
    return { error: weak }
  }
  const limited = await throttle("password_reset_use", LIMITS.passwordReset.ip)
  if (limited) {
    return { error: limited }
  }
  const result = await resetPasswordWithToken(await db(), token, password)
  if (!result.ok) {
    return {
      error:
        result.reason === "weak"
          ? result.message || "Choose a stronger password."
          : result.reason === "expired"
            ? "This link has expired. Ask for a new one below."
            : "This link has already been used or is not valid. Ask for a new one below.",
    }
  }
  await signInAs(result.customerId)
  await attachCartToCustomer().catch(() => undefined)
  revalidatePath("/", "layout")
  redirect("/account?password=reset")
}

/** Changes the password of the signed-in customer, who must know the current one. */
export async function changePasswordAction(_prev: AccountFormState, formData: FormData): Promise<AccountFormState> {
  const customer = await getCustomer().catch(() => null)
  if (!customer) {
    return { error: "Please sign in again." }
  }
  const next = String(formData.get("password") || "")
  if (next !== String(formData.get("confirm") || "")) {
    return { error: "The two new passwords don't match." }
  }
  const limited = await throttle("password_change", LIMITS.passwordChange.ip, { ...LIMITS.passwordChange.key, key: customer.id })
  if (limited) {
    return { error: limited }
  }
  const result = await changePassword(await db(), customer.id, {
    current: String(formData.get("current") || "").slice(0, 200),
    next,
    keepSessionToken: await getAuthToken(),
  })
  return result.ok ? { error: null, message: "Password changed. You've been signed out on your other devices." } : { error: result.message }
}
