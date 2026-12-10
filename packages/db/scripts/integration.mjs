/**
 * Integration tests for the money path: carts, payments, orders, accounts and
 * the catalogue, run against a real D1 (workerd's SQLite) that is built fresh
 * for every run from all migrations plus the seed catalogue, in a temporary
 * directory. Nothing touches the local development database.
 *
 *   pnpm db:test
 *
 * Several tests replay attacks that worked before they were fixed: paying for
 * a small cart then growing it, paying in a cheaper currency, completing one
 * cart with another cart's payment, and overwriting another customer's address.
 */
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..")
const storefront = path.join(root, "apps/storefront")
const requireFromStorefront = createRequire(path.join(storefront, "package.json"))
const { getPlatformProxy } = requireFromStorefront("wrangler")
const esbuild = createRequire(requireFromStorefront.resolve("wrangler/package.json"))("esbuild")
const wrangler = path.join(storefront, "node_modules/.bin/wrangler")

const work = mkdtempSync(path.join(tmpdir(), "maktabah-integration-"))
process.on("exit", () => rmSync(work, { recursive: true, force: true }))
writeFileSync(
  path.join(work, "wrangler.jsonc"),
  JSON.stringify({
    name: "maktabah-integration",
    compatibility_date: "2026-09-01",
    d1_databases: [
      { binding: "DB", database_name: "maktabah-test", database_id: "00000000-0000-0000-0000-000000000000", migrations_dir: path.join(root, "packages/db/migrations") },
    ],
  })
)
const quiet = { cwd: work, stdio: ["ignore", "pipe", "pipe"] }
execFileSync(wrangler, ["d1", "migrations", "apply", "maktabah-test", "--local", "--persist-to", "./state"], quiet)
execFileSync(process.execPath, ["--experimental-strip-types", path.join(root, "packages/db/scripts/build-catalog-seed.mjs")], { cwd: root, stdio: ["ignore", "pipe", "pipe"] })
execFileSync(wrangler, ["d1", "execute", "maktabah-test", "--local", "--persist-to", "./state", `--file=${path.join(root, "packages/db/seed/catalog.sql")}`], quiet)
await esbuild.build({
  entryPoints: [path.join(root, "packages/db/src/index.ts")],
  bundle: true,
  format: "esm",
  platform: "neutral",
  mainFields: ["module", "main"],
  outfile: path.join(work, "db.mjs"),
  logLevel: "warning",
})
const lib = await import(path.join(work, "db.mjs"))
await esbuild.build({
  entryPoints: [path.join(root, "packages/shared/src/email-template.ts")],
  bundle: true,
  format: "esm",
  platform: "neutral",
  outfile: path.join(work, "email-template.mjs"),
  logLevel: "warning",
})
const emailTemplate = await import(path.join(work, "email-template.mjs"))
await esbuild.build({
  entryPoints: [path.join(root, "apps/storefront/src/lib/checkout-total.ts")],
  bundle: true,
  format: "esm",
  platform: "neutral",
  outfile: path.join(work, "checkout-total.mjs"),
  logLevel: "warning",
})
const { checkoutTotal } = await import(path.join(work, "checkout-total.mjs"))

await esbuild.build({
  entryPoints: [path.join(root, "apps/admin/src/app/api/towns/route.ts")],
  bundle: true,
  format: "esm",
  platform: "neutral",
  mainFields: ["module", "main"],
  outfile: path.join(work, "towns-route.mjs"),
  plugins: [{
    name: "towns-route-test-bindings",
    setup(build) {
      build.onResolve({ filter: /^(next\/server|@\/lib\/db)$/ }, (args) => ({ path: args.path, namespace: "towns-test" }))
      build.onLoad({ filter: /.*/, namespace: "towns-test" }, (args) => ({
        contents: args.path === "next/server"
          ? `export const NextResponse = { json: (body, init) => Response.json(body, init) }`
          : `export async function db() { return globalThis.__townsTestDb }`,
        loader: "js",
      }))
    },
  }],
  logLevel: "warning",
})
const townsRoute = await import(path.join(work, "towns-route.mjs"))

await esbuild.build({
  entryPoints: [path.join(root, "apps/admin/src/app/api/orders/[id]/route.ts")],
  bundle: true,
  format: "esm",
  platform: "neutral",
  mainFields: ["module", "main"],
  outfile: path.join(work, "admin-order-route.mjs"),
  plugins: [{
    name: "order-route-test-bindings",
    setup(build) {
      build.onResolve({ filter: /^(next\/server|@\/lib\/db|@opennextjs\/cloudflare)$/ }, (args) => ({ path: args.path, namespace: "order-test" }))
      build.onLoad({ filter: /.*/, namespace: "order-test" }, (args) => ({
        contents: args.path === "next/server"
          ? `export const NextResponse = { json: (body, init) => Response.json(body, init) }`
          : args.path === "@/lib/db"
            ? `export async function db() { return globalThis.__digitalTestDb }`
            : `export async function getCloudflareContext() { return { env: { MEDIA: globalThis.__digitalTestBucket } } }`,
        loader: "js",
      }))
    },
  }],
  logLevel: "warning",
})
const adminOrderRoute = await import(path.join(work, "admin-order-route.mjs"))

await esbuild.build({
  entryPoints: [path.join(root, "apps/storefront/src/app/digital/[orderId]/[itemId]/route.ts")],
  bundle: true,
  format: "esm",
  platform: "neutral",
  outfile: path.join(work, "digital-route.mjs"),
  plugins: [{
    name: "digital-route-test-bindings",
    setup(build) {
      build.onResolve({ filter: /^(?:@\/lib\/db|@opennextjs\/cloudflare)$/ }, (args) => ({ path: args.path, namespace: "digital-test" }))
      build.onLoad({ filter: /.*/, namespace: "digital-test" }, (args) => ({
        contents: args.path === "@/lib/db"
          ? `export async function db() { return globalThis.__digitalTestDb }`
          : `export async function getCloudflareContext() { return { env: { MEDIA: globalThis.__digitalTestBucket } } }`,
        loader: "js",
      }))
    },
  }],
  logLevel: "warning",
})
const digitalRoute = await import(path.join(work, "digital-route.mjs"))

await esbuild.build({
  entryPoints: [path.join(root, "apps/storefront/src/app/api/presence/route.ts")],
  bundle: true,
  format: "esm",
  platform: "neutral",
  mainFields: ["module", "main"],
  outfile: path.join(work, "presence-route.mjs"),
  plugins: [{
    name: "presence-route-test-bindings",
    setup(build) {
      build.onResolve({ filter: /^(next\/server|@\/lib\/db|@\/lib\/rate-limit)$/ }, (args) => ({ path: args.path, namespace: "presence-test" }))
      build.onLoad({ filter: /.*/, namespace: "presence-test" }, (args) => ({
        contents: args.path === "next/server"
          ? `export class NextResponse extends Response {
               constructor(body, init) { super(body, init); this.cookies = { set: (name, value) => this.headers.append("set-cookie", name + "=" + value) } }
               static json(body, init) { return new NextResponse(JSON.stringify(body), { ...init, headers: { "content-type": "application/json", ...(init?.headers || {}) } }) }
             }`
          : args.path === "@/lib/db"
            ? `export async function db() { return globalThis.__presenceTestDb }`
            : `export const LIMITS = { presence: { ip: { limit: 20, windowSeconds: 60 } } }
               export async function throttle(action, perIp) { return globalThis.__presenceThrottle ? globalThis.__presenceThrottle(action, perIp) : null }`,
        loader: "js",
      }))
    },
  }],
  logLevel: "warning",
})
const presenceRoute = await import(path.join(work, "presence-route.mjs"))

await esbuild.build({
  entryPoints: [path.join(root, "apps/storefront/src/app/api/paystack/webhook/route.ts")],
  bundle: true,
  format: "esm",
  platform: "neutral",
  mainFields: ["module", "main"],
  outfile: path.join(work, "paystack-webhook.mjs"),
  plugins: [{
    name: "paystack-webhook-test-bindings",
    setup(build) {
      build.onResolve({ filter: /^(next\/server|@\/lib\/db|@\/lib\/order-notifications|@\/lib\/payments)$/ }, (args) => ({ path: args.path, namespace: "paystack-test" }))
      build.onLoad({ filter: /.*/, namespace: "paystack-test" }, (args) => ({
        contents: args.path === "next/server"
          ? `export const NextResponse = { json: (body, init) => Response.json(body, init) }`
          : args.path === "@/lib/db"
            ? `export async function db() { return globalThis.__paystackTestDb }`
            : args.path === "@/lib/payments"
              ? `export function paystackSecret() { return globalThis.__paystackSecret || null }`
              : `export async function notifyConfirmedOrder(_db, orderId) { (globalThis.__paystackNotified ||= []).push(orderId) }`,
        loader: "js",
      }))
    },
  }],
  logLevel: "warning",
})
const paystackWebhook = await import(path.join(work, "paystack-webhook.mjs"))

const mpesaConfig = {
  consumerKey: "test-key",
  consumerSecret: "test-secret",
  passkey: "test-passkey",
  shortcode: "123456",
  partyB: "654321",
  transactionType: "CustomerBuyGoodsOnline",
  callbackUrl: "https://example.com/callback",
  environment: "sandbox",
}
assert.equal(lib.mpesa.mpesaConfigured(mpesaConfig), true)
assert.equal(lib.mpesa.mpesaConfigured({ ...mpesaConfig, partyB: "" }), false)
assert.equal(lib.mpesa.mpesaConfigured({ ...mpesaConfig, transactionType: "invalid" }), false)
assert.equal(lib.mpesa.mpesaConfigured({ ...mpesaConfig, environment: "invalid" }), false)
{
  const originalFetch = globalThis.fetch
  let pushBody
  try {
    globalThis.fetch = async (url, init) => {
      if (url.includes("/oauth/")) {
        return Response.json({ access_token: "test-token" })
      }
      pushBody = JSON.parse(init.body)
      return Response.json({ ResponseCode: "0", MerchantRequestID: "merchant", CheckoutRequestID: "checkout" })
    }
    await lib.mpesa.stkPush(mpesaConfig, {
      phone: "0712345678",
      amount: 100,
      accountReference: "test",
      description: "test",
    })
    assert.equal(pushBody.TransactionType, "CustomerBuyGoodsOnline")
    assert.equal(pushBody.BusinessShortCode, "123456")
    assert.equal(pushBody.PartyB, "654321")
  } finally {
    globalThis.fetch = originalFetch
  }
}

const proxy = await getPlatformProxy({ configPath: path.join(work, "wrangler.jsonc"), persist: { path: path.join(work, "state/v3") } })
const db = proxy.env.DB
let passed = 0
const test = async (name, fn) => {
  try {
    await fn()
    passed++
    console.log(`[  ok  ] ${name}`)
  } catch (error) {
    console.log(`[ FAIL ] ${name}\n         ${error.message.split("\n").join("\n         ")}`)
    process.exitCode = 1
  }
}
const one = (sql, ...args) => db.prepare(sql).bind(...args).first()

await test("M-Pesa does not send an STK request when authentication fails", async () => {
  const originalFetch = globalThis.fetch
  let calls = 0
  try {
    globalThis.fetch = async () => {
      calls++
      return Response.json({ error: "unauthorized" }, { status: 401 })
    }
    await assert.rejects(
      lib.mpesa.stkPush(mpesaConfig, { phone: "0712345678", amount: 100, accountReference: "test", description: "test" }),
      lib.mpesa.MpesaRequestNotSentError
    )
    assert.equal(calls, 1)
  } finally {
    globalThis.fetch = originalFetch
  }
})
await test("M-Pesa status queries reject missing or malformed result codes", async () => {
  const originalFetch = globalThis.fetch
  let queryResult = { ResponseCode: "0", ResultCode: "0", ResultDesc: "Success" }
  try {
    globalThis.fetch = async (url) => url.includes("/oauth/")
      ? Response.json({ access_token: "test-token" })
      : Response.json(queryResult)
    assert.equal((await lib.mpesa.queryStk(mpesaConfig, "checkout")).resultCode, 0)
    for (const result of [null, "", "not-a-number", -1]) {
      queryResult = { ResponseCode: "0", ResultCode: result }
      await assert.rejects(lib.mpesa.queryStk(mpesaConfig, "checkout"), /invalid status/)
    }
    queryResult = { ResponseCode: "1", ResultCode: "0" }
    await assert.rejects(lib.mpesa.queryStk(mpesaConfig, "checkout"), /invalid status/)
  } finally {
    globalThis.fetch = originalFetch
  }
})
await test("M-Pesa callback URLs must use HTTPS", async () => {
  assert.equal(lib.mpesa.callbackUrlWithToken("http://example.com/callback", "0123456789abcdef"), "")
  assert.ok(lib.mpesa.callbackUrlWithToken("https://example.com/callback", "0123456789abcdef"))
})

await test("binding metadata is removed from the schema and navigation", async () => {
  const columns = await db.prepare(`PRAGMA table_info(book)`).all()
  assert.equal(columns.results.some((column) => column.name === "binding_type"), false)
  const navigation = await one(`SELECT value FROM store_setting WHERE key = 'navigation'`)
  assert.ok(!navigation.value.includes("binding_type"))
})

// Two in-stock, priced, published books to shop with.
const { results: books } = await db
  .prepare(
    `SELECT v.id AS variant_id, p.id AS product_id, p.handle
       FROM variant v JOIN product p ON p.id = v.product_id
      WHERE p.status = 'published' AND v.manage_inventory = 1
        AND EXISTS (SELECT 1 FROM variant_price vp WHERE vp.variant_id = v.id AND vp.kind = 'base' AND vp.currency_code = 'usd')
        AND (SELECT SUM(stocked_quantity - reserved_quantity) FROM inventory_level il WHERE il.variant_id = v.id) >= 10
      LIMIT 2`
  )
  .all()
assert.equal(books.length, 2, "seed has two in-stock books")
const [A, B] = books
await db.prepare(`UPDATE fx_rate SET rate = 130 WHERE currency_code = 'kes'`).run()
// Plenty of copies, so repeated runs test races rather than running out.
await db
  .prepare(`UPDATE inventory_level SET stocked_quantity = 1000, reserved_quantity = 0 WHERE variant_id IN (?1, ?2)`)
  .bind(A.variant_id, B.variant_id)
  .run()

async function cartWith(lines, fields = {}) {
  const id = await lib.createCart(db, { currency: fields.currency || "usd", countryCode: "us" })
  for (const [variant, qty] of lines) await lib.addLine(db, id, variant, qty, fields.currency || "usd")
  await lib.setCartFields(db, id, {
    email: "shopper@example.com",
    shippingAddress: { first_name: "A", last_name: "B", address_1: "1 Road", city: "Nairobi", country_code: "ke" },
    shippingOptionId: lib.STANDARD_SHIPPING_ID,
    shippingTotalMinor: 500,
    ...fields,
  })
  return id
}
const stock = async (variant) =>
  Number((await one(`SELECT SUM(stocked_quantity) AS s FROM inventory_level WHERE variant_id = ?1`, variant)).s)

/* ------------------------------------------------------------- ids */
await test("ids are unique, sortable and not predictable from Math.random", async () => {
  const ids = Array.from({ length: 2000 }, () => lib.newId("cart"))
  assert.equal(new Set(ids).size, ids.length)
  for (const id of ids.slice(0, 5)) assert.match(id, /^cart_[0-9a-z]{8,9}[0-9a-z]{16}$/)
})

/* ------------------------------------------------------------- cart */
await test("checkout total includes the selected delivery price and handles discounts", async () => {
  assert.equal(checkoutTotal(3000, 0, 0, 500), 3500)
  assert.equal(checkoutTotal(3000, 100, 0, 650), 3550)
  assert.equal(checkoutTotal(19.99, 2.5, 0, 4.99), 22.48)
  assert.equal(checkoutTotal(3000, 0, 0, 0), 3000)
  assert.equal(checkoutTotal(3000, 0, 0, null), null)
})

