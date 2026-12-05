import { useT } from '../../i18n'
import { activeTurn, useRunStore } from '../../stores/runStore'
import { AskBar } from './AskBar'

/**
 * 라이브 모드의 아래 띠. 보통은 상태만 보여 주고(질문은 Claude Code에서 온다),
 * `--prompt`로 켰으면 화면에서 바로 질문하는 입력창이 된다.
 */
export function LiveBar() {
  const t = useT()
  const connected = useRunStore((s) => s.liveConnected)
  const conn = useRunStore((s) => activeTurn(s)?.conn ?? 'idle')
  const turnCount = useRunStore((s) => s.turns.length)
  const replay = useRunStore((s) => s.liveMode === 'replay')
  const sample = useRunStore((s) => s.liveMode === 'sample')
  const canAsk = useRunStore((s) => s.promptConfig !== null && s.liveMode === 'live')

  if (canAsk) return <AskBar />

  // 데모 사이트: 예시 세션을 틀다가, 질문하면 미리 짠 장면으로 보여 준다
  if (sample) return <AskBar demo />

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
