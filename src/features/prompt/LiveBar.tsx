import { useT } from '../../i18n'
import { activeTurn, useRunStore } from '../../stores/runStore'

/**
 * 라이브 모드의 아래 띠. 입력창 대신 들어간다 — 질문은 Claude Code에서 온다.
 */
export function LiveBar() {
  const t = useT()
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
            <strong>▶ SAMPLE</strong> · {t('bar.sample')} <code>npx agentom-3d init</code>{' '}
            {t('bar.sampleThen')} <code>npx agentom-3d</code>
            {t('bar.sampleEnd')} ·{' '}
            <a href="https://github.com/9bfish8/agentom" target="_blank" rel="noreferrer">
              GitHub
            </a>
          </p>
        </div>
      </div>
    )
  }

  const status = !connected
    ? t('bar.offline')
    : turnCount === 0
      ? replay
        ? t('bar.replayPreparing')
        : t('bar.waitingFirst')
      : replay
        ? t('bar.replaying', { n: turnCount })
        : conn === 'streaming'
          ? t('bar.working')
          : t('bar.waitingNext')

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
