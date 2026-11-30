/**
 * Ta'aruf Cards poster: the printed deck, the gift box and the online cards,
 * on one loud A2 sheet.
 *
 *   node design/taaruf-poster/build.mjs
 *
 * Writes design/taaruf-poster/out/taaruf-poster-a2.pdf (420 x 594 mm, 3 mm
 * bleed) and taaruf-poster-a2.png (preview). Needs Chromium and the Python
 * `qrcode` package for the QR code.
 */
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { cards, css, leaf, mockupBox, sections, sprig, tree } from "../taaruf-box/build.mjs"

const here = path.dirname(fileURLToPath(import.meta.url))
const out = path.join(here, "out")
const chromium = process.env.CHROMIUM || "chromium"
const URL_CARDS = "https://maktabahruhayn.com/account/cards"
const PAGE = { w: 426, h: 600 } // A2 plus 3 mm bleed on each side
const MM = 3.7795

const qr = execFileSync("python3", ["-I", "-c", `
import qrcode, qrcode.image.svg, sys
img = qrcode.make(sys.argv[1], image_factory=qrcode.image.svg.SvgPathImage, box_size=10, border=0)
sys.stdout.write(img.to_string(encoding="unicode"))
`, URL_CARDS]).toString().replace(/<\?xml[^>]*>/, "").replace(/width="[^"]*" height="[^"]*"/, 'style="width:100%;height:100%"')

const pick = (deck, text) => cards[deck].find((c) => c.q.startsWith(text))
const pad = (n) => String(n).padStart(2, "0")

/** A card front: cream, sprig, number and question. Sizes in mm. */
function cardFront(deck, card, w) {
  const n = cards[deck].indexOf(card) + 1
  const s = w / 70
  return `<div style="position:relative;width:${w}mm;height:${w * 120 / 70}mm;border-radius:${5 * s}mm;overflow:hidden;
      background:linear-gradient(165deg,#fffaf6,#fff1f3 50%,#ffe3ea);box-shadow:0 ${4 * s}mm ${9 * s}mm -${3 * s}mm rgba(110,10,45,.55)">
    <div style="position:absolute;inset:${2.2 * s}mm;border:${0.3 * s}mm solid rgba(196,31,74,.25);border-radius:${3.6 * s}mm"></div>
    <div style="position:absolute;top:${2.5 * s}mm;right:${2.5 * s}mm">${sprig(17 * s)}</div>
    <div class="caps" style="position:absolute;left:${6 * s}mm;top:${8 * s}mm;font-size:${2.1 * s}mm;letter-spacing:.2em;color:#c41f4a">${deck === "him" ? "For him" : "For her"} · ${card.s}</div>
    <div class="script" style="position:absolute;left:${5.5 * s}mm;top:${40 * s}mm;font-size:${19 * s}mm;color:#f0527a">${pad(n)}</div>
    <div class="serif" style="position:absolute;left:${6 * s}mm;right:${5 * s}mm;top:${63 * s}mm;font-size:${(card.q.length > 70 ? 6.3 : 7.4) * s}mm;font-weight:600;line-height:1.16;color:#4a0a22">${card.q}</div>
    ${card.b ? `<div class="caps" style="position:absolute;left:${6 * s}mm;bottom:${17 * s}mm;background:#f0527a;color:#fff;border-radius:${9 * s}mm;padding:${1 * s}mm ${2.6 * s}mm;font-size:${1.7 * s}mm;letter-spacing:.22em">Both ask</div>` : ""}
    <div class="caps" style="position:absolute;left:0;right:0;bottom:${7 * s}mm;text-align:center;font-size:${1.7 * s}mm;letter-spacing:.3em;color:rgba(196,31,74,.7)">Tap for the tip</div>
  </div>`
}

