import { sendEmailVerification } from "@maktabah/db"
import { siteUrl } from "./config"
import { db } from "./db"

/** Emails the customer a verification link through the shop's email provider. */
export async function sendVerificationEmail(customerId: string) {
  return sendEmailVerification(await db(), customerId, {
    endpoint: process.env.EMAIL_API_URL,
    token: process.env.EMAIL_API_KEY,
    from: process.env.SMTP_FROM,
    storeUrl: siteUrl(),
  })
}
