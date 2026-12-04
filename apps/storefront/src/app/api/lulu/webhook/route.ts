import { NextResponse, type NextRequest } from "next/server"
import { verifyLuluWebhook, updateLuluPrintJobStatus } from "@maktabah/db"
import { db } from "@/lib/db"

type WebhookPayload = {
  topic: string
  data: {
    id: number
    status: { name: string; message?: string }
    line_item_statuses?: {
      name: string
      messages?: { tracking_id?: string; tracking_urls?: string[] }
    }[]
  }
}

export async function POST(request: NextRequest) {
  const secret = process.env.LULU_WEBHOOK_SECRET
  if (!secret) {
    return NextResponse.json({ message: "Webhook not configured." }, { status: 503 })
  }

  const rawBody = await request.text()
  const signature = request.headers.get("Lulu-HMAC-SHA256") || ""

  const valid = await verifyLuluWebhook(secret, rawBody, signature)
  if (!valid) {
    return NextResponse.json({ message: "Invalid signature." }, { status: 401 })
  }

  const payload = JSON.parse(rawBody) as WebhookPayload
  if (payload.topic !== "PRINT_JOB_STATUS_CHANGED") {
    return NextResponse.json({ ok: true })
  }

  const { data } = payload
  const database = await db()

  let trackingId: string | undefined
  let trackingUrl: string | undefined
  if (data.status.name === "SHIPPED" && data.line_item_statuses?.length) {
    const shipped = data.line_item_statuses.find((s) => s.name === "SHIPPED")
    trackingId = shipped?.messages?.tracking_id || undefined
    trackingUrl = shipped?.messages?.tracking_urls?.[0] || undefined
  }

  await updateLuluPrintJobStatus(database, data.id, data.status.name, {
    trackingId,
    trackingUrl,
    error: data.status.name === "REJECTED" ? data.status.message : undefined,
  })

  return NextResponse.json({ ok: true })
}
