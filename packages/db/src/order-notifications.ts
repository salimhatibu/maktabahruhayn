import { greetCustomerEmail, htmlToText, renderEmailHtml } from "@maktabah/shared"
import type { D1 } from "./client"
import { getSettings } from "./catalogue"
import { toMajor } from "./money"
import { DEFAULT_SETTINGS, type EmailSettings } from "./settings-defaults"
import { DIGITAL_LINE_SQL, ORDER_LINE_FILE_SQL } from "./library"
import { isCardHandle } from "./taaruf-cards"
import { newId } from "./writes"

/** Where Ta'aruf Cards are read; sign-in is required there. */
export const TAARUF_CARDS_PATH = "/account/cards"
export const LIBRARY_PATH = "/account/library"

export type OrderNotificationEvent = "order_placed" | "order_completed" | "review_request" | "digital_delivery"

export type NotificationConfig = {
  endpoint?: string
  token?: string
  from?: string
  storeUrl?: string
  digitalFileAvailable?: (url: string) => Promise<boolean>
}

export function digitalFileKey(fileUrl: string, publicUrl: string): string | null {
  try {
    const base = new URL(publicUrl)
    const url = new URL(fileUrl)
    const prefix = `${base.pathname.replace(/\/+$/, "")}/digital/`
    if (url.origin !== base.origin || !url.pathname.startsWith(prefix)) return null
    const name = decodeURIComponent(url.pathname.slice(prefix.length))
    return name ? `digital/${name}` : null
  } catch {
    return null
  }
}

/** Attempts one transactional email per order and event; failed attempts can be retried. */
export async function notifyOrder(
  db: D1,
  orderId: string,
  event: OrderNotificationEvent,
  config: NotificationConfig
): Promise<{ ok: boolean; error?: string }> {
  try {
    return await sendOrderNotification(db, orderId, event, config)
  } catch (error) {
    console.error(`Order ${orderId} ${event} notification failed`, error)
    return { ok: false, error: "Could not record or send the order email. Check the server logs." }
  }
}