await test("order notifications are logged, deduplicated and retry failed sends", async () => {
  const id = "order_notification_regression"
  await db.prepare(
    `INSERT INTO "order" (id, display_id, email, currency_code, subtotal_minor, total_minor, shipping_address)
     VALUES (?1, 900002, 'shopper@example.com', 'kes', 350000, 350000, '{"first_name":"A"}')`
  ).bind(id).run()
  const config = { endpoint: "https://example.invalid/emails", token: "test", storeUrl: "https://example.invalid" }
  const originalFetch = globalThis.fetch
  let sends = 0
  try {
    globalThis.fetch = async (_url, request) => {
      sends++
      const body = JSON.parse(request.body)
      assert.deepEqual(body.to, ["shopper@example.com"])
      assert.match(body.subject, /900002/)
      assert.match(body.html, /background-color:#f4f1e9/)
      assert.match(body.html, /(View order status|Browse the bookshop)/)
      assert.match(body.html, /JazakAllahu khayran for (choosing us|placing your trust)/)
      assert.match(body.html, /Nairobi, Kenya/)
      assert.match(body.text, /order #900002/i)
      assert.match(body.text, /Thank you for choosing us/)
      return new Response(JSON.stringify({ id: "provider-id" }), { status: 200 })
    }
    assert.equal((await lib.notifyOrder(db, id, "order_placed", {})).ok, false)
    assert.equal((await lib.notifyOrder(db, id, "order_placed", config)).ok, true)
    assert.equal((await lib.notifyOrder(db, id, "order_placed", config)).ok, true)
    assert.equal(sends, 1)
    assert.equal((await lib.notifyOrder(db, id, "order_completed", config)).ok, true)
    assert.equal(sends, 2)
    assert.equal((await one(`SELECT COUNT(*) AS n FROM email_log WHERE recipient = 'shopper@example.com' AND template IN ('order_placed', 'order_completed')`)).n, 3)
    await db.prepare(`DELETE FROM "order" WHERE id = ?1`).bind(id).run()
    assert.equal((await one(`SELECT COUNT(*) AS n FROM order_notification WHERE order_id = ?1`, id)).n, 0)
  } finally {
    globalThis.fetch = originalFetch
  }
})

await test("transactional email shell is branded, readable, and preserves text links", async () => {
  const html = emailTemplate.renderEmailHtml({
    bodyHtml: "<p>Assalamu alaikum, reader.</p>",
    storeName: "Maktabah Ruhayn",
    storeUrl: "https://example.invalid",
    tagline: "Books chosen with care",
    supportEmail: "help@example.invalid",
    address: "Nairobi & Kenya",
    preheader: "Your order is on its way.",
  })
  assert.match(html, /background-color:#f4f1e9/)
  assert.match(html, /Books chosen with care/)
  assert.match(html, /help@example\.invalid/)
  assert.match(html, /Nairobi &amp; Kenya/)
  assert.match(html, /Your order is on its way\./)
  assert.match(
    emailTemplate.htmlToText('<p>View <a href="https://example.invalid/order">your order</a>.</p>'),
    /your order \(https:\/\/example\.invalid\/order\)/
  )
})
await test("deleting an order removes its payment without reusing its number or replaying the cart", async () => {
  const place = async () => {
    const cartId = await cartWith([[A.variant_id, 1]])
    const result = await lib.placeOrder(db, {
      cartId,
      idempotencyKey: lib.orderKeyForCart(cartId),
      email: "shopper@example.com",
      payment: { provider: "manual", status: "captured" },
    })
    assert.equal(result.ok, true)
    return { ...result, cartId }
  }
  const first = await place()
  await db.prepare(`DELETE FROM "order" WHERE id = ?1`).bind(first.orderId).run()
  assert.equal((await one(`SELECT COUNT(*) AS n FROM payment WHERE order_id = ?1`, first.orderId)).n, 0)
  const replay = await lib.finalizePaidCart(db, {
    cartId: first.cartId, provider: "manual", reference: "deleted", paidMinor: 0, currency: "usd",
  })
  assert.equal(replay.ok, false)
  const second = await place()
  assert.ok(second.displayId > first.displayId)
})
await test("a published, priced edition goes in the cart at its price", async () => {
  const id = await cartWith([[A.variant_id, 2]])
  const cart = await lib.getCart(db, id)
  assert.equal(cart.lines.length, 1)
  assert.ok(cart.lines[0].unitPriceMinor > 0)
  assert.equal(cart.lines[0].quantity, 2)
})
await test("Kenya EXPRESS rates use the selected county and are not offered without one", async () => {
  const row = await one(`SELECT county_prices_json FROM shipping_option WHERE id = 'express-kenya'`)
  const countyPrices = JSON.parse(row.county_prices_json)
  assert.equal(Object.keys(countyPrices).length, 47)
  const getExpressRate = async (countyCode) =>
    (await lib.listShippingOptions(db, { countryCode: "ke", currency: "kes", subtotalMinor: 0, countyCode })).find(
      (option) => option.id === "express-kenya"
    )
  for (const [county, expectedMinor] of [
    ["nairobi", 50000],
    ["kiambu", 50000],
    ["mombasa", 65000],
    ["marsabit", 65000],
    ["isiolo", 65000],
    ["kilifi", 65000],
    ["nakuru", 75000],
  ]) {
    assert.equal((await getExpressRate(county))?.amountMinor, expectedMinor, county)
  }
  assert.equal(await getExpressRate(null), undefined)
  assert.equal(
    (await lib.listShippingOptions(db, { countryCode: "us", currency: "usd", subtotalMinor: 0, countyCode: "nairobi" })).some(
      (option) => option.id === "express-kenya"
    ),
    false
  )
})
await test("manual shipping methods can be added and edited", async () => {
  const countyPrices = JSON.stringify({ nairobi: 50000 })
  await db
    .prepare(
      `INSERT INTO shipping_option (
         id, name, provider, countries, amount_minor, currency_code, rank, is_active, county_prices_json
       )
       VALUES (?1, ?2, 'manual', ?3, ?4, ?5, 1, ?6, ?7)`
    )
    .bind("shipping-save-regression", "LOCAL", JSON.stringify(["ke"]), 0, "kes", 1, countyPrices)
    .run()
  await db
    .prepare(
      `UPDATE shipping_option
          SET name = ?2, countries = ?3, amount_minor = ?4, currency_code = ?5,
              county_prices_json = ?6, is_active = ?7
        WHERE id = ?1`
    )
    .bind(
      "shipping-save-regression",
      "LOCAL EXPRESS",
      JSON.stringify(["ke", "ug"]),
      75000,
      "kes",
      JSON.stringify({ nairobi: 60000 }),
      0
    )
    .run()
  const saved = await one(
    `SELECT name, countries, amount_minor, currency_code, county_prices_json, is_active
       FROM shipping_option WHERE id = 'shipping-save-regression'`
  )
  assert.equal(saved.name, "LOCAL EXPRESS")
  assert.deepEqual(JSON.parse(saved.countries), ["ke", "ug"])
  assert.equal(saved.amount_minor, 75000)
  assert.equal(saved.currency_code, "kes")
  assert.deepEqual(JSON.parse(saved.county_prices_json), { nairobi: 60000 })
  assert.equal(saved.is_active, 0)
})
await test("custom shipping methods cannot be deleted while in use and preserve order snapshots", async () => {
  const methodId = "ship_delete_regression"
  const orderId = "order_shipping_delete_regression"
  const cartId = "cart_shipping_delete_regression"
  const methodSnapshot = { name: "Custom delivery", provider: "manual", amount_minor: 450 }
  await db
    .prepare(
      `INSERT INTO shipping_option (id, name, provider, countries, amount_minor, currency_code, is_active)
       VALUES (?1, 'Custom delivery', 'manual', '[]', 450, 'usd', 1)`
    )
    .bind(methodId)
    .run()
  assert.ok(
    (await lib.listShippingOptions(db, { countryCode: "us", currency: "usd", subtotalMinor: 0 })).some(
      (option) => option.id === methodId
    )
  )
  await db
    .prepare(
      `INSERT INTO "order" (
         id, display_id, email, currency_code, subtotal_minor, shipping_minor, tax_minor, total_minor,
         shipping_address, shipping_method
       ) VALUES (?1, 900001, 'shipping@example.com', 'usd', 1000, 450, 0, 1450, '{}', ?2)`
    )
    .bind(orderId, JSON.stringify(methodSnapshot))
    .run()
  await db
    .prepare(`INSERT INTO cart (id, currency_code, shipping_option_id) VALUES (?1, 'usd', ?2)`)
    .bind(cartId, methodId)
    .run()

  assert.equal(await lib.deleteShippingOption(db, methodId), "in_use")
  assert.equal((await one(`SELECT id FROM shipping_option WHERE id = ?1`, methodId)).id, methodId)

  await db
    .prepare(`UPDATE cart SET completed_order_id = ?2 WHERE id = ?1`)
    .bind(cartId, orderId)
    .run()
  assert.equal(await lib.deleteShippingOption(db, methodId), "deleted")
  assert.equal(await one(`SELECT id FROM shipping_option WHERE id = ?1`, methodId), null)
  assert.deepEqual(JSON.parse((await one(`SELECT shipping_method FROM "order" WHERE id = ?1`, orderId)).shipping_method), methodSnapshot)
  assert.equal(
    (await lib.listShippingOptions(db, { countryCode: "us", currency: "usd", subtotalMinor: 0 })).some(
      (option) => option.id === methodId
    ),
    false
  )

  assert.equal(await lib.deleteShippingOption(db, "express-kenya"), "system_managed")
  assert.equal(await lib.deleteShippingOption(db, "missing-shipping-method"), "not_found")
})
await test("a draft product cannot be added", async () => {
  await db.prepare(`UPDATE product SET status = 'draft' WHERE id = ?1`).bind(B.product_id).run()
  const id = await lib.createCart(db, { currency: "usd" })
  await assert.rejects(lib.addLine(db, id, B.variant_id, 1), /not available/)
  await db.prepare(`UPDATE product SET status = 'published' WHERE id = ?1`).bind(B.product_id).run()
})
await test("an edition with no price cannot be added at zero", async () => {
  const saved = await db.prepare(`SELECT * FROM variant_price WHERE variant_id = ?1`).bind(B.variant_id).all()
  await db.prepare(`DELETE FROM variant_price WHERE variant_id = ?1`).bind(B.variant_id).run()
  const id = await lib.createCart(db, { currency: "usd" })
  await assert.rejects(lib.addLine(db, id, B.variant_id, 1), /not available/)
  for (const row of saved.results) {
    await db
      .prepare(`INSERT INTO variant_price (variant_id, currency_code, kind, amount_minor, price_list_id) VALUES (?1, ?2, ?3, ?4, ?5)`)
      .bind(row.variant_id, row.currency_code, row.kind, row.amount_minor, row.price_list_id ?? null)
      .run()
  }
})
await test("a cart follows a price change and says what the price was", async () => {
  const id = await cartWith([[A.variant_id, 1]])
  const before = (await lib.getCart(db, id)).lines[0].unitPriceMinor
  const price = `UPDATE variant_price SET amount_minor = ?2 WHERE variant_id = ?1 AND kind = 'base' AND currency_code = 'usd'`
  await db.prepare(price).bind(A.variant_id, before + 300).run()
  try {
    const changes = await lib.refreshCart(db, id)
    assert.deepEqual(changes.map((c) => c.kind), ["price"])
    const line = (await lib.getCart(db, id)).lines[0]
    assert.equal(line.unitPriceMinor, before + 300)
    assert.equal(line.priceWasMinor, before)
    // Nothing changed since, so nothing is written or reported.
    assert.deepEqual(await lib.refreshCart(db, id), [])
    // Back to the first price: the note goes away.
    await db.prepare(price).bind(A.variant_id, before).run()
    await lib.refreshCart(db, id)
    const back = (await lib.getCart(db, id)).lines[0]
    assert.equal(back.unitPriceMinor, before)
    assert.equal(back.priceWasMinor, null)
  } finally {
    await db.prepare(price).bind(A.variant_id, before).run()
  }
})
await test("a cart follows a new title and cover", async () => {
  const id = await cartWith([[A.variant_id, 1]])
  const saved = await one(`SELECT title, thumbnail FROM product WHERE id = ?1`, A.product_id)
  await db.prepare(`UPDATE product SET title = 'Renamed edition', thumbnail = 'new-cover.jpg' WHERE id = ?1`).bind(A.product_id).run()
  try {
    await lib.refreshCart(db, id)
    const line = (await lib.getCart(db, id)).lines[0]
    assert.equal(line.productTitle, "Renamed edition")
    assert.equal(line.thumbnail, "new-cover.jpg")
    assert.equal(line.priceWasMinor, null)
  } finally {
    await db.prepare(`UPDATE product SET title = ?2, thumbnail = ?3 WHERE id = ?1`).bind(A.product_id, saved.title, saved.thumbnail).run()
  }
})
await test("a book taken off sale leaves the cart, and the cart says so until the shopper changes it", async () => {
  const id = await cartWith([[A.variant_id, 1], [B.variant_id, 1]])
  const title = (await lib.getCart(db, id)).lines.find((l) => l.variantId === B.variant_id).productTitle
  await db.prepare(`UPDATE product SET status = 'draft' WHERE id = ?1`).bind(B.product_id).run()
  try {
    await lib.refreshCart(db, id)
    const cart = await lib.getCart(db, id)
    assert.deepEqual(cart.lines.map((l) => l.variantId), [A.variant_id])
    assert.deepEqual(cart.removedTitles, [title])
    assert.equal(cart.totals.itemSubtotalMinor, cart.lines[0].unitPriceMinor)
    await lib.updateLine(db, id, cart.lines[0].id, 2)
    assert.deepEqual((await lib.getCart(db, id)).removedTitles, [])
  } finally {
    await db.prepare(`UPDATE product SET status = 'published' WHERE id = ?1`).bind(B.product_id).run()
  }
})
await test("a cart is left exactly as it is while a payment is under way", async () => {
  const price = `UPDATE variant_price SET amount_minor = ?2 WHERE variant_id = ?1 AND kind = 'base' AND currency_code = 'usd'`
  const card = await cartWith([[A.variant_id, 1]])
  const mpesa = await cartWith([[A.variant_id, 1]], { currency: "kes" })
  const before = (await lib.getCart(db, card)).lines[0].unitPriceMinor
  await lib.beginPaystackPayment(db, { cartId: card, reference: `test-${Date.now()}`, amountMinor: 1, currency: "usd" })
  await lib.beginMpesaCheckout(db, mpesa, "0712345678")
  const kesBefore = (await lib.getCart(db, mpesa)).lines[0].unitPriceMinor
  await db.prepare(price).bind(A.variant_id, before + 700).run()
  await db.prepare(`UPDATE product SET status = 'draft' WHERE id = ?1`).bind(A.product_id).run()
  try {
    assert.deepEqual(await lib.refreshCart(db, card), [])
    assert.deepEqual(await lib.refreshCart(db, mpesa), [])
    assert.equal((await lib.getCart(db, card)).lines[0].unitPriceMinor, before)
    assert.equal((await lib.getCart(db, mpesa)).lines[0].unitPriceMinor, kesBefore)
  } finally {
    await db.prepare(price).bind(A.variant_id, before).run()
    await db.prepare(`UPDATE product SET status = 'published' WHERE id = ?1`).bind(A.product_id).run()
    await db.prepare(`DELETE FROM mpesa_checkout WHERE cart_id = ?1`).bind(mpesa).run()
  }
})
await test("an unknown variant id cannot be added", async () => {
  const id = await lib.createCart(db, { currency: "usd" })
  await assert.rejects(lib.addLine(db, id, "var_does_not_exist", 1), /not available/)
})
await test("unreadable and huge quantities are clamped to 1..99", async () => {
  const id = await lib.createCart(db, { currency: "usd" })
  await lib.addLine(db, id, A.variant_id, Number.NaN)
  assert.equal((await lib.getCart(db, id)).lines[0].quantity, 1)
  await lib.addLine(db, id, A.variant_id, 1e9)
  assert.equal((await lib.getCart(db, id)).lines[0].quantity, 99)
  await lib.updateLine(db, id, (await lib.getCart(db, id)).lines[0].id, 5000)
  assert.equal((await lib.getCart(db, id)).lines[0].quantity, 99)
})
await test("one cart cannot change another cart's lines", async () => {
  const mine = await cartWith([[A.variant_id, 1]])
  const theirs = await cartWith([[A.variant_id, 3]])
  const theirLine = (await lib.getCart(db, theirs)).lines[0].id
  await lib.updateLine(db, mine, theirLine, 50)
  await lib.removeLine(db, mine, theirLine)
  assert.equal((await lib.getCart(db, theirs)).lines[0].quantity, 3)
})
await test("promo codes match regardless of case", async () => {
  await db
    .prepare(`INSERT OR REPLACE INTO promotion (id, code, type, value, is_active) VALUES ('promo_t', 'SAVE10', 'percentage', 10, 1)`)
    .run()
  const id = await cartWith([[A.variant_id, 1]])
  assert.equal(await lib.applyPromotion(db, id, "  save10 "), true)
  const cart = await lib.getCart(db, id)
  assert.ok(cart.totals.discountMinor > 0)
})
await test("free-shipping promotions waive the selected delivery rate", async () => {
  await db.prepare(`INSERT INTO promotion (id, code, type, value, is_active) VALUES ('promo_free_delivery', 'FREEDELIVERY', 'free_shipping', 0, 1)`).run()
  const id = await cartWith([[A.variant_id, 1]])
  assert.equal(await lib.applyPromotion(db, id, "FREEDELIVERY"), true)
  const cart = await lib.getCart(db, id)
  assert.equal(cart.totals.freeShipping, true)
  assert.equal(cart.totals.shippingMinor, 0)
  assert.equal(cart.totals.totalMinor, cart.totals.itemSubtotalMinor)
})
await test("automatic promotions apply only inside their period and cannot be typed in", async () => {
  const insert = (id, start, end) =>
    db
      .prepare(
        `INSERT INTO promotion (id, code, type, value, is_active, automatic, starts_at, ends_at)
         VALUES (?1, ?2, 'percentage', 20, 1, 1, ?3, ?4)`
      )
      .bind(id, `AUTO-${id}`, start, end)
      .run()
  const past = new Date(Date.now() - 86400000 * 2).toISOString()
  const soon = new Date(Date.now() + 86400000).toISOString()
  await insert("auto_live", past, soon)
  await insert("auto_expired", past, new Date(Date.now() - 86400000).toISOString())
  try {
    const id = await cartWith([[A.variant_id, 1]])
    const cart = await lib.getCart(db, id)
    assert.equal(cart.promotionCode, "AUTO-auto_live")
    assert.equal(cart.totals.discountMinor, Math.round(cart.totals.itemSubtotalMinor * 0.2))
    assert.equal(await lib.applyPromotion(db, id, "AUTO-auto_live"), false)
    await db.prepare(`UPDATE promotion SET is_active = 0 WHERE id = 'auto_live'`).run()
    assert.equal((await lib.getCart(db, id)).totals.discountMinor, 0)
  } finally {
    await db.prepare(`DELETE FROM promotion WHERE id LIKE 'auto_%'`).run()
  }
})
await test("a fixed discount and its minimum spend are converted into the cart's currency", async () => {
  await db
    .prepare(
      `INSERT INTO promotion (id, code, type, value, currency_code, min_subtotal_minor, is_active)
       VALUES ('promo_fixed_kes', 'KES500', 'fixed', 50000, 'kes', 1, 1)`
    )
    .run()
  try {
    const id = await cartWith([[A.variant_id, 1]], { currency: "kes" })
    assert.equal(await lib.applyPromotion(db, id, "KES500"), true)
    const cart = await lib.getCart(db, id)
    assert.equal(cart.totals.discountMinor, Math.min(50000, cart.totals.itemSubtotalMinor))
  } finally {
    await db.prepare(`DELETE FROM promotion WHERE id = 'promo_fixed_kes'`).run()
  }
})

await test("abandoned cart reminders honor settings, payment state, failure retry and deduplication", async () => {
  const saved = await one(`SELECT value FROM store_setting WHERE key = 'email'`)
  const originalFetch = globalThis.fetch
  const config = { endpoint: "https://example.invalid/emails", token: "test", storeUrl: "https://example.invalid" }
  const ids = []
  const create = async () => {
    const id = await cartWith([[A.variant_id, 1]])
    ids.push(id)
    await db.prepare(`UPDATE cart SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','-2 hours'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','-2 hours') WHERE id = ?1`).bind(id).run()
    return id
  }
  try {
    const due = await create()
    await db.prepare(`UPDATE cart SET shipping_address = '{"first_name":"Amina","last_name":"Yusuf"}' WHERE id = ?1`).bind(due).run()
    const pending = await create()
    await lib.beginMpesaCheckout(db, pending, "254700000000")
    const anonymous = await create()
    await db.prepare(`UPDATE cart SET email = NULL WHERE id = ?1`).bind(anonymous).run()
    const completed = await create()
    await db.prepare(`UPDATE cart SET completed_order_id = 'completed' WHERE id = ?1`).bind(completed).run()
    const stale = await create()
    await db.prepare(`UPDATE cart SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','-15 days') WHERE id = ?1`).bind(stale).run()
    const settings = { ...JSON.parse(saved.value), abandonedCartAuto: false, abandonedCartAfterHours: 1 }
    const setSettings = async () => db.prepare(`UPDATE store_setting SET value = ?1 WHERE key = 'email'`).bind(JSON.stringify(settings)).run()
    await setSettings()
    assert.deepEqual(await lib.sendDueCartReminders(db, config), { sent: 0, failed: 0 })
    settings.abandonedCartAuto = true
    settings.templates.abandoned_cart.enabled = false
    await setSettings()
    assert.deepEqual(await lib.sendDueCartReminders(db, config), { sent: 0, failed: 0 })
    settings.templates.abandoned_cart.enabled = true
    await setSettings()
    let attempts = 0
    const messages = []
    globalThis.fetch = async (_url, request) => {
      attempts++
      messages.push(JSON.parse(request.body))
      return attempts === 1 ? new Response("", { status: 503 }) : Response.json({ id: "mail-test" })
    }
    assert.deepEqual(await lib.sendDueCartReminders(db, config), { sent: 0, failed: 1 })
    assert.equal((await one(`SELECT status FROM cart_reminder WHERE cart_id = ?1`, due)).status, "failed")
    assert.deepEqual(await lib.sendDueCartReminders(db, config), { sent: 1, failed: 0 })
    assert.deepEqual(await lib.sendDueCartReminders(db, config), { sent: 0, failed: 0 })
    assert.equal(attempts, 2)
    assert.deepEqual(messages[1].to, ["shopper@example.com"])
    assert.ok(messages[1].text.startsWith("As-Salaam Aleikum Warahmatullahi Wabarakatuh, Amina Yusuf\n"))
    assert.ok(messages[1].html.includes("As-Salaam Aleikum Warahmatullahi Wabarakatuh, Amina Yusuf"))
    assert.ok(messages[1].text.includes("https://example.invalid/cart"))
    assert.ok(!messages[1].text.includes(due))
    assert.equal((await one(`SELECT COUNT(*) AS n FROM cart_reminder WHERE cart_id IN (?1, ?2, ?3, ?4)`, pending, anonymous, completed, stale)).n, 0)
    const unnamed = await create()
    await db.prepare(`UPDATE cart SET shipping_address = NULL WHERE id = ?1`).bind(unnamed).run()
    assert.deepEqual(await lib.sendDueCartReminders(db, config), { sent: 1, failed: 0 })
    assert.ok(messages[2].text.startsWith("As-Salaam Aleikum Warahmatullahi Wabarakatuh, Customer\n"))
  } finally {
    globalThis.fetch = originalFetch
    await db.prepare(`UPDATE store_setting SET value = ?1 WHERE key = 'email'`).bind(saved.value).run()
    for (const id of ids) {
      await db.prepare(`DELETE FROM mpesa_checkout WHERE cart_id = ?1`).bind(id).run()
      await db.prepare(`DELETE FROM cart WHERE id = ?1`).bind(id).run()
    }
  }
})

await test("review requests are sent once, three days after delivery", async () => {
  const config = { endpoint: "https://example.invalid/emails", token: "test", storeUrl: "https://example.invalid" }
  const insert = (id, display, delivered) => db.prepare(
    `INSERT INTO "order" (id, display_id, email, currency_code, subtotal_minor, total_minor, shipping_address, fulfillment_status, delivered_at)
     VALUES (?1, ?2, 'reader@example.com', 'kes', 1000, 1000, '{"first_name":"R"}', 'delivered', ${delivered})`
  ).bind(id, display).run()
  await insert("review_old", 900101, "strftime('%Y-%m-%dT%H:%M:%fZ','now','-4 days')")
  await insert("review_new", 900102, "strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 days')")
  const originalFetch = globalThis.fetch
  let sent = []
  try {
    globalThis.fetch = async (_url, request) => {
      sent.push(JSON.parse(request.body))
      return new Response(JSON.stringify({ id: "p" }), { status: 200 })
    }
    assert.deepEqual(await lib.sendDueReviewRequests(db, config), { sent: 1, failed: 0 })
    assert.match(sent[0].subject, /900101/)
    assert.deepEqual(await lib.sendDueReviewRequests(db, config), { sent: 0, failed: 0 })
  } finally {
    globalThis.fetch = originalFetch
    await db.prepare(`DELETE FROM "order" WHERE id IN ('review_old', 'review_new')`).run()
  }
})

await test("reviews stay hidden until approved and keep their photo", async () => {
  const product = await one(`SELECT id FROM product WHERE status = 'published' LIMIT 1`)
  const id = await lib.createReview(db, { productId: product.id, rating: 5, body: "A wonderful book to own.", photoUrl: "https://media.example.invalid/reviews/x.jpg" })
  const photos = async () => (await lib.listReviews(db, product.id, 50)).reviews.filter((r) => r.id === id)
  assert.equal((await photos()).length, 0)
  await db.prepare(`UPDATE review SET status = 'approved' WHERE id = ?1`).bind(id).run()
  assert.equal((await photos())[0].photoUrl, "https://media.example.invalid/reviews/x.jpg")
  await db.prepare(`DELETE FROM review WHERE id = ?1`).bind(id).run()
})

await test("delivery towns are seeded under Nairobi and can be added and removed", async () => {
  assert.equal(await lib.findCountyTown(db, "nairobi", "  ruiru "), "Ruiru")
  assert.equal(await lib.findCountyTown(db, "mombasa", "Ruiru"), null)
  assert.equal(await lib.addCountyTown(db, "mombasa", "Bamburi"), "added")
  assert.equal(await lib.addCountyTown(db, "mombasa", "Nyali test town"), "added")
  assert.equal(await lib.addCountyTown(db, "mombasa", "bamburi"), "exists")
  const town = (await lib.listCountyTowns(db)).find((item) => item.name === "Bamburi")
  assert.equal(await lib.findCountyTown(db, "mombasa", "Nyali test town"), "Nyali test town")
  assert.equal(await lib.deleteCountyTown(db, town.id), true)
  assert.equal(await lib.findCountyTown(db, "mombasa", "Bamburi"), null)
  const second = (await lib.listCountyTowns(db)).find((item) => item.name === "Nyali test town")
  assert.equal(await lib.deleteCountyTown(db, second.id), true)
})

await test("the admin can add several towns in the same county through the API", async () => {
  globalThis.__townsTestDb = db
  const names = ["Integration Town One", "Integration Town Two"]
  try {
    for (const name of names) {
      const response = await townsRoute.POST(new Request("https://admin.example/api/towns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ county: "mombasa", name }),
      }))
      assert.equal(response.status, 201, await response.text())
    }
    const response = await townsRoute.GET()
    assert.equal(response.headers.get("cache-control"), "no-store")
    const { towns } = await response.json()
    for (const name of names) assert.ok(towns.some((town) => town.county_code === "mombasa" && town.name === name))
  } finally {
    await db.prepare(`DELETE FROM county_town WHERE county_code = ?1 AND name IN (?2, ?3)`)
      .bind("mombasa", ...names).run()
    delete globalThis.__townsTestDb
  }
})

await test("digital-only orders have no shipping charge while mixed carts require delivery", async () => {
  await db.prepare(`UPDATE variant SET delivery_type = 'digital' WHERE product_id = ?1`).bind(B.product_id).run()
  try {
    const id = await cartWith([[B.variant_id, 1]], { currency: "kes" })
    let cart = await lib.getCart(db, id)
    assert.equal(cart.requiresShipping, false)
    assert.equal(cart.totals.shippingMinor, 0)
    assert.equal(cart.shippingOptionId, null)
    assert.equal(cart.totals.totalMinor, cart.totals.itemSubtotalMinor - cart.totals.discountMinor)
    await lib.setCartFields(db, id, { shippingOptionId: lib.DIGITAL_DELIVERY_ID, shippingTotalMinor: 0 })
    cart = await lib.getCart(db, id)
    assert.equal(cart.shippingOptionId, lib.DIGITAL_DELIVERY_ID)

    await lib.addLine(db, id, A.variant_id, 1, "kes")
    cart = await lib.getCart(db, id)
    assert.equal(cart.requiresShipping, true)
    assert.equal(cart.shippingOptionId, null)
    await assert.rejects(lib.recordManualMpesaSubmission(db, { cartId: id, message: "QAB111111111 confirmed payment" }), /delivery details/)
    await lib.setCartFields(db, id, { shippingOptionId: lib.STANDARD_SHIPPING_ID, shippingTotalMinor: 500 })
    cart = await lib.getCart(db, id)
    assert.equal(cart.totals.shippingMinor, 500)

    await lib.removeLine(db, id, cart.lines.find((line) => line.variantId === A.variant_id).id)
    cart = await lib.getCart(db, id)
    assert.equal(cart.totals.shippingMinor, 0)
    assert.equal(cart.shippingOptionId, null)
    await lib.setCartFields(db, id, { shippingOptionId: lib.DIGITAL_DELIVERY_ID, shippingTotalMinor: 0 })
    cart = await lib.getCart(db, id)
    const reference = `pi_${id}`
    await lib.recordPendingPayment(db, { cartId: id, provider: "mpesa", reference, amountMinor: cart.totals.totalMinor, currency: "kes" })
    await lib.settlePayment(db, { provider: "mpesa", reference, status: "captured" })
    const result = await lib.finalizePaidCart(db, { cartId: id, provider: "mpesa", reference, paidMinor: cart.totals.totalMinor, currency: "kes" })
    assert.equal(result.ok, true, JSON.stringify(result))
    const order = await one(`SELECT shipping_minor, shipping_address, shipping_method, total_minor FROM "order" WHERE id = ?1`, result.orderId)
    assert.equal(order.shipping_minor, 0)
    assert.equal(order.total_minor, cart.totals.totalMinor)
    assert.equal(JSON.parse(order.shipping_address).address_1, "1 Road")
    assert.equal(JSON.parse(order.shipping_method).name, "Digital delivery")
  } finally {
    await db.prepare(`UPDATE variant SET delivery_type = 'physical' WHERE product_id = ?1`).bind(B.product_id).run()
  }
})

await test("paid digital orders email one usable link and reject unpaid or mismatched access", async () => {
  const originalFetch = globalThis.fetch
  const originalPublicUrl = process.env.R2_PUBLIC_URL
  const config = {
    endpoint: "https://example.invalid/emails",
    token: "test",
    storeUrl: "https://example.invalid",
    async digitalFileAvailable(url) {
      const key = lib.digitalFileKey(url, process.env.R2_PUBLIC_URL)
      return key ? (await globalThis.__digitalTestBucket.head(key)) !== null : false
    },
  }
  globalThis.__digitalTestDb = db
  globalThis.__digitalTestBucket = {
    async head(key) {
      assert.equal(key, "digital/test.pdf")
      return {}
    },
    async get(key) {
      assert.equal(key, "digital/test.pdf")
      return { body: new Response("pdf data").body, httpMetadata: { contentType: "application/pdf" } }
    },
  }
  process.env.R2_PUBLIC_URL = "https://media.example.invalid"
  await db.prepare(`UPDATE variant SET delivery_type = 'digital', digital_file_url = 'https://media.example.invalid/digital/test.pdf' WHERE product_id = ?1`).bind(B.product_id).run()
  let orderId
  try {
    const cartId = await cartWith([[B.variant_id, 1]], { currency: "kes" })
    await lib.setCartFields(db, cartId, { shippingOptionId: lib.DIGITAL_DELIVERY_ID, shippingTotalMinor: 0 })
    const cart = await lib.getCart(db, cartId)
    const reference = `digital_${cartId}`
    await lib.recordPendingPayment(db, { cartId, provider: "mpesa", reference, amountMinor: cart.totals.totalMinor, currency: "kes" })
    await lib.settlePayment(db, { provider: "mpesa", reference, status: "captured" })
    const placed = await lib.finalizePaidCart(db, { cartId, provider: "mpesa", reference, paidMinor: cart.totals.totalMinor, currency: "kes" })
    assert.equal(placed.ok, true)
    orderId = placed.orderId
    const item = await one(`SELECT id FROM order_item WHERE order_id = ?1`, orderId)
    let sent = 0
    let failSend = false
    globalThis.fetch = async (_url, request) => {
      sent++
      if (failSend) return new Response("unavailable", { status: 503 })
      const email = JSON.parse(request.body)
      const link = `https://example.invalid/account/library/${B.handle}`
      assert.ok(email.html.includes(`href="${link}"`))
      assert.ok(email.text.includes(link))
      assert.ok(!email.html.includes("media.example.invalid"))
      return Response.json({ id: "email-id" })
    }
    await db.prepare(`UPDATE variant SET digital_file_url = 'https://other.example/file.pdf' WHERE product_id = ?1`).bind(B.product_id).run()
    assert.equal((await lib.notifyOrder(db, orderId, "digital_delivery", config)).ok, false)
    assert.equal(sent, 0)
    await db.prepare(`UPDATE variant SET digital_file_url = 'https://media.example.invalid/digital/test.pdf' WHERE product_id = ?1`).bind(B.product_id).run()
    const head = globalThis.__digitalTestBucket.head
    globalThis.__digitalTestBucket.head = async () => null
    assert.equal((await lib.notifyOrder(db, orderId, "digital_delivery", config)).ok, false)
    assert.equal(sent, 0)
    globalThis.__digitalTestBucket.head = head
    failSend = true
    assert.equal((await lib.notifyOrder(db, orderId, "digital_delivery", config)).ok, false)
    failSend = false
    assert.equal((await lib.notifyOrder(db, orderId, "digital_delivery", config)).ok, true)
    assert.equal((await lib.notifyOrder(db, orderId, "digital_delivery", config)).ok, true)
    assert.equal(sent, 2)
    // Old email links no longer serve the file: they send the reader to the signed-in library.
    const get = (oid, iid) => digitalRoute.GET(new Request("https://example.invalid"), { params: Promise.resolve({ orderId: oid, itemId: iid }) })
    const response = await get(orderId, item.id)
    assert.equal(response.status, 303)
    assert.equal(response.headers.get("location"), `https://example.invalid/account/library/${B.handle}`)
    assert.equal(response.body, null)
    assert.equal((await get(orderId, "wrong-item")).status, 404)
    await db.prepare(`UPDATE "order" SET payment_status = 'refunded' WHERE id = ?1`).bind(orderId).run()
    assert.equal((await get(orderId, item.id)).status, 404)
    assert.equal((await lib.notifyOrder(db, orderId, "digital_delivery", config)).ok, false)
    await db.prepare(`UPDATE "order" SET payment_status = 'captured', status = 'cancelled' WHERE id = ?1`).bind(orderId).run()
    assert.equal((await get(orderId, item.id)).status, 404)
  } finally {
    globalThis.fetch = originalFetch
    if (originalPublicUrl === undefined) delete process.env.R2_PUBLIC_URL
    else process.env.R2_PUBLIC_URL = originalPublicUrl
    delete globalThis.__digitalTestDb
    delete globalThis.__digitalTestBucket
    await db.prepare(`UPDATE variant SET delivery_type = 'physical', digital_file_url = NULL WHERE product_id = ?1`).bind(B.product_id).run()
  }
})

await test("completing a paid order as admin sends digital access independently of the confirmation email", async () => {
  const savedFetch = globalThis.fetch
  const oldEnv = { ...process.env }
  globalThis.__digitalTestDb = db
  globalThis.__digitalTestBucket = { async head() { return {} } }
  process.env.EMAIL_API_URL = "https://example.invalid/emails"
  process.env.EMAIL_API_KEY = "test"
  process.env.STOREFRONT_URL = "https://example.invalid"
  process.env.R2_PUBLIC_URL = "https://media.example.invalid"
  await db.prepare(`UPDATE variant SET delivery_type = 'digital', digital_file_url = 'https://media.example.invalid/digital/test.pdf' WHERE product_id = ?1`).bind(B.product_id).run()
  try {
    const cartId = await cartWith([[B.variant_id, 1]], { currency: "kes" })
    await lib.setCartFields(db, cartId, { shippingOptionId: lib.DIGITAL_DELIVERY_ID, shippingTotalMinor: 0 })
    const cart = await lib.getCart(db, cartId)
    const reference = `admin_${cartId}`
    await lib.recordPendingPayment(db, { cartId, provider: "mpesa", reference, amountMinor: cart.totals.totalMinor, currency: "kes" })
    await lib.settlePayment(db, { provider: "mpesa", reference, status: "captured" })
    const placed = await lib.finalizePaidCart(db, { cartId, provider: "mpesa", reference, paidMinor: cart.totals.totalMinor, currency: "kes" })
    assert.equal(placed.ok, true)
    const emails = []
    globalThis.fetch = async (_url, request) => {
      emails.push(JSON.parse(request.body))
      return Response.json({ id: "email-id" })
    }
    const request = new Request("https://admin.example/api/orders/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "completed" }),
    })
    const response = await adminOrderRoute.POST(request, { params: Promise.resolve({ id: placed.orderId }) })
    assert.equal(response.status, 200)
    assert.equal((await response.json()).notificationError, undefined)
    assert.ok(emails.some((email) => email.html.includes(`/account/library/${B.handle}`)))
    assert.equal((await one(`SELECT status FROM order_notification WHERE order_id = ?1 AND event = 'digital_delivery'`, placed.orderId)).status, "sent")
  } finally {
    globalThis.fetch = savedFetch
    for (const key of ["EMAIL_API_URL", "EMAIL_API_KEY", "STOREFRONT_URL", "R2_PUBLIC_URL"]) {
      if (oldEnv[key] === undefined) delete process.env[key]
      else process.env[key] = oldEnv[key]
    }
    delete globalThis.__digitalTestDb
    delete globalThis.__digitalTestBucket
    await db.prepare(`UPDATE variant SET delivery_type = 'physical', digital_file_url = NULL WHERE product_id = ?1`).bind(B.product_id).run()
  }
})

/* ------------------------------------------------------------- payments */
await test("concurrent STK starts claim the cart once and freeze its contents", async () => {
  const id = await cartWith([[A.variant_id, 1]], { currency: "kes" })
  const attempts = await Promise.all([
    lib.beginMpesaCheckout(db, id, "0712345678"),
    lib.beginMpesaCheckout(db, id, "0712345678"),
  ])
  assert.equal(attempts.filter(Boolean).length, 1)
  await assert.rejects(lib.addLine(db, id, B.variant_id, 1), /M-Pesa payment is being processed/)
  await assert.rejects(lib.setCartFields(db, id, { shippingTotalMinor: 1 }), /M-Pesa payment is being processed/)
  await lib.cancelUnsentMpesaCheckout(db, attempts.find(Boolean).id)
  await lib.addLine(db, id, B.variant_id, 1)
})
await test("STK callbacks before the initiation response create one confirmed order", async () => {
  const id = await cartWith([[A.variant_id, 1]], { currency: "kes" })
  const attempt = await lib.beginMpesaCheckout(db, id, "0712345678")
  const cart = await lib.getCart(db, id)
  const amount = Math.ceil(cart.totals.totalMinor / 100) * 100
  await lib.setMpesaCheckoutAmount(db, attempt.id, amount)
  const callback = {
    checkoutRequestId: `checkout_${id}`, merchantRequestId: "merchant",
    resultCode: 0, resultDesc: "Success", amount: amount / 100,
    phone: "254712345678", receipt: `receipt_${id}`,
  }
  assert.equal((await lib.recordMpesaCheckoutCallback(db, attempt.id, callback)).status, "confirmed")
  await lib.markMpesaCheckoutSent(db, attempt.id, callback.checkoutRequestId)
  const first = await lib.finalizeMpesaCheckout(db, attempt.id)
  assert.equal(first.ok, true)
  await lib.recordMpesaCheckoutCallback(db, attempt.id, callback)
  const replay = await lib.finalizeMpesaCheckout(db, attempt.id)
  assert.equal(replay.ok, true)
  assert.equal(first.orderId, replay.orderId)
})
await test("STK callback mismatches cannot confirm payment or unlock the cart", async () => {
  const id = await cartWith([[A.variant_id, 1]], { currency: "kes" })
  const attempt = await lib.beginMpesaCheckout(db, id, "0712345678")
  await lib.setMpesaCheckoutAmount(db, attempt.id, 10000)
  const callback = {
    checkoutRequestId: `checkout_${id}`, merchantRequestId: "merchant",
    resultCode: 0, resultDesc: "Success", amount: 99,
    phone: "254712345678", receipt: `receipt_${id}`,
  }
  assert.equal((await lib.recordMpesaCheckoutCallback(db, attempt.id, callback)).status, "review")
  await assert.rejects(lib.finalizeMpesaCheckout(db, attempt.id), /not confirmed/)
  await assert.rejects(lib.addLine(db, id, B.variant_id, 1), /M-Pesa payment is being processed/)
  assert.equal((await lib.recordMpesaCheckoutCallback(db, attempt.id, { ...callback, resultCode: 1032 })).status, "review")
})
await test("an uncertain initiation accepts a late decline without unlocking a mismatched success", async () => {
  const id = await cartWith([[A.variant_id, 1]], { currency: "kes" })
  const attempt = await lib.beginMpesaCheckout(db, id, "0712345678")
  await lib.setMpesaCheckoutAmount(db, attempt.id, 10000)
  await lib.reviewMpesaCheckout(db, attempt.id)
  const callback = {
    checkoutRequestId: `checkout_${id}`, merchantRequestId: "merchant",
    resultCode: 1032, resultDesc: "Cancelled",
  }
  assert.equal((await lib.recordMpesaCheckoutCallback(db, attempt.id, callback)).status, "failed")
  await lib.addLine(db, id, B.variant_id, 1)
})
await test("STK finalization never overwrites a conflicting existing payment", async () => {
  const id = await cartWith([[A.variant_id, 1]], { currency: "kes" })
  const attempt = await lib.beginMpesaCheckout(db, id, "0712345678")
  const amount = Math.ceil((await lib.getCart(db, id)).totals.totalMinor / 100) * 100
  await lib.setMpesaCheckoutAmount(db, attempt.id, amount)
  const checkoutId = `checkout_${id}`
  await lib.recordPendingPayment(db, { cartId: id, provider: "mpesa", reference: checkoutId, amountMinor: 100, currency: "kes" })
  await lib.recordMpesaCheckoutCallback(db, attempt.id, {
    checkoutRequestId: checkoutId, merchantRequestId: "merchant", resultCode: 0,
    resultDesc: "Success", amount: amount / 100, phone: "254712345678", receipt: `receipt_${id}`,
  })
  await assert.rejects(lib.finalizeMpesaCheckout(db, attempt.id), /does not match/)
  const payment = await one(`SELECT amount_minor, status FROM payment WHERE reference = ?1`, checkoutId)
  assert.equal(payment.amount_minor, 100)
  assert.equal(payment.status, "pending")
})
await test("admin STK callbacks arriving before the response verify their request", async () => {
  const id = lib.newId("preq")
  await db.prepare(
    `INSERT INTO payment_request (id, phone, amount_minor, reference, status)
     VALUES (?1, '254712345678', 10000, 'test', 'pending')`
  ).bind(id).run()
  const callback = {
    checkoutRequestId: `checkout_${id}`, merchantRequestId: "merchant",
    resultCode: 0, resultDesc: "Success", amount: 100,
    phone: "254712345678", receipt: `receipt_${id}`,
  }
  assert.equal(await lib.recordMpesaRequestCallback(db, id, callback), "recorded")
  assert.equal(await lib.recordMpesaRequestCallback(db, id, callback), "recorded")
  const row = await one(`SELECT status, checkout_id, receipt FROM payment_request WHERE id = ?1`, id)
  assert.deepEqual(row, { status: "paid", checkout_id: callback.checkoutRequestId, receipt: callback.receipt })
})
await test("admin STK mismatches remain reviewable even after a late decline", async () => {
  const id = lib.newId("preq")
  await db.prepare(
    `INSERT INTO payment_request (id, phone, amount_minor, reference, status)
     VALUES (?1, '254712345678', 10000, 'test', 'pending')`
  ).bind(id).run()
  const callback = {
    checkoutRequestId: `checkout_${id}`, merchantRequestId: "merchant",
    resultCode: 0, resultDesc: "Success", amount: 99,
    phone: "254712345678", receipt: `receipt_${id}`,
  }
  assert.equal(await lib.recordMpesaRequestCallback(db, id, callback), "review")
  assert.equal(await lib.recordMpesaRequestCallback(db, id, { ...callback, resultCode: 1032 }), "review")
  const row = await one(`SELECT status, mpesa_review FROM payment_request WHERE id = ?1`, id)
  assert.deepEqual(row, { status: "pending", mpesa_review: 1 })
  assert.equal(await lib.recordMpesaRequestCallback(db, id, { ...callback, amount: 100 }), "recorded")
  assert.equal((await one(`SELECT status FROM payment_request WHERE id = ?1`, id)).status, "paid")
})

await test("a pending payment can be recorded, and re-recorded, without SQL errors", async () => {
  const id = await cartWith([[A.variant_id, 1]])
  const input = { cartId: id, provider: "mpesa", reference: `pi_${id}`, amountMinor: 100, currency: "usd" }
  await lib.recordPendingPayment(db, input)
  await lib.recordPendingPayment(db, { ...input, amountMinor: 250 })
  const rows = await db.prepare(`SELECT amount_minor FROM payment WHERE reference = ?1`).bind(input.reference).all()
  assert.equal(rows.results.length, 1)
  assert.equal(rows.results[0].amount_minor, 250)
})
await test("another cart cannot take over a recorded payment", async () => {
  const mine = await cartWith([[A.variant_id, 1]])
  const other = await cartWith([[A.variant_id, 1]])
  await lib.recordPendingPayment(db, { cartId: mine, provider: "mpesa", reference: `pi_x_${mine}`, amountMinor: 100, currency: "usd" })
  await lib.recordPendingPayment(db, { cartId: other, provider: "mpesa", reference: `pi_x_${mine}`, amountMinor: 1, currency: "usd" })
  const row = await one(`SELECT cart_id, amount_minor FROM payment WHERE reference = ?1`, `pi_x_${mine}`)
  assert.equal(row.cart_id, mine)
  assert.equal(row.amount_minor, 100)
})
await test("manual M-Pesa messages stay pending and cannot create an order before verification", async () => {
  const id = await cartWith([[A.variant_id, 1]], { currency: "kes" })
  const input = { cartId: id, message: "QAB123456789 confirmed KES payment" }
  const [first, replay] = await Promise.all([
    lib.recordManualMpesaSubmission(db, input),
    lib.recordManualMpesaSubmission(db, input),
  ])
  assert.equal(first.alreadyPending || replay.alreadyPending, true)
  const submission = first.alreadyPending ? replay : first
  const cart = await lib.getCart(db, id)
  assert.equal(submission.amountMinor, Math.ceil(cart.totals.totalMinor / 100) * 100)
  const row = await one(`SELECT status, amount_minor, currency_code, raw FROM payment WHERE reference = ?1`, submission.reference)
  assert.equal(row.status, "pending")
  assert.equal(row.amount_minor, submission.amountMinor)
  assert.equal(row.currency_code, "kes")
  assert.equal(JSON.parse(row.raw).message, input.message)
  const result = await lib.finalizePaidCart(db, {
    cartId: id,
    provider: "manual",
    reference: submission.reference,
    paidMinor: submission.amountMinor,
    currency: submission.currency,
  })
  assert.equal(result.ok, false)
  assert.equal(result.reason, "payment_not_for_cart")
  assert.equal(await one(`SELECT completed_order_id AS id FROM cart WHERE id = ?1`, id).then((row) => row.id), null)
})
await test("a rejected manual M-Pesa message can be replaced without overwriting its history", async () => {
  const id = await cartWith([[A.variant_id, 1]], { currency: "kes" })
  const first = await lib.recordManualMpesaSubmission(db, { cartId: id, message: "QAB111111111 first payment" })
  await db.prepare(`UPDATE payment SET status = 'failed' WHERE reference = ?1`).bind(first.reference).run()
  const retry = await lib.recordManualMpesaSubmission(db, { cartId: id, message: "QAB222222222 replacement payment" })
  assert.notEqual(retry.reference, first.reference)
  assert.equal((await one(`SELECT status FROM payment WHERE reference = ?1`, first.reference)).status, "failed")
  assert.equal((await one(`SELECT status FROM payment WHERE reference = ?1`, retry.reference)).status, "pending")
})
await test("a manually verified M-Pesa payment creates one order and requires the rounded cart amount", async () => {
  const id = await cartWith([[B.variant_id, 1]], { currency: "kes" })
  const submission = await lib.recordManualMpesaSubmission(db, {
    cartId: id,
    message: "QAB987654321 confirmed KES payment",
  })
  await db
    .prepare(`UPDATE payment SET status = 'captured' WHERE reference = ?1 AND status = 'pending'`)
    .bind(submission.reference)
    .run()
  await lib.addLine(db, id, A.variant_id, 1, "kes")
  const mismatch = await lib.finalizePaidCart(db, {
    cartId: id,
    provider: "manual",
    reference: submission.reference,
    paidMinor: submission.amountMinor,
    currency: submission.currency,
  })
  assert.equal(mismatch.ok, false)
  assert.equal(mismatch.reason, "amount_mismatch")
  await lib.removeLine(db, id, (await lib.getCart(db, id)).lines.find((line) => line.variantId === A.variant_id).id)
  const verified = await lib.finalizePaidCart(db, {
    cartId: id,
    provider: "manual",
    reference: submission.reference,
    paidMinor: submission.amountMinor,
    currency: submission.currency,
  })
  assert.equal(verified.ok, true, JSON.stringify(verified))
  assert.equal((await one(`SELECT payment_status FROM "order" WHERE id = ?1`, verified.orderId)).payment_status, "captured")
  const replay = await lib.finalizePaidCart(db, {
    cartId: id,
    provider: "manual",
    reference: submission.reference,
    paidMinor: submission.amountMinor,
    currency: submission.currency,
  })
  assert.equal(replay.ok, true)
  assert.equal(replay.orderId, verified.orderId)
})

async function paidCart(lines) {
  const id = await cartWith(lines)
  const cart = await lib.getCart(db, id)
  const reference = `pi_${id}`
  await lib.recordPendingPayment(db, { cartId: id, provider: "mpesa", reference, amountMinor: cart.totals.totalMinor, currency: "usd" })
  await lib.settlePayment(db, { provider: "mpesa", reference, status: "captured" })
  return { id, reference, total: cart.totals.totalMinor }
}

await test("ATTACK: paying for a small cart, then adding books, does not buy the bigger cart", async () => {
  const { id, reference, total } = await paidCart([[A.variant_id, 1]])
  await lib.addLine(db, id, B.variant_id, 5)
  const result = await lib.finalizePaidCart(db, { cartId: id, provider: "mpesa", reference, paidMinor: total, currency: "usd" })
  assert.equal(result.ok, false)
  assert.equal(result.reason, "amount_mismatch")
  assert.equal(await one(`SELECT completed_order_id AS c FROM cart WHERE id = ?1`, id).then((r) => r.c), null)
})
await test("ATTACK: paying in a cheaper currency is refused", async () => {
  const { id, reference, total } = await paidCart([[A.variant_id, 1]])
  const result = await lib.finalizePaidCart(db, { cartId: id, provider: "mpesa", reference, paidMinor: total, currency: "kes" })
  assert.equal(result.reason, "amount_mismatch")
})
await test("ATTACK: a payment made for one cart cannot complete another", async () => {
  const first = await paidCart([[A.variant_id, 1]])
  const second = await cartWith([[A.variant_id, 1]])
  const result = await lib.finalizePaidCart(db, {
    cartId: second,
    provider: "mpesa",
    reference: first.reference,
    paidMinor: first.total,
    currency: "usd",
  })
  assert.equal(result.reason, "payment_not_for_cart")
})

await test("a fully paid cart becomes exactly one order, with stock and payment attached", async () => {
  const before = await stock(A.variant_id)
  const { id, reference, total } = await paidCart([[A.variant_id, 2]])
  const result = await lib.finalizePaidCart(db, { cartId: id, provider: "mpesa", reference, paidMinor: total, currency: "usd" })
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.ok(result.displayId >= 1000)
  const order = await one(`SELECT total_minor, payment_status, shipping_method FROM "order" WHERE id = ?1`, result.orderId)
  assert.equal(order.total_minor, total)
  assert.equal(order.payment_status, "captured")
  assert.equal(JSON.parse(order.shipping_method).name, "Standard delivery")
  const payments = await db.prepare(`SELECT order_id, status FROM payment WHERE reference = ?1`).bind(reference).all()
  assert.equal(payments.results.length, 1, "pending row reused, not duplicated")
  assert.equal(payments.results[0].order_id, result.orderId)
  assert.equal(await stock(A.variant_id), before - 2)

  // The webhook and the shopper's browser both finishing: one order.
  const again = await lib.finalizePaidCart(db, { cartId: id, provider: "mpesa", reference, paidMinor: total, currency: "usd" })
  assert.equal(again.ok, true)
  assert.equal(again.orderId, result.orderId)
  assert.equal(again.replayed, true)
  assert.equal((await one(`SELECT COUNT(*) AS n FROM "order" WHERE id = ?1`, result.orderId)).n, 1)
  assert.equal(await stock(A.variant_id), before - 2, "stock not taken twice")
})
await test("a paid order is still placed when its last copy sold meanwhile (oversell, never lose money)", async () => {
  const { id, reference, total } = await paidCart([[A.variant_id, 1]])
  const saved = await db.prepare(`SELECT location_id, stocked_quantity FROM inventory_level WHERE variant_id = ?1`).bind(A.variant_id).all()
  await db.prepare(`UPDATE inventory_level SET stocked_quantity = reserved_quantity WHERE variant_id = ?1`).bind(A.variant_id).run()
  const result = await lib.finalizePaidCart(db, { cartId: id, provider: "mpesa", reference, paidMinor: total, currency: "usd" })
  assert.equal(result.ok, true, JSON.stringify(result))
  for (const row of saved.results) {
    await db.prepare(`UPDATE inventory_level SET stocked_quantity = ?3 WHERE variant_id = ?1 AND location_id = ?2`).bind(A.variant_id, row.location_id, row.stocked_quantity).run()
  }
})
await test("a refused order frees its key, so the shopper can fix the cart and retry", async () => {
  const id = await cartWith([[A.variant_id, 1]])
  const saved = await db.prepare(`SELECT location_id, stocked_quantity FROM inventory_level WHERE variant_id = ?1`).bind(A.variant_id).all()
  await db.prepare(`UPDATE inventory_level SET stocked_quantity = reserved_quantity WHERE variant_id = ?1`).bind(A.variant_id).run()
  const input = { cartId: id, idempotencyKey: lib.orderKeyForCart(id), email: "x@y.z", payment: { provider: "manual" } }
  const refused = await lib.placeOrder(db, input)
  assert.equal(refused.reason, "out_of_stock")
  for (const row of saved.results) {
    await db.prepare(`UPDATE inventory_level SET stocked_quantity = ?3 WHERE variant_id = ?1 AND location_id = ?2`).bind(A.variant_id, row.location_id, row.stocked_quantity).run()
  }
  const retried = await lib.placeOrder(db, input)
  assert.equal(retried.ok, true, JSON.stringify(retried))
})
await test("orders placed at the same moment get distinct order numbers", async () => {
  const carts = await Promise.all(Array.from({ length: 12 }, () => cartWith([[B.variant_id, 1]])))
  const results = await Promise.all(
    carts.map((id) => lib.placeOrder(db, { cartId: id, idempotencyKey: lib.orderKeyForCart(id), email: "x@y.z", payment: { provider: "manual" } }))
  )
  for (const r of results) assert.equal(r.ok, true, JSON.stringify(r))
  const numbers = results.map((r) => r.displayId)
  assert.equal(new Set(numbers).size, numbers.length, `duplicate order numbers: ${numbers}`)
})
await test("a double submit of the same checkout places one order", async () => {
  const id = await cartWith([[B.variant_id, 1]])
  const input = { cartId: id, idempotencyKey: lib.orderKeyForCart(id), email: "x@y.z", payment: { provider: "manual" } }
  const [a, b] = await Promise.all([lib.placeOrder(db, input), lib.placeOrder(db, input)])
  const ok = [a, b].filter((r) => r.ok)
  assert.ok(ok.length >= 1)
  assert.equal(new Set(ok.map((r) => r.orderId)).size, 1)
  assert.equal((await one(`SELECT COUNT(*) AS n FROM "order" WHERE id IN (SELECT completed_order_id FROM cart WHERE id = ?1)`, id)).n, 1)
})
await test("a late 'failed' event cannot undo a captured payment", async () => {
  const { reference } = await paidCart([[A.variant_id, 1]])
  await lib.settlePayment(db, { provider: "mpesa", reference, status: "failed" })
  assert.equal((await one(`SELECT status FROM payment WHERE reference = ?1`, reference)).status, "captured")
})
await test("an M-Pesa callback keeps the request id as the reference (replays still match)", async () => {
  const id = await cartWith([[A.variant_id, 1]])
  await lib.recordPendingPayment(db, { cartId: id, provider: "mpesa", reference: `ws_${id}`, amountMinor: 100, currency: "kes" })
  await lib.settlePayment(db, { provider: "mpesa", reference: `ws_${id}`, status: "captured", raw: { receipt: "QAB123" } })
  const again = await lib.settlePayment(db, { provider: "mpesa", reference: `ws_${id}`, status: "captured" })
  assert.equal(again.cartId, id)
})

/* ------------------------------------------------------------- accounts */
await test("ATTACK: one customer cannot overwrite another customer's address", async () => {
  const a = await lib.createCustomer(db, { email: `a_${Date.now()}@x.com`, password: "password-a" })
  const b = await lib.createCustomer(db, { email: `b_${Date.now()}@x.com`, password: "password-b" })
  const addr = await lib.saveAddress(db, a.customerId, { address1: "A's house", city: "Nairobi", countryCode: "ke" })
  await assert.rejects(lib.saveAddress(db, b.customerId, { id: addr, address1: "Attacker's drop", city: "X" }))
  assert.equal((await one(`SELECT address_1 FROM customer_address WHERE id = ?1`, addr)).address_1, "A's house")
})
await test("passwords verify, wrong ones do not, and a missing account costs the same work", async () => {
  const hash = await lib.hashPassword("correct horse")
  assert.equal(await lib.verifyPassword("correct horse", hash), true)
  assert.equal(await lib.verifyPassword("wrong", hash), false)
  const t0 = performance.now()
  await lib.verifyPassword("x", hash)
  const real = performance.now() - t0
  const t1 = performance.now()
  assert.equal(await lib.verifyPassword("x", null), false)
  const missing = performance.now() - t1
  assert.ok(missing > real * 0.5, `missing account answered in ${missing.toFixed(0)}ms vs ${real.toFixed(0)}ms`)
})
await test("a tampered hash with absurd iterations is refused, not run", async () => {
  const t = performance.now()
  assert.equal(await lib.verifyPassword("x", `pbkdf2$999999999$${"00".repeat(16)}$${"00".repeat(32)}`), false)
  assert.ok(performance.now() - t < 1000)
})

/* ------------------------------------------------------------- catalogue */
await test("drafts and scheduled books are not served by URL", async () => {
  await db.prepare(`UPDATE product SET status = 'draft' WHERE id = ?1`).bind(B.product_id).run()
  assert.equal(await lib.getBook(db, B.handle), null)
  await db.prepare(`UPDATE product SET status = 'published', publish_at = '2999-01-01T00:00:00Z' WHERE id = ?1`).bind(B.product_id).run()
  assert.equal(await lib.getBook(db, B.handle), null)
  await db.prepare(`UPDATE product SET publish_at = NULL WHERE id = ?1`).bind(B.product_id).run()
  assert.ok(await lib.getBook(db, B.handle))
})
await test("hostile listing input cannot break the query", async () => {
  for (const options of [
    { limit: Number.NaN, offset: Number.NaN },
    { limit: 1e9, offset: -5 },
    { q: `"""` },
    { q: `" OR 1=1 --` },
    { q: "NEAR( ) * ^ :" },
    { priceMin: Number.NaN, priceMax: Number.NaN },
    { category: ["x') OR 1=1 --"] },
  ]) {
    const { books } = await lib.listBooks(db, options)
    assert.ok(Array.isArray(books), JSON.stringify(options))
  }
})

/* ---------------------------------------------------------- taaruf cards */
const CARD_PRODUCTS = ["prd_taaruf-cards-for-him", "prd_taaruf-cards-for-her", "prd_taaruf-cards-bundle"]
const CARD_VARIANT = { him: "var_taaruf-cards-for-him", her: "var_taaruf-cards-for-her", bundle: "var_taaruf-cards-bundle" }
async function paidCardOrder(variantId, fields) {
  const cartId = await cartWith([[variantId, 1]], { currency: "kes", ...fields })
  await lib.setCartFields(db, cartId, { shippingOptionId: lib.DIGITAL_DELIVERY_ID, shippingTotalMinor: 0 })
  const cart = await lib.getCart(db, cartId)
  const reference = `cards_${cartId}`
  await lib.recordPendingPayment(db, { cartId, provider: "mpesa", reference, amountMinor: cart.totals.totalMinor, currency: "kes" })
  await lib.settlePayment(db, { provider: "mpesa", reference, status: "captured" })
  const placed = await lib.finalizePaidCart(db, { cartId, provider: "mpesa", reference, paidMinor: cart.totals.totalMinor, currency: "kes" })
  assert.equal(placed.ok, true, JSON.stringify(placed))
  return placed.orderId
}

await test("Ta'aruf Cards ship as unpublished, untracked digital products priced in KES", async () => {
  for (const id of CARD_PRODUCTS) {
    const row = await one(
      `SELECT p.status, p.delivery_type, p.digital_file_url, v.manage_inventory, vp.amount_minor
         FROM product p JOIN variant v ON v.product_id = p.id
         JOIN variant_price vp ON vp.variant_id = v.id AND vp.currency_code = 'kes' AND vp.kind = 'base'
        WHERE p.id = ?1`, id)
    assert.equal(row.status, "draft", id)
    assert.equal(row.delivery_type, "digital", id)
    assert.equal(row.digital_file_url, null, id)
    assert.equal(row.manage_inventory, 0, id)
    assert.equal(row.amount_minor, id.endsWith("bundle") ? 350000 : 200000, id)
  }
  await assert.rejects(lib.addLine(db, await lib.createCart(db, { currency: "kes", countryCode: "ke" }), CARD_VARIANT.him, 1, "kes"), /not available/)
})

await test("Ta'aruf Cards belong only to the paid, active order's owner", async () => {
  await db.prepare(`UPDATE product SET status = 'published' WHERE id IN (?1, ?2, ?3)`).bind(...CARD_PRODUCTS).run()
  const stamp = Date.now()
  const owner = await lib.createCustomer(db, { email: `cards_owner_${stamp}@x.com`, password: "password-owner" })
  const other = await lib.createCustomer(db, { email: `cards_other_${stamp}@x.com`, password: "password-other" })
  const guest = await lib.createCustomer(db, { email: `cards_guest_${stamp}@x.com`, password: "password-guest" })
  const decks = (customer) => lib.getOwnedCardDecks(db, { customerId: customer.customerId })
  try {
    assert.deepEqual(await decks(owner), [])

    // An unpaid cart grants nothing, even with a payment started.
    const unpaid = await cartWith([[CARD_VARIANT.bundle, 1]], { currency: "kes", customerId: owner.customerId, email: `cards_owner_${stamp}@x.com` })
    await lib.recordPendingPayment(db, { cartId: unpaid, provider: "mpesa", reference: `cards_unpaid_${unpaid}`, amountMinor: 350000, currency: "kes" })
    assert.deepEqual(await decks(owner), [])

    const himOrder = await paidCardOrder(CARD_VARIANT.him, { customerId: owner.customerId, email: `cards_owner_${stamp}@x.com` })
    assert.deepEqual(await decks(owner), ["him"])
    const bundleOrder = await paidCardOrder(CARD_VARIANT.bundle, { customerId: owner.customerId, email: `cards_owner_${stamp}@x.com` })
    assert.deepEqual(await decks(owner), ["him", "her"])
    assert.deepEqual(await lib.cardDecksInOrder(db, bundleOrder), ["him", "her"])
    assert.deepEqual(await lib.cardDecksInOrder(db, himOrder), ["him"])

    // Another customer gets nothing from someone else's orders.
    assert.deepEqual(await decks(other), [])
    assert.deepEqual(await decks(other), [])

    // A guest checkout is claimed by signing up with the same email, but only
    // once that address is verified: signing up alone proves nothing.
    await paidCardOrder(CARD_VARIANT.her, { customerId: null, email: `Cards_Guest_${stamp}@X.com ` })
    assert.deepEqual(await decks(guest), [])
    assert.deepEqual(await lib.cardDecksAwaitingVerification(db, guest.customerId), ["her"])
    const link = await lib.createEmailVerification(db, guest.customerId)
    assert.equal(link.ok, true)
    assert.equal((await lib.verifyEmailToken(db, link.token)).ok, true)
    assert.deepEqual(await decks(guest), ["her"])
    assert.deepEqual(await lib.cardDecksAwaitingVerification(db, guest.customerId), [])
    assert.deepEqual(await decks(other), [])

    // An order placed while signed in to the account needs no verification,
    // even when its email differs; another account's order is matched by email only.
    assert.equal((await one(`SELECT email_verified_at FROM customer WHERE id = ?1`, owner.customerId)).email_verified_at, null)
    await paidCardOrder(CARD_VARIANT.her, { customerId: other.customerId, email: `cards_owner_${stamp}@x.com` })
    assert.deepEqual(await decks(owner), ["him", "her"])
    assert.deepEqual(await decks(other), ["her"])

    // Refunded or cancelled orders stop granting access.
    await db.prepare(`UPDATE "order" SET payment_status = 'refunded' WHERE id = ?1`).bind(bundleOrder).run()
    assert.deepEqual(await decks(owner), ["him"])
    await db.prepare(`UPDATE "order" SET status = 'cancelled' WHERE id = ?1`).bind(himOrder).run()
    assert.deepEqual(await decks(owner), [])
    await db.prepare(`UPDATE "order" SET payment_status = 'awaiting', status = 'pending' WHERE id = ?1`).bind(himOrder).run()
    assert.deepEqual(await decks(owner), [])
  } finally {
    await db.prepare(`UPDATE product SET status = 'draft' WHERE id IN (?1, ?2, ?3)`).bind(...CARD_PRODUCTS).run()
  }
})

await test("Ta'aruf Cards are delivered as one link to the account, never a file", async () => {
  await db.prepare(`UPDATE product SET status = 'published' WHERE id IN (?1, ?2, ?3)`).bind(...CARD_PRODUCTS).run()
  const originalFetch = globalThis.fetch
  globalThis.__digitalTestDb = db
  try {
    const orderId = await paidCardOrder(CARD_VARIANT.bundle, { email: "cards_mail@example.com" })
    let sent = 0
    globalThis.fetch = async (_url, request) => {
      sent++
      const email = JSON.parse(request.body)
      assert.ok(email.html.includes(`href="https://example.invalid/account/cards"`))
      assert.ok(email.text.includes("https://example.invalid/account/cards"))
      assert.ok(!email.text.includes("/digital/"))
      return Response.json({ id: "email-id" })
    }
    // No bucket is configured: card orders must not need one.
    const result = await lib.notifyOrder(db, orderId, "digital_delivery", { endpoint: "https://example.invalid/emails", token: "test", storeUrl: "https://example.invalid" })
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.equal(sent, 1)

    const item = await one(`SELECT id FROM order_item WHERE order_id = ?1`, orderId)
    const response = await digitalRoute.GET(new Request(`https://example.invalid/digital/${orderId}/${item.id}`), {
      params: Promise.resolve({ orderId, itemId: item.id }),
    })
    assert.equal(response.status, 303)
    assert.equal(response.headers.get("location"), "https://example.invalid/account/cards")
  } finally {
    globalThis.fetch = originalFetch
    delete globalThis.__digitalTestDb
    await db.prepare(`UPDATE product SET status = 'draft' WHERE id IN (?1, ?2, ?3)`).bind(...CARD_PRODUCTS).run()
  }
})

await test("card progress stores only valid card numbers, per customer and deck", async () => {
  const customer = await lib.createCustomer(db, { email: `cards_progress_${Date.now()}@x.com`, password: "password-progress" })
  const himIds = new Set([...Array.from({ length: 66 }, (_, i) => i + 1), 101, 102])
  const saved = await lib.saveCardProgress(db, customer.customerId, "him", [3, 1, 3, 0, -2, 67, 2.5, "4", 66], himIds)
  assert.deepEqual(saved, [1, 3, 66])
  await lib.saveCardProgress(db, customer.customerId, "her", "not a list", new Set([1, 2]))
  assert.deepEqual(await lib.getCardProgress(db, customer.customerId), { him: [1, 3, 66], her: [] })
  await lib.saveCardProgress(db, customer.customerId, "him", [5, 101, 103], himIds)
  assert.deepEqual((await lib.getCardProgress(db, customer.customerId)).him, [5, 101], "card ids, not positions; unknown ids dropped")
  await assert.rejects(db.prepare(`INSERT INTO customer_card_progress (customer_id, deck) VALUES (?1, 'both')`).bind(customer.customerId).run())
})

/* ----------------------------------------------------- email verification */
await test("verification links are single use, expire, and only the latest works", async () => {
  const customer = await lib.createCustomer(db, { email: `verify_${Date.now()}@x.com`, password: "password-verify" })
  const verified = async () => (await one(`SELECT email_verified_at FROM customer WHERE id = ?1`, customer.customerId)).email_verified_at
  const first = await lib.createEmailVerification(db, customer.customerId)
  assert.equal(first.ok, true)
  assert.equal(await one(`SELECT COUNT(*) AS n FROM email_verification WHERE token_hash = ?1`, first.token).then((r) => r.n), 0, "raw token stored")

  // Expired links are refused and do not verify.
  await db.prepare(`UPDATE email_verification SET expires_at = '2000-01-01T00:00:00.000Z' WHERE customer_id = ?1`).bind(customer.customerId).run()
  assert.deepEqual(await lib.verifyEmailToken(db, first.token), { ok: false, reason: "expired" })
  assert.equal(await verified(), null)

  // A new link may not follow within a minute; once allowed, the old one is dead.
  await db.prepare(`UPDATE email_verification SET created_at = '2000-01-01T00:00:00.000Z' WHERE customer_id = ?1`).bind(customer.customerId).run()
  const older = await lib.createEmailVerification(db, customer.customerId)
  assert.deepEqual(await lib.createEmailVerification(db, customer.customerId), { ok: false, reason: "rate_limited" })
  await db.prepare(`UPDATE email_verification SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','-2 minutes') WHERE customer_id = ?1`).bind(customer.customerId).run()
  const latest = await lib.createEmailVerification(db, customer.customerId)
  assert.equal(latest.ok, true)
  assert.equal((await lib.verifyEmailToken(db, older.token)).ok, false)

  assert.deepEqual(await lib.verifyEmailToken(db, "not-a-token"), { ok: false, reason: "invalid" })
  assert.deepEqual(await lib.verifyEmailToken(db, "0".repeat(64)), { ok: false, reason: "invalid" })
  const [a, b] = await Promise.all([lib.verifyEmailToken(db, latest.token), lib.verifyEmailToken(db, latest.token)])
  assert.equal([a, b].filter((r) => r.ok).length, 1, "a link verifies once")
  assert.ok(await verified())
  assert.deepEqual(await lib.verifyEmailToken(db, latest.token), { ok: false, reason: "invalid" })
  assert.deepEqual(await lib.createEmailVerification(db, customer.customerId), { ok: false, reason: "already_verified" })
})

await test("verification links are capped per day and bound to the address they were sent to", async () => {
  const customer = await lib.createCustomer(db, { email: `verify_cap_${Date.now()}@x.com`, password: "password-cap" })
  for (let i = 0; i < 5; i++) {
    assert.equal((await lib.createEmailVerification(db, customer.customerId)).ok, true, `link ${i + 1}`)
    await db.prepare(`UPDATE email_verification SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','-5 minutes') WHERE customer_id = ?1`).bind(customer.customerId).run()
  }
  assert.deepEqual(await lib.createEmailVerification(db, customer.customerId), { ok: false, reason: "rate_limited" })
  await db.prepare(`UPDATE email_verification SET created_at = '2000-01-01T00:00:00.000Z' WHERE customer_id = ?1`).bind(customer.customerId).run()
  const link = await lib.createEmailVerification(db, customer.customerId)
  // An address changed after the link was sent is not the one it proves.
  await db.prepare(`UPDATE customer SET email = ?2 WHERE id = ?1`).bind(customer.customerId, `changed_${Date.now()}@x.com`).run()
  assert.equal((await lib.verifyEmailToken(db, link.token)).ok, false)
  assert.equal((await one(`SELECT email_verified_at FROM customer WHERE id = ?1`, customer.customerId)).email_verified_at, null)
})

await test("the verification email carries one working link and is logged", async () => {
  const originalFetch = globalThis.fetch
  const customer = await lib.createCustomer(db, { email: `verify_mail_${Date.now()}@x.com`, password: "password-mail", firstName: "Maryam" })
  const config = { endpoint: "https://example.invalid/emails", token: "test", storeUrl: "https://example.invalid/" }
  let token
  try {
    assert.deepEqual(await lib.sendEmailVerification(db, customer.customerId, { ...config, endpoint: "" }), { ok: false, reason: "not_configured" })
    globalThis.fetch = async (_url, request) => {
      const email = JSON.parse(request.body)
      token = /\/account\/verify\?token=([0-9a-f]{64})/.exec(email.text)?.[1]
      assert.ok(token)
      assert.ok(email.html.includes(`href="https://example.invalid/account/verify?token=${token}"`))
      assert.ok(email.html.includes("Maryam"))
      return Response.json({ id: "email-id" })
    }
    assert.deepEqual(await lib.sendEmailVerification(db, customer.customerId, config), { ok: true })
    assert.deepEqual(await lib.sendEmailVerification(db, customer.customerId, config), { ok: false, reason: "rate_limited" })
    const log = await one(`SELECT status FROM email_log WHERE template = 'email_verification' AND provider_id = 'email-id' ORDER BY created_at DESC`)
    assert.equal(log.status, "sent")
    assert.equal((await lib.verifyEmailToken(db, token)).ok, true)
  } finally {
    globalThis.fetch = originalFetch
  }
})

/* --------------------------------------------------------------- presence */
const BROWSER_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
function heartbeat({ cookie, ua = BROWSER_UA, origin = "https://shop.example", site = "same-origin" } = {}) {
  const headers = new Headers({ host: "shop.example" })
  if (ua) headers.set("user-agent", ua)
  if (origin) headers.set("origin", origin)
  if (site) headers.set("sec-fetch-site", site)
  const request = new Request("https://shop.example/api/presence", { method: "POST", headers })
  request.cookies = { get: (name) => (cookie && name === "mr_presence" ? { value: cookie } : undefined) }
  return presenceRoute.POST(request)
}
const tokenOf = (response) => /mr_presence=([^;,]+)/.exec(response.headers.get("set-cookie") || "")?.[1]

await test("presence counts a browser from its second heartbeat, and only within the window", async () => {
  globalThis.__presenceTestDb = db
  try {
    await db.prepare(`DELETE FROM presence`).run()
    const first = await heartbeat()
    assert.equal((await first.json()).live, 1, "a lone first visit counts only the caller")
    const a = tokenOf(first)
    assert.ok(a)
    // Another browser sees nobody yet: the first one has beaten only once.
    const other = await heartbeat()
    assert.equal((await other.json()).live, 1)
    const b = tokenOf(other)
    // A's second beat confirms it; B now sees A.
    assert.equal((await (await heartbeat({ cookie: a })).json()).live, 1)
    assert.equal((await (await heartbeat({ cookie: b })).json()).live, 2)
    assert.equal((await (await heartbeat({ cookie: a })).json()).live, 2)
    // Cookieless requests (scripts, most bots) never accumulate a second beat.
    for (let i = 0; i < 5; i++) await heartbeat()
    assert.equal((await (await heartbeat({ cookie: a })).json()).live, 2)
    // A browser that went quiet drops out after the window.
    await db.prepare(`UPDATE presence SET last_seen = last_seen - ?2 WHERE token = ?1`).bind(b, lib.PRESENCE_WINDOW + 1).run()
    assert.equal((await (await heartbeat({ cookie: a })).json()).live, 1)
  } finally {
    delete globalThis.__presenceTestDb
  }
})

await test("presence ignores bots, automation and other sites, and respects the throttle", async () => {
  globalThis.__presenceTestDb = db
  try {
    await db.prepare(`DELETE FROM presence`).run()
    const count = async () => (await one(`SELECT COUNT(*) AS n FROM presence`)).n
    for (const ua of [
      "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)",
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)",
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36",
      "Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 Chrome-Lighthouse",
      "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot",
      "curl/8.5.0",
      "",
    ]) {
      const response = await heartbeat({ ua })
      assert.equal(response.status, 204, ua)
    }
    assert.equal(await count(), 0)
    for (const real of [
      BROWSER_UA,
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
      "Mozilla/5.0 (Linux; Android 13; Cubot X30) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0",
    ]) {
      assert.equal(lib.isAutomatedClient(real), false, real)
    }

    assert.equal((await heartbeat({ origin: "https://evil.example", site: "cross-site" })).status, 403)
    assert.equal((await heartbeat({ origin: "https://evil.example", site: null })).status, 403)
    assert.equal((await heartbeat({ origin: null, site: null })).status, 403)
    assert.equal((await heartbeat({ site: "same-site" })).status, 403)
    assert.equal(await count(), 0)

    let calls = 0
    globalThis.__presenceThrottle = (action, perIp) => {
      calls++
      assert.equal(action, "presence")
      assert.equal(perIp.limit, 20)
      return calls > 2 ? "Too many attempts." : null
    }
    assert.equal((await heartbeat()).status, 200)
    assert.equal((await heartbeat()).status, 200)
    assert.equal((await heartbeat()).status, 429)
    assert.equal(await count(), 2)
  } finally {
    delete globalThis.__presenceThrottle
    delete globalThis.__presenceTestDb
  }
})

