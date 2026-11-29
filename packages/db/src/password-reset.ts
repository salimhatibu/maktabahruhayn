import { greetCustomerEmail, htmlToText, renderEmailHtml } from "@maktabah/shared"
import { hashPassword, hashToken, randomToken, verifyPassword } from "./auth"
import type { D1 } from "./client"
import { getSettings } from "./catalogue"
import { newId } from "./writes"

/**
 * Password reset by email: a single-use link, valid for an hour, that proves
 * the person can read the account's inbox. Whether an address has an
 * account is never revealed; callers answer the same either way.
 */
export const RESET_TOKEN_MINUTES = 60
/** Links per account per hour. */
export const RESET_MAX_PER_HOUR = 3
export const RESET_PATH = "/account/reset"
export const PASSWORD_MIN = 8
export const PASSWORD_MAX = 200

const now = () => new Date().toISOString()

/** The same rules as sign-up. Returns a message, or null when acceptable. */
export function passwordProblem(password: unknown): string | null {
  if (typeof password !== "string" || password.length < PASSWORD_MIN) return `Use a password of at least ${PASSWORD_MIN} characters.`
  if (password.length > PASSWORD_MAX) return `Use a password of at most ${PASSWORD_MAX} characters.`
  return null
}

export type ResetRequest =
  | { ok: true; token: string; email: string; customerId: string }
  | { ok: false; reason: "no_account" | "rate_limited" }

/** Issues a reset link for an address, retiring any unused one before it. */
export async function createPasswordReset(db: D1, emailInput: string, ipHash: string | null = null): Promise<ResetRequest> {
  const email = emailInput.trim().toLowerCase()
  const customer = await db.prepare(`SELECT id, email FROM customer WHERE email = ?1`).bind(email).first<{ id: string; email: string }>()
  if (!customer) return { ok: false, reason: "no_account" }
  const recent = await db
    .prepare(`SELECT COUNT(*) AS n FROM password_reset WHERE customer_id = ?1 AND created_at > strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 hour')`)
    .bind(customer.id)
    .first<{ n: number }>()
  if (Number(recent?.n || 0) >= RESET_MAX_PER_HOUR) return { ok: false, reason: "rate_limited" }

  const token = randomToken()
  const expires = new Date(Date.now() + RESET_TOKEN_MINUTES * 60 * 1000).toISOString()
  await db.batch([
    db.prepare(`UPDATE password_reset SET expires_at = ?2 WHERE customer_id = ?1 AND used_at IS NULL AND expires_at > ?2`).bind(customer.id, now()),
    db
      .prepare(`INSERT INTO password_reset (token_hash, customer_id, email, expires_at, ip_hash) VALUES (?1, ?2, ?3, ?4, ?5)`)
      .bind(await hashToken(token), customer.id, customer.email, expires, ipHash),
  ])
  return { ok: true, token, email: customer.email, customerId: customer.id }
}

export type ResetTokenState = { ok: true; customerId: string } | { ok: false; reason: "invalid" | "expired" | "used" }

const tokenShape = (token: unknown): token is string => typeof token === "string" && /^[0-9a-f]{64}$/.test(token)

/** Whether a link still works, without using it up (for showing the form). */
export async function checkPasswordResetToken(db: D1, token: unknown): Promise<ResetTokenState> {
  if (!tokenShape(token)) return { ok: false, reason: "invalid" }
  const row = await db
    .prepare(
      `SELECT r.customer_id, r.used_at, r.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now') AS live, c.email = r.email AS same_email
         FROM password_reset r JOIN customer c ON c.id = r.customer_id WHERE r.token_hash = ?1`
    )
    .bind(await hashToken(token))
    .first<{ customer_id: string; used_at: string | null; live: number; same_email: number }>()
  if (!row || !row.same_email) return { ok: false, reason: "invalid" }
  if (row.used_at) return { ok: false, reason: "used" }
  if (!row.live) return { ok: false, reason: "expired" }
  return { ok: true, customerId: row.customer_id }
}

/**
 * Sets a new password from a link. The token is claimed with a conditional
 * update, so it works once even if submitted twice at the same moment. Every
 * session of the account is ended (whoever else was signed in is signed
 * out), other unused links stop working, and the address counts as verified,
 * since only its inbox could have received the link.
 */