async function sendOrderNotification(
  db: D1,
  orderId: string,
  event: OrderNotificationEvent,
  config: NotificationConfig
): Promise<{ ok: boolean; error?: string }> {
  const order = await db.prepare(`SELECT o.id, o.display_id, o.email, o.currency_code, o.total_minor, o.shipping_address, o.payment_status, o.status, c.first_name, c.last_name FROM "order" o LEFT JOIN customer c ON c.id = o.customer_id WHERE o.id = ?1`)
    .bind(orderId).first<{ id: string; display_id: number; email: string; currency_code: string; total_minor: number; shipping_address: string; payment_status: string; status: string; first_name: string | null; last_name: string | null }>()
  if (!order) return { ok: false, error: "Order not found." }

  const settings = await getSettings<{
    email?: Partial<EmailSettings>
    business?: { name?: string; tagline?: string; address?: string; email?: string }
  }>(db)
  const digitalItems = event === "digital_delivery" && order.payment_status === "captured" && order.status !== "cancelled"
    ? await db.prepare(
      `SELECT oi.id, oi.product_title, p.handle, ${ORDER_LINE_FILE_SQL} AS digital_file_url FROM order_item oi
       LEFT JOIN variant v ON v.id = oi.variant_id JOIN product p ON p.id = oi.product_id
       WHERE oi.order_id = ?1 AND ${DIGITAL_LINE_SQL}`
    ).bind(orderId).all<{ id: string; product_title: string; handle: string; digital_file_url: string | null }>()
    : null
  // Ta'aruf Cards have no file: they are read in the account, so they get one
  // link to the card viewer instead of a file link each.
  const fileItems = (digitalItems?.results ?? []).filter((item) => !isCardHandle(item.handle))
  const hasCards = (digitalItems?.results ?? []).some((item) => isCardHandle(item.handle))
  let digitalError: string | null = null
  if (event === "digital_delivery") {
    if (order.payment_status !== "captured" || order.status === "cancelled") return { ok: false, error: "Digital access requires a paid, active order." }
    if (!digitalItems?.results.length) return { ok: true }
    if (fileItems.some((item) => !item.digital_file_url)) digitalError = "A digital product has no file configured."
    else if (!config.storeUrl || !/^https:\/\//i.test(config.storeUrl)) digitalError = "The storefront URL is not configured for digital delivery."
    else if (fileItems.length && !config.digitalFileAvailable) digitalError = "Digital file storage is not configured."
    else if (fileItems.length && config.digitalFileAvailable) {
      const available = config.digitalFileAvailable
      try {
        for (const item of fileItems) {
          if (!item.digital_file_url || !(await available(item.digital_file_url))) {
            digitalError = "A digital file is missing or is not in the configured media bucket."
            break
          }
        }
      } catch (error) {
        console.error(`Digital file validation for order ${orderId} failed`, error)
        digitalError = "Could not check digital file storage."
      }
    }
  }
  const template = event === "digital_delivery"
    ? { enabled: true, subject: "Your digital books for order #{{order.display_id}} are ready", body: `Assalamu alaikum {{customer.first_name}},\n\nJazakAllahu khayran for your order. Your payment is confirmed and your digital products are waiting in your Digital Products library:\n\n{{digital.links}}\n\nThey open in your account: sign in, or create an account, with this email address to read them. They are licensed to you personally, so please don’t share them.\n\nWe hope they bring you much benefit. If you have any trouble opening a book, simply reply to this email and we’ll be glad to help.\n\nWith warm wishes,\n{{store.name}}` }
    : settings.email?.templates?.[event] ?? DEFAULT_SETTINGS.email.templates[event]
  if (!template.enabled) return { ok: true }

  const items = await db.prepare(`SELECT product_title, quantity FROM order_item WHERE order_id = ?1 ORDER BY rowid`)
    .bind(orderId).all<{ product_title: string; quantity: number }>()
  const reviewLinks = event === "review_request"
    ? await db.prepare(
      `SELECT DISTINCT p.title, p.handle FROM order_item oi
       JOIN variant v ON v.id = oi.variant_id JOIN product p ON p.id = v.product_id
       WHERE oi.order_id = ?1 ORDER BY oi.rowid`
    ).bind(orderId).all<{ title: string; handle: string }>()
    : null
  const address = JSON.parse(order.shipping_address) as { first_name?: string; last_name?: string }
  const customerName = [address.first_name, address.last_name].filter((part) => part?.trim()).join(" ").trim()
    || [order.first_name, order.last_name].filter((part) => part?.trim()).join(" ").trim()
  const storeName = settings.business?.name || "Maktabah Ruhayn"
  const storeUrl = (config.storeUrl || "").replace(/\/+$/, "")
  const values: Record<string, string> = {
    "customer.first_name": address.first_name?.trim() || order.first_name?.trim() || "Customer",
    "order.display_id": String(order.display_id),
    "order.items": items.results.map((item) => `${item.product_title} × ${item.quantity}`).join("\n"),
    "order.total": `${order.currency_code.toUpperCase()} ${toMajor(order.total_minor).toFixed(2)}`,
    "review.links": (reviewLinks?.results ?? [])
      .map((item) => `${item.title}: ${(config.storeUrl || "").replace(/\/+$/, "")}/books/${item.handle}#reviews`).join("\n"),
    "store.name": storeName,
    "store.url": storeUrl,
  }
  const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
  const button = (url: string, label: string) =>
    `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background-color:#1f3f37;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:6px;font-weight:700;line-height:1.3">${escapeHtml(label)}</a>`
  const itemSummary = items.results.map((item) =>
    `<tr><td style="padding:12px 14px;border-bottom:1px solid #e8e2d6;color:#26352f">${escapeHtml(item.product_title)}</td><td align="right" style="padding:12px 14px;border-bottom:1px solid #e8e2d6;color:#59665f;white-space:nowrap">Qty ${item.quantity}</td></tr>`
  ).join("")
  const reviewButtons = (reviewLinks?.results ?? []).map((item) =>
    `<p style="margin:10px 0">${button(`${storeUrl}/books/${encodeURIComponent(item.handle)}#reviews`, `Write a review: ${item.title}`)}</p>`
  ).join("")
  // Links open the signed-in library, never the file: a forwarded email unlocks nothing.
  const digitalLinks = fileItems.map((item) => ({
    title: item.product_title,
    url: `${storeUrl}${LIBRARY_PATH}/${encodeURIComponent(item.handle)}`,
  }))
  if (hasCards) digitalLinks.push({ title: "Ta'aruf Cards", url: `${storeUrl}${TAARUF_CARDS_PATH}` })
  values["digital.links"] = digitalLinks.map((item) => `${item.title}: ${item.url}`).join("\n")
  values["order.status_button"] = `${storeUrl}/order-status`
  values["store.browse_button"] = `${storeUrl}/books`
  const interpolate = (text: string, html: boolean) => text.replace(/\{\{([^{}]+)\}\}/g, (_match, key: string) => {
    const name = key.trim()
    if (html) {
      if (name === "order.items") {
        return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e8e2d6;border-radius:8px;border-collapse:separate;border-spacing:0;background-color:#fcfbf8"><tbody>${itemSummary}</tbody></table>`
      }
      if (name === "order.total") {
        return `<strong style="color:#1f3f37;font-size:18px">${escapeHtml(values[name])}</strong>`
      }
      if (name === "order.status_button") return button(values[name], "View order status")
      if (name === "store.browse_button") return button(values[name], "Browse the bookshop")
      if (name === "review.buttons") return reviewButtons
      if (name === "digital.links") {
        return digitalLinks.map((item) => `<p style="margin:10px 0">${button(item.url, `Open ${item.title}`)}</p>`).join("")
      }
    }
    const value = values[name] ?? ""
    return html ? escapeHtml(value) : value
  })
  const subject = interpolate(template.subject, false)
  const bodyHtml = interpolate(template.body, true).replace(/\n/g, "<br>")
  const greeted = greetCustomerEmail({ html: bodyHtml, text: htmlToText(bodyHtml), customerName })
  const preheaders: Record<OrderNotificationEvent, string> = {
    order_placed: `We’ve received order #${order.display_id} and are preparing it with care.`,
    order_completed: `A warm thank-you and an update about order #${order.display_id}.`,
    review_request: `We’d love to hear what you thought of your recent books.`,
    digital_delivery: `Your digital books for order #${order.display_id} are ready to read.`,
  }
  const textFooter = [
    "Thank you for choosing us. We’re always happy to help.",
    settings.business?.email ? `Reach us at ${settings.business.email}.` : "",
    settings.business?.address || "",
    `© ${new Date().getUTCFullYear()} ${storeName}`,
  ].filter(Boolean).join("\n")
  const claimed = await db.prepare(
    `INSERT INTO order_notification (order_id, event, status) VALUES (?1, ?2, 'sending')
     ON CONFLICT (order_id, event) DO UPDATE SET status = 'sending', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
     WHERE status = 'failed' OR (status = 'sending' AND updated_at < strftime('%Y-%m-%dT%H:%M:%fZ','now', '-5 minutes'))`
  ).bind(orderId, event).run()
  if (!claimed.meta?.changes) {
    const existing = await db.prepare(`SELECT status FROM order_notification WHERE order_id = ?1 AND event = ?2`)
      .bind(orderId, event).first<{ status: string }>()
    return existing?.status === "sent" ? { ok: true } : { ok: false, error: "Order email is already being sent." }
  }
  let error: string | null = digitalError
  let providerId: string | null = null
  if (error) {
    // Record the failed delivery below so an admin can retry it.
  } else if (!config.endpoint || !config.token) {
    error = "Email provider is not configured."
  } else {
    try {
      const response = await fetch(config.endpoint, {
        method: "POST",
        signal: AbortSignal.timeout(15000),
        headers: {
          Authorization: `Bearer ${config.token}`,
          "Content-Type": "application/json",
          "Idempotency-Key": `order-${orderId}-${event}`,
        },
        body: JSON.stringify({
          from: config.from || "orders@maktabahruhayn.com",
          to: [order.email],
          subject,
          html: renderEmailHtml({
            bodyHtml: greeted.html,
            storeName,
            storeUrl,
            tagline: settings.business?.tagline,
            supportEmail: settings.business?.email,
            address: settings.business?.address,
            preheader: preheaders[event],
            greetingFirst: true,
          }),
          text: `${greeted.text}\n\n${textFooter}`,
        }),
      })
      if (!response.ok) error = `Email provider returned ${response.status}.`
      else {
        const result = await response.json() as { id?: string }
        providerId = result.id || null
      }
    } catch (sendError) {
      error = sendError instanceof Error ? sendError.message : "Email delivery failed."
    }
  }
  await db.batch([
    db.prepare(`UPDATE order_notification SET status = ?3, error = ?4, attempts = attempts + 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE order_id = ?1 AND event = ?2`)
      .bind(orderId, event, error ? "failed" : "sent", error),
    db.prepare(`INSERT INTO email_log (id, template, recipient, subject, status, error, provider_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`)
      .bind(newId("mail"), event, order.email, subject, error ? "failed" : "sent", error, providerId),
  ])
  if (error) console.error(`Order ${orderId} ${event} notification failed: ${error}`)
  return error ? { ok: false, error } : { ok: true }
}

/** Failed order emails are retried by the hourly job this many times in all. */
export const ORDER_EMAIL_MAX_ATTEMPTS = 5
/** Only for orders this recent: an old confirmation arriving days late helps nobody. */
export const ORDER_EMAIL_RETRY_HOURS = 72

/**
 * Retries confirmation and digital-access emails that failed (or were left
 * mid-send) for recent orders. Safe to run repeatedly: notifyOrder claims each
 * email before sending and never resends one that went out.
 */
export async function retryFailedOrderNotifications(
  db: D1,
  config: NotificationConfig,
  limit = 25
): Promise<{ sent: number; failed: number }> {
  const due = await db.prepare(
    `SELECT n.order_id, n.event FROM order_notification n JOIN "order" o ON o.id = n.order_id
      WHERE n.event IN ('order_placed', 'digital_delivery')
        AND (n.status = 'failed' OR (n.status = 'sending' AND n.updated_at < strftime('%Y-%m-%dT%H:%M:%fZ','now', '-5 minutes')))
        AND n.attempts < ?1
        AND o.created_at > strftime('%Y-%m-%dT%H:%M:%fZ','now', ?2)
        AND o.status != 'cancelled'
      ORDER BY n.updated_at LIMIT ?3`
  ).bind(ORDER_EMAIL_MAX_ATTEMPTS, `-${ORDER_EMAIL_RETRY_HOURS} hours`, limit).all<{ order_id: string; event: OrderNotificationEvent }>()
  let sent = 0
  let failed = 0
  for (const row of due.results) {
    const result = await notifyOrder(db, row.order_id, row.event, config)
    if (result.ok) sent += 1
    else failed += 1
  }
  return { sent, failed }
}

/** How long after delivery the review request is sent. */
export const REVIEW_REQUEST_DELAY_DAYS = 3

/** Sends review requests for orders delivered at least three days ago; safe to run repeatedly. */
export async function sendDueReviewRequests(
  db: D1,
  config: { endpoint?: string; token?: string; from?: string; storeUrl?: string },
  limit = 25
): Promise<{ sent: number; failed: number }> {
  const due = await db.prepare(
    `SELECT o.id FROM "order" o
     LEFT JOIN order_notification n ON n.order_id = o.id AND n.event = 'review_request'
     WHERE o.fulfillment_status = 'delivered' AND o.status != 'cancelled'
       AND o.delivered_at IS NOT NULL
       AND o.delivered_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now', '-${REVIEW_REQUEST_DELAY_DAYS} days')
       AND (n.order_id IS NULL OR n.status = 'failed'
            OR (n.status = 'sending' AND n.updated_at < strftime('%Y-%m-%dT%H:%M:%fZ','now', '-5 minutes')))
     ORDER BY o.delivered_at LIMIT ?1`
  ).bind(limit).all<{ id: string }>()
  let sent = 0
  let failed = 0
  for (const row of due.results) {
    const result = await notifyOrder(db, row.id, "review_request", config)
    if (result.ok) sent += 1
    else failed += 1
  }
  return { sent, failed }
}
