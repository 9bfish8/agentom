import { useState } from 'react'
import { useLang, useT } from '../../i18n'
import { activeTurn, useRunStore } from '../../stores/runStore'

/**
 * 툴바는 "지금 어느 흐름을 보고 있는가"만 말한다.
 * 표시 옵션(차원·속도·도구·배치)은 걷어냈다 — 화면이 3D 하나로 정리되면서
 * 대부분 의미가 없어졌고, 남아 있으면 무엇이 진짜 조작인지 흐려진다.
 *
 * 접을 수 있다. 3D를 크게 볼 때 위쪽 띠까지 없애고 싶을 때가 있다.
 */
export function Toolbar() {
  const turn = useRunStore(activeTurn)
  const turnCount = useRunStore((s) => s.turns.length)
  const live = useRunStore((s) => s.live)
  const [open, setOpen] = useState(true)
  const t = useT()
  const lang = useLang((s) => s.lang)
  const setLang = useLang((s) => s.setLang)

  return (
    <header className={`toolbar${open ? '' : ' is-collapsed'}`}>
      <button
        className="toolbar__fold"
        onClick={() => setOpen((v) => !v)}
        title={open ? t('toolbar.fold') : t('toolbar.unfold')}
        aria-expanded={open}
      >
        {open ? '▴' : '▾'}
      </button>

      <div className="toolbar__brand">
        <span className="toolbar__logo">◇</span>
        <div>
          <h1>agentom</h1>
          {open && (
            <p>
              {turn ? (
                <>
                  {t('toolbar.turns', { n: turnCount })} · {turn.titleSummary || turn.title || turn.prompt}
                  <code className="toolbar__id" title={turn.id}>
                    {turn.id.slice(0, 8)}
                  </code>
                </>
              ) : (
                live ? t('toolbar.waiting') : t('toolbar.idle')
              )}
            </p>
          )}
        </div>
      </div>

      <div className="toolbar__lang" role="group" aria-label={t('toolbar.lang')}>
        {(['en', 'ko'] as const).map((code) => (
          <button
            key={code}
            className={lang === code ? 'is-on' : undefined}
            aria-pressed={lang === code}
            onClick={() => setLang(code)}
          >
            {code === 'en' ? 'EN' : '한'}
          </button>
        ))}
      </div>
    </header>
  )
}
