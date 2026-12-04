import { NextResponse, type NextRequest } from "next/server"
import { listWebhooks, registerWebhook, deleteWebhook } from "@maktabah/db"
import { luluConfig } from "@/lib/lulu"

function requireLulu() {
  const config = luluConfig()
  if (!config) {
    return { error: NextResponse.json({ message: "Lulu API is not configured." }, { status: 503 }) }
  }
  return { config }
}

/** GET /api/lulu/webhooks — list registered webhooks. */
export async function GET() {
  const { config, error } = requireLulu()
  if (error) return error

  try {
    const webhooks = await listWebhooks(config)
    return NextResponse.json({ webhooks })
  } catch (err) {
    return NextResponse.json({ message: (err as Error).message }, { status: 502 })
  }
}

/** POST /api/lulu/webhooks — register the storefront webhook URL. */
export async function POST(request: NextRequest) {
  const { config, error } = requireLulu()
  if (error) return error

  const body = (await request.json()) as { url: string }
  if (!body.url) {
    return NextResponse.json({ message: "URL is required." }, { status: 400 })
  }

  try {
    const webhook = await registerWebhook(config, body.url)
    return NextResponse.json({ webhook })
  } catch (err) {
    return NextResponse.json({ message: (err as Error).message }, { status: 502 })
  }
}

/** DELETE /api/lulu/webhooks — remove a webhook by id (passed as ?id=...). */
export async function DELETE(request: NextRequest) {
  const { config, error } = requireLulu()
  if (error) return error

  const id = request.nextUrl.searchParams.get("id")
  if (!id) {
    return NextResponse.json({ message: "Webhook id is required." }, { status: 400 })
  }

  try {
    await deleteWebhook(config, id)
    return NextResponse.json({ deleted: true })
  } catch (err) {
    return NextResponse.json({ message: (err as Error).message }, { status: 502 })
  }
}