/** A card back: the deep pink tip side. */
function cardBack(deck, card, w) {
  const n = cards[deck].indexOf(card) + 1
  const s = w / 70
  return `<div class="pink" style="position:relative;width:${w}mm;height:${w * 120 / 70}mm;border-radius:${5 * s}mm;overflow:hidden;box-shadow:0 ${4 * s}mm ${9 * s}mm -${3 * s}mm rgba(110,10,45,.55)">
    <div style="position:absolute;inset:${2.6 * s}mm;border:${0.35 * s}mm solid rgba(255,255,255,.9);border-radius:${2.6 * s}mm"></div>
    <div style="position:absolute;inset:${4.3 * s}mm;border:${0.2 * s}mm solid rgba(255,255,255,.55);border-radius:${1.8 * s}mm"></div>
    <div class="center" style="position:absolute;inset:${7 * s}mm ${6.5 * s}mm ${6 * s}mm">
      <div class="caps" style="font-size:${1.6 * s}mm;letter-spacing:.35em">Maktabah Ruhayn</div>
      <div style="width:${48 * s}mm;height:${30 * s}mm;margin-top:${1.5 * s}mm">${tree}</div>
      <div class="caps" style="font-size:${1.8 * s}mm;letter-spacing:.24em;opacity:.85;margin-top:${2 * s}mm">${pad(n)} · ${card.s}</div>
      <div class="serif" style="font-style:italic;font-size:${3.6 * s}mm;line-height:1.25;margin-top:${1.5 * s}mm">${card.q}</div>
      <div style="margin:${2.4 * s}mm 0 ${1.2 * s}mm">${leaf(3 * s, "#fff")}</div>
      <div class="caps" style="font-size:${1.6 * s}mm;letter-spacing:.3em;color:#ffd6e1">When</div>
      <div style="font-size:${2.9 * s}mm;line-height:1.45">${card.w}</div>
      <div class="caps" style="font-size:${1.6 * s}mm;letter-spacing:.3em;color:#ffd6e1;margin-top:${1.6 * s}mm">Tip</div>
      <div style="font-size:${2.9 * s}mm;line-height:1.45">${card.t}</div>
      <div style="margin-top:auto;font-family:AM,serif;font-weight:700;font-size:${4.3 * s}mm;color:#ebe05c" dir="rtl">تعارف</div>
      <div class="script" style="font-size:${9.5 * s}mm">Ta‘aruf</div>
    </div>
  </div>`
}

/** A phone showing the online card viewer. */
function phone(w) {
  const s = w / 78
  const card = pick("him", "Do you want children")
  return `<div style="position:relative;width:${w}mm;height:${w * 2.05}mm;border-radius:${12 * s}mm;background:#1d0b12;padding:${2.6 * s}mm;box-shadow:0 ${8 * s}mm ${16 * s}mm -${5 * s}mm rgba(70,5,25,.7), inset 0 0 0 ${0.6 * s}mm #4a2230">
    <div style="position:relative;width:100%;height:100%;border-radius:${9.5 * s}mm;overflow:hidden;background:linear-gradient(170deg,#fff6f8,#ffeaf0 55%,#ffdbe4)">
      <div style="position:absolute;left:50%;top:${2 * s}mm;transform:translateX(-50%);width:${24 * s}mm;height:${6 * s}mm;border-radius:${4 * s}mm;background:#1d0b12"></div>
      <div class="center" style="position:absolute;left:0;right:0;top:${11 * s}mm">
        <div class="script" style="font-size:${11 * s}mm;color:#f0527a">Ta‘aruf</div>
        <div class="caps" style="font-size:${1.7 * s}mm;letter-spacing:.55em;color:#c41f4a;margin-top:${0.8 * s}mm">Cards</div>
        <div style="display:flex;gap:${1 * s}mm;margin-top:${3 * s}mm;padding:${0.8 * s}mm;border-radius:${9 * s}mm;background:rgba(255,255,255,.8)">
          <span style="padding:${1.3 * s}mm ${4 * s}mm;border-radius:${9 * s}mm;background:#c41f4a;color:#fff;font-size:${2.4 * s}mm;font-weight:600">For Him</span>
          <span style="padding:${1.3 * s}mm ${4 * s}mm;font-size:${2.4 * s}mm;font-weight:600;color:#4a0a22">For Her</span>
        </div>
        <div style="width:${60 * s}mm;height:${1.2 * s}mm;border-radius:${1 * s}mm;background:rgba(196,31,74,.15);margin-top:${3.5 * s}mm;overflow:hidden"><div style="width:30%;height:100%;background:linear-gradient(90deg,#f0527a,#c41f4a)"></div></div>
        <div class="caps" style="font-size:${1.6 * s}mm;letter-spacing:.22em;color:#c41f4a;margin-top:${1.2 * s}mm">20 of 66 asked</div>
        <div style="margin-top:${3.5 * s}mm">${cardFront("him", card, 58 * s)}</div>
        <div style="display:flex;align-items:center;gap:${7 * s}mm;margin-top:${4 * s}mm;font-size:${2.8 * s}mm;font-weight:600">
          <span style="width:${8 * s}mm;height:${8 * s}mm;border-radius:50%;background:#fff;display:grid;place-items:center;color:#c41f4a;box-shadow:0 ${0.6 * s}mm ${1.8 * s}mm rgba(196,31,74,.2)">‹</span>
          10 / 66
          <span style="width:${8 * s}mm;height:${8 * s}mm;border-radius:50%;background:#fff;display:grid;place-items:center;color:#c41f4a;box-shadow:0 ${0.6 * s}mm ${1.8 * s}mm rgba(196,31,74,.2)">›</span>
        </div>
        <div style="margin-top:${3 * s}mm;padding:${2 * s}mm ${8 * s}mm;border-radius:${9 * s}mm;background:#c41f4a;color:#fff;font-size:${2.5 * s}mm;font-weight:600">Mark as asked</div>
      </div>
    </div>
  </div>`
}

