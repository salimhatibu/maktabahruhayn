import type { LuluConfig } from "@maktabah/db"

/** Lulu credentials for quoting international shipping; null until both secrets are set. */
export function luluConfig(): LuluConfig | null {
  const config: LuluConfig = {
    clientKey: process.env.LULU_CLIENT_KEY || "",
    clientSecret: process.env.LULU_CLIENT_SECRET || "",
    environment: process.env.LULU_ENVIRONMENT === "production" ? "production" : "sandbox",
  }
  return config.clientKey && config.clientSecret ? config : null
}
