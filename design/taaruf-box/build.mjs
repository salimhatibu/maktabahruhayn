/**
 * Ta'aruf Cards tuck box: print artwork, dieline and 3D mockups for the
 * For Him and For Her decks, in the same style as the cards.
 *
 *   node design/taaruf-box/build.mjs
 *
 * Writes to design/taaruf-box/out/:
 *   taaruf-box-<deck>-print.pdf    artwork with 3 mm bleed, no lines (for the printer)
 *   taaruf-box-<deck>-dieline.pdf  the same with cut (solid) and fold (dashed) lines
 *   taaruf-box-<deck>-mockup.png   a 3D view of the folded box
 *   taaruf-boxes-mockup.png        both boxes together
 *
 * Needs Chromium. Sizes are in millimetres and assume 70 x 120 mm cards;
 * change CARD and THICKNESS below for a different card stock.
 */
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import treeSvg from "../../apps/storefront/scripts/taaruf-tree.mjs"

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, "../..")
const out = path.join(here, "out")
const fonts = path.join(root, "apps/storefront/src/app/fonts")
const cards = JSON.parse(readFileSync(path.join(root, "apps/storefront/src/lib/taaruf-cards/cards.json"), "utf8"))
const chromium = process.env.CHROMIUM || "chromium"

/* ------------------------------------------------------------ dimensions */
const CARD = { w: 70, h: 120 }
const THICKNESS = 24 // 68 cards on ~330 gsm stock is about 22 mm, plus ease
const W = CARD.w + 2 // inside width: 1 mm ease each side
const H = CARD.h + 2
const D = THICKNESS
const GLUE = 10
const TUCK = 15
const DUST = 17
const BLEED = 3
const MARGIN = 12

// Flat layout, left to right: glue | back | side A | front | side B.
// The lid and its tuck hang from the front's top edge; the bottom and its
// tuck from the back's bottom edge (reverse tuck end); dust flaps on the sides.
const x0 = MARGIN + BLEED
const xBack = x0 + GLUE
const xSideA = xBack + W
const xFront = xSideA + D
const xSideB = xFront + W
const xEnd = xSideB + D
const yTuckTop = MARGIN + BLEED
const yLidTop = yTuckTop + TUCK
const yBody = yLidTop + D
const yBottom = yBody + H
const yTuckBottom = yBottom + D
const yEnd = yTuckBottom + TUCK
const SHEET = { w: xEnd + BLEED + MARGIN, h: yEnd + BLEED + MARGIN }

const DECKS = {
  him: { title: "For Him", line: "Questions for a brother preparing to propose", tone: "#f0527a" },
  her: { title: "For Her", line: "Questions for a sister considering a proposal", tone: "#e2406a" },
}

const LEAF = "M0 0 C5 -9 15 -9 17 0 C15 9 5 9 0 0Z"
const sprig = (size) => `<svg viewBox="0 0 90 80" style="width:${size}mm;height:${size * 0.89}mm">
  <path d="M86 76 C70 60 52 42 38 26 C30 17 26 12 18 6" fill="none" stroke="#6e3346" stroke-width="1.6" stroke-linecap="round"/>
  ${[[30, 10, -150, "#f0527a"], [44, 22, -110, "#ff8fab"], [40, 38, -60, "#d42a50"], [56, 34, -130, "#ffb3c6"], [62, 50, -80, "#e8436b"], [24, 26, 170, "#ff8fab"]]
    .map(([x, y, r, c]) => `<path d="${LEAF}" fill="${c}" transform="translate(${x} ${y}) rotate(${r})"/>`).join("")}
</svg>`
const leaf = (size, fill, rotate = 0) => `<svg viewBox="-1 -6 19 12" style="width:${size}mm;height:${size * 0.63}mm;transform:rotate(${rotate}deg)"><path d="${LEAF}" fill="${fill}"/></svg>`
const tree = treeSvg.replace("<svg ", `<svg preserveAspectRatio="xMidYMid meet" style="width:100%;height:100%" `)