/* ------------------------------------------------------ order email retries */
await test("failed order emails record why, and the hourly job retries recent ones a few times", async () => {
  const originalFetch = globalThis.fetch
  const place = async () => {
    const cartId = await cartWith([[A.variant_id, 1]], { currency: "kes" })
    const cart = await lib.getCart(db, cartId)
    const reference = `retry_${cartId}`
    await lib.recordPendingPayment(db, { cartId, provider: "mpesa", reference, amountMinor: cart.totals.totalMinor, currency: "kes" })
    await lib.settlePayment(db, { provider: "mpesa", reference, status: "captured" })
    const placed = await lib.finalizePaidCart(db, { cartId, provider: "mpesa", reference, paidMinor: cart.totals.totalMinor, currency: "kes" })
    assert.equal(placed.ok, true, JSON.stringify(placed))
    return placed.orderId
  }
  const state = (orderId) => one(`SELECT status, error, attempts FROM order_notification WHERE order_id = ?1 AND event = 'order_placed'`, orderId)
  const config = { endpoint: "https://example.invalid/emails", token: "test", storeUrl: "https://example.invalid" }
  try {
    // The storefront without email credentials: recorded as failed, with the reason.
    const orderId = await place()
    assert.equal((await lib.notifyOrder(db, orderId, "order_placed", { storeUrl: "https://example.invalid" })).ok, false)
    assert.deepEqual({ ...(await state(orderId)) }, { status: "failed", error: "Email provider is not configured.", attempts: 1 })

    // Orders the job must leave alone: too many attempts, too old, cancelled.
    const exhausted = await place()
    const old = await place()
    const cancelled = await place()
    for (const id of [exhausted, old, cancelled]) await lib.notifyOrder(db, id, "order_placed", {})
    await db.prepare(`UPDATE order_notification SET attempts = ?2 WHERE order_id = ?1`).bind(exhausted, lib.ORDER_EMAIL_MAX_ATTEMPTS).run()
    await db.prepare(`UPDATE "order" SET created_at = '2000-01-01T00:00:00.000Z' WHERE id = ?1`).bind(old).run()
    await db.prepare(`UPDATE "order" SET status = 'cancelled' WHERE id = ?1`).bind(cancelled).run()

    const sentTo = []
    let failNext = true
    globalThis.fetch = async (_url, request) => {
      if (failNext) {
        failNext = false
        return new Response("busy", { status: 503 })
      }
      sentTo.push(JSON.parse(request.body).subject)
      return Response.json({ id: "retry-email" })
    }
    // First run: the provider is busy, so it fails again with that reason.
    let result = await lib.retryFailedOrderNotifications(db, config)
    assert.equal(result.failed >= 1, true)
    assert.deepEqual({ ...(await state(orderId)) }, { status: "failed", error: "Email provider returned 503.", attempts: 2 })
    // Next run succeeds, clears the error, and nothing is sent twice after that.
    result = await lib.retryFailedOrderNotifications(db, config)
    assert.equal((await state(orderId)).status, "sent")
    assert.equal((await state(orderId)).error, null)
    const sentCount = sentTo.length
    await lib.retryFailedOrderNotifications(db, config)
    assert.equal(sentTo.length, sentCount)
    for (const id of [exhausted, old, cancelled]) assert.equal((await state(id)).status, "failed", id)
  } finally {
    globalThis.fetch = originalFetch
  }
})

