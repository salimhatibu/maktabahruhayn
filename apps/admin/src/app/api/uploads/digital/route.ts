import { NextResponse, type NextRequest } from "next/server"
import { getCloudflareContext } from "@opennextjs/cloudflare"
import { checkDigitalBytes, digitalType, randomKey } from "@/lib/upload-check"

import { PRIVATE_FILE_SCHEME } from "@maktabah/db"

type MediaBucket = {
  put(
    key: string,
    value: ArrayBuffer,
    options?: { httpMetadata?: { contentType?: string; contentDisposition?: string } }
  ): Promise<unknown>
}

const MAX_BYTES = 100 * 1024 * 1024

export async function POST(request: NextRequest) {
  const { env } = await getCloudflareContext({ async: true })
  const { LIBRARY, MEDIA } = env as unknown as { LIBRARY?: MediaBucket; MEDIA?: MediaBucket }
  const publicUrl = (process.env.R2_PUBLIC_URL || "").replace(/\/+$/, "")
  if (!LIBRARY && (!MEDIA || !publicUrl)) {
    return NextResponse.json(
      { message: "Digital file storage is not configured. Add the LIBRARY bucket binding." },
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

  const type = digitalType(file.name)
  if (!type) {
    return NextResponse.json({ message: "Upload a PDF, EPUB, ZIP, MP3, M4A or MP4 file." }, { status: 415 })
  }
  const bytes = await file.arrayBuffer()
  const problem = checkDigitalBytes(type, new Uint8Array(bytes.slice(0, 1024)))
  if (problem) return NextResponse.json({ message: `${file.name}: ${problem}` }, { status: 415 })

  const httpMetadata = {
    contentType: type,
    contentDisposition: `attachment; filename="${file.name.replace(/[^a-zA-Z0-9.\-_ ]/g, "_").slice(-100)}"`,
  }
  // The private bucket has no public hostname: the file is only ever read by
  // the storefront's owner-checked route. Without it (an older deployment)
  // the file goes to the public bucket under a random key, as before.
  if (LIBRARY) {
    const key = randomKey("library/", file.name)
    await LIBRARY.put(key, bytes, { httpMetadata })
    return NextResponse.json({ url: `${PRIVATE_FILE_SCHEME}${key}`, name: file.name, size: file.size, private: true })
  }
  const key = randomKey("digital/", file.name)
  await MEDIA!.put(key, bytes, { httpMetadata })
  return NextResponse.json({ url: `${publicUrl}/${key}`, name: file.name, size: file.size, private: false })
}
