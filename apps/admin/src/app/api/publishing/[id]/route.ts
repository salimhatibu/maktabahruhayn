import { NextResponse, type NextRequest } from "next/server"
import { deletePublication, getPublication, PublicationError, savePublication } from "@maktabah/db"
import { db } from "@/lib/db"
import { readPublication } from "@/lib/publishing"

type Context = { params: Promise<{ id: string }> }

/** PUT /api/publishing/:id - update a publication. */
export async function PUT(request: NextRequest, context: Context) {
  const { id } = await context.params
  const database = await db()
  if (!(await getPublication(database, id))) {
    return NextResponse.json({ message: "Publication not found." }, { status: 404 })
  }
  const input = readPublication((await request.json()) as Record<string, unknown>)
  if (typeof input === "string") return NextResponse.json({ message: input }, { status: 400 })
  try {
    await savePublication(database, id, input)
    return NextResponse.json({ id })
  } catch (error) {
    if (error instanceof PublicationError) return NextResponse.json({ message: error.message }, { status: 409 })
    throw error
  }
}

/** DELETE /api/publishing/:id - remove a publication; its PDFs stay in the bucket. */
export async function DELETE(_request: NextRequest, context: Context) {
  const { id } = await context.params
  if (!(await deletePublication(await db(), id))) {
    return NextResponse.json({ message: "Publication not found." }, { status: 404 })
  }
  return NextResponse.json({ id, deleted: true })
}