function sections(deck) {
  const counts = new Map()
  for (const c of cards[deck]) counts.set(c.s, (counts.get(c.s) || 0) + 1)
  return [...counts.entries()]
}

const css = `
@font-face { font-family: GV; src: url("file://${fonts}/great-vibes-latin.woff2"); }
@font-face { font-family: CG; src: url("file://${fonts}/cormorant-garamond-latin.woff2"); font-weight: 400 700; }
@font-face { font-family: CG; src: url("file://${fonts}/cormorant-garamond-italic-latin.woff2"); font-weight: 400 700; font-style: italic; }
@font-face { font-family: JO; src: url("file://${fonts}/jost-latin.woff2"); font-weight: 100 900; }
@font-face { font-family: AM; src: url("file://${fonts}/amiri-700-arabic.woff2"); font-weight: 700; }
* { box-sizing: border-box; margin: 0; padding: 0 }
html, body { font-family: JO, sans-serif; color: #4a0a22; -webkit-print-color-adjust: exact; print-color-adjust: exact }
.panel { position: absolute; overflow: hidden }
.pink { background: radial-gradient(ellipse 70% 45% at 50% 45%, #ff7096 0%, #f0527a 60%, #e2406a 100%); color: #fff }
.cream { background: linear-gradient(165deg, #fffaf6 0%, #fff1f3 50%, #ffe3ea 100%) }
.frame { position: absolute; border-radius: 2.2mm; pointer-events: none }
.caps { font-weight: 600; text-transform: uppercase }
.script { font-family: GV, cursive; line-height: 1 }
.serif { font-family: CG, serif }
.center { display: flex; flex-direction: column; align-items: center; text-align: center }
`

/** An absolutely placed box in mm, with bleed added on the given outer edges. */
function box(x, y, w, h, cls, inner = "", bleed = {}) {
  const l = bleed.l ? BLEED : 0, r = bleed.r ? BLEED : 0, t = bleed.t ? BLEED : 0, b = bleed.b ? BLEED : 0
  return `<div class="panel ${cls}" style="left:${x - l}mm;top:${y - t}mm;width:${w + l + r}mm;height:${h + t + b}mm">
    <div style="position:absolute;left:${l}mm;top:${t}mm;width:${w}mm;height:${h}mm">${inner}</div></div>`
}

function front(deck) {
  const d = DECKS[deck]
  return `
    <div class="frame" style="inset:3mm;border:0.35mm solid rgba(255,255,255,.9)"></div>
    <div class="frame" style="inset:5mm;border:0.2mm solid rgba(255,255,255,.55);border-radius:1.6mm"></div>
    <div class="center" style="position:absolute;inset:7mm 6mm 6.5mm">
      <div class="caps" style="font-size:2.1mm;letter-spacing:.38em;padding-left:.38em">Maktabah Ruhayn</div>
      <div style="width:60mm;height:41mm;margin-top:3mm">${tree}</div>
      <div style="font-family:AM,serif;font-weight:700;font-size:7mm;color:#ebe05c;margin-top:4mm;line-height:1.1" dir="rtl">تعارف</div>
      <div class="script" style="font-size:17mm;margin-top:.5mm">Ta‘aruf</div>
      <div class="caps" style="font-size:2.4mm;letter-spacing:.45em;padding-left:.45em;margin-top:2mm">Cards · ${d.title}</div>
      <div style="width:22mm;display:flex;align-items:center;gap:1.5mm;margin:4mm 0 3mm">
        <span style="flex:1;height:.2mm;background:linear-gradient(90deg,transparent,rgba(255,255,255,.85))"></span>
        ${leaf(3.2, "#fff")}
        <span style="flex:1;height:.2mm;background:linear-gradient(90deg,rgba(255,255,255,.85),transparent)"></span>
      </div>
      <div class="serif" style="font-style:italic;font-size:4.2mm;line-height:1.25;max-width:50mm">${cards[deck].length} questions to ask<br>before you say yes</div>
    </div>`
}

