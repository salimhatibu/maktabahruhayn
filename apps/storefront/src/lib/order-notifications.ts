import { notifyOrder, type D1 } from "@maktabah/db"
import { digitalFileExists } from "./library-files"

export async function notifyConfirmedOrder(database: D1, orderId: string) {
  const config = {
    endpoint: process.env.EMAIL_API_URL,
    token: process.env.EMAIL_API_KEY,
    from: process.env.SMTP_FROM,
    storeUrl: process.env.SITE_URL,
    digitalFileAvailable: digitalFileExists,
  }
  const notification = await notifyOrder(database, orderId, "order_placed", config)
  const digital = await notifyOrder(database, orderId, "digital_delivery", config)
  if (!digital.ok) console.error(`Digital delivery for order ${orderId} failed: ${digital.error}`)
  return notification
}
