import { greetCustomerEmail, htmlToText, renderEmailHtml } from "@maktabah/shared"
import { hashToken, randomToken } from "./auth"
import type { D1 } from "./client"
import { getSettings } from "./catalogue"
import { newId } from "./writes"

/**
 * Email verification: a single-use link proves the account holder receives
 * mail at the address. Until then, nothing is granted by matching an order's
 * email to the account; only orders placed while signed in count.
 */
export const VERIFY_TOKEN_HOURS = 24
/** At least this long between two links, and at most this many a day. */
export const VERIFY_RESEND_SECONDS = 60
export const VERIFY_MAX_PER_DAY = 5
export const VERIFY_PATH = "/account/verify"

const now = () => new Date().toISOString()

export type VerificationRequest =
  | { ok: true; token: string; email: string }
  | { ok: false; reason: "not_found" | "already_verified" | "rate_limited" }

/**
 * Issues a new link for the customer's current address, replacing any
 * unused one, so only the latest link works. Refuses when the last link is
 * under a minute old or too many were sent today.
 */
export async function createEmailVerification(db: D1, customerId: string): Promise<VerificationRequest> {
  const customer = await db
    .prepare(`SELECT email, email_verified_at FROM customer WHERE id = ?1`)
    .bind(customerId)
    .first<{ email: string; email_verified_at: string | null }>()
  if (!customer) return { ok: false, reason: "not_found" }
  if (customer.email_verified_at) return { ok: false, reason: "already_verified" }

  const recent = await db
    .prepare(
      `SELECT COUNT(*) AS today,
              SUM(created_at > strftime('%Y-%m-%dT%H:%M:%fZ','now', ?2)) AS latest
         FROM email_verification
        WHERE customer_id = ?1 AND created_at > strftime('%Y-%m-%dT%H:%M:%fZ','now', '-1 day')`
    )
    .bind(customerId, `-${VERIFY_RESEND_SECONDS} seconds`)
    .first<{ today: number; latest: number | null }>()
  if (Number(recent?.latest || 0) > 0 || Number(recent?.today || 0) >= VERIFY_MAX_PER_DAY) {
    return { ok: false, reason: "rate_limited" }
  }

  const token = randomToken()
  const expires = new Date(Date.now() + VERIFY_TOKEN_HOURS * 60 * 60 * 1000).toISOString()
  await db.batch([
    // Older unused links stop working; used ones stay as history for the limit.
    db.prepare(`UPDATE email_verification SET expires_at = ?2 WHERE customer_id = ?1 AND used_at IS NULL`).bind(customerId, now()),
    db
      .prepare(`INSERT INTO email_verification (token_hash, customer_id, email, expires_at) VALUES (?1, ?2, ?3, ?4)`)
      .bind(await hashToken(token), customerId, customer.email, expires),
  ])
  return { ok: true, token, email: customer.email }
}

export type VerificationResult = { ok: true; customerId: string } | { ok: false; reason: "invalid" | "expired" }

/**
 * Consumes a link. The token is claimed with a conditional update, so two
 * clicks at once verify once; it only verifies the address it was sent to.
 */
export async function verifyEmailToken(db: D1, token: string): Promise<VerificationResult> {
  if (typeof token !== "string" || !/^[0-9a-f]{64}$/.test(token)) return { ok: false, reason: "invalid" }
  const hash = await hashToken(token)
  const claimed = await db
    .prepare(
      `UPDATE email_verification SET used_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE token_hash = ?1 AND used_at IS NULL AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now')
        RETURNING customer_id, email`
    )
    .bind(hash)
    .first<{ customer_id: string; email: string }>()
  if (!claimed) {
    const known = await db.prepare(`SELECT used_at FROM email_verification WHERE token_hash = ?1`).bind(hash).first<{ used_at: string | null }>()
    return { ok: false, reason: known && !known.used_at ? "expired" : "invalid" }
  }
  const updated = await db
    .prepare(
      `UPDATE customer SET email_verified_at = COALESCE(email_verified_at, strftime('%Y-%m-%dT%H:%M:%fZ','now')),
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE id = ?1 AND email = ?2`
    )
    .bind(claimed.customer_id, claimed.email)
    .run()
  return updated.meta?.changes ? { ok: true, customerId: claimed.customer_id } : { ok: false, reason: "invalid" }
}

type EmailConfig = { endpoint?: string; token?: string; from?: string; storeUrl?: string }

/** Creates a link and emails it. Returns why not, when it was not sent. */
export async function sendEmailVerification(
  db: D1,
  customerId: string,
  config: EmailConfig
): Promise<{ ok: true } | { ok: false; reason: "not_found" | "already_verified" | "rate_limited" | "not_configured" | "send_failed" }> {
  const storeUrl = (config.storeUrl || "").replace(/\/+$/, "")
  if (!config.endpoint || !config.token || !/^https?:\/\//i.test(storeUrl)) return { ok: false, reason: "not_configured" }
  const request = await createEmailVerification(db, customerId)
  if (!request.ok) return request

  const customer = await db
    .prepare(`SELECT first_name, last_name FROM customer WHERE id = ?1`)
    .bind(customerId)
    .first<{ first_name: string | null; last_name: string | null }>()
  const settings = await getSettings<{ business?: { name?: string; tagline?: string; address?: string; email?: string } }>(db)
  const storeName = settings.business?.name || "Maktabah Ruhayn"
  const link = `${storeUrl}${VERIFY_PATH}?token=${request.token}`
  const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
  const subject = `Confirm your email for ${storeName}`
  const bodyHtml =
    `<p>Please confirm that this is your email address. It keeps your account safe and unlocks anything you bought with this address before signing in, such as Ta’aruf Cards.</p>` +
    `<p style="margin:16px 0"><a href="${escape(link)}" style="display:inline-block;background-color:#1f3f37;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:6px;font-weight:700;line-height:1.3">Confirm my email</a></p>` +
    `<p>The link works once and expires in ${VERIFY_TOKEN_HOURS} hours. If you did not create an account, you can ignore this email.</p>`
  const greeted = greetCustomerEmail({
    html: bodyHtml,
    text: `${htmlToText(bodyHtml)}\n\n${link}`,
    customerName: [customer?.first_name, customer?.last_name].filter((part) => part?.trim()).join(" "),
  })

  let error: string | null = null
  let providerId: string | null = null
  try {
    const response = await fetch(config.endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: config.from || "orders@maktabahruhayn.com",
        to: [request.email],
        subject,
        html: renderEmailHtml({
          bodyHtml: greeted.html,
          storeName,
          storeUrl,
          tagline: settings.business?.tagline,
          supportEmail: settings.business?.email,
          address: settings.business?.address,
          preheader: "Confirm your email address to finish setting up your account.",
          greetingFirst: true,
        }),
        text: greeted.text,
      }),
    })
    if (!response.ok) error = `Email provider returned ${response.status}.`
    else providerId = ((await response.json().catch(() => ({}))) as { id?: string }).id || null
  } catch (sendError) {
    error = sendError instanceof Error ? sendError.message : "Email delivery failed."
  }
  await db
    .prepare(`INSERT INTO email_log (id, template, recipient, subject, status, error, provider_id) VALUES (?1, 'email_verification', ?2, ?3, ?4, ?5, ?6)`)
    .bind(newId("mail"), request.email, subject, error ? "failed" : "sent", error, providerId)
    .run()
  if (error) {
    console.error(`Verification email for ${customerId} failed: ${error}`)
    return { ok: false, reason: "send_failed" }
  }
  return { ok: true }
}
