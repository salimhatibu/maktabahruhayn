"use client"

import { ArrowUpTray, DocumentText } from "@medusajs/icons"
import { Button, Container, Input, Label, Select, StatusBadge, Table, Text, toast } from "@medusajs/ui"
import { useEffect, useMemo, useRef, useState } from "react"
import { PageHeader, Section } from "@/components/kit"
import { api, useApi } from "@/lib/api"
import {
  optionsFor,
  POD_ORDER,
  resolvePod,
  splitPod,
  type PodDimension,
  type PodParts,
} from "@/lib/lulu-pod"

type Publication = {
  id: string
  title: string
  productId: string | null
  productTitle: string | null
  coverUrl: string | null
  interiorUrl: string | null
  podPackageId: string | null
  pageCount: number | null
}

type Product = { id: string; title: string; publisher: string | null }

type Draft = {
  id: string | null
  title: string
  productId: string
  coverUrl: string
  interiorUrl: string
  podPackageId: string
  pageCount: string
}

const EMPTY: Draft = { id: null, title: "", productId: "", coverUrl: "", interiorUrl: "", podPackageId: "", pageCount: "" }
const NO_PRODUCT = "none"

/** What still stops Lulu from quoting and printing this publication. */
function missing(p: Publication): string[] {
  return [
    !p.productId && "product",
    !p.coverUrl && "cover",
    !p.interiorUrl && "interior",
    !p.podPackageId && "package ID",
    !p.pageCount && "pages",
  ].filter(Boolean) as string[]
}