export async function resetPasswordWithToken(
  db: D1,
  token: unknown,
  password: unknown
): Promise<{ ok: true; customerId: string } | { ok: false; reason: "invalid" | "expired" | "used" | "weak"; message?: string }> {
  const weak = passwordProblem(password)
  if (weak) return { ok: false, reason: "weak", message: weak }
  const state = await checkPasswordResetToken(db, token)
  if (!state.ok) return state
  const hash = await hashToken(token as string)
  const claimed = await db
    .prepare(
      `UPDATE password_reset SET used_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE token_hash = ?1 AND used_at IS NULL AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now')
        RETURNING customer_id, email`
    )
    .bind(hash)
    .first<{ customer_id: string; email: string }>()
  if (!claimed) return { ok: false, reason: "used" }
  const passwordHash = await hashPassword(password as string)
  await db.batch([
    db
      .prepare(
        `UPDATE customer SET password_hash = ?2,
                email_verified_at = COALESCE(email_verified_at, strftime('%Y-%m-%dT%H:%M:%fZ','now')),
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
          WHERE id = ?1 AND email = ?3`
      )
      .bind(claimed.customer_id, passwordHash, claimed.email),
    db.prepare(`DELETE FROM customer_session WHERE customer_id = ?1`).bind(claimed.customer_id),
    db.prepare(`UPDATE password_reset SET expires_at = ?2 WHERE customer_id = ?1 AND used_at IS NULL`).bind(claimed.customer_id, now()),
  ])
  return { ok: true, customerId: claimed.customer_id }
}

/**
 * Changes the password of a signed-in customer who knows the current one.
 * Every other session ends; the one in use (by its token) is kept.
 */
export async function changePassword(
  db: D1,
  customerId: string,
  input: { current: unknown; next: unknown; keepSessionToken?: string | null }
): Promise<{ ok: true } | { ok: false; message: string }> {
  const row = await db.prepare(`SELECT password_hash FROM customer WHERE id = ?1`).bind(customerId).first<{ password_hash: string | null }>()
  if (!row || typeof input.current !== "string" || !(await verifyPassword(input.current, row.password_hash))) {
    return { ok: false, message: "Your current password is not right." }
  }
  const weak = passwordProblem(input.next)
  if (weak) return { ok: false, message: weak }
  const keep = input.keepSessionToken ? await hashToken(input.keepSessionToken) : ""
  await db.batch([
    db
      .prepare(`UPDATE customer SET password_hash = ?2, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?1`)
      .bind(customerId, await hashPassword(input.next as string)),
    db.prepare(`DELETE FROM customer_session WHERE customer_id = ?1 AND token_hash != ?2`).bind(customerId, keep),
    db.prepare(`UPDATE password_reset SET expires_at = ?2 WHERE customer_id = ?1 AND used_at IS NULL`).bind(customerId, now()),
  ])
  return { ok: true }
}

type EmailConfig = { endpoint?: string; token?: string; from?: string; storeUrl?: string }

export type ResetEmailResult = { ok: true } | { ok: false; reason: "no_account" | "rate_limited" | "not_configured" | "send_failed" }

/** Creates a link for the address and emails it. The caller never tells the visitor which outcome happened. */
export async function sendPasswordResetEmail(db: D1, email: string, config: EmailConfig, ipHash: string | null = null): Promise<ResetEmailResult> {
  const storeUrl = (config.storeUrl || "").replace(/\/+$/, "")
  if (!config.endpoint || !config.token || !/^https?:\/\//i.test(storeUrl)) return { ok: false, reason: "not_configured" }
  const request = await createPasswordReset(db, email, ipHash)
  if (!request.ok) return request

  const customer = await db
    .prepare(`SELECT first_name, last_name FROM customer WHERE id = ?1`)
    .bind(request.customerId)
    .first<{ first_name: string | null; last_name: string | null }>()
  const settings = await getSettings<{ business?: { name?: string; tagline?: string; address?: string; email?: string } }>(db)
  const storeName = settings.business?.name || "Maktabah Ruhayn"
  const link = `${storeUrl}${RESET_PATH}?token=${request.token}`
  const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
  const subject = `Reset your ${storeName} password`
  const bodyHtml =
    `<p>We received a request to reset the password for your account. Press the button below to choose a new one.</p>` +
    `<p style="margin:16px 0"><a href="${escape(link)}" style="display:inline-block;background-color:#1f3f37;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:6px;font-weight:700;line-height:1.3">Choose a new password</a></p>` +
    `<p>The link works once and expires in ${RESET_TOKEN_MINUTES} minutes. If you didn't ask for this, you can ignore this email: your password stays the same.</p>`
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
          preheader: "Use this link within an hour to choose a new password.",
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
    .prepare(`INSERT INTO email_log (id, template, recipient, subject, status, error, provider_id) VALUES (?1, 'password_reset', ?2, ?3, ?4, ?5, ?6)`)
    .bind(newId("mail"), request.email, subject, error ? "failed" : "sent", error, providerId)
    .run()
  if (error) {
    console.error(`Password reset email for ${request.customerId} failed: ${error}`)
    return { ok: false, reason: "send_failed" }
  }
  return { ok: true }
}
