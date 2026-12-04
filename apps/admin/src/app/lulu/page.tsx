"use client"

import { BookOpen } from "@medusajs/icons"
import { Button, Container, Heading, Input, Label, Select, StatusBadge, Table, Text, toast } from "@medusajs/ui"
import Link from "next/link"
import { useCallback, useState } from "react"
import { PageHeader, Section } from "@/components/kit"
import { api, useApi } from "@/lib/api"

type QuotePub = { id: string; title: string; podPackageId: string | null; pageCount: number | null }

type QuoteRow = {
  level: string
  currency?: string
  shippingExcl?: number
  shippingIncl?: number
  printIncl?: number
  totalIncl?: number
  error?: string
}

function QuoteTester() {
  const { data } = useApi<{ publications: QuotePub[] }>("/api/publishing")
  const ready = (data?.publications || []).filter((p) => p.podPackageId && p.pageCount)
  const [pubId, setPubId] = useState("")
  const [country, setCountry] = useState("GB")
  const [postcode, setPostcode] = useState("")
  const [quantity, setQuantity] = useState("1")
  const [rows, setRows] = useState<QuoteRow[] | null>(null)
  const [busy, setBusy] = useState(false)

  const pub = ready.find((p) => p.id === pubId)

  const run = useCallback(async () => {
    if (!pub) {
      toast.error("Choose a publication with a package ID and page count.")
      return
    }
    setBusy(true)
    setRows(null)
    try {
      const result = await api<{ quotes: QuoteRow[] }>("/api/lulu/quote-test", {
        method: "POST",
        json: {
          podPackageId: pub.podPackageId,
          pageCount: pub.pageCount,
          quantity: Math.max(1, Number(quantity) || 1),
          country: country.trim(),
          postcode: postcode.trim(),
        },
      })
      setRows(result.quotes)
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setBusy(false)
    }
  }, [pub, quantity, country, postcode])

  return (
    <Container className="flex flex-col gap-3">
      <Text size="small" className="text-ui-fg-subtle">
        See Lulu&apos;s exact shipping and print cost for a publication, so you can compare it with Lulu&apos;s own
        calculator. Checkout charges the shopper the <strong>shipping including tax</strong>, converted to their
        currency.
      </Text>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label size="xsmall" weight="plus">Publication</Label>
          <Select size="small" value={pubId} onValueChange={setPubId}>
            <Select.Trigger><Select.Value placeholder="Choose a publication..." /></Select.Trigger>
            <Select.Content>
              {ready.map((p) => (
                <Select.Item key={p.id} value={p.id}>{p.title}</Select.Item>
              ))}
            </Select.Content>
          </Select>
        </div>
        <div>
          <Label size="xsmall" weight="plus">Quantity</Label>
          <Input size="small" inputMode="numeric" value={quantity} onChange={(e) => setQuantity(e.target.value.replace(/\D/g, ""))} />
        </div>
        <div>
          <Label size="xsmall" weight="plus">Destination country (2-letter)</Label>
          <Input size="small" value={country} onChange={(e) => setCountry(e.target.value.toUpperCase().slice(0, 2))} />
        </div>
        <div>
          <Label size="xsmall" weight="plus">Postcode</Label>
          <Input size="small" value={postcode} onChange={(e) => setPostcode(e.target.value)} />
        </div>
      </div>
      {pub ? (
        <Text size="xsmall" className="text-ui-fg-subtle break-all">Package: {pub.podPackageId} · {pub.pageCount} pages</Text>
      ) : null}
      <div>
        <Button size="small" disabled={busy || !pub} onClick={run}>{busy ? "Asking Lulu..." : "Get Lulu quote"}</Button>
      </div>
      {rows ? (
        <Table>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>Level</Table.HeaderCell>
              <Table.HeaderCell>Shipping (excl tax)</Table.HeaderCell>
              <Table.HeaderCell>Shipping (incl tax)</Table.HeaderCell>
              <Table.HeaderCell>Print (incl tax)</Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {rows.map((r) => (
              <Table.Row key={r.level}>
                <Table.Cell><Text size="xsmall">{r.level}</Text></Table.Cell>
                {r.error ? (
                  <Table.Cell><Text size="xsmall" className="text-ui-fg-error">{r.error}</Text></Table.Cell>
                ) : (
                  <>
                    <Table.Cell><Text size="xsmall">{r.shippingExcl?.toFixed(2)} {r.currency}</Text></Table.Cell>
                    <Table.Cell><Text size="xsmall" weight="plus">{r.shippingIncl?.toFixed(2)} {r.currency}</Text></Table.Cell>
                    <Table.Cell><Text size="xsmall">{r.printIncl?.toFixed(2)} {r.currency}</Text></Table.Cell>
                  </>
                )}
              </Table.Row>
            ))}
          </Table.Body>
        </Table>
      ) : null}
    </Container>
  )
}

