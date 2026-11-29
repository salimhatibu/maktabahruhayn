import type { Metadata } from "next"
import Link from "next/link"
import { ForgotPasswordForm } from "../forms"

export const metadata: Metadata = { title: "Forgot Password", robots: { index: false } }

function safe(next?: string) {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/account"
}

export default async function ForgotPasswordPage({ searchParams }: { searchParams: Promise<{ next?: string; email?: string }> }) {
  const params = await searchParams
  const next = safe(params.next)
  return (
    <main className="wrap auth-page">
      <section className="panel">
        <h1 className="serif-title">Forgot your password?</h1>
        <p className="muted">
          Enter the email address you use with us and we&apos;ll send you a link to choose a new password.
        </p>
        <ForgotPasswordForm defaultEmail={typeof params.email === "string" ? params.email.slice(0, 254) : ""} />
        <p className="auth-aside">
          Remembered it? <Link href={`/account/login?next=${encodeURIComponent(next)}`}>Back to sign in</Link>
        </p>
      </section>
    </main>
  )
}
