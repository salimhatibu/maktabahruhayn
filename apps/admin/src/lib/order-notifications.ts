import { getCloudflareContext } from "@opennextjs/cloudflare"
import { digitalFileKey, privateFileKey } from "@maktabah/db"

type Head = { head(key: string): Promise<unknown | null> }

export const orderNotificationConfig = () => ({
  endpoint: process.env.EMAIL_API_URL,
  token: process.env.EMAIL_API_KEY,
  from: process.env.SMTP_FROM,
  storeUrl: process.env.STOREFRONT_URL,
  async digitalFileAvailable(url: string) {
    const { env } = await getCloudflareContext({ async: true })
    const { LIBRARY, MEDIA } = env as unknown as { LIBRARY?: Head; MEDIA?: Head }
    const privateKey = privateFileKey(url)
    if (privateKey) {
      if (!LIBRARY) throw new Error("The LIBRARY binding is not configured.")
      return (await LIBRARY.head(privateKey)) !== null
    }
    const key = digitalFileKey(url, process.env.R2_PUBLIC_URL || "")
    if (!key) return false
    if (!MEDIA) throw new Error("The MEDIA binding is not configured.")
    return (await MEDIA.head(key)) !== null
  },
})
