"use client"

import { CreditCard } from "@medusajs/icons"
import { Button, Input, StatusBadge, Table, Text, toast } from "@medusajs/ui"
import { useState } from "react"
import Link from "next/link"
import { ErrorNote, Field, PageHeader, Section, Segmented } from "@/components/kit"
import { api, dateTime, isoDay, money, useApi } from "@/lib/api"

type PaymentsData = {
  payments: { order_id: string; display_id: number; email: string; created_at: string; provider_id: string; amount: number; currency_code: string; captured: boolean; refunded: number }[]
  totals: { provider_id: string; currency_code: string; captured: number; pending: number; refunded: number; count: number }[]
  providers: { mpesa: boolean }
  mpesaCheckouts: {
    id: string
    phone: string
    amount: number | null
    checkout_id: string | null
    status: "starting" | "pending" | "confirmed" | "review"
    review_reason: string | null
    created_at: string
    email: string | null
  }[]
  manualSubmissions: {
    id: string
    reference: string
    amount: number
    currency_code: string
    status: "pending" | "captured"
    created_at: string
    email: string | null
    message: string
  }[]
}

type PaymentRequest = {
  id: string
  phone: string
  amount: number
  reference: string
  status: "pending" | "paid" | "failed" | "cancelled" | "review"
  mpesa_receipt: string | null
  result_description: string | null
  created_at: string
}

const PROVIDERS: Record<string, string> = {
  pp_daraja_daraja: "M-Pesa",
  pp_system_default: "Manual / Test",
  mpesa: "M-Pesa",
  manual: "M-Pesa (manual)",
  paystack: "Card (Paystack)",
  stripe: "Card (Stripe, old)",
}

const STATUS_COLOR = { pending: "orange", paid: "green", failed: "red", cancelled: "grey", review: "orange" } as const

