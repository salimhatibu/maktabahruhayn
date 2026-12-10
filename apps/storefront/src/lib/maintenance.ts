import type { D1 } from "@maktabah/db"

/**
 * Maintenance mode, as the middleware sees it.
 *
 * While the admin has it switched on, every page answers "Under Maintenance"
 * (503) unless the browser holds a preview pass. A pass is given to anyone who
 * opens a link carrying `?preview=<token>` - the owner, or whoever they share
 * such a link with - and lasts until the token is changed in the admin, which
 * revokes every pass at once. `?preview=exit` drops the pass again, to see
 * what visitors see.
 */

export const PREVIEW_COOKIE = "mr_preview"
export const PREVIEW_PARAM = "preview"
/** Set by the middleware on requests it let through on a pass while the shop is closed. */
export const PREVIEW_HEADER = "x-maktabah-preview"
export const PREVIEW_MAX_AGE = 60 * 60 * 24 * 30

export type MaintenanceState = {
  enabled: boolean
  token: string
  message: string
  shopName: string
  brand: string
}

const OFF: MaintenanceState = { enabled: false, token: "", message: "", shopName: "Maktabah Ruhayn", brand: "#1f3f37" }

// Read at most every few seconds per Worker isolate: the toggle takes effect
// within that, and ordinary page views cost no extra query.
const TTL_MS = 15_000
let cached: { state: MaintenanceState; at: number } | null = null

const HEX = /^#[0-9a-fA-F]{6}$/

function parse(rows: { key: string; value: string }[]): MaintenanceState {
  const out = { ...OFF }
  for (const row of rows) {
    let value: Record<string, unknown> | null = null
    try {
      value = JSON.parse(row.value)
    } catch {
      continue
    }
    if (!value || typeof value !== "object") continue
    if (row.key === "maintenance") {
      out.enabled = value.enabled === true
      out.token = typeof value.token === "string" ? value.token : ""
      out.message = typeof value.message === "string" ? value.message : ""
    } else if (row.key === "business" && typeof value.name === "string" && value.name.trim()) {
      out.shopName = value.name.trim()
    } else if (row.key === "theme" && typeof value.brand === "string" && HEX.test(value.brand)) {
      out.brand = value.brand
    }
  }
  return out
}

/**
 * The current state. A database error keeps the last known state (or leaves
 * the shop open if there is none): a hiccup should not take the shop down.
 */
export async function readMaintenance(getDb: () => Promise<D1>): Promise<MaintenanceState> {
  const now = Date.now()
  if (cached && now - cached.at < TTL_MS) return cached.state
  try {
    const database = await getDb()
    const { results } = await database
      .prepare(`SELECT key, value FROM store_setting WHERE key IN ('maintenance', 'business', 'theme')`)
      .all<{ key: string; value: string }>()
    cached = { state: parse(results), at: now }
  } catch {
    cached = { state: cached?.state ?? OFF, at: now }
  }
  return cached.state
}

/** Paths that keep working during maintenance: payment callbacks and webhooks, assets, unsubscribe links. */
export function alwaysOpen(pathname: string) {
  return (
    pathname.startsWith("/api/") ||
    pathname.startsWith("/_next/") ||
    pathname === "/unsubscribe" ||
    // Files: images, fonts, robots.txt, the favicon. Pages have no extension.
    /\.[a-z0-9]{2,5}$/i.test(pathname)
  )
}

/** Compares without stopping at the first difference. */
export function sameToken(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export type Gate =
  | { kind: "open" }
  /** A valid preview link: set the pass and send the visitor on to the same page without the token. */
  | { kind: "grant" }
  /** `?preview=exit`: drop the pass and show the visitor what everyone else sees. */
  | { kind: "revoke" }
  | { kind: "closed" }

export function gate(state: MaintenanceState, pathname: string, param: string | null, pass: string | undefined): Gate {
  if (param === "exit") return { kind: "revoke" }
  if (!state.enabled || alwaysOpen(pathname)) return { kind: "open" }
  if (param && sameToken(param, state.token)) return { kind: "grant" }
  if (pass && sameToken(pass, state.token)) return { kind: "open" }
  return { kind: "closed" }
}

const escape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string)

/** The page everyone without a pass sees. Self-contained: no scripts, no database beyond the state above. */
export function maintenancePage(state: MaintenanceState) {
  const name = escape(state.shopName)
  const message = escape(state.message.trim() || "We're making a few improvements to the shop and will be back shortly.")
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Under Maintenance | ${name}</title>
<link rel="icon" href="/favicon.ico">
<style>
  *{box-sizing:border-box}
  html,body{height:100%;margin:0}
  body{display:flex;align-items:center;justify-content:center;padding:24px;background:#f7f3ea;color:#2a2620;
    font-family:"Iowan Old Style","Palatino Linotype",Palatino,Georgia,"Times New Roman",serif}
  main{max-width:520px;text-align:center}
  img{height:128px;width:auto;margin:0 auto 12px;display:block}
  .rule{width:56px;height:2px;margin:0 auto 24px;background:${state.brand};opacity:.75}
  h1{margin:0 0 14px;font-size:clamp(28px,6vw,40px);font-weight:600;letter-spacing:.01em;color:${state.brand}}
  p{margin:0;font-size:18px;line-height:1.6;color:#4a443a}
  small{display:block;margin-top:32px;font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:#8a8172}
</style>
</head>
<body>
<main>
<img src="/logo.png" alt="${name}">
<div class="rule"></div>
<h1>Under Maintenance</h1>
<p>${message}</p>
<small>${name}</small>
</main>
</body>
</html>`
}
