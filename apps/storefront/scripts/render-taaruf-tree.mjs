/**
 * Renders the blossom tree on the back of each Ta'aruf card to
 * public/taaruf/tree-back.webp, from the print design's generator
 * (./taaruf-tree.mjs, whose default export is the SVG). Run again only if the
 * generator changes:
 *
 *   node apps/storefront/scripts/render-taaruf-tree.mjs
 *
 * Needs Chromium (headless screenshot with a transparent background) and
 * ImageMagick (`magick`) for the WebP conversion.
 */
import { execFileSync } from "node:child_process"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import svg from "./taaruf-tree.mjs"

const here = path.dirname(fileURLToPath(import.meta.url))
const out = path.join(here, "../public/taaruf/tree-back.webp")
const WIDTH = 760
const HEIGHT = Math.round((WIDTH * 52) / 76)
const work = mkdtempSync(path.join(tmpdir(), "taaruf-tree-"))
try {
  writeFileSync(
    path.join(work, "tree.html"),
    `<!doctype html><html><body style="margin:0;background:transparent">${svg.replace("<svg ", `<svg width="${WIDTH}" height="${HEIGHT}" `)}</body></html>`
  )
  const png = path.join(work, "tree.png")
  execFileSync(process.env.CHROMIUM || "chromium", [
    "--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars",
    "--default-background-color=00000000", "--force-device-scale-factor=1",
    `--window-size=${WIDTH},${HEIGHT}`, `--screenshot=${png}`, `file://${path.join(work, "tree.html")}`,
  ], { stdio: "ignore" })
  mkdirSync(path.dirname(out), { recursive: true })
  execFileSync("magick", [png, "-quality", "86", "-define", "webp:alpha-quality=100", out], { stdio: "ignore" })
  console.log(`Wrote ${path.relative(process.cwd(), out)} (${WIDTH}x${HEIGHT})`)
} finally {
  rmSync(work, { recursive: true, force: true })
}
