import type { Metadata } from "next"
import Link from "next/link"
import { checkPasswordResetToken } from "@maktabah/db"
import { db } from "@/lib/db"
import { ResetPasswordForm } from "../forms"

export const metadata: Metadata = { title: "Choose a New Password", robots: { index: false, follow: false } }
export const dynamic = "force-dynamic"

/**
 * Landing page for a reset link. Opening it only checks the link; nothing is
 * changed until the form is sent, so mail scanners cannot use it up.
 */
export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams
  const state = await checkPasswordResetToken(await db(), token)
  return (
    <main className="wrap auth-page">
      <section className="panel">
        {state.ok ? (
          <>
            <h1 className="serif-title">Choose a new password</h1>
            <p className="muted">
              After saving, you&apos;ll be signed in here and signed out everywhere else.
            </p>
            <ResetPasswordForm token={token as string} />
          </>
        ) : (
          <>
            <h1 className="serif-title">{state.reason === "expired" ? "This link has expired" : "This link can't be used"}</h1>
            <p>
              {state.reason === "expired"
                ? "Reset links work for one hour, to keep your account safe."
                : state.reason === "used"
                  ? "This link has already been used. Each link works once."
                  : "The link is incomplete or no longer valid. Make sure you opened the newest email we sent."}
            </p>
            <Link href="/account/forgot" className="btn btn-primary btn-block">
              Send me a new link
            </Link>
            <p className="auth-aside">
              <Link href="/account/login">Back to sign in</Link>
            </p>
          </>
        )}
      </section>
    </main>
  )
}