function back(deck) {
  const d = DECKS[deck]
  const list = sections(deck)
    .map(([name, n]) => `<div style="display:flex;justify-content:space-between;gap:2mm;padding:.38mm 0;border-bottom:.15mm dotted rgba(196,31,74,.35)"><span>${name}</span><span style="color:#c41f4a;font-weight:600">${n}</span></div>`)
    .join("")
  return `
    <div class="frame" style="inset:3mm;border:0.3mm solid rgba(196,31,74,.35)"></div>
    <div style="position:absolute;top:4mm;right:4mm">${sprig(13)}</div>
    <div style="position:absolute;inset:7.5mm 7.5mm 6.5mm;display:flex;flex-direction:column">
      <div class="caps" style="font-size:1.9mm;letter-spacing:.3em;color:#c41f4a">Ta‘aruf Cards · ${d.title}</div>
      <div class="serif" style="font-size:5.6mm;font-weight:600;line-height:1.08;margin-top:1.6mm;max-width:44mm">${d.line}</div>
      <p style="font-size:2.35mm;line-height:1.45;margin-top:2.4mm;color:#5c2a3b">
        ${cards[deck].length} cards for the meetings before marriage. Each gives a question, when to ask it, and
        a tip on what to listen for.
      </p>
      <div class="caps" style="font-size:1.8mm;letter-spacing:.25em;color:#c41f4a;margin-top:2.6mm">Inside</div>
      <div style="font-size:2.3mm;line-height:1.3;margin-top:.8mm;color:#4a0a22">${list}</div>
      <p style="font-size:2.25mm;line-height:1.4;margin-top:2.4mm;color:#5c2a3b">
        <span class="caps" style="font-size:1.8mm;letter-spacing:.25em;color:#c41f4a">How to use · </span>
        Start with the Must ask cards, read each card's back before you meet, and ask through the wali where it says so.
      </p>
      <div style="margin-top:auto;display:flex;align-items:flex-end;justify-content:space-between;gap:3mm">
        <div style="font-size:2.05mm;line-height:1.45;color:#5c2a3b">
          <div class="caps" style="letter-spacing:.2em;color:#4a0a22;font-size:1.8mm">Maktabah Ruhayn<br>Publishers</div>
          maktabahruhayn.com
        </div>
        <div style="flex:none;width:21mm;height:11mm;border:.25mm dashed rgba(74,10,34,.45);border-radius:1mm;display:grid;place-items:center;font-size:1.7mm;color:rgba(74,10,34,.6);text-align:center;line-height:1.2;background:#fff">Barcode<br>area</div>
      </div>
    </div>`
}

function sideA(deck) {
  return `<div class="center" style="position:absolute;inset:0;justify-content:center">
    <div style="transform:rotate(-90deg);white-space:nowrap;display:flex;align-items:center;gap:3mm">
      ${leaf(3, "#fff", 0)}
      <span class="script" style="font-size:9.5mm">Ta‘aruf</span>
      <span class="caps" style="font-size:2.3mm;letter-spacing:.42em">Cards · ${DECKS[deck].title}</span>
      ${leaf(3, "#fff", 180)}
    </div></div>`
}

function sideB(deck) {
  return `<div class="center" style="position:absolute;inset:0;justify-content:center">
    <div style="transform:rotate(90deg);white-space:nowrap;display:flex;align-items:center;gap:3mm;color:#c41f4a">
      <span class="caps" style="font-size:2.2mm;letter-spacing:.42em">Maktabah Ruhayn</span>
      ${leaf(3, "#f0527a")}
      <span class="caps" style="font-size:2.2mm;letter-spacing:.42em">${cards[deck].length} question cards</span>
    </div></div>`
}

