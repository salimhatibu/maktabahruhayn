import { getCloudflareContext } from "@opennextjs/cloudflare"
import { digitalFileKey, privateFileKey } from "@maktabah/db"

export type R2Range = { offset: number; length?: number } | { suffix: number }

export type R2File = {
  body: ReadableStream<Uint8Array>
  size: number
  httpEtag?: string
  range?: { offset?: number; length?: number; suffix?: number }
  httpMetadata?: { contentType?: string }
}

type Bucket = {
  get(key: string, options?: { range?: R2Range }): Promise<R2File | null>
  head(key: string): Promise<{ size: number; httpEtag?: string; httpMetadata?: { contentType?: string } } | null>
}

/**
 * Where a digital product's file lives. New uploads go to the private LIBRARY
 * bucket (`library:<key>`); older ones are in the public MEDIA bucket and are
 * still read from there until the admin moves them.
 */
export async function locateDigitalFile(fileUrl: string | null | undefined): Promise<{ bucket: Bucket; key: string } | null> {
  if (!fileUrl) return null
  const { env } = await getCloudflareContext({ async: true })
  const bindings = env as unknown as { LIBRARY?: Bucket; MEDIA?: Bucket }
  const privateKey = privateFileKey(fileUrl)
  if (privateKey) return bindings.LIBRARY ? { bucket: bindings.LIBRARY, key: privateKey } : null
  const publicKey = digitalFileKey(fileUrl, process.env.R2_PUBLIC_URL || "")
  return publicKey && bindings.MEDIA ? { bucket: bindings.MEDIA, key: publicKey } : null
}

export async function digitalFileExists(fileUrl: string): Promise<boolean> {
  const found = await locateDigitalFile(fileUrl)
  if (!found) return false
  return (await found.bucket.head(found.key)) !== null
}
