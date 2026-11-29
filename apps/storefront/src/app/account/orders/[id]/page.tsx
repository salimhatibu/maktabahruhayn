import type { Metadata } from "next"
import Link from "next/link"
import { notFound, redirect } from "next/navigation"
import { cardDecksInOrder } from "@maktabah/db"
import { OrderDetails } from "@/components/order-details"
import { getCustomer, getOrder } from "@/lib/auth"
import { db } from "@/lib/db"

export const metadata: Metadata = { title: "Order Details", robots: { index: false } }

export default async function AccountOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const customer = await getCustomer().catch(() => null)
  if (!customer) {
    redirect(`/account/login?next=/account/orders/${id}`)
  }
  const order = await getOrder(id)
  if (!order) {
    notFound()
  }
  const paid = order.payment_status === "captured" && order.status !== "cancelled"
  const hasCards = paid && (await cardDecksInOrder(await db(), order.id)).length > 0
  return (
    <main className="wrap section-pad">
      <p>
        <Link href="/account">← Back to My Account</Link>
      </p>
      {hasCards ? (
        <section className="panel">
          <h2 className="panel-title">Your Ta&rsquo;aruf Cards</h2>
          <p className="muted">Your cards are read online here in your account. There is no file to download.</p>
          <p>
            <Link href="/account/cards" className="btn btn-primary">
              Open Ta&rsquo;aruf Cards
            </Link>
          </p>
        </section>
      ) : null}
      <section className="panel">
        <OrderDetails order={order} />
      </section>
    </main>
  )
}