const lid = (deck) => `<div class="center" style="position:absolute;inset:0;justify-content:center;gap:1mm">
  <span class="script" style="font-size:8mm;color:#f0527a">Ta‘aruf</span>
  <span class="caps" style="font-size:1.8mm;letter-spacing:.4em;color:#c41f4a">${DECKS[deck].title}</span></div>`
const bottom = (deck) => `<div class="center" style="position:absolute;inset:0;justify-content:center">
  <span class="caps" style="font-size:2.1mm;letter-spacing:.4em">${cards[deck].length} cards · ${DECKS[deck].title}</span></div>`

/** Cut (solid) and fold (dashed) lines, in sheet millimetres. */
function dieline() {
  const r = 3 // tuck flap corner radius
  const dustTop = (x) => `M${x} ${yLidTop + D} L${x} ${yLidTop + D - DUST + 3} L${x + 4} ${yLidTop + D - DUST} L${x + D - 2} ${yLidTop + D - DUST} L${x + D} ${yLidTop + D - 4} L${x + D} ${yLidTop + D}`
  const dustBottom = (x) => `M${x} ${yBottom} L${x} ${yBottom + DUST - 3} L${x + 4} ${yBottom + DUST} L${x + D - 2} ${yBottom + DUST} L${x + D} ${yBottom + 4} L${x + D} ${yBottom}`
  const cut = [
    // glue flap, tapered
    `M${xBack} ${yBody} L${x0} ${yBody + 4} L${x0} ${yBottom - 4} L${xBack} ${yBottom}`,
    // back panel bottom: bottom lid and tuck
    `M${xBack} ${yBottom} L${xBack} ${yTuckBottom} L${xBack + 1} ${yTuckBottom} L${xBack + 1} ${yEnd - r} Q${xBack + 1} ${yEnd} ${xBack + 1 + r} ${yEnd} L${xSideA - 1 - r} ${yEnd} Q${xSideA - 1} ${yEnd} ${xSideA - 1} ${yEnd - r} L${xSideA - 1} ${yTuckBottom} L${xSideA} ${yTuckBottom} L${xSideA} ${yBottom}`,
    `M${xBack} ${yBody} L${xBack} ${yBody}`,
    // tops of back and side A, bottom of front and side B
    `M${xBack} ${yBody} L${xSideA} ${yBody}`,
    dustTop(xSideA),
    dustBottom(xSideA),
    // front panel top: lid and tuck
    `M${xFront} ${yBody} L${xFront} ${yLidTop} L${xFront + 1} ${yLidTop} L${xFront + 1} ${yTuckTop + r} Q${xFront + 1} ${yTuckTop} ${xFront + 1 + r} ${yTuckTop} L${xSideB - 1 - r} ${yTuckTop} Q${xSideB - 1} ${yTuckTop} ${xSideB - 1} ${yTuckTop + r} L${xSideB - 1} ${yLidTop} L${xSideB} ${yLidTop} L${xSideB} ${yBody}`,
    `M${xFront} ${yBottom} L${xSideB} ${yBottom}`,
    dustTop(xSideB),
    dustBottom(xSideB),
    `M${xEnd} ${yBody} L${xEnd} ${yBottom}`,
  ]
  const fold = [
    [xBack, yBody, xBack, yBottom], [xSideA, yBody, xSideA, yBottom], [xFront, yBody, xFront, yBottom], [xSideB, yBody, xSideB, yBottom],
    [xFront, yBody, xSideB, yBody], [xFront, yLidTop, xSideB, yLidTop],
    [xBack, yBottom, xSideA, yBottom], [xBack, yTuckBottom, xSideA, yTuckBottom],
    [xSideA, yBody, xFront, yBody], [xSideB, yBody, xEnd, yBody], [xSideA, yBottom, xFront, yBottom], [xSideB, yBottom, xEnd, yBottom],
  ]
  return `<svg style="position:absolute;left:0;top:0;width:${SHEET.w}mm;height:${SHEET.h}mm" viewBox="0 0 ${SHEET.w} ${SHEET.h}">
    <g fill="none" stroke="#00a0e0" stroke-width="0.25">${cut.map((d) => `<path d="${d}"/>`).join("")}</g>
    <g stroke="#e6007e" stroke-width="0.25" stroke-dasharray="1.6 1">${fold.map(([a, b, c, e]) => `<line x1="${a}" y1="${b}" x2="${c}" y2="${e}"/>`).join("")}</g>
    <g font-family="JO, sans-serif" font-size="2.6" fill="#555">
      <text x="${MARGIN}" y="${MARGIN - 4}">Ta'aruf Cards tuck box · inside ${W} x ${H} x ${D} mm · bleed ${BLEED} mm · solid blue = cut · dashed magenta = fold</text>
    </g>
  </svg>`
}

