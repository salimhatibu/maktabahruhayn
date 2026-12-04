import type { D1 } from "./client"

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export type LuluConfig = {
  clientKey: string
  clientSecret: string
  environment: "sandbox" | "production"
  webhookSecret?: string
}

export function luluConfigured(config: LuluConfig): boolean {
  return Boolean(config.clientKey && config.clientSecret)
}

function baseUrl(env: LuluConfig["environment"]): string {
  return env === "production"
    ? "https://api.lulu.com"
    : "https://api.sandbox.lulu.com"
}

function tokenUrl(env: LuluConfig["environment"]): string {
  return `${baseUrl(env)}/auth/realms/glasstree/protocol/openid-connect/token`
}

// ---------------------------------------------------------------------------
// OAuth token (client credentials)
// ---------------------------------------------------------------------------

type TokenResponse = {
  access_token: string
  expires_in: number
  token_type: string
}

let cachedToken: { token: string; expiresAt: number } | null = null

export async function getToken(config: LuluConfig): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt - 60_000) {
    return cachedToken.token
  }
  const credentials = btoa(`${config.clientKey}:${config.clientSecret}`)
  const response = await fetch(tokenUrl(config.environment), {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${credentials}`,
    },
    body: "grant_type=client_credentials",
  })
  if (!response.ok) {
    const text = await response.text()
    throw new Error(`Lulu auth failed (${response.status}): ${text}`)
  }
  const data = (await response.json()) as TokenResponse
  cachedToken = {
    token: data.access_token,
    expiresAt: Date.now() + data.expires_in * 1000,
  }
  return cachedToken.token
}

async function luluFetch(
  config: LuluConfig,
  path: string,
  init?: RequestInit & { json?: unknown },
): Promise<Response> {
  const token = await getToken(config)
  const { json, ...rest } = init || {}
  return fetch(`${baseUrl(config.environment)}${path}`, {
    ...rest,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(rest.headers || {}),
    },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  })
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type LuluShippingAddress = {
  name: string
  street1: string
  street2?: string
  city: string
  state_code?: string
  country_code: string
  postcode: string
  phone_number: string
}

export type LuluLineItem = {
  title: string
  cover: string
  interior: string
  pod_package_id: string
  quantity: number
  external_id?: string
}

export type LuluPrintJobInput = {
  line_items: LuluLineItem[]
  shipping_address: LuluShippingAddress
  contact_email: string
  shipping_level: "MAIL" | "PRIORITY_MAIL" | "GROUND" | "EXPEDITED" | "EXPRESS"
  external_id?: string
  production_delay?: number
}

export type LuluPrintJobStatus =
  | "CREATED" | "UNPAID" | "PAYMENT_IN_PROGRESS" | "PRODUCTION_DELAYED"
  | "PRODUCTION_READY" | "IN_PRODUCTION" | "SHIPPED" | "DELIVERED"
  | "REJECTED" | "CANCELED"

export type LuluPrintJob = {
  id: number
  external_id: string | null
  status: { name: LuluPrintJobStatus; message?: string }
  line_items: {
    id: number
    external_id: string | null
    title: string
    quantity: number
    status?: { name: string; messages?: Record<string, unknown> }
  }[]
  shipping_address: LuluShippingAddress
  date_created: string
  date_modified: string
}

export type LuluCostResult = {
  total_cost_excl_tax: string
  total_cost_incl_tax: string
  total_tax: string
  shipping_cost: { total_cost_excl_tax: string; total_cost_incl_tax: string }
  line_item_costs: { total_cost_excl_tax: string; total_cost_incl_tax: string; quantity: number }[]
  currency: string
}

export type LuluCostInput = {
  line_items: { pod_package_id: string; quantity: number; page_count: number }[]
  shipping_address: {
    street1: string
    city: string
    country_code: string
    postcode: string
    phone_number: string
    state_code?: string
  }
  shipping_option: LuluPrintJobInput["shipping_level"]
}

// ---------------------------------------------------------------------------
// API calls
// ---------------------------------------------------------------------------

export async function calculatePrintJobCost(config: LuluConfig, input: LuluCostInput): Promise<LuluCostResult> {
  const response = await luluFetch(config, "/print-job-cost-calculations/", {
    method: "POST",
    json: input,
  })
  if (!response.ok) {
    const text = await response.text()
    throw new Error(`Lulu cost calculation failed (${response.status}): ${text}`)
  }
  return response.json() as Promise<LuluCostResult>
}

export async function createPrintJob(
  config: LuluConfig,
  input: LuluPrintJobInput,
): Promise<LuluPrintJob> {
  const response = await luluFetch(config, "/print-jobs/", {
    method: "POST",
    json: {
      ...input,
      line_items: input.line_items.map((item) => ({
        title: item.title,
        quantity: item.quantity,
        external_id: item.external_id,
        printable_normalization: {
          pod_package_id: item.pod_package_id,
          cover: { source_url: item.cover },
          interior: { source_url: item.interior },
        },
      })),
    },
  })
  if (!response.ok) {
    const text = await response.text()
    throw new Error(`Lulu print job creation failed (${response.status}): ${text}`)
  }
  return response.json() as Promise<LuluPrintJob>
}

export async function getPrintJob(
  config: LuluConfig,
  id: number,
): Promise<LuluPrintJob> {
  const response = await luluFetch(config, `/print-jobs/${id}/`)
  if (!response.ok) {
    const text = await response.text()
    throw new Error(`Lulu print job fetch failed (${response.status}): ${text}`)
  }
  return response.json() as Promise<LuluPrintJob>
}

/** Lulu's reasons for a rejected job, per book, from each line item's status messages. */
export function rejectionReasons(job: LuluPrintJob): string | null {
  const reasons = job.line_items.flatMap((item) => {
    const messages = Object.entries(item.status?.messages || {})
      .filter(([key, value]) => key !== "info" && value)
      .map(([, value]) => (typeof value === "string" ? value : JSON.stringify(value)))
    return messages.length ? [`${item.title}: ${messages.join("; ")}`] : []
  })
  return reasons.length ? reasons.join("\n") : null
}

export async function getPrintJobStatus(
  config: LuluConfig,
  id: number,
): Promise<{ name: LuluPrintJobStatus; message?: string }> {
  const response = await luluFetch(config, `/print-jobs/${id}/status/`)
  if (!response.ok) {
    const text = await response.text()
    throw new Error(`Lulu status fetch failed (${response.status}): ${text}`)
  }
  return response.json() as Promise<{ name: LuluPrintJobStatus; message?: string }>
}

export async function cancelPrintJob(
  config: LuluConfig,
  id: number,
): Promise<void> {
  const response = await luluFetch(config, `/print-jobs/${id}/status/`, {
    method: "PATCH",
    json: { name: "CANCELED" },
  })
  if (!response.ok) {
    const text = await response.text()
    throw new Error(`Lulu cancel failed (${response.status}): ${text}`)
  }
}

// ---------------------------------------------------------------------------
// International delivery: shipping priced by Lulu at checkout
// ---------------------------------------------------------------------------

/** Delivery options offered outside East Africa, where Lulu prints and ships. */
export const INTERNATIONAL_SHIPPING: Record<string, { name: string; level: LuluPrintJobInput["shipping_level"] }> = {
  "lulu-mail": { name: "Standard international delivery", level: "MAIL" },
  "lulu-express": { name: "Express international delivery", level: "EXPRESS" },
  "intl-flat": { name: "International delivery", level: "MAIL" },
}

/** When Lulu cannot quote: a flat rate, in GBP minor units. */
export const INTERNATIONAL_FLAT_RATE = { amountMinor: 600, currency: "gbp" }

/**
 * The cart's printed books as Lulu line items, from their publications; null
 * when any book has no package or page count, as Lulu cannot quote part of a parcel.
 */
export async function luluCartLines(db: D1, cartId: string): Promise<LuluCostInput["line_items"] | null> {
  const { results } = await db
    .prepare(
      `SELECT ci.quantity, pub.page_count, pub.pod_package_id
         FROM cart_item ci
         JOIN variant v ON v.id = ci.variant_id
         JOIN product p ON p.id = v.product_id
         LEFT JOIN publication pub ON pub.product_id = p.id
        WHERE ci.cart_id = ?1 AND p.delivery_type != 'digital'`
    )
    .bind(cartId)
    .all<{ quantity: number; page_count: number | null; pod_package_id: string | null }>()
  if (!results.length || results.some((row) => !row.pod_package_id || !(Number(row.page_count) > 0))) return null
  return results.map((row) => ({
    pod_package_id: String(row.pod_package_id),
    page_count: Number(row.page_count),
    quantity: Number(row.quantity),
  }))
}

/** Lulu's shipping charge for a parcel, tax included, in minor units of Lulu's currency. */
export async function quoteLuluShipping(
  config: LuluConfig,
  input: LuluCostInput
): Promise<{ amountMinor: number; currency: string }> {
  const result = await calculatePrintJobCost(config, input)
  const amount = Number(result.shipping_cost?.total_cost_incl_tax)
  if (!Number.isFinite(amount) || amount < 0 || !result.currency) {
    throw new Error("Lulu returned no shipping cost.")
  }
  return { amountMinor: Math.round(amount * 100), currency: result.currency.toLowerCase() }
}

// ---------------------------------------------------------------------------
// Webhook registration (programmatic — no dashboard needed)
// ---------------------------------------------------------------------------

export type LuluWebhook = {
  id: string
  url: string
  topics: string[]
  is_active: boolean
}

export async function listWebhooks(config: LuluConfig): Promise<LuluWebhook[]> {
  const response = await luluFetch(config, "/webhooks/")
  if (!response.ok) {
    const text = await response.text()
    throw new Error(`Lulu list webhooks failed (${response.status}): ${text}`)
  }
  const data = (await response.json()) as { results: LuluWebhook[] }
  return data.results || []
}

export async function registerWebhook(
  config: LuluConfig,
  url: string,
  topics: string[] = ["PRINT_JOB_STATUS_CHANGED"],
): Promise<LuluWebhook> {
  const response = await luluFetch(config, "/webhooks/", {
    method: "POST",
    json: { url, topics },
  })
  if (!response.ok) {
    const text = await response.text()
    throw new Error(`Lulu webhook registration failed (${response.status}): ${text}`)
  }
  return response.json() as Promise<LuluWebhook>
}

export async function deleteWebhook(config: LuluConfig, id: string): Promise<void> {
  const response = await luluFetch(config, `/webhooks/${id}/`, { method: "DELETE" })
  if (!response.ok && response.status !== 404) {
    const text = await response.text()
    throw new Error(`Lulu webhook delete failed (${response.status}): ${text}`)
  }
}

// ---------------------------------------------------------------------------
// Webhook verification
// ---------------------------------------------------------------------------

export async function verifyLuluWebhook(
  secret: string,
  rawBody: string,
  signature: string,
): Promise<boolean> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  )
  const signed = await crypto.subtle.sign("HMAC", key, encoder.encode(rawBody))
  const expected = Array.from(new Uint8Array(signed))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
  return expected === signature.toLowerCase()
}

// ---------------------------------------------------------------------------
// D1 persistence — track Lulu print jobs against orders
// ---------------------------------------------------------------------------

export type LuluPrintJobRow = {
  id: string
  orderId: string
  luluJobId: number
  status: string
  shippingLevel: string
  trackingId: string | null
  trackingUrl: string | null
  error: string | null
  createdAt: string
  updatedAt: string
}

const LULU_COLUMNS = `id, order_id AS orderId, lulu_job_id AS luluJobId, status,
  shipping_level AS shippingLevel, tracking_id AS trackingId, tracking_url AS trackingUrl,
  error, created_at AS createdAt, updated_at AS updatedAt`

export async function getLuluPrintJobByOrder(db: D1, orderId: string): Promise<LuluPrintJobRow | null> {
  return db.prepare(`SELECT ${LULU_COLUMNS} FROM lulu_print_job WHERE order_id = ?1 ORDER BY rowid DESC LIMIT 1`)
    .bind(orderId).first<LuluPrintJobRow>()
}

export type LuluPrintJobListRow = LuluPrintJobRow & { displayId: number; email: string }

export async function listLuluPrintJobs(db: D1, limit = 100): Promise<LuluPrintJobListRow[]> {
  const { results } = await db
    .prepare(
      `SELECT j.id, j.order_id AS orderId, j.lulu_job_id AS luluJobId, j.status,
              j.shipping_level AS shippingLevel, j.tracking_id AS trackingId, j.tracking_url AS trackingUrl,
              j.error, j.created_at AS createdAt, j.updated_at AS updatedAt,
              o.display_id AS displayId, o.email
         FROM lulu_print_job j JOIN "order" o ON o.id = j.order_id
        ORDER BY j.rowid DESC LIMIT ?1`
    )
    .bind(limit)
    .all<LuluPrintJobListRow>()
  return results
}

export type LuluAwaitingOrder = { id: string; displayId: number; email: string; createdAt: string; shipping: string | null }

/** Paid orders that ship through Lulu and have not been sent to it yet (or whose job was cancelled or rejected). */
export async function listOrdersAwaitingLulu(db: D1, limit = 100): Promise<LuluAwaitingOrder[]> {
  const { results } = await db
    .prepare(
      `SELECT o.id, o.display_id AS displayId, o.email, o.created_at AS createdAt,
              json_extract(o.shipping_method, '$.name') AS shipping
         FROM "order" o
        WHERE o.payment_status = 'captured' AND o.status != 'cancelled'
          AND json_extract(o.shipping_method, '$.provider') = 'lulu'
          AND NOT EXISTS (SELECT 1 FROM lulu_print_job j
                           WHERE j.order_id = o.id AND j.status NOT IN ('CANCELED', 'REJECTED'))
        ORDER BY o.created_at DESC LIMIT ?1`
    )
    .bind(limit)
    .all<LuluAwaitingOrder>()
  return results
}

/** A print job drafted from the order: its printed books with their publications, and the delivery the shopper paid for. */
export async function suggestLuluPrintJob(db: D1, orderId: string) {
  const order = await db
    .prepare(`SELECT json_extract(shipping_method, '$.name') AS shipping FROM "order" WHERE id = ?1`)
    .bind(orderId)
    .first<{ shipping: string | null }>()
  const { results } = await db
    .prepare(
      `SELECT oi.id, oi.product_title AS title, oi.quantity, pub.id AS publicationId,
              pub.pod_package_id AS podPackageId, pub.cover_url AS coverUrl, pub.interior_url AS interiorUrl
         FROM order_item oi
         LEFT JOIN variant v ON v.id = oi.variant_id
         LEFT JOIN product p ON p.id = v.product_id
         LEFT JOIN publication pub ON pub.product_id = p.id
        WHERE oi.order_id = ?1 AND COALESCE(p.delivery_type, 'physical') != 'digital'`
    )
    .bind(orderId)
    .all<{
      id: string
      title: string
      quantity: number
      publicationId: string | null
      podPackageId: string | null
      coverUrl: string | null
      interiorUrl: string | null
    }>()
  const level = Object.values(INTERNATIONAL_SHIPPING).find((option) => option.name === order?.shipping)?.level || "MAIL"
  return { shippingLevel: level, lineItems: results }
}

export async function insertLuluPrintJob(
  db: D1,
  id: string,
  orderId: string,
  luluJobId: number,
  shippingLevel: string,
): Promise<void> {
  await db.prepare(
    `INSERT INTO lulu_print_job (id, order_id, lulu_job_id, status, shipping_level)
     VALUES (?1, ?2, ?3, 'CREATED', ?4)`,
  ).bind(id, orderId, luluJobId, shippingLevel).run()
}

export async function updateLuluPrintJobStatus(
  db: D1,
  luluJobId: number,
  status: string,
  extra?: { trackingId?: string; trackingUrl?: string; error?: string },
): Promise<boolean> {
  const sets = ["status = ?2", "updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')"]
  const params: unknown[] = [luluJobId, status]
  if (extra?.trackingId) {
    sets.push(`tracking_id = ?${params.length + 1}`)
    params.push(extra.trackingId)
  }
  if (extra?.trackingUrl) {
    sets.push(`tracking_url = ?${params.length + 1}`)
    params.push(extra.trackingUrl)
  }
  if (extra?.error) {
    sets.push(`error = ?${params.length + 1}`)
    params.push(extra.error)
  }
  const result = await db.prepare(
    `UPDATE lulu_print_job SET ${sets.join(", ")} WHERE lulu_job_id = ?1`,
  ).bind(...params).run()
  return Boolean(result.meta?.changes)
}