/* --------------------------------------------------------------- paystack */
const PAYSTACK_SECRET = "sk_test_integration0000000000000000"
async function paystackCart(currency = "kes") {
  const cartId = await cartWith([[A.variant_id, 1]], { currency })
  const cart = await lib.getCart(db, cartId)
  const reference = lib.paystack.paystackReference(lib.newId("card"))
  await lib.beginPaystackPayment(db, { cartId, reference, amountMinor: cart.totals.totalMinor, currency: cart.currency })
  return { cartId, cart, reference }
}
const tx = (reference, amountMinor, currency, status = "success") => ({ reference, status, amountMinor, currency, paidAt: null, channel: "card", card: null })
async function signed(body) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(PAYSTACK_SECRET), { name: "HMAC", hash: "SHA-512" }, false, ["sign"])
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)))].map((b) => b.toString(16).padStart(2, "0")).join("")
}

await test("Paystack webhook signatures are checked with HMAC-SHA512 of the secret key", async () => {
  const body = JSON.stringify({ event: "charge.success", data: { reference: "mr-x" } })
  const signature = await signed(body)
  assert.equal(await lib.paystack.verifyWebhookSignature(PAYSTACK_SECRET, body, signature), true)
  assert.equal(await lib.paystack.verifyWebhookSignature(PAYSTACK_SECRET, body, signature.toUpperCase()), true)
  assert.equal(await lib.paystack.verifyWebhookSignature(PAYSTACK_SECRET, body + " ", signature), false)
  assert.equal(await lib.paystack.verifyWebhookSignature("sk_test_other", body, signature), false)
  assert.equal(await lib.paystack.verifyWebhookSignature(PAYSTACK_SECRET, body, null), false)
  assert.equal(await lib.paystack.verifyWebhookSignature(PAYSTACK_SECRET, body, signature.slice(0, -2)), false)
  assert.match(lib.paystack.paystackReference("card_abc123"), /^mr-card-abc123$/)
})

