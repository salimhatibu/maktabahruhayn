/**
 * Paystack card payments, for the Workers runtime.
 *
 * The shopper pays on Paystack's own page (Initialize Transaction), so card
 * details never touch this site. Whether money arrived is only ever decided
 * by asking Paystack (Verify Transaction) with the secret key, never from
 * what the browser brings back.
 */
const API = "https://api.paystack.co"

/** Currencies a Kenyan Paystack account can charge. */
export const PAYSTACK_CURRENCIES = ["kes", "usd"] as const

export type PaystackTransaction = {
  reference: string
  /** "success", "failed", "abandoned", "ongoing", "pending", "reversed"... */
  status: string
  /** In the currency's subunit, which is our minor unit (cents). */
  amountMinor: number
  currency: string
  paidAt: string | null
  channel: string | null
  card: { brand: string | null; last4: string | null; country: string | null } | null
}

export class PaystackError extends Error {}

/** A reference Paystack accepts (letters, digits, "-", "." and "="), unique per attempt. */
export function paystackReference(id: string): string {
  return `mr-${id.replace(/[^A-Za-z0-9.=-]/g, "-")}`
}

async function call<T>(secretKey: string, path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    ...init,
    signal: AbortSignal.timeout(15000),
    headers: { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json", ...(init.headers || {}) },
  })
  const body = (await response.json().catch(() => null)) as { status?: boolean; message?: string; data?: T } | null
  if (!response.ok || !body?.status || !body.data) {
    throw new PaystackError(body?.message || `Paystack returned ${response.status}.`)
  }
  return body.data
}

export async function initializeTransaction(
  secretKey: string,
  input: { email: string; amountMinor: number; currency: string; reference: string; callbackUrl: string; metadata?: Record<string, unknown> }
): Promise<{ authorizationUrl: string; reference: string }> {
  const data = await call<{ authorization_url: string; reference: string }>(secretKey, "/transaction/initialize", {
    method: "POST",
    body: JSON.stringify({
      email: input.email,
      amount: Math.round(input.amountMinor),
      currency: input.currency.toUpperCase(),
      reference: input.reference,
      callback_url: input.callbackUrl,
      channels: ["card"],
      metadata: input.metadata,
    }),
  })
  if (!/^https:\/\//.test(data.authorization_url)) throw new PaystackError("Paystack returned no payment page.")
  return { authorizationUrl: data.authorization_url, reference: data.reference }
}

export function parseTransaction(data: Record<string, any>): PaystackTransaction {
  const auth = data.authorization || null
  return {
    reference: String(data.reference || ""),
    status: String(data.status || ""),
    amountMinor: Number(data.amount),
    currency: String(data.currency || "").toLowerCase(),
    paidAt: data.paid_at || data.paidAt || null,
    channel: data.channel || null,
    card: auth ? { brand: auth.brand || auth.card_type || null, last4: auth.last4 || null, country: auth.country_code || null } : null,
  }
}

export async function verifyTransaction(secretKey: string, reference: string): Promise<PaystackTransaction> {
  if (!/^[A-Za-z0-9.=-]{1,100}$/.test(reference)) throw new PaystackError("Invalid reference.")
  return parseTransaction(await call<Record<string, any>>(secretKey, `/transaction/verify/${encodeURIComponent(reference)}`))
}

const toHex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("")

/**
 * Paystack signs each webhook body with HMAC-SHA512 of the secret key, in
 * the x-paystack-signature header. Compared in constant time.
 */
export async function verifyWebhookSignature(secretKey: string, rawBody: string, signature: string | null): Promise<boolean> {
  if (!secretKey || !signature) return false
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secretKey), { name: "HMAC", hash: "SHA-512" }, false, ["sign"])
  const expected = toHex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody)))
  const given = signature.trim().toLowerCase()
  let diff = expected.length ^ given.length
  for (let i = 0; i < Math.max(expected.length, given.length); i++) {
    diff |= (expected.charCodeAt(i) || 0) ^ (given.charCodeAt(i) || 0)
  }
  return diff === 0
}
