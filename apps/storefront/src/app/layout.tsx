import type { Metadata } from "next"
import { headers } from "next/headers"
import localFont from "next/font/local"
import { BackToTop } from "@/components/back-to-top"
import { CartProvider } from "@/components/cart-context"
import { NewsletterPopup } from "@/components/newsletter"
import { SiteFooter } from "@/components/site-footer"
import { LiveIsland } from "@/components/live-island"
import { SiteHeader } from "@/components/site-header"
import { StaleActionGuard } from "@/components/stale-action-guard"
import { getCustomer } from "@/lib/auth"
import { getCart, summarizeCart } from "@/lib/cart"
import { getFreeShipping } from "@/lib/catalogue"
import { currentRegion, listRegionOptions } from "@/lib/region-context"
import { siteUrl } from "@/lib/config"
import { currentLocale, isRtl } from "@/lib/i18n"
import { PREVIEW_HEADER } from "@/lib/maintenance"
import { getSiteConfig, themeCss, whatsappLink } from "@/lib/site-config"
import "./globals.css"

// Fonts are committed under ./fonts (SIL Open Font License, texts alongside)
// rather than fetched from Google at build time, so a build never depends on
// fonts.googleapis.com being reachable.

// Jost: a geometric sans in the British (Johnston/Futura) tradition.
const sans = localFont({
  variable: "--font-sans",
  src: [{ path: "./fonts/jost-latin.woff2", weight: "100 900", style: "normal" }],
  display: "swap",
  fallback: ["system-ui", "Arial", "sans-serif"],
})
// Cormorant Garamond: classical Garamond display serif for headings and the wordmark.
const serif = localFont({
  variable: "--font-serif",
  src: [
    { path: "./fonts/cormorant-garamond-latin.woff2", weight: "400 700", style: "normal" },
    { path: "./fonts/cormorant-garamond-italic-latin.woff2", weight: "400 700", style: "italic" },
  ],
  display: "swap",
  fallback: ["Georgia", "Times New Roman", "serif"],
})
const arabic = localFont({
  variable: "--font-arabic",
  src: [
    { path: "./fonts/amiri-400-arabic.woff2", weight: "400", style: "normal" },
    { path: "./fonts/amiri-700-arabic.woff2", weight: "700", style: "normal" },
  ],
  display: "swap",
  fallback: ["Times New Roman", "serif"],
})

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: {
    default: "Maktabah Ruhayn | Islamic Books, Qur'an, Hadith & Multi-volume Sets",
    template: "%s | Maktabah Ruhayn",
  },
  description:
    "An international Islamic bookstore: Qur'an, tafsir, hadith collections and children's books, priced in your currency. M-Pesa in Kenya, shipping worldwide.",
  openGraph: { siteName: "Maktabah Ruhayn", type: "website" },
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const [region, locale, requestHeaders] = await Promise.all([currentRegion(), currentLocale(), headers()])
  const previewing = requestHeaders.get(PREVIEW_HEADER) === "1"
  const [regions, cart, threshold, customer, site] = await Promise.all([
    Promise.resolve(listRegionOptions()),
    getCart(),
    getFreeShipping(region.currency),
    getCustomer().catch(() => null),
    getSiteConfig(),
  ])
  const whatsapp = whatsappLink(site.business.whatsapp, `Assalamu alaikum ${site.business.name}, `)

  return (
    <html lang={locale} dir={isRtl(locale) ? "rtl" : "ltr"}>
      <head>
        <style dangerouslySetInnerHTML={{ __html: themeCss(site.theme) }} />
      </head>
      <body className={`${sans.variable} ${serif.variable} ${arabic.variable}`}>
        <CartProvider
          initialSummary={summarizeCart(cart)}
          freeShippingThreshold={threshold}
          currency={region.currency}
        >
          {previewing ? (
            <div className="preview-bar" role="status">
              <span>Preview: the shop is in maintenance mode, and visitors see the maintenance page.</span>
              <a href="?preview=exit">Exit preview</a>
            </div>
          ) : null}
          {site.content.announcement ? <div className="announcement">{site.content.announcement}</div> : null}
          <SiteHeader
            region={region}
            regions={regions}
            freeShippingThreshold={threshold}
            customer={customer}
            site={site}
            locale={locale}
          />
          <div id="main">{children}</div>
          <SiteFooter site={site} country={region.country} locale={locale} />
          <BackToTop />
          <LiveIsland />
          {whatsapp ? (
            <a className="whatsapp-fab" href={whatsapp} target="_blank" rel="noopener noreferrer" aria-label="Chat with us on WhatsApp">
              <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true" fill="currentColor">
                <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2c-1.5 0-3-.4-4.3-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.4.8 3.2.7.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z" />
              </svg>
            </a>
          ) : null}
          <NewsletterPopup defaultCountry={region.country} />
          <StaleActionGuard />
        </CartProvider>
      </body>
    </html>
  )
}
