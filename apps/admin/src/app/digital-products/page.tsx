"use client"

import { BookOpen, Plus } from "@medusajs/icons"
import { Button, Container, StatusBadge, Table, Text, toast } from "@medusajs/ui"
import Link from "next/link"
import { useRef, useState } from "react"
import { PageHeader, Section } from "@/components/kit"
import { api, useApi } from "@/lib/api"

type DigitalProduct = {
  /** The format (variant). */
  id: string
  productId: string
  formatName: string
  title: string
  handle: string
  status: string
  thumbnail: string | null
  format: "pdf" | "epub" | "audio" | "video" | "file" | "cards"
  fileName: string | null
  storage: "private" | "public" | "missing" | "built-in"
  buyers: number
  opened: number
}

const FORMAT: Record<DigitalProduct["format"], string> = {
  pdf: "PDF eBook",
  epub: "EPUB eBook",
  audio: "Audiobook",
  video: "Video",
  file: "Download",
  cards: "Card deck",
}

const BASE = process.env.__NEXT_ROUTER_BASEPATH || ""

function StorageBadge({ storage }: { storage: DigitalProduct["storage"] }) {
  if (storage === "private") return <StatusBadge color="green">Private</StatusBadge>
  if (storage === "built-in") return <StatusBadge color="blue">Built in</StatusBadge>
  if (storage === "public") return <StatusBadge color="orange">Public link</StatusBadge>
  return <StatusBadge color="red">No file</StatusBadge>
}

/** Upload, then attach: the product only changes once the file is safely stored. */
function FileButton({ product, onDone }: { product: DigitalProduct; onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const upload = async (file: File) => {
    setBusy(true)
    try {
      const body = new FormData()
      body.append("file", file)
      const res = await fetch(`${BASE}/api/uploads/digital`, { method: "POST", body, credentials: "include" })
      const data = (await res.json().catch(() => ({}))) as { url?: string; message?: string }
      if (!res.ok || !data.url) throw new Error(data.message || `Upload failed (${res.status})`)
      await api(`/api/digital-products/${product.id}`, { method: "PUT", json: { fileUrl: data.url } })
      toast.success(`${product.title}: file updated`)
      onDone()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Button size="small" variant="secondary" isLoading={busy} onClick={() => input.current?.click()}>
        {product.storage === "missing" ? "Upload file" : "Replace file"}
      </Button>
      <input
        ref={input}
        type="file"
        hidden
        accept=".pdf,.epub,.mp3,.m4a,.mp4,.zip"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void upload(file)
          e.target.value = ""
        }}
      />
    </>
  )
}

export default function DigitalProductsPage() {
  const { data, error, reload } = useApi<{ products: DigitalProduct[] }>("/api/digital-products")
  const [securing, setSecuring] = useState<string | null>(null)
  const products = data?.products || []
  const exposed = products.filter((p) => p.storage === "public")

  const secure = async (product: DigitalProduct) => {
    setSecuring(product.id)
    try {
      await api(`/api/digital-products/${product.id}/secure`, { method: "POST" })
      toast.success(`${product.title} is now private`)
      reload()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSecuring(null)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <PageHeader
        title="Digital Products"
        subtitle="eBooks, audiobooks and other titles buyers read in their private library"
        icon={BookOpen}
        tone="plum"
        actions={
          <Link href="/products/new?type=digital">
            <Button size="small">
              <Plus />
              New digital product
            </Button>
          </Link>
        }
      />

      {error ? (
        <Container>
          <Text className="text-ui-fg-error">{error}</Text>
        </Container>
      ) : null}

      <Section title="How it works" description="Three steps, then the shop does the rest.">
        <ol className="text-ui-fg-subtle flex list-decimal flex-col gap-1.5 pl-5 text-sm">
          <li>
            <strong className="text-ui-fg-base">New digital product</strong> for a digital-only title, or open an
            existing book and, under <strong className="text-ui-fg-base">Delivery</strong>, add an eBook edition beside
            its printed formats. Upload the PDF, EPUB or audio file there.
          </li>
          <li>Publish it. Buyers choose a format and pay as usual; digital-only orders skip shipping.</li>
          <li>
            Once paid, it appears in the buyer&rsquo;s <strong className="text-ui-fg-base">Digital Products</strong>{" "}
            library in their account. They read it in the built-in reader, watermarked with their name and email. It
            cannot be downloaded, and access ends if the order is cancelled or deleted.
          </li>
        </ol>
      </Section>

      {exposed.length ? (
        <Container className="border-ui-tag-orange-border bg-ui-tag-orange-bg px-6 py-4">
          <Text size="small" weight="plus">
            {exposed.length === 1 ? "One file is" : `${exposed.length} files are`} still in the public media bucket.
          </Text>
          <Text size="small" className="text-ui-fg-subtle">
            Anyone with the old address could open {exposed.length === 1 ? "it" : "them"}. Use{" "}
            <strong>Make private</strong> to move {exposed.length === 1 ? "it" : "each"} into the private library; buyers
            keep access.
          </Text>
        </Container>
      ) : null}

      <Section title="Titles" description="Buyers counts paid, uncancelled orders. Opened counts readers who have started." flush>
        {products.length ? (
          <Table>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>Product</Table.HeaderCell>
                <Table.HeaderCell>Format</Table.HeaderCell>
                <Table.HeaderCell>File</Table.HeaderCell>
                <Table.HeaderCell className="text-right">Buyers</Table.HeaderCell>
                <Table.HeaderCell className="text-right">Opened</Table.HeaderCell>
                <Table.HeaderCell />
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {products.map((p) => (
                <Table.Row key={p.id}>
                  <Table.Cell>
                    <div className="flex items-center gap-3 py-1">
                      {p.thumbnail ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={p.thumbnail} alt="" className="h-12 w-9 rounded object-cover shadow-sm" />
                      ) : (
                        <div className="bg-ui-bg-component h-12 w-9 rounded" />
                      )}
                      <div className="min-w-0">
                        <Link href={`/products/${p.productId}#delivery`} className="txt-compact-small-plus hover:underline">
                          {p.title}
                        </Link>
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          {p.formatName}
                          {" · "}
                          <span className="capitalize">{p.status}</span>
                        </Text>
                      </div>
                    </div>
                  </Table.Cell>
                  <Table.Cell>{FORMAT[p.format]}</Table.Cell>
                  <Table.Cell>
                    <div className="flex flex-col items-start gap-1">
                      <StorageBadge storage={p.storage} />
                      {p.fileName ? (
                        <Text size="xsmall" className="text-ui-fg-subtle max-w-[220px] truncate">
                          {p.fileName}
                        </Text>
                      ) : null}
                    </div>
                  </Table.Cell>
                  <Table.Cell className="text-right">{p.buyers}</Table.Cell>
                  <Table.Cell className="text-right">{p.storage === "built-in" ? "—" : p.opened}</Table.Cell>
                  <Table.Cell>
                    <div className="flex justify-end gap-2">
                      {p.storage === "public" ? (
                        <Button size="small" variant="primary" isLoading={securing === p.id} onClick={() => void secure(p)}>
                          Make private
                        </Button>
                      ) : null}
                      {p.storage !== "built-in" ? <FileButton product={p} onDone={reload} /> : null}
                    </div>
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
        ) : (
          <div className="px-6 py-8 text-center">
            <Text className="text-ui-fg-subtle">No digital products yet.</Text>
          </div>
        )}
      </Section>
    </div>
  )
}