function sheet(deck, withLines) {
  const pinkSide = "pink"
  const parts = [
    box(xBack, yBody, W, H, "cream", back(deck), { b: false }),
    box(xSideA, yBody, D, H, pinkSide, sideA(deck)),
    box(xFront, yBody, W, H, "pink", front(deck)),
    box(xSideB, yBody, D, H, "cream", sideB(deck), { r: true }),
    // flaps: lid + tuck on the front, bottom + tuck on the back, dust flaps on the sides
    box(xFront, yLidTop, W, D, "cream", lid(deck)),
    box(xFront + 1, yTuckTop, W - 2, TUCK, "pink", "", { t: true }),
    box(xBack, yBottom, W, D, "pink", bottom(deck)),
    box(xBack + 1, yTuckBottom, W - 2, TUCK, "cream", "", { b: true }),
    box(xSideA, yLidTop + D - DUST, D, DUST, "pink", "", { t: true }),
    box(xSideB, yLidTop + D - DUST, D, DUST, "pink", "", { t: true, r: true }),
    box(xSideA, yBottom, D, DUST, "pink", "", { b: true }),
    box(xSideB, yBottom, D, DUST, "pink", "", { b: true, r: true }),
  ].join("")
  return `<!doctype html><html><head><meta charset="utf-8"><style>${css}
    @page { size: ${SHEET.w}mm ${SHEET.h}mm; margin: 0 }
    body { width: ${SHEET.w}mm; height: ${SHEET.h}mm; position: relative; background: #fff }
  </style></head><body>${parts}${withLines ? dieline() : ""}</body></html>`
}

/** A 3D view of the closed box, built as a real cuboid at print proportions. */
function mockupBox(deck, scale) {
  const px = (v) => v * scale
  const face = (w, h, cls, inner, transform) =>
    `<div class="panel ${cls}" style="left:${-px(w) / 2}px;top:${-px(h) / 2}px;width:${px(w)}px;height:${px(h)}px;transform:${transform};backface-visibility:hidden;box-shadow:inset 0 0 0 .5px rgba(120,10,45,.15)">
      <div style="position:absolute;left:0;top:0;width:${w * 3.7795}px;height:${h * 3.7795}px;transform:scale(${scale / 3.7795});transform-origin:0 0">${inner}</div></div>`
  return [
    face(W, H, "pink", front(deck), `translateZ(${px(D) / 2}px)`),
    face(W, H, "cream", back(deck), `rotateY(180deg) translateZ(${px(D) / 2}px)`),
    face(D, H, "pink", sideA(deck), `rotateY(90deg) translateZ(${px(W) / 2}px)`),
    face(D, H, "cream", sideB(deck), `rotateY(-90deg) translateZ(${px(W) / 2}px)`),
    face(W, D, "cream", lid(deck), `rotateX(90deg) translateZ(${px(H) / 2}px)`),
    face(W, D, "pink", bottom(deck), `rotateX(-90deg) translateZ(${px(H) / 2}px)`),
  ].join("")
}

