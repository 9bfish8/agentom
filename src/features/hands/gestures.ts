/**
 * 손 관절 21개 → 손동작 → 화면 조작.
 *
 * 카메라도 MediaPipe도 모르는 순수 로직이라, 가짜 관절 데이터로 그대로 시험할 수 있다.
 * 좌표는 MediaPipe 그대로(영상 기준 0~1, 좌우 반전 전)를 받고, 화면에 쓸 값만 거울처럼 뒤집는다.
 *
 *   손바닥 펴고 움직이기   회전
 *   손가락 모았다 벌리기   확대 (다시 모으면 축소)
 *   검지로 가리키기        커서 이동
 *   엄지·검지 집기         커서 자리 클릭 (원자 선택)
 *   주먹 1초               자동 회전 켜기/끄기
 */

export interface Landmark {
  x: number
  y: number
  z?: number
}

export type Gesture = 'none' | 'open' | 'bunch' | 'point' | 'pinch' | 'fist'

export type HandAction =
  | { type: 'rotate'; dx: number; dy: number }
  | { type: 'zoom'; factor: number }
  | { type: 'click'; x: number; y: number }
  | { type: 'toggleSpin' }

const dist = (a: Landmark, b: Landmark) => Math.hypot(a.x - b.x, a.y - b.y)

/** 손가락이 펴졌는지: 손목에서 끝마디가 가운데 마디보다 충분히 멀면 편 것 */
function extended(h: Landmark[], tip: number, pip: number): boolean {
  return dist(h[0], h[tip]) > dist(h[0], h[pip]) * 1.15
}

const TIPS = [4, 8, 12, 16, 20]

/** 손가락 끝 다섯 개가 얼마나 벌어졌는지 (손 크기 기준). 모으면 작고 펴면 크다 */
export function spreadOf(h: Landmark[]): number {
  const palm = dist(h[0], h[9])
  const cx = TIPS.reduce((a, i) => a + h[i].x, 0) / TIPS.length
  const cy = TIPS.reduce((a, i) => a + h[i].y, 0) / TIPS.length
  const mean = TIPS.reduce((a, i) => a + Math.hypot(h[i].x - cx, h[i].y - cy), 0) / TIPS.length
  return palm > 1e-4 ? mean / palm : 0
}

export function classify(h: Landmark[]): Gesture {
  if (h.length < 21) return 'none'
  const palm = dist(h[0], h[9])
  if (palm < 1e-4) return 'none'
  // 손가락 끝을 한데 모은 손: 끝이 서로 붙어 있고, 주먹과 달리 손바닥 위로 뻗어 있다
  const tipX = TIPS.reduce((a, i) => a + h[i].x, 0) / TIPS.length
  const tipY = TIPS.reduce((a, i) => a + h[i].y, 0) / TIPS.length
  if (spreadOf(h) < 0.22 && Math.hypot(tipX - h[0].x, tipY - h[0].y) > palm * 1.25) return 'bunch'
  const index = extended(h, 8, 6)
  const middle = extended(h, 12, 10)
  const ring = extended(h, 16, 14)
  const pinky = extended(h, 20, 18)
  // 집기는 다른 손가락 모양과 상관없이 먼저 본다
  if (dist(h[4], h[8]) < palm * 0.33) return 'pinch'
  if (index && middle && ring && pinky) return 'open'
  if (!index && !middle && !ring && !pinky) return 'fist'
  if (index && !middle && !ring && !pinky) return 'point'
  return 'none'
}

/** 같은 손동작이 이 프레임 수만큼 이어져야 바뀐 걸로 친다 (떨림 방지) */
const STABLE_FRAMES = 3
const FIST_HOLD_MS = 900
const CLICK_COOLDOWN_MS = 600
const ROTATE_GAIN = 5
const ROTATE_DEAD = 0.002
const ZOOM_DEAD = 0.015
const ZOOM_GAIN = 0.45

export interface HandFrame {
  gesture: Gesture
  /** 화면 기준(거울 반전) 검지 끝, 0~1. 가리키거나 집을 때만 */
  cursor: { x: number; y: number } | null
  actions: HandAction[]
}

