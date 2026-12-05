import { useT } from '../../i18n'
import { activeTurn, useRunState, useRunStore } from '../../stores/runStore'

/** 아직 실행이 없을 때 캔버스 자리에 뜨는 안내. 입력창으로 시선을 보낸다. */
export function CanvasEmpty() {
  const t = useT()
  const run = useRunState()
  const conn = useRunStore((s) => activeTurn(s)?.conn ?? 'idle')
  const submitting = useRunStore((s) => s.submitting)
  const live = useRunStore((s) => s.live)

  if (run.agentOrder.length > 0) return null

  const starting = submitting || conn === 'connecting'

  if (live) {
    return (
      <div className="canvas-empty">
        <div className="canvas-empty__mark" aria-hidden>
          ◇
        </div>
        <h2>{t('empty.liveTitle')}</h2>
        <p>
          {t('empty.live1')}
          <br />
          {t('empty.live2')}
          <br />
          {t('empty.live3a')} <code>npx agentom-3d init</code> {t('empty.live3b')}
        </p>
      </div>
    )
  }

  return (
    <div className="canvas-empty">
      <div className="canvas-empty__mark" aria-hidden>
        ◇
      </div>
      <h2>{starting ? t('empty.starting') : t('empty.mockTitle')}</h2>
      <p>
        {t('empty.mock1')}
        <br />
        {t('empty.mock2')}
      </p>
    </div>
  )
}
