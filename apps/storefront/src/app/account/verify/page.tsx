import type { Metadata } from "next"
import Link from "next/link"
import { VerifyEmailForm } from "../forms"

export const metadata: Metadata = { title: "Confirm your email", robots: { index: false, follow: false } }
export const dynamic = "force-dynamic"

/**
 * Landing page for the verification link. Opening it changes nothing; the
 * button does, so link scanners in mail clients cannot use the token up.
 */
export default async function VerifyEmailPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams
  const valid = typeof token === "string" && /^[0-9a-f]{64}$/.test(token)
  return (
    <main className="wrap section-pad">
      <section className="panel confirm">
        <p className="hero-kicker">Your account</p>
        <h1 className="serif-title">Confirm your email</h1>
        {valid ? (
          <>
            <p>Press the button to confirm this email address for your Maktabah Ruhayn account.</p>
            <VerifyEmailForm token={token} />
          </>
        ) : (
          <p>
            This link is incomplete. Open it again from the email, or <Link href="/account">send a new one from your account</Link>.
          </p>
        )}
      </section>
    </main>
  )
}
