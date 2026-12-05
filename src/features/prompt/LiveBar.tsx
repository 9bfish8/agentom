import { activeTurn, useRunStore } from '../../stores/runStore'

/**
 * 라이브 모드의 아래 띠. 입력창 대신 들어간다 — 질문은 Claude Code에서 온다.
 */
export function LiveBar() {
  const connected = useRunStore((s) => s.liveConnected)
  const conn = useRunStore((s) => activeTurn(s)?.conn ?? 'idle')
  const turnCount = useRunStore((s) => s.turns.length)
  const replay = useRunStore((s) => s.liveMode === 'replay')
  const sample = useRunStore((s) => s.liveMode === 'sample')

  if (sample) {
    return (
      <div className="prompt">
        <div className="prompt__inner">
          <p className="prompt__mock">
            <strong>▶ SAMPLE</strong> · 예시 세션을 반복 재생하고 있어요. 내 Claude Code 세션을 보려면{' '}
            <code>npx agentom-3d init</code> 후 <code>npx agentom-3d</code> ·{' '}
            <a href="https://github.com/9bfish8/agentom" target="_blank" rel="noreferrer">
              GitHub
            </a>
          </p>
        </div>
      </div>
    )
  }

  const status = !connected
    ? 'agentom 서버와 연결이 끊겼습니다. 터미널에서 npx agentom-3d가 켜져 있는지 확인해 주세요.'
    : turnCount === 0
      ? replay
        ? '지난 세션 재생을 준비하는 중입니다.'
        : 'Claude Code에서 질문을 보내면 여기에 원자가 생깁니다.'
      : replay
        ? `지난 세션을 다시 재생하는 중입니다 (${turnCount}번째 턴).`
        : conn === 'streaming'
          ? 'Claude가 작업 중입니다.'
          : '다음 질문을 기다리는 중입니다.'

  return (
    <div className="prompt">
      <div className="prompt__inner">
        <p className="prompt__mock">
          <strong>{!connected ? '○ OFFLINE' : replay ? '▶ REPLAY' : '● LIVE'}</strong> · {status}
        </p>
      </div>
    </div>
  )
}
