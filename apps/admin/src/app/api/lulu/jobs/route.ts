import { NextResponse } from "next/server"
import { listLuluPrintJobs, listOrdersAwaitingLulu } from "@maktabah/db"
import { db } from "@/lib/db"
import { luluConfig } from "@/lib/lulu"

/** GET /api/lulu/jobs - orders sent to Lulu, and paid Lulu-shipped orders still waiting to be sent. */
export async function GET() {
  const database = await db()
  const [jobs, awaiting] = await Promise.all([listLuluPrintJobs(database), listOrdersAwaitingLulu(database)])
  return NextResponse.json({ jobs, awaiting, configured: Boolean(luluConfig()) })
}