function PdfField({ label, value, onChange }: { label: string; value: string; onChange: (url: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)

  const upload = async (file: File) => {
    setUploading(true)
    try {
      const form = new FormData()
      form.append("file", file)
      const response = await fetch("/api/publishing/upload", { method: "POST", body: form, credentials: "include" })
      const body = (await response.json().catch(() => ({}))) as { url?: string; message?: string }
      if (!response.ok || !body.url) throw new Error(body.message || "Upload failed.")
      onChange(body.url)
      toast.success(`${label} uploaded`)
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setUploading(false)
      if (input.current) input.current.value = ""
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <Label size="xsmall" weight="plus">{label}</Label>
      <div className="flex items-center gap-2">
        <input
          ref={input}
          type="file"
          accept="application/pdf,.pdf"
          className="hidden"
          onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
        />
        <Button size="small" variant="secondary" disabled={uploading} onClick={() => input.current?.click()}>
          <ArrowUpTray />
          {uploading ? "Uploading..." : value ? "Replace PDF" : "Upload PDF"}
        </Button>
        {value ? (
          <a href={value} target="_blank" rel="noreferrer" className="text-ui-fg-interactive txt-compact-xsmall truncate">
            {decodeURIComponent(value.split("/").pop() || "").replace(/^[0-9a-f-]{36}-/, "")}
          </a>
        ) : (
          <Text size="xsmall" className="text-ui-fg-subtle">No file yet</Text>
        )}
      </div>
    </div>
  )
}

const POD_FIELD_LABELS: Record<PodDimension, string> = {
  trim: "Book size",
  color: "Interior colour",
  quality: "Print quality",
  binding: "Binding",
  paper: "Paper",
  lamination: "Cover finish",
  linen: "Linen colour",
  foil: "Foil",
}

/** Fills in any dimension that has only one valid option, and drops choices a prior change made invalid. */
function normalizePod(chosen: Partial<PodParts>): Partial<PodParts> {
  const out: Partial<PodParts> = {}
  for (const dimension of POD_ORDER) {
    const options = optionsFor(dimension, out)
    const current = chosen[dimension]
    if (current && options.some((o) => o.code === current)) out[dimension] = current
    else if (options.length === 1) out[dimension] = options[0].code
  }
  return out
}

/**
 * Cascading dropdowns that build a valid Lulu POD package ID. Every option
 * comes from Lulu's package list, so the result is always a package Lulu
 * prints. Dimensions with only one possible value (no linen on a paperback,
 * say) are filled in automatically and hidden.
 */
function PodPicker({
  podPackageId,
  pageCount,
  onChange,
}: {
  podPackageId: string
  pageCount: string
  onChange: (id: string) => void
}) {
  const [parts, setParts] = useState<Partial<PodParts>>(() => normalizePod(splitPod(podPackageId) || {}))
  const [cost, setCost] = useState<{ unitCost: number; currency: string } | null>(null)
  const [costError, setCostError] = useState<string | null>(null)
  const [costing, setCosting] = useState(false)

  const resolved = useMemo(() => resolvePod(parts), [parts])
  const pages = Number(pageCount)
  const pagesOk = resolved ? Number.isInteger(pages) && pages >= resolved.minPage && pages <= resolved.maxPage : true

  // Push the assembled id up to the form whenever it changes.
  useEffect(() => {
    if (resolved && resolved.id !== podPackageId) onChange(resolved.id)
  }, [resolved, podPackageId, onChange])

  // Ask Lulu for the per-copy print cost once a package and a valid page count are set.
  useEffect(() => {
    if (!resolved || !pagesOk) {
      setCost(null)
      setCostError(null)
      return
    }
    let live = true
    setCosting(true)
    const timer = setTimeout(async () => {
      try {
        const result = await api<{ unitCost: number; currency: string }>("/api/publishing/print-cost", {
          method: "POST",
          json: { podPackageId: resolved.id, pageCount: pages },
        })
        if (live) {
          setCost(result)
          setCostError(null)
        }
      } catch (err) {
        if (live) {
          setCost(null)
          setCostError((err as Error).message)
        }
      } finally {
        if (live) setCosting(false)
      }
    }, 500)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [resolved, pages, pagesOk])

  const choose = (dimension: PodDimension, code: string) =>
    setParts((current) => normalizePod({ ...current, [dimension]: code }))

  return (
    <div className="sm:col-span-2 flex flex-col gap-2 rounded border border-ui-border-base p-3">
      <Text size="small" weight="plus">Build the Lulu package</Text>
      <div className="grid gap-3 sm:grid-cols-2">
        {POD_ORDER.map((dimension) => {
          const options = optionsFor(dimension, parts)
          if (options.length <= 1) return null
          return (
            <div key={dimension}>
              <Label size="xsmall" weight="plus">{POD_FIELD_LABELS[dimension]}</Label>
              <Select size="small" value={parts[dimension] || ""} onValueChange={(code) => choose(dimension, code)}>
                <Select.Trigger><Select.Value placeholder="Choose..." /></Select.Trigger>
                <Select.Content>
                  {options.map((option) => (
                    <Select.Item key={option.code} value={option.code}>{option.label}</Select.Item>
                  ))}
                </Select.Content>
              </Select>
            </div>
          )
        })}
      </div>
      {resolved ? (
        <div className="flex flex-col gap-1">
          <Text size="xsmall" className="text-ui-fg-subtle break-all">
            Package: <span className="text-ui-fg-base">{resolved.id}</span> · pages {resolved.minPage}–{resolved.maxPage}
          </Text>
          {!pagesOk ? (
            <Text size="xsmall" className="text-ui-fg-error">
              This package needs between {resolved.minPage} and {resolved.maxPage} interior pages.
            </Text>
          ) : costing ? (
            <Text size="xsmall" className="text-ui-fg-subtle">Checking Lulu print cost...</Text>
          ) : cost ? (
            <Text size="xsmall" className="text-ui-fg-subtle">
              Lulu print cost: <span className="text-ui-fg-base">{cost.unitCost.toFixed(2)} {cost.currency}</span> per copy (printing only, before shipping)
            </Text>
          ) : costError ? (
            <Text size="xsmall" className="text-ui-fg-error">Could not get print cost: {costError}</Text>
          ) : null}
        </div>
      ) : (
        <Text size="xsmall" className="text-ui-fg-subtle">Choose each option to build the package ID.</Text>
      )}
    </div>
  )
}

export default function PublishingPage() {
  const { data, error, loading, reload } = useApi<{ publications: Publication[]; products: Product[] }>("/api/publishing")
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => (d ? { ...d, [key]: value } : d))

  const edit = (p: Publication) =>
    setDraft({
      id: p.id,
      title: p.title,
      productId: p.productId || "",
      coverUrl: p.coverUrl || "",
      interiorUrl: p.interiorUrl || "",
      podPackageId: p.podPackageId || "",
      pageCount: p.pageCount ? String(p.pageCount) : "",
    })

  const save = async () => {
    if (!draft) return
    setSaving(true)
    try {
      await api(draft.id ? `/api/publishing/${draft.id}` : "/api/publishing", {
        method: draft.id ? "PUT" : "POST",
        json: { ...draft, productId: draft.productId || null },
      })
      toast.success("Publication saved")
      setDraft(null)
      reload()
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const remove = async (p: Publication) => {
    if (!confirm(`Delete the publication "${p.title}"? Its product stays on sale.`)) return
    try {
      await api(`/api/publishing/${p.id}`, { method: "DELETE" })
      toast.success("Publication deleted")
      if (draft?.id === p.id) setDraft(null)
      reload()
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  const publications = data?.publications || []
  const linked = new Map(publications.filter((p) => p.productId).map((p) => [p.productId, p.id]))
  const products = (data?.products || []).filter((product) => !linked.has(product.id) || linked.get(product.id) === draft?.id)

  return (
    <div className="flex flex-col gap-3">
      <PageHeader
        title="Publishing"
        subtitle="Print-ready files for our own titles, sent to Lulu with each international order"
        icon={DocumentText}
        tone="green"
      />

      {error ? (
        <Container>
          <Text className="text-ui-fg-error">{error}</Text>
        </Container>
      ) : null}

      {draft ? (
        <Section
          title={draft.id ? "Edit publication" : "New publication"}
          description="Upload the cover and interior PDFs exactly as Lulu should print them, then link the product it sells as."
        >
          <Container className="flex flex-col gap-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label size="xsmall" weight="plus">Title</Label>
                <Input size="small" value={draft.title} onChange={(e) => set("title", e.target.value)} />
              </div>
              <div>
                <Label size="xsmall" weight="plus">Product</Label>
                <Select
                  size="small"
                  value={draft.productId || NO_PRODUCT}
                  onValueChange={(value) => {
                    const product = products.find((p) => p.id === value)
                    setDraft((d) => (d ? { ...d, productId: value === NO_PRODUCT ? "" : value, title: d.title || product?.title || "" } : d))
                  }}
                >
                  <Select.Trigger><Select.Value /></Select.Trigger>
                  <Select.Content>
                    <Select.Item value={NO_PRODUCT}>Not linked yet</Select.Item>
                    {products.map((product) => (
                      <Select.Item key={product.id} value={product.id}>
                        {product.title}
                        {product.publisher ? ` (${product.publisher})` : ""}
                      </Select.Item>
                    ))}
                  </Select.Content>
                </Select>
              </div>
              <PdfField label="Cover PDF" value={draft.coverUrl} onChange={(url) => set("coverUrl", url)} />
              <PdfField label="Interior PDF" value={draft.interiorUrl} onChange={(url) => set("interiorUrl", url)} />
              <div>
                <Label size="xsmall" weight="plus">Interior page count</Label>
                <Input
                  size="small"
                  inputMode="numeric"
                  value={draft.pageCount}
                  onChange={(e) => set("pageCount", e.target.value.replace(/\D/g, ""))}
                />
              </div>
              <PodPicker
                podPackageId={draft.podPackageId}
                pageCount={draft.pageCount}
                onChange={(id) => set("podPackageId", id)}
              />
            </div>
            <Text size="xsmall" className="text-ui-fg-subtle">
              The page count must match the interior PDF. The package below is built from Lulu&apos;s own options, so it is always one Lulu can print.
            </Text>
            <div className="flex gap-2">
              <Button size="small" disabled={saving || !draft.title.trim()} onClick={save}>
                {saving ? "Saving..." : "Save"}
              </Button>
              <Button size="small" variant="secondary" onClick={() => setDraft(null)}>
                Cancel
              </Button>
            </div>
          </Container>
        </Section>
      ) : null}

      <Section title="Publications" description="A publication is ready when it has both PDFs, a package ID, a page count and a linked product.">
        <Container className="flex flex-col gap-3">
          {loading ? (
            <div className="bg-ui-bg-component h-16 animate-pulse rounded" />
          ) : publications.length ? (
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>Title</Table.HeaderCell>
                  <Table.HeaderCell>Product</Table.HeaderCell>
                  <Table.HeaderCell>Status</Table.HeaderCell>
                  <Table.HeaderCell />
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {publications.map((p) => {
                  const gaps = missing(p)
                  return (
                    <Table.Row key={p.id}>
                      <Table.Cell><Text size="small">{p.title}</Text></Table.Cell>
                      <Table.Cell><Text size="xsmall">{p.productTitle || "-"}</Text></Table.Cell>
                      <Table.Cell>
                        <StatusBadge color={gaps.length ? "orange" : "green"}>
                          {gaps.length ? `Needs ${gaps.join(", ")}` : "Ready for Lulu"}
                        </StatusBadge>
                      </Table.Cell>
                      <Table.Cell>
                        <div className="flex justify-end gap-2">
                          <Button size="small" variant="secondary" onClick={() => edit(p)}>Edit</Button>
                          <Button size="small" variant="danger" onClick={() => remove(p)}>Delete</Button>
                        </div>
                      </Table.Cell>
                    </Table.Row>
                  )
                })}
              </Table.Body>
            </Table>
          ) : (
            <Text size="small" className="text-ui-fg-subtle">No publications yet.</Text>
          )}
          {!draft ? (
            <div>
              <Button size="small" onClick={() => setDraft({ ...EMPTY })}>New publication</Button>
            </div>
          ) : null}
        </Container>
      </Section>
    </div>
  )
}
