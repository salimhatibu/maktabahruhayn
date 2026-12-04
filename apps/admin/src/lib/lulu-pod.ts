import { LULU_PACKAGES, LULU_PAPERS, LULU_TRIMS } from "./lulu-packages"

/**
 * Builds a Lulu POD package ID from valid choices only. Every option offered
 * comes from Lulu's own package list, so the picker can never produce an ID
 * Lulu would reject. A package ID is six dotted parts:
 *   trim . color . quality . binding . paper . finish
 * where finish is lamination + linen colour + foil colour (X = none).
 */

export type PodDimension = "trim" | "color" | "quality" | "binding" | "paper" | "lamination" | "linen" | "foil"

export const POD_ORDER: PodDimension[] = ["trim", "color", "quality", "binding", "paper", "lamination", "linen", "foil"]

const LABELS: Record<Exclude<PodDimension, "trim" | "paper">, Record<string, string>> = {
  color: { BW: "Black & white", FC: "Full colour" },
  quality: { STD: "Standard", PRE: "Premium" },
  binding: { PB: "Paperback (perfect bound)", SS: "Saddle stitch", CW: "Hardcover (case wrap)", LW: "Linen wrap", CO: "Coil bound", WO: "Wire-O" },
  lamination: { M: "Matte", G: "Gloss" },
  linen: { X: "No linen", B: "Black", F: "Forest", G: "Gray", N: "Navy", R: "Red", T: "Tan", I: "Print inside cover" },
  foil: { X: "No foil", B: "Black", G: "Gold", W: "White" },
}

export type PodParts = Record<PodDimension, string>

/** Splits a package id into its eight choices; null if it is not six dotted parts. */
export function splitPod(id: string): PodParts | null {
  const parts = id.split(".")
  if (parts.length !== 6) return null
  const [trim, color, quality, binding, paper, finish] = parts
  if (finish.length !== 3) return null
  return { trim, color, quality, binding, paper, lamination: finish[0], linen: finish[1], foil: finish[2] }
}

const SPLIT = LULU_PACKAGES.map(([id]) => ({ id, parts: splitPod(id)! })).filter((p) => p.parts)

export function labelFor(dimension: PodDimension, code: string): string {
  if (dimension === "trim") return LULU_TRIMS[code] || code
  if (dimension === "paper") return LULU_PAPERS[code] || code
  return LABELS[dimension][code] || code
}

export type PodOption = { code: string; label: string }

/**
 * The choices still available for one dimension, given the choices already
 * made for the dimensions before it. Only packages matching the prior choices
 * are considered, so every option leads to at least one real package.
 */
export function optionsFor(dimension: PodDimension, chosen: Partial<PodParts>): PodOption[] {
  const before = POD_ORDER.slice(0, POD_ORDER.indexOf(dimension))
  const codes = new Set<string>()
  for (const { parts } of SPLIT) {
    if (before.every((d) => !chosen[d] || chosen[d] === parts[d])) codes.add(parts[dimension])
  }
  return [...codes].sort().map((code) => ({ code, label: labelFor(dimension, code) }))
}

/** The package the choices point to, with its page range; null until every dimension is chosen and valid. */
export function resolvePod(chosen: Partial<PodParts>): { id: string; minPage: number; maxPage: number } | null {
  if (POD_ORDER.some((d) => !chosen[d])) return null
  const match = SPLIT.find((p) => POD_ORDER.every((d) => p.parts[d] === chosen[d]))
  if (!match) return null
  const row = LULU_PACKAGES.find(([id]) => id === match.id)
  return row ? { id: row[0], minPage: row[1], maxPage: row[2] } : null
}
