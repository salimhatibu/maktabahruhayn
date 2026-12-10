"use client"

import { BookOpen } from "@medusajs/icons"
import { Button, Input, StatusBadge, Table, Text, Textarea, toast } from "@medusajs/ui"
import { useEffect, useState } from "react"
import { ErrorNote, Field, PageHeader, Section } from "@/components/kit"
import { api, dateTime, useApi } from "@/lib/api"
import { mediaSrc, storefrontBase } from "@/lib/media-src"

// Reading lists chosen by a named scholar or teacher, shown at /lists on the
// shop. Arruhayn links to them from its fatwas and guides.

type ListRow = {
  id: string
  slug: string
  title: string
  curatorName: string | null
  status: "draft" | "published"
  rank: number
  updatedAt: string
  count: number
}

type Item = { productId: string; handle: string; title: string; note: string }

type Form = {
  id: string | null
  title: string
  slug: string
  intro: string
  curatorName: string
  curatorTitle: string
  curatorNote: string
  status: "draft" | "published"
  rank: string
  items: Item[]
}

type Product = { id: string; title: string; handle: string; author: string | null; status: string; thumbnail: string | null }

const EMPTY: Form = {
  id: null,
  title: "",
  slug: "",
  intro: "",
  curatorName: "",
  curatorTitle: "",
  curatorNote: "",
  status: "draft",
  rank: "100",
  items: [],
}

const slugify = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 80)

const selectClass =
  "bg-ui-bg-field border-ui-border-base text-ui-fg-base h-8 w-full rounded-md border px-2 text-sm shadow-borders-base"