await test("a verified Paystack payment becomes one captured order, however often it is confirmed", async () => {
  const { cartId, cart, reference } = await paystackCart("kes")
  const first = await lib.confirmPaystackTransaction(db, tx(reference, cart.totals.totalMinor, "kes"))
  assert.equal(first.ok, true, JSON.stringify(first))
  const again = await lib.confirmPaystackTransaction(db, tx(reference, cart.totals.totalMinor, "kes"))
  assert.equal(again.ok, true)
  assert.equal(again.orderId, first.orderId)
  const order = await one(`SELECT payment_status, total_minor, currency_code FROM "order" WHERE id = ?1`, first.orderId)
  assert.deepEqual({ ...order }, { payment_status: "captured", total_minor: cart.totals.totalMinor, currency_code: "kes" })
  const payments = await db.prepare(`SELECT provider, status, reference, order_id FROM payment WHERE cart_id = ?1`).bind(cartId).all()
  assert.equal(payments.results.length, 1)
  assert.deepEqual({ ...payments.results[0] }, { provider: "paystack", status: "captured", reference, order_id: first.orderId })
  assert.equal((await one(`SELECT COUNT(*) AS n FROM "order" WHERE id = ?1`, first.orderId)).n, 1)
})

await test("Paystack payments in the wrong amount or currency, unpaid or unknown, never become orders", async () => {
  const { cartId, cart, reference } = await paystackCart("usd")
  const orders = async () => (await one(`SELECT completed_order_id FROM cart WHERE id = ?1`, cartId)).completed_order_id
  assert.equal((await lib.confirmPaystackTransaction(db, tx(reference, cart.totals.totalMinor - 1, "usd"))).reason, "payment_mismatch")
  assert.equal((await lib.confirmPaystackTransaction(db, tx(reference, cart.totals.totalMinor + 500, "usd"))).reason, "payment_mismatch")
  assert.equal((await lib.confirmPaystackTransaction(db, tx(reference, cart.totals.totalMinor, "kes"))).reason, "payment_mismatch")
  assert.equal(await orders(), null)
  assert.equal((await one(`SELECT status FROM payment WHERE reference = ?1`, reference)).status, "pending")
  assert.equal((await lib.confirmPaystackTransaction(db, tx(reference, cart.totals.totalMinor, "usd", "ongoing"))).reason, "not_paid")
  assert.equal((await lib.confirmPaystackTransaction(db, tx("mr-not-ours", cart.totals.totalMinor, "usd"))).reason, "unknown_reference")
  assert.equal((await lib.confirmPaystackTransaction(db, tx(reference, cart.totals.totalMinor, "usd", "abandoned"))).reason, "not_paid")
  assert.equal((await one(`SELECT status FROM payment WHERE reference = ?1`, reference)).status, "failed")
  assert.equal(await orders(), null)

  // Growing the cart after starting payment: the old payment no longer covers it.
  const grown = await paystackCart("kes")
  await lib.addLine(db, grown.cartId, B.variant_id, 1, "kes")
  const result = await lib.confirmPaystackTransaction(db, tx(grown.reference, grown.cart.totals.totalMinor, "kes"))
  assert.equal(result.ok, false)
  assert.equal(result.reason, "amount_mismatch")
})

