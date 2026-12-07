import { create } from 'zustand'
import type { Gesture, HandAction, Landmark } from './gestures'

/**
 * 손으로 조작하기의 상태.
 *
 * 회전·확대·클릭은 이벤트라 상태로 두지 않고 큐에 쌓는다. 3D 장면이 프레임마다
 * 꺼내 쓰고(takeActions), 화면에 보이는 것(상태, 손동작, 커서, 관절)만 구독한다.
 */

export type HandStatus = 'off' | 'loading' | 'on' | 'error'

interface HandStore {
  status: HandStatus
  error: string | null
  gesture: Gesture
  cursor: { x: number; y: number } | null
  /** 화면에 그릴 관절 (칸 기준 0~1, 좌우 반전 전) */
  landmarks: Landmark[] | null
  set: (patch: Partial<Omit<HandStore, 'set'>>) => void
}

export const useHandStore = create<HandStore>((set) => ({
  status: 'off',
  error: null,
  gesture: 'none',
  cursor: null,
  landmarks: null,
  set: (patch) => set(patch),
}))

let queue: HandAction[] = []

export function pushActions(actions: HandAction[]) {
  if (actions.length) queue = queue.concat(actions)
}

export function takeActions(): HandAction[] {
  const out = queue
  queue = []
  return out
}
