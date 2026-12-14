import assert from "node:assert/strict"
import { createRequire, Module } from "node:module"
import path from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const admin = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const require = createRequire(path.join(admin, "package.json"))
const esbuild = createRequire(require.resolve("wrangler/package.json"))("esbuild")
const React = require("react")
const { renderToStaticMarkup } = require("react-dom/server")

test("recent orders show Nairobi time, including across midnight", async () => {
  const sources = {
    "next/link": "export default function Link({ children }) { return children }",
    "@medusajs/icons": `
      const Icon = () => null
      export const ArrowUpRightOnBox = Icon, BellAlert = Icon, BuildingStorefront = Icon, Envelope = Icon,
        Plus = Icon, ShoppingCart = Icon, Star = Icon, Tag = Icon, Users = Icon
    `,
    "@maktabah/db": `
      export const SALE = "1 = 1"
      export const getSettings = async () => ({})
      export const salesSummary = async () => ({
        daily: [{ day: "2026-12-14", revenueMinor: 0 }], countedDisplayIds: [],
        paidOrders: 0, revenueMinor: 0, averageMinor: 0, recentMinor: 0, other: [],
      })
    `,
    "@/lib/db": `
      export async function db() {
        return {
          prepare(sql) { return { sql, bind() { return this } } },
          async batch(statements) {
            return statements.map(({ sql }) => ({
              results: sql.includes("SELECT id, display_id, email") ? [
                { id: "one", display_id: 1, email: "one@example.com", created_at: "2026-12-14T10:18:00.000Z", payment_status: "captured", currency_code: "kes", total_minor: 500 },
                { id: "two", display_id: 2, email: "two@example.com", created_at: "2026-12-14T22:30:00.000Z", payment_status: "captured", currency_code: "kes", total_minor: 500 },
              ] : sql.includes('COUNT(*) FROM "order"') ? [{}] : [],
            }))
          },
        }
      }
    `,
  }
  const result = await esbuild.build({
    entryPoints: [process.env.DASHBOARD_TEST_ENTRY || path.join(admin, "src/app/page.tsx")],
    absWorkingDir: admin,
    bundle: true,
    write: false,
    format: "cjs",
    platform: "node",
    jsx: "automatic",
    external: ["react", "react/*"],
    plugins: [{
      name: "dashboard-test-stubs",
      setup(build) {
        build.onResolve({ filter: /^(next\/link|@medusajs\/icons|@maktabah\/db|@\/lib\/db)$/ }, ({ path }) => ({ path, namespace: "stub" }))
        build.onLoad({ filter: /.*/, namespace: "stub" }, ({ path }) => ({ contents: sources[path], loader: "js" }))
      },
    }],
  })
  const compiled = new Module(path.join(admin, "scripts/dashboard-test-bundle.cjs"))
  compiled.filename = path.join(admin, "scripts/dashboard-test-bundle.cjs")
  compiled.paths = Module._nodeModulePaths(path.join(admin, "scripts"))
  compiled._compile(result.outputFiles[0].text, compiled.filename)
  const html = renderToStaticMarkup(await compiled.exports.default())
  assert.match(html, /14 Dec 2026, 13:18/)
  assert.match(html, /15 Dec 2026, 01:30/)
})