const PaymentsPage = () => {
  const [range, setRange] = useState<"7" | "30" | "90" | "365">("30")
  const today = new Date()
  const from = isoDay(new Date(today.getTime() - (Number(range) - 1) * 86400000))
  const to = isoDay(today)
  const payments = useApi<PaymentsData>(`/api/payments?from=${from}&to=${to}`)
  const requests = useApi<{ requests: PaymentRequest[] }>("/api/payment-requests")
  const [form, setForm] = useState({ phone: "", amount: "", reference: "", description: "" })
  const [sending, setSending] = useState(false)
  const [reviewing, setReviewing] = useState<string | null>(null)

  const retryCheckout = async (id: string) => {
    setReviewing(id)
    try {
      const result = await api<{ notificationError?: string }>(`/api/payments/mpesa/${id}`, { method: "POST" })
      toast.success("Order created.")
      if (result.notificationError) toast.error(`Order email failed: ${result.notificationError}`)
      payments.reload()
    } catch (error) {
      toast.error((error as Error).message)
    } finally {
      setReviewing(null)
    }
  }

  const review = async (submission: PaymentsData["manualSubmissions"][number], action: "verify" | "reject") => {
    if (
      action === "verify" &&
      !window.confirm(
        submission.status === "captured"
          ? "Retry creating the order for this already-verified M-Pesa payment?"
          : "Verify that this exact M-Pesa payment was received before creating the order?"
      )
    ) {
      return
    }
    setReviewing(submission.id)
    try {
      const result = await api<{ displayId?: number; notificationError?: string }>(`/api/payments/manual/${submission.id}`, {
        method: "POST",
        json: { action },
      })
      toast.success(action === "verify" ? `Payment verified. Order #${result.displayId} created.` : "Submission rejected.")
      if (result.notificationError) toast.error(`Order email failed: ${result.notificationError}`)
      payments.reload()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setReviewing(null)
    }
  }

  const deleteRequest = async (id: string) => {
    if (!window.confirm("Delete this M-Pesa request? This cannot be undone.")) return
    setReviewing(id)
    try {
      await api(`/api/payment-requests/${id}`, { method: "DELETE" })
      toast.success("Request deleted.")
      requests.reload()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setReviewing(null)
    }
  }

  const send = async () => {
    setSending(true)
    try {
      const { message } = await api<{ id: string; message: string }>("/api/payment-requests", {
        method: "POST",
        json: { ...form, amount: Number(form.amount), description: form.description || undefined },
      })
      toast.success(message || "M-Pesa request submitted.")
      setForm({ phone: "", amount: "", reference: "", description: "" })
      requests.reload()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSending(false)
    }
  }

  return (
    <div>
      <PageHeader icon={CreditCard} tone="green"
        title="Payments"
        subtitle="Payments across orders, plus M-Pesa requests for phone and WhatsApp orders."
        actions={
          <Segmented
            options={[
              { value: "7", label: "7D" },
              { value: "30", label: "30D" },
              { value: "90", label: "90D" },
              { value: "365", label: "12M" },
            ]}
            value={range}
            onChange={setRange}
          />
        }
      />
      <ErrorNote message={payments.error} />

      <Section
        title="Payment methods"
        description="Payment totals include historical orders."
        flush
        actions={
          <div className="flex flex-wrap gap-4">
            <StatusBadge color={payments.data?.providers.mpesa ? "green" : "orange"}>
              M-Pesa {payments.data?.providers.mpesa ? "connected" : "not connected"}
            </StatusBadge>
          </div>
        }
      >
        <div className="mr-scroll-x">
            <Table>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>Method</Table.HeaderCell>
              <Table.HeaderCell className="text-right">Payments</Table.HeaderCell>
              <Table.HeaderCell className="text-right">Captured</Table.HeaderCell>
              <Table.HeaderCell className="text-right">Authorized</Table.HeaderCell>
              <Table.HeaderCell className="text-right">Refunded</Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {(payments.data?.totals || []).map((t) => (
              <Table.Row key={`${t.provider_id}-${t.currency_code}`}>
                <Table.Cell>{PROVIDERS[t.provider_id] || t.provider_id}</Table.Cell>
                <Table.Cell className="text-right mr-tabular">{t.count}</Table.Cell>
                <Table.Cell className="text-right mr-tabular">{money(t.captured, t.currency_code)}</Table.Cell>
                <Table.Cell className="text-right mr-tabular">{money(t.pending, t.currency_code)}</Table.Cell>
                <Table.Cell className="text-right mr-tabular">{money(t.refunded, t.currency_code)}</Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table>
            </div>
      </Section>

      <Section
        title="M-Pesa checkout attempts"
        description="Do not send another prompt while an outcome is uncertain. Check the Safaricom records and contact the customer. Only callback-confirmed payments can be retried here."
        flush
        actions={<Button size="small" variant="transparent" onClick={payments.reload}>Refresh</Button>}
      >
        {payments.data?.mpesaCheckouts.length ? (
          <div className="mr-scroll-x">
            <Table>
              <Table.Header><Table.Row>
                <Table.HeaderCell>Started</Table.HeaderCell>
                <Table.HeaderCell>Customer / phone</Table.HeaderCell>
                <Table.HeaderCell>Expected amount</Table.HeaderCell>
                <Table.HeaderCell>Request ID</Table.HeaderCell>
                <Table.HeaderCell>Status</Table.HeaderCell>
                <Table.HeaderCell>Action</Table.HeaderCell>
              </Table.Row></Table.Header>
              <Table.Body>
                {payments.data.mpesaCheckouts.map((attempt) => (
                  <Table.Row key={attempt.id}>
                    <Table.Cell>{dateTime(attempt.created_at)}</Table.Cell>
                    <Table.Cell>{attempt.email || "—"}<br />{attempt.phone}</Table.Cell>
                    <Table.Cell>{attempt.amount === null ? "Not prepared" : money(attempt.amount, "kes")}</Table.Cell>
                    <Table.Cell>{attempt.checkout_id || "Not received"}</Table.Cell>
                    <Table.Cell>{attempt.review_reason === "callback_mismatch" ? "Callback mismatch" : attempt.status}</Table.Cell>
                    <Table.Cell>
                      {attempt.status === "confirmed" ? (
                        <Button size="small" isLoading={reviewing === attempt.id} disabled={reviewing !== null}
                          onClick={() => retryCheckout(attempt.id)}>Retry order</Button>
                      ) : "Check Safaricom"}
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table>
          </div>
        ) : <Text size="small" className="text-ui-fg-muted px-6 py-4">No unresolved checkout attempts.</Text>}
      </Section>

      <Section
        title="M-Pesa messages awaiting verification"
        description="Compare the message, transaction code, and amount with the M-Pesa payment received. Verifying creates the order; the shopper's message alone never confirms payment."
        flush
        actions={
          <Button size="small" variant="transparent" onClick={payments.reload}>
            Refresh
          </Button>
        }
      >
        {payments.data?.manualSubmissions.length ? (
          <div className="mr-scroll-x">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>Submitted</Table.HeaderCell>
                  <Table.HeaderCell>Customer</Table.HeaderCell>
                  <Table.HeaderCell>Confirmation message</Table.HeaderCell>
                  <Table.HeaderCell className="text-right">Expected amount</Table.HeaderCell>
                  <Table.HeaderCell>Review</Table.HeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {payments.data.manualSubmissions.map((submission) => (
                  <Table.Row key={submission.id}>
                    <Table.Cell>{dateTime(submission.created_at)}</Table.Cell>
                    <Table.Cell>{submission.email || "—"}</Table.Cell>
                    <Table.Cell>
                      <div className="max-w-[420px] whitespace-pre-wrap break-words text-sm">
                        {submission.message || "Message could not be read"}
                      </div>
                    </Table.Cell>
                    <Table.Cell className="text-right mr-tabular">
                      {money(submission.amount, submission.currency_code)}
                    </Table.Cell>
                    <Table.Cell>
                      <div className="flex gap-2">
                        <Button
                          size="small"
                          isLoading={reviewing === submission.id}
                          disabled={reviewing !== null}
                          onClick={() => review(submission, "verify")}
                        >
                          {submission.status === "captured" ? "Retry order creation" : "Verify & create order"}
                        </Button>
                        <Button
                          size="small"
                          variant="secondary"
                          disabled={reviewing !== null}
                          onClick={() => review(submission, "reject")}
                        >
                          Reject
                        </Button>
                      </div>
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table>
          </div>
        ) : (
          <Text size="small" className="text-ui-fg-muted px-6 py-4">
            No M-Pesa messages are awaiting verification.
          </Text>
        )}
      </Section>

      <Section title="M-Pesa STK Push" description="Send a payment prompt to a customer's phone (Kenya, KES).">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
          <Field label="Phone">
            <Input placeholder="07XX XXX XXX" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </Field>
          <Field label="Amount (KES)">
            <Input type="number" min={1} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
          </Field>
          <Field label="Account reference" hint="Up to 12 characters, e.g. an order number">
            <Input maxLength={12} value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} />
          </Field>
          <Field label="Description (optional)">
            <Input maxLength={100} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </Field>
        </div>
        <div className="mt-4 flex justify-end">
          <Button isLoading={sending} disabled={!form.phone || !form.amount || !form.reference} onClick={send}>
            Send STK Push
          </Button>
        </div>
      </Section>

      <Section
        title="Recent M-Pesa requests"
        flush
        actions={
          <Button size="small" variant="transparent" onClick={requests.reload}>
            Refresh
          </Button>
        }
      >
        <div className="mr-scroll-x">
            <Table>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>Sent</Table.HeaderCell>
              <Table.HeaderCell>Phone</Table.HeaderCell>
              <Table.HeaderCell>Reference</Table.HeaderCell>
              <Table.HeaderCell>Status</Table.HeaderCell>
              <Table.HeaderCell>Receipt / note</Table.HeaderCell>
              <Table.HeaderCell className="text-right">Amount</Table.HeaderCell>
              <Table.HeaderCell />
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {(requests.data?.requests || []).map((r) => (
              <Table.Row key={r.id}>
                <Table.Cell>{dateTime(r.created_at)}</Table.Cell>
                <Table.Cell>{r.phone}</Table.Cell>
                <Table.Cell>{r.reference}</Table.Cell>
                <Table.Cell>
                  <StatusBadge color={STATUS_COLOR[r.status]}>{r.status[0].toUpperCase() + r.status.slice(1)}</StatusBadge>
                </Table.Cell>
                <Table.Cell className="text-ui-fg-subtle max-w-[320px] truncate">{r.mpesa_receipt || r.result_description}</Table.Cell>
                <Table.Cell className="text-right mr-tabular">{money(r.amount, "kes")}</Table.Cell>
                <Table.Cell>
                  <Button size="small" variant="danger" isLoading={reviewing === r.id} onClick={() => deleteRequest(r.id)}>
                    Delete
                  </Button>
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table>
            </div>
        {!requests.data?.requests.length ? (
          <Text size="small" className="text-ui-fg-muted px-6 py-4">
            No requests yet.
          </Text>
        ) : null}
      </Section>

      <Section title="Order payments" flush>
        <div className="mr-scroll-x">
            <Table>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>Order</Table.HeaderCell>
              <Table.HeaderCell>Date</Table.HeaderCell>
              <Table.HeaderCell>Customer</Table.HeaderCell>
              <Table.HeaderCell>Method</Table.HeaderCell>
              <Table.HeaderCell>Status</Table.HeaderCell>
              <Table.HeaderCell className="text-right">Amount</Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {(payments.data?.payments || []).map((p, i) => (
              <Table.Row key={`${p.order_id}-${i}`}>
                <Table.Cell>
                  <Link href={`/orders/${p.order_id}`}>#{p.display_id}</Link>
                </Table.Cell>
                <Table.Cell>{dateTime(p.created_at)}</Table.Cell>
                <Table.Cell>{p.email}</Table.Cell>
                <Table.Cell>{PROVIDERS[p.provider_id] || p.provider_id}</Table.Cell>
                <Table.Cell>
                  <StatusBadge color={p.refunded ? "grey" : p.captured ? "green" : "blue"}>
                    {p.refunded ? "Refunded" : p.captured ? "Captured" : "Authorized"}
                  </StatusBadge>
                </Table.Cell>
                <Table.Cell className="text-right mr-tabular">{money(p.amount, p.currency_code)}</Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table>
            </div>
      </Section>
    </div>
  )
}


export default PaymentsPage
