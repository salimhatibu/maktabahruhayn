import type { LuluConfig } from "@maktabah/db"

export function luluConfig(): LuluConfig | null {
  const config: LuluConfig = {
    clientKey: process.env.LULU_CLIENT_KEY || "",
    clientSecret: process.env.LULU_CLIENT_SECRET || "",
    environment: (process.env.LULU_ENVIRONMENT || "sandbox") as LuluConfig["environment"],
  }
  return config.clientKey && config.clientSecret ? config : null
}