/** 프레임마다 관절을 받아 손동작과 조작을 돌려준다 */
export function createHandController() {
  let shown: Gesture = 'none'
  let candidate: Gesture = 'none'
  let streak = 0
  let prevCenter: Landmark | null = null
  let prevSpread = 0
  let prevRaw: Gesture = 'none'
  let cursor: { x: number; y: number } | null = null
  // 집으면 검지가 엄지 쪽으로 움직인다. 집기 직전에 가리키던 자리를 누른다
  let aim: { x: number; y: number } | null = null
  let fistSince = 0
  let fistFired = false
  let lastClick = -Infinity

  function reset() {
    shown = 'none'
    candidate = 'none'
    streak = 0
    prevCenter = null
    prevSpread = 0
    prevRaw = 'none'
    cursor = null
    aim = null
    fistSince = 0
    fistFired = false
  }

  function update(hand: Landmark[] | null, now: number): HandFrame {
    if (!hand || hand.length < 21) {
      reset()
      return { gesture: 'none', cursor: null, actions: [] }
    }

    const raw = classify(hand)
    if (raw === candidate) streak++
    else {
      candidate = raw
      streak = 1
    }
    const before = shown
    if (streak >= STABLE_FRAMES) shown = candidate

    const actions: HandAction[] = []
    const tip = { x: 1 - hand[8].x, y: hand[8].y }
    cursor = cursor ? { x: cursor.x + (tip.x - cursor.x) * 0.5, y: cursor.y + (tip.y - cursor.y) * 0.5 } : tip

    // 손바닥 → 회전
    const center = { x: 1 - hand[9].x, y: hand[9].y }
    if (shown === 'open' && before === 'open' && prevCenter) {
      const dx = center.x - prevCenter.x
      const dy = center.y - prevCenter.y
      if (Math.abs(dx) > ROTATE_DEAD || Math.abs(dy) > ROTATE_DEAD) {
        actions.push({ type: 'rotate', dx: dx * ROTATE_GAIN, dy: dy * ROTATE_GAIN })
      }
    }
    prevCenter = shown === 'open' ? center : null

    // 모은 손 ↔ 편 손 → 확대·축소. 벌리는 도중은 어느 쪽도 아닐(none) 수 있어 그 프레임도 센다
    const spread = spreadOf(hand)
    const zoomable = (g: Gesture) => g === 'bunch' || g === 'open' || g === 'none'
    const pointing = shown === 'point' || shown === 'pinch'
    if (!pointing && zoomable(raw) && zoomable(prevRaw) && prevSpread > 0) {
      const ratio = spread / prevSpread
      // 한 프레임에 두 배 넘게 바뀌면 손을 놓쳤다 잡은 것이라 무시한다
      if (Math.abs(ratio - 1) > ZOOM_DEAD && ratio < 2 && ratio > 0.5) {
        // 벌어지면 확대 = 카메라 거리를 줄인다
        actions.push({ type: 'zoom', factor: Math.pow(1 / ratio, ZOOM_GAIN) })
      }
    }
    prevSpread = spread
    prevRaw = raw

    if (shown === 'point') {
      if (raw === 'point') aim = cursor
    } else if (shown !== 'pinch') aim = null

    // 집는 순간 → 클릭
    if (shown === 'pinch' && before !== 'pinch' && now - lastClick > CLICK_COOLDOWN_MS) {
      lastClick = now
      const at = aim ?? cursor
      actions.push({ type: 'click', x: at.x, y: at.y })
    }

    // 주먹을 쥐고 있으면 → 자동 회전 토글 (쥘 때마다 한 번)
    if (shown === 'fist') {
      if (before !== 'fist') {
        fistSince = now
        fistFired = false
      } else if (!fistFired && now - fistSince >= FIST_HOLD_MS) {
        fistFired = true
        actions.push({ type: 'toggleSpin' })
      }
    }

    const showCursor = shown === 'point' || shown === 'pinch'
    return { gesture: shown, cursor: showCursor ? (shown === 'pinch' && aim ? aim : cursor) : null, actions }
  }

  return { update, reset }
}