type Webhook = { id: string; url: string; topics: string[]; is_active: boolean }

type PrintJob = {
  id: string
  orderId: string
  displayId: number
  email: string
  luluJobId: number
  status: string
  shippingLevel: string
  trackingUrl: string | null
  createdAt: string
}

type AwaitingOrder = { id: string; displayId: number; email: string; createdAt: string; shipping: string | null }

const JOB_COLORS: Record<string, "green" | "orange" | "red" | "blue" | "grey"> = {
  SHIPPED: "green",
  DELIVERED: "green",
  IN_PRODUCTION: "blue",
  PRODUCTION_READY: "blue",
  REJECTED: "red",
  CANCELED: "red",
}

function PrintJobs() {
  const { data, error, loading } = useApi<{ jobs: PrintJob[]; awaiting: AwaitingOrder[]; configured: boolean }>("/api/lulu/jobs")
  if (loading) return <div className="bg-ui-bg-component h-16 animate-pulse rounded" />
  if (error) return <Text className="text-ui-fg-error">{error}</Text>
  return (
    <div className="flex flex-col gap-2">
      <StatusBadge color={data?.configured ? "green" : "red"}>
        {data?.configured ? "Lulu credentials found" : "Lulu credentials missing on this Worker"}
      </StatusBadge>
      <Heading level="h3">Awaiting printing</Heading>
      {data?.awaiting.length ? (
        <Table>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>Order</Table.HeaderCell>
              <Table.HeaderCell>Customer</Table.HeaderCell>
              <Table.HeaderCell>Delivery paid for</Table.HeaderCell>
              <Table.HeaderCell>Placed</Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {data.awaiting.map((order) => (
              <Table.Row key={order.id}>
                <Table.Cell>
                  <Link href={`/orders/${order.id}`} className="text-ui-fg-interactive">#{order.displayId}</Link>
                </Table.Cell>
                <Table.Cell><Text size="xsmall">{order.email}</Text></Table.Cell>
                <Table.Cell><Text size="xsmall">{order.shipping || "-"}</Text></Table.Cell>
                <Table.Cell><Text size="xsmall">{new Date(order.createdAt).toLocaleDateString("en-GB")}</Text></Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table>
      ) : (
        <Text size="small" className="text-ui-fg-subtle">No paid international orders are waiting to be sent.</Text>
      )}
      <Heading level="h3">Sent to Lulu</Heading>
      {data?.jobs.length ? (
        <Table>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>Order</Table.HeaderCell>
              <Table.HeaderCell>Customer</Table.HeaderCell>
              <Table.HeaderCell>Lulu job</Table.HeaderCell>
              <Table.HeaderCell>Status</Table.HeaderCell>
              <Table.HeaderCell>Shipping</Table.HeaderCell>
              <Table.HeaderCell>Sent</Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {data.jobs.map((job) => (
              <Table.Row key={job.id}>
                <Table.Cell>
                  <Link href={`/orders/${job.orderId}`} className="text-ui-fg-interactive">#{job.displayId}</Link>
                </Table.Cell>
                <Table.Cell><Text size="xsmall">{job.email}</Text></Table.Cell>
                <Table.Cell><Text size="xsmall">{job.luluJobId}</Text></Table.Cell>
                <Table.Cell>
                  <StatusBadge color={JOB_COLORS[job.status] || "orange"}>{job.status.replace(/_/g, " ")}</StatusBadge>
                </Table.Cell>
                <Table.Cell>
                  {job.trackingUrl ? (
                    <a href={job.trackingUrl} target="_blank" rel="noreferrer" className="text-ui-fg-interactive txt-compact-xsmall">Track</a>
                  ) : (
                    <Text size="xsmall">{job.shippingLevel}</Text>
                  )}
                </Table.Cell>
                <Table.Cell><Text size="xsmall">{new Date(job.createdAt).toLocaleDateString("en-GB")}</Text></Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table>
      ) : (
        <Text size="small" className="text-ui-fg-subtle">
          No orders sent to Lulu yet. Open an order above and use its Lulu Print card to send it.
        </Text>
      )}
    </div>
  )
}

export default function LuluPage() {
  const { data, error, loading, reload } = useApi<{ webhooks: Webhook[] }>("/api/lulu/webhooks")
  const [webhookUrl, setWebhookUrl] = useState("")
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)

  const register = useCallback(async () => {
    if (!webhookUrl.trim()) {
      toast.error("Enter the webhook URL.")
      return
    }
    setSaving(true)
    try {
      await api("/api/lulu/webhooks", { method: "POST", json: { url: webhookUrl.trim() } })
      toast.success("Webhook registered with Lulu")
      setWebhookUrl("")
      reload()
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setSaving(false)
    }
  }, [webhookUrl, reload])

  const remove = useCallback(async (id: string) => {
    if (!confirm("Remove this webhook subscription?")) return
    setDeleting(id)
    try {
      await api(`/api/lulu/webhooks?id=${encodeURIComponent(id)}`, { method: "DELETE" })
      toast.success("Webhook removed")
      reload()
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setDeleting(null)
    }
  }, [reload])

  const webhooks = data?.webhooks || []

  return (
    <div className="flex flex-col gap-3">
      <PageHeader title="Lulu Print" subtitle="Print-on-demand fulfillment via Lulu" icon={BookOpen} tone="green" />

      {error ? (
        <Container>
          <Text className="text-ui-fg-error">{error}</Text>
        </Container>
      ) : null}

      <Section title="Print jobs" description="International orders are not sent to Lulu automatically: open a waiting order and use its Lulu Print card.">
        <Container>
          <PrintJobs />
        </Container>
      </Section>

      <Section title="Test a shipping quote" description="Check Lulu's exact shipping and print cost for a publication, and compare it with Lulu's own price calculator.">
        <QuoteTester />
      </Section>

      <Section title="Connection"description="Lulu API credentials are set as Worker secrets. If you see a 503 error above, the LULU_CLIENT_KEY and LULU_CLIENT_SECRET secrets are not configured yet.">
        <Container>
          <div className="flex flex-col gap-1">
            <Text size="small" className="text-ui-fg-subtle">
              Set credentials with <code className="text-ui-fg-base">wrangler secret put LULU_CLIENT_KEY</code> and <code className="text-ui-fg-base">wrangler secret put LULU_CLIENT_SECRET</code> on the admin Worker.
            </Text>
            <Text size="small" className="text-ui-fg-subtle">
              Sandbox: <a href="https://developers.sandbox.lulu.com/user-profile/api-keys" target="_blank" rel="noreferrer" className="text-ui-fg-interactive">developers.sandbox.lulu.com</a> · Production: <a href="https://developers.lulu.com/user-profile/api-keys" target="_blank" rel="noreferrer" className="text-ui-fg-interactive">developers.lulu.com</a>
            </Text>
          </div>
        </Container>
      </Section>

      <Section title="Webhooks" description="Lulu sends status updates (shipped, delivered, rejected) to your webhook URL. Register it here — no dashboard needed.">
        <Container>
          {loading ? (
            <div className="bg-ui-bg-component h-16 animate-pulse rounded" />
          ) : (
            <div className="flex flex-col gap-3">
              {webhooks.length ? (
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>URL</Table.HeaderCell>
                      <Table.HeaderCell>Topics</Table.HeaderCell>
                      <Table.HeaderCell>Status</Table.HeaderCell>
                      <Table.HeaderCell />
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {webhooks.map((wh) => (
                      <Table.Row key={wh.id}>
                        <Table.Cell>
                          <Text size="xsmall" className="break-all">{wh.url}</Text>
                        </Table.Cell>
                        <Table.Cell>
                          <Text size="xsmall">{wh.topics.join(", ")}</Text>
                        </Table.Cell>
                        <Table.Cell>
                          <StatusBadge color={wh.is_active ? "green" : "red"}>
                            {wh.is_active ? "Active" : "Inactive"}
                          </StatusBadge>
                        </Table.Cell>
                        <Table.Cell>
                          <Button size="small" variant="danger" disabled={deleting === wh.id} onClick={() => remove(wh.id)}>
                            Remove
                          </Button>
                        </Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table>
              ) : (
                <Text size="small" className="text-ui-fg-subtle">No webhooks registered yet.</Text>
              )}

              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <Label size="xsmall" weight="plus">Webhook URL</Label>
                  <Input
                    size="small"
                    placeholder="https://maktabahruhayn.com/api/lulu/webhook"
                    value={webhookUrl}
                    onChange={(e) => setWebhookUrl(e.target.value)}
                  />
                </div>
                <Button size="small" disabled={saving || !webhookUrl.trim()} onClick={register}>
                  {saving ? "Registering..." : "Register"}
                </Button>
              </div>
              <Text size="xsmall" className="text-ui-fg-subtle">
                Also set <code className="text-ui-fg-base">LULU_WEBHOOK_SECRET</code> on the storefront Worker — use your Lulu API client secret so HMAC signatures can be verified.
              </Text>
            </div>
          )}
        </Container>
      </Section>

      <Section title="How it works" description="Sending orders to Lulu for printing.">
        <Container>
          <ol className="txt-compact-small text-ui-fg-subtle list-decimal space-y-1 pl-5">
            <li>Open an order and find the <strong>Lulu Print</strong> card in the sidebar.</li>
            <li>Fill in the POD Package ID, cover PDF URL, and interior PDF URL.</li>
            <li>Choose a shipping level and click <strong>Send to Lulu</strong>.</li>
            <li>Lulu prints and ships the book. Status updates arrive via the webhook.</li>
          </ol>
        </Container>
      </Section>
    </div>
  )
}
