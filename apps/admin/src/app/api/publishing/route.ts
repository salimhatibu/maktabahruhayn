import { NextResponse, type NextRequest } from "next/server"
import { listLinkableProducts, listPublications, PublicationError, savePublication } from "@maktabah/db"
import { db } from "@/lib/db"
import { readPublication } from "@/lib/publishing"

/** GET /api/publishing - every publication, and the products one can be linked to. */
export async function GET() {
  const database = await db()
  const [publications, products] = await Promise.all([listPublications(database), listLinkableProducts(database)])
  return NextResponse.json({ publications, products })
}

/** POST /api/publishing - create a publication. */
export async function POST(request: NextRequest) {
  const input = readPublication((await request.json()) as Record<string, unknown>)
  if (typeof input === "string") return NextResponse.json({ message: input }, { status: 400 })
  try {
    const id = await savePublication(await db(), null, input)
    return NextResponse.json({ id })
  } catch (error) {
    if (error instanceof PublicationError) return NextResponse.json({ message: error.message }, { status: 409 })
    throw error
  }
}
