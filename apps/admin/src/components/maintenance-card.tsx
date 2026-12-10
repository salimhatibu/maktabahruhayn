"use client"

import { Badge, Button, Input, Switch, Text, Textarea, toast, usePrompt } from "@medusajs/ui"
import { useEffect, useState } from "react"
import { Field, Section } from "@/components/kit"
import { useSettings } from "@/lib/api"
import { storefrontBase } from "@/lib/media-src"

type Maintenance = { enabled: boolean; token: string; message: string }

/**
 * Maintenance mode: closes the shop to visitors behind an "Under Maintenance"
 * page. Anyone opening the preview link gets a pass (a cookie on the shop's
 * domain) and uses the whole site as normal.
 */
export function MaintenanceCard() {
  const settings = useSettings<Maintenance>("maintenance")
  const prompt = usePrompt()
  const [message, setMessage] = useState("")
  useEffect(() => setMessage(settings.value?.message ?? ""), [settings.value?.message])

  const value = settings.value
  if (!value) return null

  // Deployed, STOREFRONT_URL names the shop; under `pnpm dev` it is the shop on :3000.
  const base = storefrontBase() || (window.location.hostname === "localhost" ? "http://localhost:3000" : "")
  const link = value.token ? `${base}/?preview=${value.token}` : ""

  const save = async (next: Partial<Maintenance>, done: string) => {
    try {
      await settings.save({ ...value, ...next })
      toast.success(done)
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  const toggle = async (enabled: boolean) => {
    if (enabled) {
      const ok = await prompt({
        title: "Put the shop into maintenance?",
        description:
          "Visitors will see an Under Maintenance page instead of the shop. Payment callbacks keep working. You, and anyone you give the preview link to, can still use the whole site.",
        confirmText: "Turn on",
        cancelText: "Cancel",
      })
      if (!ok) return
    }
    await save(
      { enabled },
      enabled ? "Maintenance mode is on. Visitors see the maintenance page within 15 seconds." : "Maintenance mode is off. The shop is open again."
    )
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      toast.success("Preview link copied")
    } catch {
      toast.error("Couldn't copy. Select the link and copy it instead.")
    }
  }

  const rotate = async () => {
    const ok = await prompt({
      title: "Make a new preview link?",
      description: "Every link shared so far stops working, and anyone using one will see the maintenance page. That includes you on other devices.",
      confirmText: "New link",
      cancelText: "Cancel",
    })
    if (!ok) return
    await save({ token: "" }, "New preview link made. Earlier links no longer work.")
  }

  return (
    <Section
      title="Maintenance mode"
      description="Close the shop to visitors while you test. Everyone else sees an Under Maintenance page."
      actions={
        <label className="flex items-center gap-2">
          {value.enabled ? <Badge color="orange" size="2xsmall">Shop closed</Badge> : <Badge color="green" size="2xsmall">Shop open</Badge>}
          <Switch checked={value.enabled} disabled={settings.saving} onCheckedChange={toggle} aria-label="Maintenance mode" />
        </label>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Preview link" hint="Opening it lets that browser use the whole shop for 30 days, on any page. Share it with anyone who should test.">
          {link ? (
            <div className="flex flex-wrap gap-2">
              <div className="min-w-[16rem] flex-1">
                <Input readOnly value={link} className="font-mono" onFocus={(e) => e.currentTarget.select()} />
              </div>
              <Button type="button" variant="secondary" onClick={copy}>
                Copy
              </Button>
              <Button asChild variant="secondary">
                <a href={link} target="_blank" rel="noopener noreferrer">
                  Open shop
                </a>
              </Button>
              <Button type="button" variant="transparent" onClick={rotate} disabled={settings.saving}>
                New link
              </Button>
            </div>
          ) : (
            <div>
              <Button type="button" variant="secondary" onClick={() => save({}, "Preview link made")} isLoading={settings.saving}>
                Make a preview link
              </Button>
            </div>
          )}
        </Field>
        <Field label="Message" hint="Shown under the Under Maintenance heading.">
          <Textarea rows={2} maxLength={500} value={message} onChange={(e) => setMessage(e.target.value)} />
        </Field>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {base ? (
            <Text size="small" className="text-ui-fg-subtle">
              <a className="underline" href={`${base}/?preview=exit`} target="_blank" rel="noopener noreferrer">
                See what visitors see
              </a>{" "}
              (this drops your preview pass in that browser; open the preview link again to get it back)
            </Text>
          ) : (
            <span />
          )}
          <Button
            type="button"
            variant="secondary"
            disabled={message === value.message}
            isLoading={settings.saving}
            onClick={() => save({ message }, "Maintenance message saved")}
          >
            Save message
          </Button>
        </div>
      </div>
    </Section>
  )
}
