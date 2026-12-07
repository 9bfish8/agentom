import { createHandController, type Landmark } from './gestures'
import { pushActions, useHandStore } from './handStore'

/**
 * 노트북 카메라로 손을 잡는다.
 *
 * 켤 때만 MediaPipe를 불러온다(코드 분리). 손 인식은 전부 이 브라우저 안에서 돌고,
 * 카메라 영상은 어디에도 보내지 않는다. 인식에 필요한 파일(wasm, 모델)만 처음 한 번 내려받는다.
 */

// npm 패키지에 넣으면 20MB가 넘게 늘어서, 켤 때 CDN에서 받는다 (버전 고정)
const WASM_BASE = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm'
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task'

const controller = createHandController()
let stream: MediaStream | null = null
let video: HTMLVideoElement | null = null
let frame = 0
let landmarker: { detectForVideo: (v: HTMLVideoElement, t: number) => { landmarks: Landmark[][] }; close: () => void } | null = null
let generation = 0
let stage: HTMLElement | null = null

/** 카메라 영상이 깔리는 칸. 관절 좌표를 이 칸 기준으로 바꿀 때 쓴다 */
export function setStage(el: HTMLElement | null) {
  stage = el
}

/**
 * 영상은 칸을 꽉 채우게(cover) 잘려서 깔린다. 손이 화면에 보이는 자리와 커서가 맞도록
 * 관절 좌표(영상 기준 0~1)를 칸 기준 0~1로 옮긴다. 좌우 반전은 손동작 쪽에서 한다.
 */
function toStage(hand: Landmark[]): Landmark[] {
  if (!stage || !video || !video.videoWidth) return hand
  const W = stage.clientWidth
  const H = stage.clientHeight
  const scale = Math.max(W / video.videoWidth, H / video.videoHeight)
  const dw = video.videoWidth * scale
  const dh = video.videoHeight * scale
  const ox = (W - dw) / 2
  const oy = (H - dh) / 2
  return hand.map((p) => ({ x: (ox + p.x * dw) / W, y: (oy + p.y * dh) / H, z: p.z }))
}

/** 관절 한 프레임(칸 기준 좌표)을 처리한다. 카메라 루프와 시험용 입력이 같이 쓴다 */
export function feedHand(hand: Landmark[] | null, now = performance.now()) {
  const { gesture, cursor, actions } = controller.update(hand, now)
  pushActions(actions)
  const s = useHandStore.getState()
  if (s.gesture !== gesture || s.cursor?.x !== cursor?.x || s.cursor?.y !== cursor?.y || s.landmarks !== hand) {
    s.set({ gesture, cursor, landmarks: hand })
  }
}

export function getVideo() {
  return video
}

export async function startHands() {
  const my = ++generation
  const { set } = useHandStore.getState()
  set({ status: 'loading', error: null })
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
      audio: false,
    })
    if (my !== generation) return stopStream()

    video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.srcObject = stream
    await video.play()

    const { FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision')
    const files = await FilesetResolver.forVisionTasks(WASM_BASE)
    // GPU가 안 되는 브라우저도 있어서 CPU로 한 번 더 시도한다
    const make = (delegate: 'GPU' | 'CPU') =>
      HandLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate },
        runningMode: 'VIDEO',
        numHands: 1,
      })
    const created = await make('GPU').catch(() => make('CPU'))
    if (my !== generation) {
      created.close()
      return stopStream()
    }
    landmarker = created
    set({ status: 'on' })
    loop(my)
  } catch (err) {
    if (my !== generation) return
    stopHands()
    const name = err instanceof Error ? err.name : ''
    set({ status: 'error', error: name === 'NotAllowedError' ? 'denied' : name === 'NotFoundError' ? 'nocamera' : 'failed' })
  }
}

function loop(my: number) {
  let last = -1
  const tick = () => {
    if (my !== generation || !landmarker || !video) return
    if (video.readyState >= 2 && video.currentTime !== last) {
      last = video.currentTime
      const result = landmarker.detectForVideo(video, performance.now())
      const hand = result.landmarks[0]
      feedHand(hand ? toStage(hand) : null)
    }
    frame = requestAnimationFrame(tick)
  }
  frame = requestAnimationFrame(tick)
}

function stopStream() {
  stream?.getTracks().forEach((t) => t.stop())
  stream = null
  if (video) video.srcObject = null
  video = null
}

export function stopHands() {
  generation++
  cancelAnimationFrame(frame)
  landmarker?.close()
  landmarker = null
  stopStream()
  controller.reset()
  useHandStore.getState().set({ status: 'off', gesture: 'none', cursor: null, landmarks: null })
}

// 개발 서버에서만: 카메라 없이 가짜 관절로 시험한다
if (import.meta.env.DEV) {
  ;(window as unknown as { agentomHands: unknown }).agentomHands = { feed: feedHand }
}
