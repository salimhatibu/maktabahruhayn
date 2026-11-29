import type { D1 } from "./client"

/**
 * Who is on the shop right now, for the "browsing now" badge.
 *
 * A browser is one row, keyed by a random cookie and refreshed by a heartbeat
 * every 25 seconds while its tab is visible. It counts once it has sent a
 * second heartbeat with the same cookie and stays counted for WINDOW seconds
 * after its last one. Requests that look automated never get this far: see
 * isAutomatedClient and isCrossSite, which the route checks first.
 */
export const PRESENCE_WINDOW = 70
/** Rows idle this long are deleted now and then. */
export const PRESENCE_SWEEP_AFTER = 60 * 30
const SWEEP_CHANCE = 0.1

/**
 * Crawlers, previewers, AI agents and automated browsers, by user agent.
 * Real browsers never send these words; a missing user agent is treated as
 * automated too.
 */
const AUTOMATED = new RegExp(
  [
    // Most crawlers name themselves "SomethingBot/1.0" or link their docs.
    "bot/", "bot;", "\\+https?://", "crawl", "spider", "slurp", "scrap",
    "headless", "phantomjs", "puppeteer", "playwright", "selenium", "webdriver",
    "lighthouse", "pagespeed", "gtmetrix", "pingdom", "uptime",
    "gptbot", "chatgpt", "oai-searchbot", "claudebot", "claude-user", "claude-web", "anthropic",
    "perplexity", "google-inspectiontool", "googlebot", "google-extended", "googleother", "adsbot",
    "mediapartners", "bingbot", "bingpreview", "yandex", "baiduspider", "duckduckbot", "applebot",
    "facebookexternalhit", "facebookcatalog", "meta-externalagent", "twitterbot", "linkedinbot",
    "bytespider", "petalbot", "ahrefs", "semrush", "mj12bot", "dotbot",
    "curl/", "wget/", "python-", "python/", "httpclient", "okhttp", "axios/", "node-fetch", "undici",
    "go-http-client", "java/", "libwww", "postmanruntime", "insomnia",
  ].join("|"),
  "i"
)

export function isAutomatedClient(userAgent: string | null | undefined): boolean {
  const ua = (userAgent || "").trim()
  return ua.length < 20 || AUTOMATED.test(ua)
}

/**
 * True unless the request plainly comes from a page on this site. Browsers
 * send Sec-Fetch-Site and Origin on a fetch POST; another site's page, or a
 * script with neither, is refused.
 */
export function isCrossSite(headers: { origin?: string | null; host?: string | null; secFetchSite?: string | null }): boolean {
  const site = headers.secFetchSite?.toLowerCase()
  if (site && site !== "same-origin") return true
  if (!headers.origin || !headers.host) return true
  try {
    return new URL(headers.origin).host.toLowerCase() !== headers.host.toLowerCase()
  } catch {
    return true
  }
}

/**
 * Records a heartbeat and returns how many people are browsing, counting the
 * caller once: everyone else who has sent at least two heartbeats within the
 * window, plus this browser.
 */
export async function recordPresence(db: D1, token: string, now = Math.floor(Date.now() / 1000)): Promise<number> {
  await db
    .prepare(
      `INSERT INTO presence (token, last_seen, first_seen, beats) VALUES (?1, ?2, ?2, 1)
       ON CONFLICT (token) DO UPDATE SET last_seen = excluded.last_seen, beats = presence.beats + 1,
         first_seen = COALESCE(presence.first_seen, excluded.first_seen)`
    )
    .bind(token, now)
    .run()
  const row = await db
    .prepare(`SELECT COUNT(*) AS n FROM presence WHERE last_seen > ?1 AND beats >= 2 AND token != ?2`)
    .bind(now - PRESENCE_WINDOW, token)
    .first<{ n: number }>()
  if (Math.random() < SWEEP_CHANCE) {
    await db.prepare(`DELETE FROM presence WHERE last_seen < ?1`).bind(now - PRESENCE_SWEEP_AFTER).run()
  }
  return Number(row?.n || 0) + 1
}