await test("a GBP cart moved to KES for a card payment is re-priced and paid in KES", async () => {
  await db.prepare(`INSERT OR REPLACE INTO fx_rate (currency_code, rate, fetched_at) VALUES ('gbp', 0.8, '2026-01-01T00:00:00Z')`).run()
  const cartId = await cartWith([[A.variant_id, 1]], { currency: "gbp" })
  await lib.repriceCart(db, cartId, "kes")
  const cart = await lib.getCart(db, cartId)
  assert.equal(cart.currency, "kes")
  const reference = lib.paystack.paystackReference(lib.newId("card"))
  await lib.beginPaystackPayment(db, { cartId, reference, amountMinor: cart.totals.totalMinor, currency: "kes" })
  const result = await lib.confirmPaystackTransaction(db, tx(reference, cart.totals.totalMinor, "kes"))
  assert.equal(result.ok, true, JSON.stringify(result))
  const order = await one(`SELECT total_minor, currency_code FROM "order" WHERE id = ?1`, result.orderId)
  assert.deepEqual({ ...order }, { total_minor: cart.totals.totalMinor, currency_code: "kes" })
})

await test("paid Lulu-shipped orders wait for printing until a print job is sent", async () => {
  const cartId = await cartWith([[A.variant_id, 1]], { currency: "kes", shippingOptionId: "lulu-mail" })
  const cart = await lib.getCart(db, cartId)
  const reference = lib.paystack.paystackReference(lib.newId("card"))
  await lib.beginPaystackPayment(db, { cartId, reference, amountMinor: cart.totals.totalMinor, currency: "kes" })
  const { orderId } = await lib.confirmPaystackTransaction(db, tx(reference, cart.totals.totalMinor, "kes"))
  const waiting = async () => (await lib.listOrdersAwaitingLulu(db)).some((order) => order.id === orderId)
  assert.equal(await waiting(), true)
  const suggestion = await lib.suggestLuluPrintJob(db, orderId)
  assert.equal(suggestion.shippingLevel, "MAIL")
  assert.equal(suggestion.lineItems.length, 1)
  await lib.insertLuluPrintJob(db, lib.newId("lulu"), orderId, 990001, "MAIL")
  assert.equal(await waiting(), false)
  await lib.updateLuluPrintJobStatus(db, 990001, "REJECTED")
  assert.equal(await waiting(), true)
})