/** Search the catalogue and add a book to the list. */
function BookPicker({ onPick, exclude }: { onPick: (p: Product) => void; exclude: Set<string> }) {
  const [q, setQ] = useState("")
  const [results, setResults] = useState<Product[]>([])
  useEffect(() => {
    const term = q.trim()
    if (term.length < 2) return
    const timer = setTimeout(async () => {
      try {
        const data = await api<{ products: Product[] }>(`/api/catalog?q=${encodeURIComponent(term)}&limit=8`)
        setResults(data.products)
      } catch {
        setResults([])
      }
    }, 300)
    return () => clearTimeout(timer)
  }, [q])
  const shown = q.trim().length < 2 ? [] : results.filter((p) => !exclude.has(p.id))
  return (
    <div className="grid gap-2">
      <Input type="search" placeholder="Search books by title, author or ISBN" value={q} onChange={(e) => setQ(e.target.value)} />
      {shown.length ? (
        <ul className="grid gap-1">
          {shown.map((p) => (
            <li key={p.id} className="flex items-center gap-3 rounded-md border border-ui-border-base px-2 py-1.5">
              {p.thumbnail ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={mediaSrc(p.thumbnail)} alt="" className="h-10 w-7 rounded-sm object-cover" />
              ) : null}
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{p.title}</div>
                <Text size="xsmall" className="text-ui-fg-muted">
                  {p.author || p.handle}
                  {p.status !== "published" ? ` · ${p.status} (hidden on the list until published)` : ""}
                </Text>
              </div>
              <Button
                size="small"
                variant="secondary"
                onClick={() => {
                  onPick(p)
                  setQ("")
                  setResults([])
                }}
              >
                Add
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

const ReadingListsPage = () => {
  const { data, error, reload } = useApi<{ lists: ListRow[] }>("/api/reading-lists")
  const [form, setForm] = useState<Form | null>(null)
  const [saving, setSaving] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [slugTouched, setSlugTouched] = useState(false)

  const set = (patch: Partial<Form>) => setForm((current) => (current ? { ...current, ...patch } : current))
  const setItem = (index: number, patch: Partial<Item>) =>
    setForm((current) =>
      current ? { ...current, items: current.items.map((item, i) => (i === index ? { ...item, ...patch } : item)) } : current
    )
  const move = (index: number, by: number) =>
    setForm((current) => {
      if (!current) return current
      const items = [...current.items]
      const target = index + by
      if (target < 0 || target >= items.length) return current
      ;[items[index], items[target]] = [items[target], items[index]]
      return { ...current, items }
    })

  const edit = async (row: ListRow) => {
    setBusy(row.id)
    try {
      const { list } = await api<{
        list: Omit<Form, "rank" | "items" | "id"> & { id: string; rank: number; items: { productId: string; handle: string; title: string; note: string | null }[] }
      }>(`/api/reading-lists/${row.id}`)
      setSlugTouched(true)
      setForm({
        id: list.id,
        title: list.title,
        slug: list.slug,
        intro: list.intro || "",
        curatorName: list.curatorName || "",
        curatorTitle: list.curatorTitle || "",
        curatorNote: list.curatorNote || "",
        status: list.status,
        rank: String(list.rank),
        items: list.items.map((i) => ({ ...i, note: i.note || "" })),
      })
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const save = async () => {
    if (!form) return
    setSaving(true)
    try {
      await api(form.id ? `/api/reading-lists/${form.id}` : "/api/reading-lists", {
        method: form.id ? "PUT" : "POST",
        json: {
          title: form.title,
          slug: form.slug,
          intro: form.intro,
          curatorName: form.curatorName,
          curatorTitle: form.curatorTitle,
          curatorNote: form.curatorNote,
          status: form.status,
          rank: Number(form.rank) || 100,
          items: form.items.map((i) => ({ productId: i.productId, note: i.note })),
        },
      })
      toast.success(form.id ? "Reading list saved" : "Reading list created")
      setForm(null)
      reload()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const remove = async (row: ListRow) => {
    if (!window.confirm(`Delete the reading list "${row.title}"? The books themselves are not affected.`)) return
    setBusy(row.id)
    try {
      await api(`/api/reading-lists/${row.id}`, { method: "DELETE" })
      toast.success("Reading list deleted")
      reload()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const link = (slug: string) => `${storefrontBase() || window.location.origin}/lists/${slug}`
  const copy = async (slug: string) => {
    try {
      await navigator.clipboard.writeText(link(slug))
      toast.success("Link copied. Paste it into a fatwa or guide on Arruhayn to recommend this list.")
    } catch {
      toast.error("Could not copy. Select and copy it manually.")
    }
  }

  const lists = data?.lists || []

  return (
    <div>
      <PageHeader
        icon={BookOpen}
        tone="gold"
        title="Reading Lists"
        subtitle="Books chosen by a named scholar or teacher, with a note on why. Shown at /lists on the shop, and linked from Arruhayn."
      />
      <ErrorNote message={error} />

      {form ? (
        <Section title={form.id ? "Edit reading list" : "New reading list"}>
          <div className="grid gap-4 px-6 py-4 sm:grid-cols-2">
            <Field label="Title" hint="For example: Reading before your nikah.">
              <Input
                value={form.title}
                maxLength={160}
                onChange={(e) => set({ title: e.target.value, ...(slugTouched ? {} : { slug: slugify(e.target.value) }) })}
              />
            </Field>
            <Field label="Link" hint="The end of the address: /lists/this-part.">
              <Input
                value={form.slug}
                maxLength={80}
                onChange={(e) => {
                  setSlugTouched(true)
                  set({ slug: slugify(e.target.value) })
                }}
              />
            </Field>
            <div className="sm:col-span-2">
              <Field label="Introduction (optional)" hint="A sentence or two under the title: who the list is for.">
                <Textarea rows={2} value={form.intro} maxLength={2000} onChange={(e) => set({ intro: e.target.value })} />
              </Field>
            </div>
            <Field label="Chosen by" hint="The scholar or teacher's name, shown with the list.">
              <Input value={form.curatorName} maxLength={120} onChange={(e) => set({ curatorName: e.target.value })} />
            </Field>
            <Field label="Their role (optional)" hint="For example: Mufti, Arruhayn.">
              <Input value={form.curatorTitle} maxLength={160} onChange={(e) => set({ curatorTitle: e.target.value })} />
            </Field>
            <div className="sm:col-span-2">
              <Field label="Their note (optional)" hint="Why these books, in their words. Shown as a quote at the top of the list.">
                <Textarea rows={3} value={form.curatorNote} maxLength={2000} onChange={(e) => set({ curatorNote: e.target.value })} />
              </Field>
            </div>
            <Field label="Status">
              <select className={selectClass} value={form.status} onChange={(e) => set({ status: e.target.value as Form["status"] })}>
                <option value="draft">Draft: only you can see it</option>
                <option value="published">Published: on the shop</option>
              </select>
            </Field>
            <Field label="Order on the lists page" hint="Lower numbers come first.">
              <Input type="number" value={form.rank} onChange={(e) => set({ rank: e.target.value })} />
            </Field>
          </div>

          <div className="grid gap-3 px-6 pb-4">
            <Text size="small" weight="plus">
              Books ({form.items.length})
            </Text>
            {form.items.length ? (
              <ol className="grid gap-2">
                {form.items.map((item, i) => (
                  <li key={item.productId} className="grid gap-2 rounded-md border border-ui-border-base p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-ui-fg-muted mr-tabular w-6 text-sm">{i + 1}.</span>
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">{item.title}</span>
                      <Button size="small" variant="transparent" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${item.title} up`}>
                        ↑
                      </Button>
                      <Button
                        size="small"
                        variant="transparent"
                        disabled={i === form.items.length - 1}
                        onClick={() => move(i, 1)}
                        aria-label={`Move ${item.title} down`}
                      >
                        ↓
                      </Button>
                      <Button
                        size="small"
                        variant="secondary"
                        onClick={() => set({ items: form.items.filter((_, j) => j !== i) })}
                      >
                        Remove
                      </Button>
                    </div>
                    <Input
                      placeholder="Why it is on the list (optional, one or two sentences)"
                      value={item.note}
                      maxLength={600}
                      onChange={(e) => setItem(i, { note: e.target.value })}
                    />
                  </li>
                ))}
              </ol>
            ) : (
              <Text size="small" className="text-ui-fg-muted">
                No books yet. Search below to add some.
              </Text>
            )}
            <BookPicker
              exclude={new Set(form.items.map((i) => i.productId))}
              onPick={(p) => set({ items: [...form.items, { productId: p.id, handle: p.handle, title: p.title, note: "" }] })}
            />
          </div>

          <div className="flex gap-2 px-6 pb-4">
            <Button size="small" isLoading={saving} onClick={save}>
              Save
            </Button>
            <Button size="small" variant="secondary" onClick={() => setForm(null)}>
              Cancel
            </Button>
          </div>
        </Section>
      ) : null}

      <Section
        title="All reading lists"
        flush
        actions={
          <Button
            size="small"
            onClick={() => {
              setSlugTouched(false)
              setForm({ ...EMPTY })
            }}
          >
            New reading list
          </Button>
        }
      >
        <div className="mr-scroll-x">
          <Table>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>List</Table.HeaderCell>
                <Table.HeaderCell>Chosen by</Table.HeaderCell>
                <Table.HeaderCell>Books</Table.HeaderCell>
                <Table.HeaderCell>Status</Table.HeaderCell>
                <Table.HeaderCell>Updated</Table.HeaderCell>
                <Table.HeaderCell />
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {lists.map((row) => (
                <Table.Row key={row.id}>
                  <Table.Cell>
                    <div className="font-medium">{row.title}</div>
                    <Text size="xsmall" className="text-ui-fg-muted">
                      /lists/{row.slug}
                    </Text>
                  </Table.Cell>
                  <Table.Cell>{row.curatorName || "—"}</Table.Cell>
                  <Table.Cell className="mr-tabular">{row.count}</Table.Cell>
                  <Table.Cell>
                    <StatusBadge color={row.status === "published" ? "green" : "grey"}>
                      {row.status === "published" ? "Published" : "Draft"}
                    </StatusBadge>
                  </Table.Cell>
                  <Table.Cell>{dateTime(row.updatedAt)}</Table.Cell>
                  <Table.Cell>
                    <div className="flex flex-wrap gap-2">
                      {row.status === "published" ? (
                        <Button size="small" variant="secondary" onClick={() => copy(row.slug)}>
                          Copy link
                        </Button>
                      ) : null}
                      <Button size="small" variant="secondary" isLoading={busy === row.id} onClick={() => edit(row)}>
                        Edit
                      </Button>
                      <Button size="small" variant="danger" isLoading={busy === row.id} onClick={() => remove(row)}>
                        Delete
                      </Button>
                    </div>
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
        </div>
        {!lists.length ? (
          <Text size="small" className="text-ui-fg-muted px-6 py-4">
            No reading lists yet. Start one for a stage of life, such as before the nikah, or for new Muslims.
          </Text>
        ) : null}
      </Section>
    </div>
  )
}

export default ReadingListsPage
