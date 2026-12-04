import { NextResponse, type NextRequest } from "next/server"
import { getCloudflareContext } from "@opennextjs/cloudflare"
import { randomKey } from "@/lib/upload-check"

type MediaBucket = {
  put(key: string, value: ArrayBuffer, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>
}

const MAX_BYTES = 100 * 1024 * 1024

/** POST /api/publishing/upload - stores a print-ready PDF in R2 under a key Lulu can fetch but no one can guess. */
export async function POST(request: NextRequest) {
  const { env } = await getCloudflareContext({ async: true })
  const bucket = (env as unknown as { MEDIA?: MediaBucket }).MEDIA
  const publicUrl = (process.env.R2_PUBLIC_URL || "").replace(/\/+$/, "")
  if (!bucket || !publicUrl) {
    return NextResponse.json(
      { message: "Media storage is not configured. Add the MEDIA bucket and R2_PUBLIC_URL." },
      { status: 503 }
    )
  }

  const form = await request.formData()
  const file = form.get("file")
  if (!(file instanceof File)) {
    return NextResponse.json({ message: "No file was uploaded." }, { status: 400 })
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ message: `${file.name} is larger than 100 MB.` }, { status: 413 })
  }
  const body = await file.arrayBuffer()
  if (String.fromCharCode(...new Uint8Array(body.slice(0, 5))) !== "%PDF-") {
    return NextResponse.json({ message: `${file.name} is not a PDF.` }, { status: 415 })
  }

  const key = randomKey("print/", file.name)
  await bucket.put(key, body, { httpMetadata: { contentType: "application/pdf" } })
  return NextResponse.json({ url: `${publicUrl}/${key}`, name: file.name, size: file.size })
}
