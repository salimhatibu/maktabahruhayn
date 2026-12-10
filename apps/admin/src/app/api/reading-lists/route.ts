import { NextResponse, type NextRequest } from "next/server"
import { listReadingListsForAdmin, ReadingListError, saveReadingList, type ReadingListInput } from "@maktabah/db"
import { db } from "@/lib/db"

/** GET /api/reading-lists — every reading list, drafts included. */
export async function GET() {
  return NextResponse.json({ lists: await listReadingListsForAdmin(await db()) })
}

/** POST /api/reading-lists — create a list with its books. */
export async function POST(request: NextRequest) {
  try {
    const id = await saveReadingList(await db(), (await request.json()) as ReadingListInput)
    return NextResponse.json({ id }, { status: 201 })
  } catch (error) {
    if (error instanceof ReadingListError) return NextResponse.json({ message: error.message }, { status: 400 })
    throw error
  }
}
