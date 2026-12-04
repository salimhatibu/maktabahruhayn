"use client"

import { useEffect, useRef, useState } from "react"
import type { EngineProps } from "./types"

const clock = (seconds: number) => {
  if (!Number.isFinite(seconds)) return "0:00"
  const s = Math.floor(seconds % 60)
  const m = Math.floor((seconds / 60) % 60)
  const h = Math.floor(seconds / 3600)
  return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(s).padStart(2, "0")}`
}

const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2]

/** Audiobooks and videos: streamed from the owner-checked route, never offered as a download. */
export function MediaEngine({
  kind,
  title,
  cover,
  src,
  initialLocation,
  onReady,
  onPosition,
  onError,
}: EngineProps & { kind: "audio" | "video"; title: string; cover: string | null }) {
  const ref = useRef<HTMLMediaElement | null>(null)
  const [speed, setSpeed] = useState(1)
  const lastReport = useRef(0)
  const callbacks = useRef({ onReady, onPosition, onError })
  callbacks.current = { onReady, onPosition, onError }

  useEffect(() => {
    const media = ref.current
    if (!media) return
    const report = (force = false) => {
      const now = Date.now()
      if (!force && now - lastReport.current < 5000) return
      lastReport.current = now
      const duration = media.duration || 0
      callbacks.current.onPosition({
        location: String(Math.floor(media.currentTime)),
        percent: duration ? (media.currentTime / duration) * 100 : 0,
        label: `${clock(media.currentTime)} / ${clock(duration)}`,
      })
    }
    const seek = (seconds: number) => {
      media.currentTime = Math.min(Math.max(0, seconds), media.duration || seconds)
      report(true)
    }
    const loaded = () => {
      const start = Number(initialLocation) || 0
      if (start > 0 && start < (media.duration || Infinity) - 5) media.currentTime = start
      callbacks.current.onReady(
        {
          next: () => seek(media.currentTime + 30),
          prev: () => seek(media.currentTime - 15),
          goTo: (location) => seek(Number(location) || 0),
          goToPercent: (percent) => seek(((media.duration || 0) * percent) / 100),
        },
        []
      )
      report(true)
    }
    const timeUpdate = () => report()
    const paused = () => report(true)
    const failed = () => callbacks.current.onError("This title could not be played. Please sign in again or try later.")
    media.addEventListener("loadedmetadata", loaded)
    media.addEventListener("timeupdate", timeUpdate)
    media.addEventListener("pause", paused)
    media.addEventListener("seeked", paused)
    media.addEventListener("error", failed)
    return () => {
      media.removeEventListener("loadedmetadata", loaded)
      media.removeEventListener("timeupdate", timeUpdate)
      media.removeEventListener("pause", paused)
      media.removeEventListener("seeked", paused)
      media.removeEventListener("error", failed)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src])

  useEffect(() => {
    if (ref.current) ref.current.playbackRate = speed
  }, [speed])

  const skip = (delta: number) => {
    const media = ref.current
    if (media) media.currentTime = Math.max(0, media.currentTime + delta)
  }

  return (
    <div className={`rd-media rd-media-${kind}`}>
      {kind === "audio" ? (
        <div className="rd-media-art">
          {cover ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={cover} alt="" />
          ) : (
            <span className="rd-media-art-fallback">{title}</span>
          )}
        </div>
      ) : null}
      {kind === "audio" ? (
        <audio ref={(el) => { ref.current = el }} src={src} controls controlsList="nodownload" preload="metadata" />
      ) : (
        <video
          ref={(el) => { ref.current = el }}
          src={src}
          controls
          controlsList="nodownload"
          disablePictureInPicture
          playsInline
          preload="metadata"
        />
      )}
      <div className="rd-media-tools">
        <button type="button" className="rd-chip" onClick={() => skip(-15)}>
          Back 15s
        </button>
        <label className="rd-chip">
          Speed{" "}
          <select value={speed} onChange={(event) => setSpeed(Number(event.target.value))}>
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s}x
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="rd-chip" onClick={() => skip(30)}>
          Forward 30s
        </button>
      </div>
    </div>
  )
}