await test("a linked publication supplies Lulu's quote lines and the print files, one product each", async () => {
  const productOf = async (variant) => (await one(`SELECT product_id FROM variant WHERE id = ?1`, variant)).product_id
  const [productA, productB] = [await productOf(A.variant_id), await productOf(B.variant_id)]
  await db.prepare(`DELETE FROM publication WHERE product_id IN (?1, ?2)`).bind(productA, productB).run()
  const cartId = await cartWith([[A.variant_id, 2]])
  assert.equal(await lib.luluCartLines(db, cartId), null)

  const id = await lib.savePublication(db, null, {
    title: "Print edition", productId: productA, coverUrl: "https://media.example/print/c.pdf",
    interiorUrl: "https://media.example/print/i.pdf", podPackageId: "0583X0827.BW.STD.SS.060UC444.MXX", pageCount: 44,
  })
  assert.deepEqual(await lib.luluCartLines(db, cartId), [{ pod_package_id: "0583X0827.BW.STD.SS.060UC444.MXX", page_count: 44, quantity: 2 }])
  await assert.rejects(
    lib.savePublication(db, null, { title: "Twin", productId: productA, coverUrl: null, interiorUrl: null, podPackageId: null, pageCount: null }),
    /already linked/
  )

  // A cart with a second book that has no publication cannot be quoted as one parcel.
  await lib.addLine(db, cartId, B.variant_id, 1, "usd")
  assert.equal(await lib.luluCartLines(db, cartId), null)
  assert.equal(await lib.deletePublication(db, id), true)
})

await test("a shipping rate set in KES is converted from KES for a USD cart", async () => {
  await db.prepare(`INSERT OR REPLACE INTO fx_rate (currency_code, rate, fetched_at) VALUES ('kes', 130, '2026-01-01T00:00:00Z')`).run()
  const express = (await lib.listShippingOptions(db, { countryCode: "ke", currency: "usd", subtotalMinor: 0, countyCode: "nairobi" }))
    .find((option) => option.id === "express-kenya")
  assert.equal(express.amountMinor, Math.ceil(50000 / 130))
})

await test("outside East Africa only Maktabah Ruhayn titles can be sent", async () => {
  await db.prepare(`UPDATE book SET publisher = 'Darussalam' WHERE product_id = (SELECT product_id FROM variant WHERE id = ?1)`).bind(A.variant_id).run()
  await db.prepare(`UPDATE book SET publisher = ' maktabah ruhayn ' WHERE product_id = (SELECT product_id FROM variant WHERE id = ?1)`).bind(B.variant_id).run()
  assert.equal(await lib.variantShipsTo(db, A.variant_id, "ke"), true)
  assert.equal(await lib.variantShipsTo(db, A.variant_id, "gb"), false)
  assert.equal(await lib.variantShipsTo(db, B.variant_id, "gb"), true)
  const cartId = await cartWith([[A.variant_id, 1], [B.variant_id, 1]])
  const blocked = await lib.cartTitlesNotShippingTo(db, cartId, "gb")
  assert.equal(blocked.length, 1)
  assert.deepEqual(await lib.cartTitlesNotShippingTo(db, cartId, "ug"), [])
})

await test("a card payment cannot start while an M-Pesa prompt is in flight for the cart", async () => {
  const cartId = await cartWith([[A.variant_id, 1]], { currency: "kes" })
  const attempt = await lib.beginMpesaCheckout(db, cartId, "254712345678")
  assert.ok(attempt)
  await assert.rejects(
    lib.beginPaystackPayment(db, { cartId, reference: "mr-blocked", amountMinor: 100, currency: "kes" }),
    /M-Pesa payment is being processed/
  )
})

await test("the Paystack webhook needs a valid signature, verifies with Paystack and places the order once", async () => {
  const originalFetch = globalThis.fetch
  globalThis.__paystackTestDb = db
  globalThis.__paystackSecret = PAYSTACK_SECRET
  globalThis.__paystackNotified = []
  try {
    const { cart, reference } = await paystackCart("kes")
    let paidMinor = cart.totals.totalMinor
    let verified = 0
    globalThis.fetch = async (url, init) => {
      assert.equal(url, `https://api.paystack.co/transaction/verify/${reference}`)
      assert.equal(init.headers.Authorization, `Bearer ${PAYSTACK_SECRET}`)
      verified++
      return Response.json({ status: true, data: { reference, status: "success", amount: paidMinor, currency: "KES", channel: "card" } })
    }
    const post = async (body, signature) => paystackWebhook.POST(new Request("https://shop.example/api/paystack/webhook", {
      method: "POST",
      body,
      headers: signature ? { "x-paystack-signature": signature } : {},
    }))
    const body = JSON.stringify({ event: "charge.success", data: { reference, amount: 1 } })
    assert.equal((await post(body, null)).status, 401)
    assert.equal((await post(body, "00".repeat(64))).status, 401)
    assert.equal(verified, 0)

    // The webhook's own amount is ignored; Paystack's verification decides.
    assert.equal((await post(body, await signed(body))).status, 200)
    assert.equal((await post(body, await signed(body))).status, 200)
    assert.equal(verified, 2)
    assert.equal(globalThis.__paystackNotified.length, 2)
    assert.equal(new Set(globalThis.__paystackNotified).size, 1)
    const order = await one(`SELECT COUNT(*) AS n FROM payment WHERE reference = ?1 AND status = 'captured' AND order_id IS NOT NULL`, reference)
    assert.equal(order.n, 1)

    // Other events are acknowledged and ignored; a failing verification asks Paystack to retry.
    const other = JSON.stringify({ event: "transfer.success", data: { reference } })
    assert.equal((await post(other, await signed(other))).status, 200)
    const second = await paystackCart("kes")
    paidMinor = 1
    globalThis.fetch = async () => new Response("down", { status: 502 })
    const retry = JSON.stringify({ event: "charge.success", data: { reference: second.reference } })
    assert.equal((await post(retry, await signed(retry))).status, 503)
    assert.equal((await one(`SELECT completed_order_id FROM cart WHERE id = ?1`, second.cartId)).completed_order_id, null)

    globalThis.__paystackSecret = null
    assert.equal((await post(body, await signed(body))).status, 503)
  } finally {
    globalThis.fetch = originalFetch
    delete globalThis.__paystackTestDb
    delete globalThis.__paystackSecret
    delete globalThis.__paystackNotified
  }
})

/* --------------------------------------------------------- password reset */
await test("password reset links: hashed, one hour, single use, latest only, three an hour", async () => {
  const email = `reset_${Date.now()}@x.com`
  const created = await lib.createCustomer(db, { email, password: "old-password-1" })
  const id = created.customerId
  assert.deepEqual(await lib.createPasswordReset(db, `nobody_${Date.now()}@x.com`), { ok: false, reason: "no_account" })

  const first = await lib.createPasswordReset(db, email.toUpperCase(), "iphash")
  assert.equal(first.ok, true)
  assert.match(first.token, /^[0-9a-f]{64}$/)
  assert.equal((await one(`SELECT COUNT(*) AS n FROM password_reset WHERE token_hash = ?1`, first.token)).n, 0, "raw token stored")
  assert.equal((await one(`SELECT ip_hash FROM password_reset WHERE customer_id = ?1`, id)).ip_hash, "iphash")
  assert.deepEqual(await lib.checkPasswordResetToken(db, first.token), { ok: true, customerId: id })
  assert.deepEqual(await lib.checkPasswordResetToken(db, "nope"), { ok: false, reason: "invalid" })
  assert.deepEqual(await lib.checkPasswordResetToken(db, "0".repeat(64)), { ok: false, reason: "invalid" })

  // A newer link retires the older one.
  const second = await lib.createPasswordReset(db, email)
  assert.equal((await lib.checkPasswordResetToken(db, first.token)).ok, false)
  const third = await lib.createPasswordReset(db, email)
  assert.deepEqual(await lib.createPasswordReset(db, email), { ok: false, reason: "rate_limited" })
  assert.equal((await lib.checkPasswordResetToken(db, second.token)).ok, false)

  // Expired links are refused.
  await db.prepare(`UPDATE password_reset SET expires_at = '2000-01-01T00:00:00.000Z' WHERE customer_id = ?1`).bind(id).run()
  assert.deepEqual(await lib.checkPasswordResetToken(db, third.token), { ok: false, reason: "expired" })
  assert.equal((await lib.resetPasswordWithToken(db, third.token, "new-password-1")).reason, "expired")

  // After an hour a fresh link can be asked for, and it works exactly once.
  await db.prepare(`UPDATE password_reset SET created_at = '2000-01-01T00:00:00.000Z' WHERE customer_id = ?1`).bind(id).run()
  const live = await lib.createPasswordReset(db, email)
  assert.equal((await lib.resetPasswordWithToken(db, live.token, "short")).reason, "weak")
  assert.equal((await lib.checkPasswordResetToken(db, live.token)).ok, true, "a weak password must not use the link up")
  const [a, b] = await Promise.all([
    lib.resetPasswordWithToken(db, live.token, "new-password-1"),
    lib.resetPasswordWithToken(db, live.token, "new-password-2"),
  ])
  assert.equal([a, b].filter((r) => r.ok).length, 1, "a link resets once")
  assert.deepEqual(await lib.checkPasswordResetToken(db, live.token), { ok: false, reason: "used" })
  const winner = a.ok ? "new-password-1" : "new-password-2"
  const row = await lib.findCustomerByEmail(db, email)
  assert.equal(await lib.verifyPassword(winner, row.password_hash), true)
  assert.equal(await lib.verifyPassword("old-password-1", row.password_hash), false)
})

await test("resetting a password signs every session out and verifies the address", async () => {
  const email = `reset_sessions_${Date.now()}@x.com`
  const { customerId } = await lib.createCustomer(db, { email, password: "old-password-1" })
  const s1 = await lib.createSession(db, customerId)
  const s2 = await lib.createSession(db, customerId)
  assert.ok(await lib.customerForSession(db, s1))
  const link = await lib.createPasswordReset(db, email)
  assert.equal((await lib.resetPasswordWithToken(db, link.token, "brand-new-pass")).ok, true)
  assert.equal(await lib.customerForSession(db, s1), null)
  assert.equal(await lib.customerForSession(db, s2), null)
  assert.ok((await one(`SELECT email_verified_at FROM customer WHERE id = ?1`, customerId)).email_verified_at)

  // A link for an address the account no longer has does nothing.
  const other = await lib.createPasswordReset(db, email)
  await db.prepare(`UPDATE password_reset SET created_at = '2000-01-01T00:00:00.000Z' WHERE customer_id = ?1`).bind(customerId).run()
  await db.prepare(`UPDATE customer SET email = ?2 WHERE id = ?1`).bind(customerId, `moved_${Date.now()}@x.com`).run()
  assert.deepEqual(await lib.checkPasswordResetToken(db, other.token), { ok: false, reason: "invalid" })
})

await test("changing a password needs the current one and keeps only this session", async () => {
  const email = `change_${Date.now()}@x.com`
  const { customerId } = await lib.createCustomer(db, { email, password: "old-password-1" })
  const mine = await lib.createSession(db, customerId)
  const elsewhere = await lib.createSession(db, customerId)
  const link = await lib.createPasswordReset(db, email)
  assert.equal((await lib.changePassword(db, customerId, { current: "wrong-password", next: "new-password-1", keepSessionToken: mine })).ok, false)
  assert.equal((await lib.changePassword(db, customerId, { current: "old-password-1", next: "short", keepSessionToken: mine })).ok, false)
  assert.ok(await lib.customerForSession(db, elsewhere), "a refused change must not sign anyone out")
  assert.deepEqual(await lib.changePassword(db, customerId, { current: "old-password-1", next: "new-password-1", keepSessionToken: mine }), { ok: true })
  assert.ok(await lib.customerForSession(db, mine))
  assert.equal(await lib.customerForSession(db, elsewhere), null)
  assert.equal((await lib.checkPasswordResetToken(db, link.token)).ok, false, "outstanding reset links stop working")
  assert.equal(await lib.verifyPassword("new-password-1", (await lib.findCustomerByEmail(db, email)).password_hash), true)
})

await test("the reset email carries one working link, and unknown addresses send nothing", async () => {
  const originalFetch = globalThis.fetch
  const email = `reset_mail_${Date.now()}@x.com`
  await lib.createCustomer(db, { email, password: "old-password-1", firstName: "Halima" })
  const config = { endpoint: "https://example.invalid/emails", token: "test", storeUrl: "https://example.invalid" }
  let sent = 0
  let token
  try {
    globalThis.fetch = async (_url, request) => {
      sent++
      const body = JSON.parse(request.body)
      token = /\/account\/reset\?token=([0-9a-f]{64})/.exec(body.text)?.[1]
      assert.ok(token)
      assert.ok(body.html.includes(`href="https://example.invalid/account/reset?token=${token}"`))
      assert.ok(body.html.includes("Halima"))
      assert.deepEqual(body.to, [email])
      return Response.json({ id: "reset-email" })
    }
    assert.deepEqual(await lib.sendPasswordResetEmail(db, `ghost_${Date.now()}@x.com`, config), { ok: false, reason: "no_account" })
    assert.equal(sent, 0)
    assert.deepEqual(await lib.sendPasswordResetEmail(db, email, { ...config, token: "" }), { ok: false, reason: "not_configured" })
    assert.deepEqual(await lib.sendPasswordResetEmail(db, email, config), { ok: true })
    assert.equal(sent, 1)
    assert.equal((await one(`SELECT status FROM email_log WHERE template = 'password_reset' AND provider_id = 'reset-email'`)).status, "sent")
    assert.equal((await lib.checkPasswordResetToken(db, token)).ok, true)
  } finally {
    globalThis.fetch = originalFetch
  }
})

/* -------------------------------------------------------------- dashboard */
await test("dashboard sales count paid orders only, per currency, and every figure agrees", async () => {
  const today = new Date().toISOString().slice(0, 10)
  const since = new Date(Date.now() - 13 * 86_400_000).toISOString().slice(0, 10)
  const summary = () => lib.salesSummary(db, { currency: "kes", sinceDay: since, untilDay: today })
  const paid = async (currency) => {
    const cartId = await cartWith([[A.variant_id, 1]], { currency })
    const cart = await lib.getCart(db, cartId)
    const reference = `dash_${cartId}`
    await lib.recordPendingPayment(db, { cartId, provider: "mpesa", reference, amountMinor: cart.totals.totalMinor, currency })
    await lib.settlePayment(db, { provider: "mpesa", reference, status: "captured" })
    const placed = await lib.finalizePaidCart(db, { cartId, provider: "mpesa", reference, paidMinor: cart.totals.totalMinor, currency })
    assert.equal(placed.ok, true, JSON.stringify(placed))
    return { id: placed.orderId, total: cart.totals.totalMinor, display: placed.displayId }
  }
  const before = await summary()

  const kept = await paid("kes")
  const cancelled = await paid("kes")
  const refunded = await paid("kes")
  const deleted = await paid("kes")
  const dollars = await paid("usd")
  await db.prepare(`UPDATE "order" SET status = 'cancelled' WHERE id = ?1`).bind(cancelled.id).run()
  await db.prepare(`UPDATE "order" SET payment_status = 'refunded' WHERE id = ?1`).bind(refunded.id).run()
  await db.prepare(`DELETE FROM "order" WHERE id = ?1`).bind(deleted.id).run()
  const after = await summary()

  assert.equal(after.revenueMinor - before.revenueMinor, kept.total, "only the paid, active KES order adds to the KES total")
  assert.equal(after.paidOrders - before.paidOrders, 1)
  assert.equal(after.averageMinor, Math.round(after.revenueMinor / after.paidOrders))
  assert.equal(after.recentMinor - before.recentMinor, kept.total)
  assert.equal(after.daily.length, 14)
  assert.equal(after.daily.at(-1).day, today)
  assert.equal(after.daily.reduce((sum, d) => sum + d.revenueMinor, 0), after.recentMinor)
  assert.ok(after.countedDisplayIds.includes(kept.display))
  for (const gone of [cancelled, refunded, deleted, dollars]) assert.ok(!after.countedDisplayIds.includes(gone.display))
  const usdBefore = before.other.find((o) => o.currency === "usd") || { revenueMinor: 0, orders: 0 }
  const usdAfter = after.other.find((o) => o.currency === "usd")
  assert.equal(usdAfter.revenueMinor - usdBefore.revenueMinor, dollars.total, "USD is reported apart, not added to KES")
  assert.equal(usdAfter.orders - usdBefore.orders, 1)
  assert.ok(!after.other.some((o) => o.currency === "kes"))

  // The figure matches the same rows the Orders list shows.
  const listed = await one(`SELECT COALESCE(SUM(total_minor), 0) AS total, COUNT(*) AS n FROM "order" WHERE currency_code = 'kes' AND payment_status = 'captured' AND status != 'cancelled'`)
  assert.equal(after.revenueMinor, listed.total)
  assert.equal(after.paidOrders, listed.n)
})

