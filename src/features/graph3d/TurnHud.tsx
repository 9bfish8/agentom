import { formatDuration, recapRun } from '../../entities/recap'
import { useT } from '../../i18n'
import { activeTurn, useRunState, useRunStore } from '../../stores/runStore'

/**
 * The turn's report card, pinned to the top left of the canvas.
 *
 * While Claude works it counts up live; when the turn ends it flips to
 * "완료" and flashes once. This is what answers "so what did it do?"
 * without opening the side panel.
 */
export function TurnHud() {
  const t = useT()
  const run = useRunState()
  const turn = useRunStore(activeTurn)
  if (!turn || run.agentOrder.length === 0) return null

  const recap = recapRun(run)
  const done = turn.conn === 'done' && !recap.running
  const failedTurn = turn.conn === 'error'
  const state = failedTurn ? 'error' : done ? 'done' : 'running'

  const stats: [string, number][] = [
    [t('kind.edit'), recap.byKind.edit],
    [t('kind.read'), recap.byKind.read],
    [t('kind.run'), recap.byKind.run],
    [t('kind.search'), recap.byKind.search + recap.byKind.web],
  ]

  const shown = recap.filesChanged.slice(0, 3)
  const more = recap.filesChanged.length - shown.length

  return (
    // key가 바뀌면 다시 마운트되어 완료 순간에 한 번 번쩍인다
    <section key={`${turn.id}:${state}`} className={`turnhud turnhud--${state}`} aria-live="polite">
      <header>
        <b>{failedTurn ? t('card.stopped') : done ? t('card.done') : t('card.running')}</b>
        <span>{formatDuration(recap.elapsed)}</span>
      </header>

      <div className="turnhud__stats">
        {stats.map(([label, value]) => (
          <div key={label} className={value === 0 ? 'is-zero' : undefined}>
            <strong>{value}</strong>
            <span>{label}</span>
          </div>
        ))}
      </div>

      <p className="turnhud__meta">
        {t('card.tools', { n: recap.toolCalls })}
        {recap.subagents > 0 && <> · {t('card.subagents', { n: recap.subagents })}</>}
        {recap.failed > 0 && <em> · {t('card.failed', { n: recap.failed })}</em>}
      </p>

      {shown.length > 0 && (
        <p className="turnhud__files" title={recap.filesChanged.join('\n')}>
          {shown.join(', ')}
          {more > 0 && t('card.more', { n: more })}
        </p>
      )}
    </section>
  )
}
