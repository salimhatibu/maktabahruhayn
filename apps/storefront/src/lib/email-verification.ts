import { hashToken, sendEmailVerification, sendPasswordResetEmail } from "@maktabah/db"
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

/** Emails a password reset link if the address has an account. Never says which. */
export async function sendResetEmail(email: string, ip: string) {
  return sendPasswordResetEmail(
    await db(),
    email,
    {
      endpoint: process.env.EMAIL_API_URL,
      token: process.env.EMAIL_API_KEY,
      from: process.env.SMTP_FROM,
      storeUrl: siteUrl(),
    },
    ip ? await hashToken(`ip:${ip}`) : null
  )
}
