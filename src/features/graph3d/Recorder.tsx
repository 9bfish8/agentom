import { useEffect, useRef, useState } from 'react'
import { useT } from '../../i18n'

/**
 * Record the canvas as a video, to share a session.
 *
 * Labels and the result card are DOM laid over the WebGL canvas, so recording
 * the canvas alone would drop them. Instead this records the browser tab and,
 * where the browser can (Chrome's Region Capture), crops it to the canvas area.
 * The browser asks which tab to share; this one is offered first.
 *
 * Where screen capture is not available it falls back to the WebGL canvas
 * alone (atoms only, no labels).
 *
 * MP4 is preferred because X and Instagram take it directly; WebM otherwise.
 */

type CropTargetCtor = { fromElement(el: Element): Promise<unknown> }
type CroppableTrack = MediaStreamTrack & { cropTo?: (target: unknown) => Promise<void> }

const MIME_TYPES = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm']

function pickMime(): string {
  if (typeof MediaRecorder === 'undefined') return ''
  return MIME_TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? ''
}

async function captureArea(area: HTMLElement): Promise<{ stream: MediaStream; full: boolean }> {
  const md = navigator.mediaDevices
  if (md?.getDisplayMedia) {
    const stream = await md.getDisplayMedia({
      video: { frameRate: { ideal: 30, max: 30 }, displaySurface: 'browser' },
      audio: false,
      // Chrome: offer this tab first, and let it be picked
      preferCurrentTab: true,
      selfBrowserSurface: 'include',
    } as DisplayMediaStreamOptions)

    const CropTarget = (window as unknown as { CropTarget?: CropTargetCtor }).CropTarget
    const [track] = stream.getVideoTracks() as CroppableTrack[]
    if (CropTarget && track?.cropTo) {
      try {
        await track.cropTo(await CropTarget.fromElement(area))
      } catch {
        // another tab was picked, or cropping failed: keep the whole tab
      }
    }
    return { stream, full: true }
  }

  const canvas = area.querySelector('canvas')
  if (!canvas) throw new Error('No canvas to record.')
  return { stream: canvas.captureStream(30), full: false }
}

/**
 * Bitrate from the captured size. A fixed 8 Mbps was too little for a
 * Retina-sized tab: the glow and the small label text broke into blocks.
 */
function bitrateFor(stream: MediaStream): number {
  const { width = 1920, height = 1080, frameRate = 30 } = stream.getVideoTracks()[0]?.getSettings() ?? {}
  const bits = width * height * frameRate * 0.15
  return Math.round(Math.min(40_000_000, Math.max(12_000_000, bits)))
}

function fileStamp(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`
}

export function Recorder() {
  const t = useT()
  const [recording, setRecording] = useState(false)
  const [seconds, setSeconds] = useState(0)
  const [note, setNote] = useState('')
  const recorder = useRef<MediaRecorder | null>(null)

  useEffect(() => {
    if (!recording) return
    setSeconds(0)
    const timer = window.setInterval(() => setSeconds((s) => s + 1), 1000)
    return () => window.clearInterval(timer)
  }, [recording])

  // 화면을 떠나면 녹화를 멈춘다 (트랙이 남아 공유 표시가 계속 뜨지 않게)
  useEffect(() => () => recorder.current?.stop(), [])

  const mime = pickMime()
  if (!mime) return null

  const start = async () => {
    setNote('')
    const area = document.querySelector<HTMLElement>('.app__canvas') ?? document.body
    let captured: Awaited<ReturnType<typeof captureArea>>
    try {
      captured = await captureArea(area)
    } catch {
      // 공유 창에서 취소한 경우 — 아무것도 하지 않는다
      return
    }

    const { stream, full } = captured
    // 'detail' keeps text sharp: under load the encoder drops frames instead of resolution
    const [track] = stream.getVideoTracks()
    if (track && 'contentHint' in track) track.contentHint = 'detail'
    const chunks: Blob[] = []
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitrateFor(stream) })
    rec.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data)
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop())
      setRecording(false)
      recorder.current = null
      if (chunks.length === 0) return
      const blob = new Blob(chunks, { type: mime.split(';')[0] })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `agentom-${fileStamp()}.${mime.startsWith('video/mp4') ? 'mp4' : 'webm'}`
      a.click()
      window.setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
    }
    // 브라우저의 "공유 중지"를 눌러도 저장되게
    stream.getVideoTracks()[0]?.addEventListener('ended', () => rec.state !== 'inactive' && rec.stop())

    rec.start(1000)
    recorder.current = rec
    setRecording(true)
    if (!full) setNote(t('rec.canvasOnly'))
  }

  const stop = () => recorder.current?.state !== 'inactive' && recorder.current?.stop()

  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

  return (
    <>
      <button
        className={`recorder${recording ? ' is-recording' : ''}`}
        onClick={recording ? stop : start}
        title={recording ? t('rec.stopTitle') : t('rec.startTitle')}
      >
        {recording ? t('rec.stop', { clock }) : t('rec.start')}
      </button>
      {note && <span>{note}</span>}
    </>
  )
}
