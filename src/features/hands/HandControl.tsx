import { useFrame, useThree, type RootState } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { useT } from '../../i18n'
import { takeActions, useHandStore } from './handStore'
import { getVideo, setStage, startHands, stopHands } from './handTracker'
import './hands.css'

interface Controls {
  target: THREE.Vector3
  enabled: boolean
  update: () => void
}

/**
 * 캔버스 안: 손동작 큐를 꺼내 카메라를 돌리고, 집기는 그 자리를 클릭한 것처럼 처리한다.
 * 커서 자리로 광선을 쏴서 처음 맞는 onClick을 부른다. 아무것도 없으면 빈 곳 클릭과 같다.
 */
export function HandCamera({ min, max, onToggleSpin }: { min: number; max: number; onToggleSpin: () => void }) {
  const camera = useThree((s) => s.camera)
  const get = useThree((s) => s.get)
  const offset = useRef(new THREE.Vector3())
  const spherical = useRef(new THREE.Spherical())

  // 개발 서버에서만: 시험 스크립트가 카메라 위치를 읽을 수 있게
  useEffect(() => {
    if (!import.meta.env.DEV) return
    const w = window as unknown as { agentomHands?: Record<string, unknown> }
    if (w.agentomHands) {
      w.agentomHands.camera = camera
      w.agentomHands.three = get
    }
  }, [camera, get])

  useFrame((state) => {
    const actions = takeActions()
    if (!actions.length) return
    const controls = state.controls as unknown as Controls | null
    const target = controls?.target ?? new THREE.Vector3()

    for (const a of actions) {
      if (a.type === 'rotate' || a.type === 'zoom') {
        offset.current.copy(camera.position).sub(target)
        if (a.type === 'rotate') {
          // 마우스로 끄는 방향과 같게: 손을 오른쪽으로 → 장면이 오른쪽으로 돈다
          spherical.current.setFromVector3(offset.current)
          spherical.current.theta -= a.dx
          spherical.current.phi = THREE.MathUtils.clamp(spherical.current.phi - a.dy, 0.15, Math.PI - 0.15)
          offset.current.setFromSpherical(spherical.current)
        } else {
          const length = THREE.MathUtils.clamp(offset.current.length() * a.factor, min, max)
          offset.current.setLength(length)
        }
        camera.position.copy(target).add(offset.current)
        camera.lookAt(target)
      } else if (a.type === 'click') {
        clickAt(state, a.x, a.y)
      } else if (a.type === 'toggleSpin') {
        onToggleSpin()
      }
    }
    controls?.update()
  })

  return null
}

type ClickHandler = (e: { stopPropagation: () => void; object: THREE.Object3D; eventObject: THREE.Object3D; point: THREE.Vector3 }) => void

function clickAt(state: RootState, x: number, y: number) {
  const pointer = new THREE.Vector2(x * 2 - 1, -(y * 2 - 1))
  const ray = new THREE.Raycaster()
  ray.setFromCamera(pointer, state.camera)
  for (const hit of ray.intersectObjects(state.scene.children, true)) {
    for (let o: THREE.Object3D | null = hit.object; o; o = o.parent) {
      const onClick = (o as unknown as { __r3f?: { handlers?: { onClick?: ClickHandler } } }).__r3f?.handlers?.onClick
      if (onClick) {
        onClick({ stopPropagation: () => {}, object: hit.object, eventObject: o, point: hit.point })
        return
      }
    }
  }
  state.onPointerMissed?.(new MouseEvent('click'))
}

/** HUD 버튼: 켜고 끄기 */
export function HandButton() {
  const t = useT()
  const status = useHandStore((s) => s.status)
  useEffect(() => () => stopHands(), [])
  const on = status === 'on' || status === 'loading'
  return (
    <button className={on ? 'is-on' : undefined} onClick={() => (on ? stopHands() : void startHands())}>
      ✋ {t('hand.button')} {on ? 'ON' : 'OFF'}
    </button>
  )
}

// 관절을 이을 선 (MediaPipe 손 모델의 연결)
const BONES = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
]

/** 캔버스 뒤: 카메라 화면을 거울처럼 꽉 채워 깐다. 원자는 그 위에 떠 있다 */
export function HandBackdrop() {
  const status = useHandStore((s) => s.status)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setStage(box.current)
    return () => setStage(null)
  }, [])

  useEffect(() => {
    const video = getVideo()
    if (status !== 'on' || !video || !box.current) return
    video.className = 'hands__video'
    box.current.append(video)
    return () => video.remove()
  }, [status])

  return <div className={`hands__backdrop${status === 'on' ? ' is-on' : ''}`} ref={box} />
}

/** 캔버스 위: 손 관절, 커서, 지금 손동작 */
export function HandOverlay() {
  const t = useT()
  const status = useHandStore((s) => s.status)
  const error = useHandStore((s) => s.error)
  const gesture = useHandStore((s) => s.gesture)
  const cursor = useHandStore((s) => s.cursor)
  const landmarks = useHandStore((s) => s.landmarks)
  const sketch = useRef<HTMLCanvasElement>(null)

  // 관절을 화면 크기 그대로 그린다 (거울 반전)
  useEffect(() => {
    const c = sketch.current
    const ctx = c?.getContext('2d')
    if (!c || !ctx) return
    const dpr = window.devicePixelRatio || 1
    const w = c.clientWidth
    const h = c.clientHeight
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr)
      c.height = Math.round(h * dpr)
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)
    if (!landmarks) return
    const px = (i: number) => [(1 - landmarks[i].x) * w, landmarks[i].y * h] as const
    ctx.strokeStyle = 'rgba(111, 182, 255, 0.55)'
    ctx.lineWidth = 2
    ctx.shadowColor = 'rgba(111, 182, 255, 0.9)'
    ctx.shadowBlur = 8
    for (const [a, b] of BONES) {
      const [ax, ay] = px(a)
      const [bx, by] = px(b)
      ctx.beginPath()
      ctx.moveTo(ax, ay)
      ctx.lineTo(bx, by)
      ctx.stroke()
    }
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)'
    for (let i = 0; i < landmarks.length; i++) {
      const [x, y] = px(i)
      ctx.beginPath()
      ctx.arc(x, y, i === 8 || i === 4 ? 4 : 2.5, 0, Math.PI * 2)
      ctx.fill()
    }
  }, [landmarks])

  if (status === 'off') return null

  return (
    <>
      <canvas ref={sketch} className="hands__sketch" />
      {cursor && (
        <div
          className={`hands__cursor${gesture === 'pinch' ? ' is-pinch' : ''}`}
          style={{ left: `${cursor.x * 100}%`, top: `${cursor.y * 100}%` }}
        />
      )}
      <div className="hands__chip">
        {status === 'loading' && <strong>{t('hand.loading')}</strong>}
        {status === 'error' && <strong className="is-error">{t(`hand.${error ?? 'failed'}` as 'hand.failed')}</strong>}
        {status === 'on' && (
          <>
            <strong>{t(`hand.g.${gesture}`)}</strong>
            <span>{t('hand.help')}</span>
          </>
        )}
      </div>
    </>
  )
}