function burst(text, sub, size, rotate, bg = "#ebe05c", fg = "#4a0a22") {
  const points = Array.from({ length: 32 }, (_, i) => {
    const r = i % 2 ? 41 : 50
    const a = (i / 32) * Math.PI * 2
    return `${50 + r * Math.cos(a)}% ${50 + r * Math.sin(a)}%`
  }).join(",")
  return `<div style="position:absolute;width:${size}mm;height:${size}mm;transform:rotate(${rotate}deg);filter:drop-shadow(0 2mm 3mm rgba(90,5,35,.45))">
    <div style="position:absolute;inset:0;background:${bg};clip-path:polygon(${points})"></div>
    <div class="center" style="position:absolute;inset:0;justify-content:center;color:${fg};line-height:1">
      ${text}${sub ? `<div class="caps" style="font-size:${size * 0.075}mm;letter-spacing:.18em;margin-top:${size * 0.03}mm">${sub}</div>` : ""}
    </div>
  </div>`
}

function marquee(text, top, rotate, bg, fg, size = 7) {
  const run = Array.from({ length: 12 }, () => text).join(` <span style="opacity:.6">✦</span> `)
  return `<div style="position:absolute;left:-60mm;right:-60mm;top:${top}mm;transform:rotate(${rotate}deg);background:${bg};color:${fg};padding:3mm 0;white-space:nowrap;overflow:hidden;box-shadow:0 2mm 4mm rgba(90,5,35,.35)">
    <span class="caps" style="font-size:${size}mm;letter-spacing:.2em">${run}</span></div>`
}

function sectionList(deck) {
  return sections(deck).map(([name, n]) =>
    `<div style="display:flex;justify-content:space-between;gap:4mm;padding:1.1mm 0;border-bottom:.3mm dotted rgba(255,255,255,.45)"><span>${name}</span><b style="color:#ebe05c">${n}</b></div>`).join("")
}

function petals() {
  let seed = 7
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280)
  const colours = ["#ffd6e0", "#fff4f7", "#ffb3c6"]
  return Array.from({ length: 34 }, () =>
    `<div style="position:absolute;left:${rnd() * PAGE.w}mm;top:${rnd() * PAGE.h}mm;opacity:${0.25 + rnd() * 0.35}">${leaf(3 + rnd() * 9, colours[Math.floor(rnd() * colours.length)], rnd() * 360)}</div>`).join("")
}

const him = pick("him", "Do you want children")
const her = pick("her", "Will you let me visit my family")
const salaf = pick("him", "What does following the Salaf")
const home = pick("her", "Where will I live")
const boxScale = MM * 1.02