function mockup(decks, width, height) {
  const scale = 4.4
  const boxes = decks.map((deck, i) => {
    const cx = decks.length === 1 ? width / 2 : width / 2 + (i ? 250 : -250)
    const turn = decks.length === 1 ? -28 : i ? -22 : -34
    return `<div style="position:absolute;left:${cx}px;top:${height / 2 + 10}px;transform-style:preserve-3d;transform:rotateX(-16deg) rotateY(${turn}deg)">${mockupBox(deck, scale)}</div>
      <div style="position:absolute;left:${cx - 190}px;top:${height / 2 + 250}px;width:380px;height:60px;border-radius:50%;background:radial-gradient(closest-side,rgba(150,20,60,.25),transparent)"></div>`
  }).join("")
  const petals = Array.from({ length: 22 }, (_, i) => {
    const x = (i * 137) % width, y = (i * 211) % height, r = (i * 47) % 360
    return `<div style="position:absolute;left:${x}px;top:${y}px;opacity:.35">${leaf(3 + (i % 3), ["#ff8fab", "#f0527a", "#ffb3c6"][i % 3], r)}</div>`
  }).join("")
  return `<!doctype html><html><head><meta charset="utf-8"><style>${css}
    body { width:${width}px; height:${height}px; overflow:hidden; perspective:2200px; perspective-origin:50% 35%;
      background: radial-gradient(ellipse at 50% 40%, #fff6f8 0%, #ffeaf0 55%, #ffdbe4 100%) }
  </style></head><body>${petals}${boxes}</body></html>`
}

/* ---------------------------------------------------------------- render */
// Other designs (the poster) reuse the panels and the 3D box.
export { css, front, back, sideA, sideB, lid, bottom, mockupBox, leaf, sprig, tree, cards, sections, W, H, D }

const runDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (runDirectly) {
mkdirSync(out, { recursive: true })
const work = mkdtempSync(path.join(tmpdir(), "taaruf-box-"))
const run = (args) => execFileSync(chromium, ["--headless=new", "--no-sandbox", "--disable-gpu", "--allow-file-access-from-files", "--hide-scrollbars", ...args], { stdio: "ignore" })
try {
  for (const deck of Object.keys(DECKS)) {
    for (const [kind, lines] of [["print", false], ["dieline", true]]) {
      const html = path.join(work, `${deck}-${kind}.html`)
      writeFileSync(html, sheet(deck, lines))
      run(["--no-pdf-header-footer", "--virtual-time-budget=4000", `--print-to-pdf=${path.join(out, `taaruf-box-${deck}-${kind}.pdf`)}`, `file://${html}`])
      if (lines) {
        const px = (v) => Math.ceil(v * 3.7795)
        run(["--force-device-scale-factor=2", `--window-size=${px(SHEET.w)},${px(SHEET.h)}`, "--virtual-time-budget=4000", `--screenshot=${path.join(out, `taaruf-box-${deck}-dieline.png`)}`, `file://${html}`])
      }
    }
    const html = path.join(work, `${deck}-mockup.html`)
    writeFileSync(html, mockup([deck], 1400, 1000))
    run(["--force-device-scale-factor=1", "--window-size=1400,1000", "--virtual-time-budget=4000", `--screenshot=${path.join(out, `taaruf-box-${deck}-mockup.png`)}`, `file://${html}`])
  }
  const both = path.join(work, "both.html")
  writeFileSync(both, mockup(["him", "her"], 1600, 1000))
  run(["--force-device-scale-factor=1", "--window-size=1600,1000", "--virtual-time-budget=4000", `--screenshot=${path.join(out, "taaruf-boxes-mockup.png")}`, `file://${both}`])
  console.log(`Sheet ${SHEET.w} x ${SHEET.h} mm; box inside ${W} x ${H} x ${D} mm. Files in ${path.relative(root, out)}`)
} finally {
  rmSync(work, { recursive: true, force: true })
}
}