/* ----------------------------------------------------------- card content */
await test("every Ta'aruf card has a unique, stable id and complete text", async () => {
  const { readFileSync } = await import("node:fs")
  const decks = JSON.parse(readFileSync(path.join(root, "apps/storefront/src/lib/taaruf-cards/cards.json"), "utf8"))
  for (const deck of ["him", "her"]) {
    const ids = decks[deck].map((c) => c.id)
    assert.equal(new Set(ids).size, ids.length, `${deck}: duplicate ids`)
    for (const c of decks[deck]) {
      assert.ok(Number.isSafeInteger(c.id) && c.id > 0, `${deck}: bad id`)
      for (const field of ["s", "q", "w", "t"]) assert.ok(typeof c[field] === "string" && c[field].trim(), `${deck} #${c.id}: missing ${field}`)
    }
  }
  const all = [...decks.him, ...decks.her]
  const text = all.map((c) => `${c.q} ${c.t}`).join(" ")
  assert.ok(!/Kenyan law/.test(text), "no Kenya-specific law")
  assert.ok(!all.some((c) => c.q === "When something I do upsets you, how will you tell me?" || c.q === "What conditions do I want in the contract?"))
  // First-edition cards keep their number as their id, so saved progress still points at the same question.
  assert.equal(decks.him.find((c) => c.id === 1).q.startsWith("Is she free to marry"), true)
  assert.equal(decks.her.find((c) => c.id === 1).q.startsWith("Are you married now"), true)
  assert.equal(decks.him.length, 84)
  assert.equal(decks.her.length, 83)
  assert.equal(decks.him[0].s, "Ask yourself first")
  // Only the woman has a wali: nothing may suggest the man has one.
  for (const c of all) {
    for (const field of ["q", "w", "t"]) {
      assert.ok(!/\bwali to wali\b|\bwalis\b|\bhis wali\b/i.test(c[field]), `#${c.id}: ${c[field]}`)
    }
  }
  for (const c of decks.him) {
    for (const field of ["q", "w", "t"]) assert.ok(!/\b(your|the) wali\b/i.test(c[field]), `him #${c.id}: ${c[field]}`)
  }
})

await test("the Ta'aruf products state the second edition's card counts", async () => {
  const row = (id) => one(`SELECT subtitle, description_html FROM product WHERE id = ?1`, id)
  assert.match((await row("prd_taaruf-cards-for-him")).subtitle, /^84 questions/)
  assert.match((await row("prd_taaruf-cards-for-her")).subtitle, /^83 questions/)
  assert.match((await row("prd_taaruf-cards-bundle")).subtitle, /167 questions/)
  assert.match((await row("prd_taaruf-cards-bundle")).description_html, /84 questions for him and 83 for her/)
  for (const id of ["prd_taaruf-cards-for-him", "prd_taaruf-cards-for-her", "prd_taaruf-cards-bundle"]) {
    const { subtitle, description_html } = await row(id)
    assert.ok(!/\b(66|68|134)\b/.test(subtitle + description_html), id)
  }
})


await esbuild.build({
  entryPoints: [path.join(root, "apps/storefront/src/app/api/library/[handle]/file/route.ts")],
  bundle: true,
  format: "esm",
  platform: "neutral",
  outfile: path.join(work, "library-file-route.mjs"),
  plugins: [{
    name: "library-route-test-bindings",
    setup(build) {
      build.onResolve({ filter: /^@\/lib\/library-files$/ }, () => ({ path: path.join(root, "apps/storefront/src/lib/library-files.ts") }))
      build.onResolve({ filter: /^(?:@\/lib\/(?:db|auth|rate-limit)|@opennextjs\/cloudflare)$/ }, (args) => ({ path: args.path, namespace: "library-test" }))
      build.onLoad({ filter: /.*/, namespace: "library-test" }, (args) => ({
        contents: {
          "@/lib/db": `export async function db() { return globalThis.__libraryTestDb }`,
          "@/lib/auth": `export async function getCustomer() { return globalThis.__libraryTestCustomer || null }`,
          "@/lib/rate-limit": `export const LIMITS = { libraryFile: { ip: {}, key: {} } }
            export async function throttle(action) { globalThis.__libraryThrottled = (globalThis.__libraryThrottled || 0) + 1; return null }`,
          "@opennextjs/cloudflare": `export async function getCloudflareContext() { return { env: { LIBRARY: globalThis.__libraryTestBucket } } }`,
        }[args.path],
        loader: "js",
      }))
    },
  }],
  logLevel: "warning",
})
const libraryFileRoute = await import(path.join(work, "library-file-route.mjs"))

await test("the Digital Products library follows paid orders, like Ta'aruf Cards", async () => {
  const stamp = Date.now()
  const email = `library_${stamp}@x.com`
  const owner = await lib.createCustomer(db, { email, password: "password-library" })
  const other = await lib.createCustomer(db, { email: `library_other_${stamp}@x.com`, password: "password-other" })
  await db.prepare(`UPDATE variant SET delivery_type = 'digital', digital_file_url = 'library:library/abc-book.pdf' WHERE product_id = ?1`).bind(B.product_id).run()
  try {
    assert.equal(await lib.hasLibrary(db, owner.customerId), false)
    // A guest order under the owner's email waits for verification.
    const guestOrder = await paidCardOrder(B.variant_id, { customerId: null, email: email.toUpperCase() })
    let library = await lib.getLibrary(db, owner.customerId)
    assert.deepEqual(library.items, [])
    assert.deepEqual(library.awaiting.map((i) => i.handle), [B.handle])
    assert.equal(await lib.hasLibrary(db, owner.customerId), true)
    assert.equal(await lib.getOwnedLibraryItem(db, owner.customerId, B.handle), null)

    const link = await lib.createEmailVerification(db, owner.customerId)
    assert.equal((await lib.verifyEmailToken(db, link.token)).ok, true)
    library = await lib.getLibrary(db, owner.customerId)
    assert.deepEqual(library.items.map((i) => [i.handle, i.format]), [[B.handle, "pdf"]])
    assert.deepEqual(library.awaiting, [])
    const item = await lib.getOwnedLibraryItem(db, owner.customerId, B.handle)
    assert.equal(item.productId, B.product_id)
    assert.equal((await lib.getOwnedLibraryItem(db, owner.customerId, B.product_id)).handle, B.handle)
    assert.equal(await lib.getOwnedLibraryItem(db, other.customerId, B.handle), null)
    assert.equal(await lib.digitalItemsInOrder(db, guestOrder), 1)

    // Reading state keeps only clean values.
    const saved = await lib.saveReadingState(db, owner.customerId, B.product_id, {
      location: "12",
      percent: 140,
      bookmarks: [{ location: "3", label: "Ch 1" }, { location: "3" }, { nope: 1 }, "x", { location: "x".repeat(400) }],
    })
    assert.equal(saved.percent, 100)
    assert.deepEqual(saved.bookmarks.map((b) => b.location), ["3"])
    assert.deepEqual((await lib.getReadingState(db, owner.customerId, B.product_id)).location, "12")
    assert.equal((await lib.getLibrary(db, owner.customerId)).items[0].percent, 100)

    // Cancelling or deleting the order ends access at once.
    await db.prepare(`UPDATE "order" SET status = 'cancelled' WHERE id = ?1`).bind(guestOrder).run()
    assert.equal(await lib.getOwnedLibraryItem(db, owner.customerId, B.handle), null)
    assert.equal(await lib.hasLibrary(db, owner.customerId), false)
    await db.prepare(`UPDATE "order" SET status = 'pending' WHERE id = ?1`).bind(guestOrder).run()
    assert.ok(await lib.getOwnedLibraryItem(db, owner.customerId, B.handle))
    await db.prepare(`DELETE FROM order_item WHERE order_id = ?1`).bind(guestOrder).run()
    assert.equal(await lib.getOwnedLibraryItem(db, owner.customerId, B.handle), null)
  } finally {
    await db.prepare(`UPDATE variant SET delivery_type = 'physical', digital_file_url = NULL WHERE product_id = ?1`).bind(B.product_id).run()
  }
})

await test("one book sells a printed and a digital format side by side", async () => {
  const stamp = Date.now()
  const owner = await lib.createCustomer(db, { email: `formats_${stamp}@x.com`, password: "password-formats" })
  const ebook = `var_ebook_${stamp}`
  // An eBook format on B's product, priced like its print edition.
  await db.batch([
    db.prepare(
      `INSERT INTO variant (id, product_id, title, option_value, system_sku, manage_inventory, rank, delivery_type, digital_file_url)
       VALUES (?1, ?2, 'eBook', 'eBook', ?3, 0, 9, 'digital', 'library:library/formats-book.epub')`
    ).bind(ebook, B.product_id, `SKU-${ebook}`),
    db.prepare(
      `INSERT INTO variant_price (variant_id, currency_code, kind, amount_minor)
       SELECT ?1, currency_code, kind, amount_minor FROM variant_price WHERE variant_id = ?2 AND price_list_id IS NULL`
    ).bind(ebook, B.variant_id),
  ])
  try {
    // A third delivery kind is refused by the database.
    await assert.rejects(db.prepare(`UPDATE variant SET delivery_type = 'both' WHERE id = ?1`).bind(ebook).run())

    // The print edition ships; the eBook does not, and sells anywhere.
    const shipped = await lib.getCart(db, await cartWith([[B.variant_id, 1]], { currency: "kes" }))
    assert.equal(shipped.requiresShipping, true)
    const digitalOnly = await lib.getCart(db, await cartWith([[ebook, 1]], { currency: "kes" }))
    assert.equal(digitalOnly.requiresShipping, false)
    assert.equal(digitalOnly.lines[0].deliveryType, "digital")
    const mixed = await lib.getCart(db, await cartWith([[B.variant_id, 1], [ebook, 1]], { currency: "kes" }))
    assert.equal(mixed.requiresShipping, true)
    assert.equal(await lib.variantShipsTo(db, ebook, "us"), true)

    // Buying the print edition puts nothing in the library.
    const printOrder = await paidCardOrder(B.variant_id, { customerId: owner.customerId, email: `formats_${stamp}@x.com` }).catch(() => null)
    if (printOrder) assert.equal(await lib.hasLibrary(db, owner.customerId), false)

    // Buying the eBook does; the order line remembers what was bought.
    const ebookOrder = await paidCardOrder(ebook, { customerId: owner.customerId, email: `formats_${stamp}@x.com` })
    const line = await one(`SELECT product_id, delivery_type FROM order_item WHERE order_id = ?1`, ebookOrder)
    assert.deepEqual([line.product_id, line.delivery_type], [B.product_id, "digital"])
    const item = await lib.getOwnedLibraryItem(db, owner.customerId, B.handle)
    assert.deepEqual([item.format, item.fileUrl], ["epub", "library:library/formats-book.epub"])
    assert.equal(await lib.digitalItemsInOrder(db, ebookOrder), 1)

    // The order summary carries each item's delivery type, so a paid digital-only
    // order reads as complete rather than stuck on "processing".
    const summary = await lib.getOrder(db, ebookOrder)
    assert.deepEqual(summary.items.map((i) => i.deliveryType), ["digital"])
    assert.equal(summary.paymentStatus, "captured")

    // Removing the eBook format later does not take the book away from its buyer.
    await db.prepare(`DELETE FROM variant WHERE id = ?1`).bind(ebook).run()
    assert.ok(await lib.getOwnedLibraryItem(db, owner.customerId, B.handle), "still owned after the format was removed")

    // Editing the catalogue never turns a print purchase into a digital one.
    await db.prepare(`UPDATE order_item SET delivery_type = 'physical' WHERE order_id = ?1`).bind(ebookOrder).run()
    assert.equal(await lib.getOwnedLibraryItem(db, owner.customerId, B.handle), null)
  } finally {
    await db.prepare(`DELETE FROM variant WHERE id = ?1`).bind(ebook).run()
  }
})

await test("library files reach only their signed-in owner, through the reader", async () => {
  const stamp = Date.now()
  const email = `library_file_${stamp}@x.com`
  const owner = await lib.createCustomer(db, { email, password: "password-library" })
  const stranger = await lib.createCustomer(db, { email: `library_stranger_${stamp}@x.com`, password: "password-other" })
  const bytes = new TextEncoder().encode("%PDF-1.7 0123456789")
  globalThis.__libraryTestDb = db
  globalThis.__libraryTestBucket = {
    async head(key) {
      return key === "library/abc-book.pdf" ? { size: bytes.length, httpMetadata: { contentType: "application/pdf" } } : null
    },
    async get(key, options) {
      if (key !== "library/abc-book.pdf") return null
      const r = options?.range
      const slice = r ? ("suffix" in r ? bytes.slice(bytes.length - r.suffix) : bytes.slice(r.offset, r.offset + (r.length ?? bytes.length))) : bytes
      return { body: new Response(slice).body, size: bytes.length }
    },
  }
  await db.prepare(`UPDATE variant SET delivery_type = 'digital', digital_file_url = 'library:library/abc-book.pdf' WHERE product_id = ?1`).bind(B.product_id).run()
  const get = (headers = {}) =>
    libraryFileRoute.GET(new Request(`https://example.invalid/api/library/${B.handle}/file`, { headers }), { params: Promise.resolve({ handle: B.handle }) })
  try {
    const orderId = await paidCardOrder(B.variant_id, { customerId: owner.customerId, email })
    const fetchHeaders = { "sec-fetch-site": "same-origin", "sec-fetch-dest": "empty" }

    globalThis.__libraryTestCustomer = null
    assert.equal((await get(fetchHeaders)).status, 401)
    globalThis.__libraryTestCustomer = { id: stranger.customerId }
    assert.equal((await get(fetchHeaders)).status, 404)

    globalThis.__libraryTestCustomer = { id: owner.customerId }
    const ok = await get(fetchHeaders)
    assert.equal(ok.status, 200)
    assert.equal(await ok.text(), "%PDF-1.7 0123456789")
    assert.match(ok.headers.get("cache-control"), /no-store/)
    assert.equal(ok.headers.get("content-disposition"), "inline")
    assert.equal(ok.headers.get("cross-origin-resource-policy"), "same-origin")

    const part = await get({ ...fetchHeaders, range: "bytes=2-5" })
    assert.equal(part.status, 206)
    assert.equal(part.headers.get("content-range"), `bytes 2-5/${bytes.length}`)
    assert.equal(await part.text(), "DF-1")
    assert.equal((await get({ ...fetchHeaders, range: "bytes=999-" })).status, 416)

    // Pasting the address into a tab, framing it, or another site asking: refused.
    assert.equal((await get({ "sec-fetch-site": "same-origin", "sec-fetch-dest": "document" })).status, 403)
    assert.equal((await get({ "sec-fetch-site": "same-origin", "sec-fetch-dest": "iframe" })).status, 403)
    assert.equal((await get({ "sec-fetch-site": "cross-site", "sec-fetch-dest": "empty" })).status, 403)

    // A refunded order closes the file too.
    await db.prepare(`UPDATE "order" SET payment_status = 'refunded' WHERE id = ?1`).bind(orderId).run()
    assert.equal((await get(fetchHeaders)).status, 404)
  } finally {
    delete globalThis.__libraryTestDb
    delete globalThis.__libraryTestBucket
    delete globalThis.__libraryTestCustomer
    await db.prepare(`UPDATE variant SET delivery_type = 'physical', digital_file_url = NULL WHERE product_id = ?1`).bind(B.product_id).run()
  }
})

/* ---------------------------------------------------------- reading lists */
await test("a reading list shows only published books, in order, with their notes", async () => {
  const slug = `t-list-${Date.now()}`
  const id = await lib.saveReadingList(db, {
    slug,
    title: "Reading before your nikah",
    curatorName: "Shaykh Test",
    curatorNote: "Read these together.",
    status: "draft",
    items: [
      { productId: B.product_id, note: "Start here." },
      { productId: A.product_id },
      { productId: A.product_id, note: "duplicate is dropped" },
    ],
  })
  try {
    // Drafts are not on the shop.
    assert.equal(await lib.getReadingList(db, slug), null)
    await lib.saveReadingList(
      db,
      { slug, title: "Reading before your nikah", curatorName: "Shaykh Test", status: "published", items: [{ productId: B.product_id, note: "Start here." }, { productId: A.product_id }] },
      id
    )
    const list = await lib.getReadingList(db, slug, "usd")
    assert.deepEqual(list.books.map((b) => b.handle), [B.handle, A.handle])
    assert.equal(list.books[0].note, "Start here.")
    assert.equal(list.curatorName, "Shaykh Test")
    assert.ok(list.books[0].priceMinor > 0)

    // A book taken off sale drops out of the list without being removed from it.
    await db.prepare(`UPDATE product SET status = 'draft' WHERE id = ?1`).bind(A.product_id).run()
    try {
      assert.deepEqual((await lib.getReadingList(db, slug)).books.map((b) => b.handle), [B.handle])
      assert.equal((await lib.getReadingListForAdmin(db, id)).items.length, 2)
      // The by-handle lookup Arruhayn uses never returns a draft.
      const { books } = await lib.listBooks(db, { handle: [A.handle, B.handle] })
      assert.deepEqual(books.map((b) => b.handle), [B.handle])
    } finally {
      await db.prepare(`UPDATE product SET status = 'published' WHERE id = ?1`).bind(A.product_id).run()
    }

    // Links are unique and well formed.
    await assert.rejects(lib.saveReadingList(db, { slug, title: "Copy", items: [] }), /already uses/)
    await assert.rejects(lib.saveReadingList(db, { slug: "Bad Link!", title: "x", items: [] }), /lowercase/)
    await assert.rejects(lib.saveReadingList(db, { slug: `${slug}-x`, title: "x", items: [{ productId: "nope" }] }), /could not be found/)
  } finally {
    await lib.deleteReadingList(db, id)
  }
  assert.equal(await one(`SELECT COUNT(*) AS n FROM reading_list_item WHERE list_id = ?1`, id).then((r) => r.n), 0)
})

/* ------------------------------------------------------------- throttling */
await test("the rate limiter counts per key and blocks past the limit", async () => {
  const key = `t_${Date.now()}`
  const hits = []
  for (let i = 0; i < 6; i++) hits.push((await lib.hitRateLimit(db, key, 5, 600)).allowed)
  assert.deepEqual(hits, [true, true, true, true, true, false])
  assert.equal((await lib.hitRateLimit(db, `${key}_other`, 5, 600)).allowed, true)
})

await proxy.dispose()
console.log(`\n${passed} passed${process.exitCode ? ", some FAILED" : ""}`)