const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css}
  @page { size: ${PAGE.w}mm ${PAGE.h}mm; margin: 0 }
  /* The same ground as the back of the cards: bright pink, lighter in the middle, two white frames. */
  body { width:${PAGE.w}mm; height:${PAGE.h}mm; position:relative; overflow:hidden; color:#fff;
    background: radial-gradient(ellipse 70% 45% at 50% 45%, #ff7096 0%, #f0527a 60%, #e2406a 100%) }
  .frame-out { position:absolute; inset:15mm; border:1.4mm solid rgba(255,255,255,.92); border-radius:14mm }
  .frame-in { position:absolute; inset:24mm; border:.6mm solid rgba(255,255,255,.55); border-radius:9mm }
  .hl { font-family: CG, serif; font-weight: 600; line-height: 1.05 }
  .fact { display:flex; flex-direction:column; align-items:center; text-align:center }
</style></head><body>
  ${petals()}
  <div class="frame-out"></div>
  <div class="frame-in"></div>

  <div class="center" style="position:absolute;left:0;right:0;top:36mm">
    <div class="caps" style="font-size:7mm;letter-spacing:.45em;padding-left:.45em">Maktabah Ruhayn</div>
    <div style="width:190mm;height:118mm;margin-top:6mm">${tree}</div>
    <div style="font-family:AM,serif;font-weight:700;font-size:24mm;color:#ebe05c;line-height:1;margin-top:4mm" dir="rtl">تعارف</div>
    <div class="script" style="font-size:96mm;margin-top:-2mm;text-shadow:0 1.5mm 4mm rgba(120,10,45,.25)">Ta‘aruf</div>
    <div class="caps" style="font-size:13mm;letter-spacing:.6em;padding-left:.6em;margin-top:-1mm">Cards</div>
    <div class="hl" style="font-size:19mm;font-style:italic;margin-top:9mm">Ask before you say yes.</div>
  </div>

  <!-- The deck: a card, the two boxes, and the online cards -->
  <div style="position:absolute;left:44mm;top:372mm;transform:rotate(-8deg)">${cardFront("him", him, 66)}</div>
  <div style="position:absolute;left:0;top:0;width:${PAGE.w}mm;height:${PAGE.h}mm;perspective:1400mm;perspective-origin:50% 62%;filter:drop-shadow(0 3mm 5mm rgba(110,10,45,.35))">
    <div style="position:absolute;left:180mm;top:432mm;transform-style:preserve-3d;transform:rotateX(-8deg) rotateY(24deg)">${mockupBox("him", MM * 0.82)}</div>
    <div style="position:absolute;left:248mm;top:434mm;transform-style:preserve-3d;transform:rotateX(-8deg) rotateY(-24deg)">${mockupBox("her", MM * 0.82)}</div>
  </div>
  <div style="position:absolute;left:310mm;top:364mm;transform:rotate(7deg)">${phone(54)}</div>
  <div style="position:absolute;left:146mm;top:480mm;width:136mm;height:10mm;border-radius:50%;background:radial-gradient(closest-side,rgba(110,10,45,.4),transparent)"></div>

  <!-- The few things to know -->
  <div style="position:absolute;left:34mm;right:34mm;top:497mm;display:grid;grid-template-columns:1fr 1fr 1fr;gap:6mm">
    <div class="fact"><div class="hl" style="font-size:15mm">66 · 68</div><div style="font-size:6.2mm;margin-top:1.5mm;line-height:1.3">questions For Him<br>and For Her</div></div>
    <div class="fact"><div class="hl" style="font-size:15mm">Print &amp; online</div><div style="font-size:6.2mm;margin-top:1.5mm;line-height:1.3">a deck in a gift box,<br>or on any phone</div></div>
    <div class="fact"><div class="hl" style="font-size:15mm">KES 2,000</div><div style="font-size:6.2mm;margin-top:1.5mm;line-height:1.3">per deck online<br>both for KES 3,500</div></div>
  </div>

  <div style="position:absolute;left:0;right:0;bottom:30mm;display:flex;align-items:center;justify-content:center;gap:8mm">
    <div style="width:30mm;height:30mm;padding:2mm;border-radius:3mm;background:#fff">${qr}</div>
    <div>
      <div class="hl" style="font-size:12mm">maktabahruhayn.com</div>
      <div style="font-size:5.6mm;margin-top:1mm;opacity:.95">Pay with M-Pesa or any card</div>
    </div>
  </div>
</body></html>`

mkdirSync(out, { recursive: true })
const work = mkdtempSync(path.join(tmpdir(), "taaruf-poster-"))
try {
  const file = path.join(work, "poster.html")
  writeFileSync(file, html)
  writeFileSync(path.join(out, "taaruf-poster-a2.html"), html)
  const run = (args) => execFileSync(chromium, ["--headless=new", "--no-sandbox", "--disable-gpu", "--allow-file-access-from-files", "--hide-scrollbars", "--virtual-time-budget=6000", ...args, `file://${file}`], { stdio: "ignore" })
  run(["--no-pdf-header-footer", `--print-to-pdf=${path.join(out, "taaruf-poster-a2.pdf")}`])
  run(["--force-device-scale-factor=1.5", `--window-size=${Math.ceil(PAGE.w * MM)},${Math.ceil(PAGE.h * MM)}`, `--screenshot=${path.join(out, "taaruf-poster-a2.png")}`])
  console.log(`Poster ${PAGE.w} x ${PAGE.h} mm written to ${path.relative(process.cwd(), out)}`)
} finally {
  rmSync(work, { recursive: true, force: true })
}
