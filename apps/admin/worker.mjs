import openNext from "./.open-next/worker.js"
import { digitalFileKey, retryFailedOrderNotifications, sendDueCartReminders, sendDueReviewRequests } from "@maktabah/db"

export * from "./.open-next/worker.js"

export default {
  fetch: openNext.fetch,

  // Hourly: retry order emails that failed, then send due review requests and
  // enabled abandoned-cart reminders.
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(
      retryFailedOrderNotifications(env.DB, {
        endpoint: env.EMAIL_API_URL,
        token: env.EMAIL_API_KEY,
        from: env.SMTP_FROM,
        storeUrl: env.STOREFRONT_URL,
        async digitalFileAvailable(url) {
          const key = digitalFileKey(url, env.R2_PUBLIC_URL || "")
          if (!key) return false
          if (!env.MEDIA) throw new Error("The MEDIA binding is not configured.")
          return (await env.MEDIA.head(key)) !== null
        },
      }).then((result) => console.log("Order email retries", JSON.stringify(result)))
    )
    ctx.waitUntil(
      sendDueReviewRequests(env.DB, {
        endpoint: env.EMAIL_API_URL,
        token: env.EMAIL_API_KEY,
        from: env.SMTP_FROM,
        storeUrl: env.STOREFRONT_URL,
      }).then((result) => console.log("Review requests", JSON.stringify(result)))
    )
    ctx.waitUntil(
      sendDueCartReminders(env.DB, {
        endpoint: env.EMAIL_API_URL,
        token: env.EMAIL_API_KEY,
        from: env.SMTP_FROM,
        storeUrl: env.STOREFRONT_URL,
      }).then((result) => console.log("Cart reminders", JSON.stringify(result)))
    )
  },
}
