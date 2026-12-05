import { useEffect, useState, type CSSProperties } from 'react'
import { CanvasEmpty } from './features/graph/CanvasEmpty'
import { Landing } from './features/landing/Landing'
import { Flow3D } from './features/graph3d/Flow3D'
import { SidePanel } from './features/panel/SidePanel'
import { LiveBar } from './features/prompt/LiveBar'
import { PromptBar } from './features/prompt/PromptBar'
import { ResultOverlay } from './features/result/ResultOverlay'
import { Toolbar } from './features/session/Toolbar'
import { activeTurn, useRunStore } from './stores/runStore'
import { useViewStore } from './stores/viewStore'
import { detectLive, loadRecording } from './transport/live'

export default function App() {
  // 자동 실행하지 않는다. 사용자가 요청을 입력해야 시작한다.
  const resume = useRunStore((s) => s.resume)
  const disconnect = useRunStore((s) => s.disconnect)
  const startLive = useRunStore((s) => s.startLive)
  const startRecording = useRunStore((s) => s.startRecording)
  const live = useRunStore((s) => s.live)
  const start = useViewStore((s) => s.start)
  // `npx agentom`이 띄운 화면인지 먼저 확인한다. 확인 전에는 아무것도 그리지 않는다.
  const [detecting, setDetecting] = useState(true)
  const error = useRunStore((s) => activeTurn(s)?.error)

  const panelOpen = useViewStore((s) => s.panelOpen)
  const panelWidth = useViewStore((s) => s.panelWidth)
  const started = useViewStore((s) => s.started)
  // 이미 나눈 대화가 있으면 첫 화면을 건너뛴다 — 이어서 보러 온 사람에게는 방해다
  const hasHistory = useRunStore((s) => s.turns.length > 0)

  // 라이브면 Claude Code 세션을 받고, 아니면 데모(mock)로 돈다.
  // 데모는 새로고침해도 대화가 남아 있다. 아직 안 끝난 실행이면 다시 붙는다.
  useEffect(() => {
    let cancelled = false
    void (async () => {
      const info = await detectLive()
      const mode = info?.mode
      // 서버가 없으면(데모 사이트) 함께 배포된 예시 세션을 튼다. ?mock이면 예전 데모(직접 질문)로.
      const mock = new URLSearchParams(window.location.search).has('mock')
      const recording = mode || mock ? null : await loadRecording(`${import.meta.env.BASE_URL}demo-session.json`)
      if (cancelled) return
      if (mode) {
        start()
        startLive(mode, info.prompt)
      } else if (recording) {
        start()
        startRecording(recording)
      } else {
        resume()
      }
      setDetecting(false)
    })()
    return () => {
      cancelled = true
      disconnect()
    }
  }, [resume, disconnect, start, startLive, startRecording])

  if (detecting) return null
  if (!live && !started && !hasHistory) return <Landing />

  return (
    <div className="app" style={{ '--panel-w': `${panelWidth}px` } as CSSProperties}>
      <Toolbar />

      <main className="app__body">
        <div className="app__canvas">
          {error && <div className="banner banner--error">{error}</div>}
          <Flow3D />
          <CanvasEmpty />
          <ResultOverlay />
        </div>
        {panelOpen && <SidePanel />}
      </main>

      {live ? <LiveBar /> : <PromptBar />}
    </div>
  )
}
