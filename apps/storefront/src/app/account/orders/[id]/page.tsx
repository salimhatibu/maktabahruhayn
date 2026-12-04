import type { Metadata } from "next"
import Link from "next/link"
import { notFound, redirect } from "next/navigation"
import { LIBRARY_PATH, digitalItemsInOrder } from "@maktabah/db"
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
  const hasDigital = paid && (await digitalItemsInOrder(await db(), order.id)) > 0
  return (
    <main className="wrap section-pad">
      <p>
        <Link href="/account">← Back to My Account</Link>
      </p>
      {hasDigital ? (
        <section className="panel">
          <h2 className="panel-title">Your digital products</h2>
          <p className="muted">They open in your Digital Products library, here in your account. There is nothing to download.</p>
          <p>
            <Link href={LIBRARY_PATH} className="btn btn-primary">
              Open Digital Products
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
