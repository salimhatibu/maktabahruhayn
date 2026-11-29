import { NextResponse, type NextRequest } from "next/server"
import { isAutomatedClient, isCrossSite, recordPresence } from "@maktabah/db"
import { db } from "@/lib/db"
import { LIMITS, throttle } from "@/lib/rate-limit"

/**
 * POST /api/presence — heartbeat, and the count of people on the site.
 *
 * Only a page on this site, in a browser that does not announce itself as a
 * bot or automation, is recorded. A browser counts from its second heartbeat
 * with the same cookie (see recordPresence), so one-off requests and clients
 * that drop cookies never inflate the figure. A refused request gets an empty
 * response; the badge then keeps what it had, or stays hidden.
 */
const COOKIE = "mr_presence"

const nothing = (status: number) => new NextResponse(null, { status, headers: { "Cache-Control": "no-store" } })

export async function POST(request: NextRequest) {
  if (isAutomatedClient(request.headers.get("user-agent"))) {
    return nothing(204)
  }
  if (
    isCrossSite({
      origin: request.headers.get("origin"),
      host: request.headers.get("host"),
      secFetchSite: request.headers.get("sec-fetch-site"),
    })
  ) {
    return nothing(403)
  }
  if (await throttle("presence", LIMITS.presence.ip)) {
    return nothing(429)
  }

  const existing = request.cookies.get(COOKIE)?.value
  const token = /^[A-Za-z0-9_-]{16,64}$/.test(existing || "") ? (existing as string) : crypto.randomUUID()

  let live: number | null = null
  try {
    live = await recordPresence(await db(), token)
  } catch {
    // The island is decoration: a database hiccup must not surface as an error.
  }

  const response = NextResponse.json({ live }, { headers: { "Cache-Control": "no-store" } })
  response.cookies.set(COOKIE, token, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 6,
  })
  return response
}
