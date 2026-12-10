import { NextResponse, type NextRequest } from "next/server"
import {
  deleteReadingList,
  getReadingListForAdmin,
  ReadingListError,
  saveReadingList,
  type ReadingListInput,
} from "@maktabah/db"
import { db } from "@/lib/db"

type Ctx = { params: Promise<{ id: string }> }

/** GET /api/reading-lists/:id — one list with all its books. */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const list = await getReadingListForAdmin(await db(), (await params).id)
  return list ? NextResponse.json({ list }) : NextResponse.json({ message: "Not found" }, { status: 404 })
}

/** PUT /api/reading-lists/:id — replace a list and its books. */
export async function PUT(request: NextRequest, { params }: Ctx) {
  const { id } = await params
  const database = await db()
  if (!(await getReadingListForAdmin(database, id))) return NextResponse.json({ message: "Not found" }, { status: 404 })
  try {
    await saveReadingList(database, (await request.json()) as ReadingListInput, id)
    return NextResponse.json({ id })
  } catch (error) {
    if (error instanceof ReadingListError) return NextResponse.json({ message: error.message }, { status: 400 })
    throw error
  }
}

/** DELETE /api/reading-lists/:id — the books themselves are untouched. */
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  await deleteReadingList(await db(), (await params).id)
  return NextResponse.json({ deleted: true })
}
