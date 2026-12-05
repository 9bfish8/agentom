import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { useLang, useT } from '../../i18n'
import { useRunStore } from '../../stores/runStore'
import { useViewStore } from '../../stores/viewStore'
import { DEMO_EXAMPLES } from '../../transport/demoAsk'

/**
 * `npx agentom-3d --prompt`: send a prompt to Claude Code from the viewer.
 *
 * The server runs `claude -p` in the folder agentom was started from. The
 * turn then comes back through the hooks like any other, so this bar only
 * sends; the atom does the rest.
 *
 * `demo`: the GitHub Pages demo, with no server and no Claude. Prompts play
 * a scene written in advance, so visitors can see how asking, follow-ups
 * and new sessions work.
 */
export function AskBar({ demo = false }: { demo?: boolean }) {
  const lang = useLang((s) => s.lang)
  const t = useT()
  const config = useRunStore((s) => s.promptConfig)
  const state = useRunStore((s) => s.promptState)
  const error = useRunStore((s) => s.promptError)
  const askClaude = useRunStore((s) => s.askClaude)
  const stopClaude = useRunStore((s) => s.stopClaude)
  const connected = useRunStore((s) => s.liveConnected)
  const turnCount = useRunStore((s) => s.turns.length)

  const [text, setText] = useState('')
  // 한 번 보낸 뒤에는 같은 세션으로 이어 묻는 게 기본
  const sent = useRunStore((s) => s.asked)
  // 이어서 질문은 지금 골라 둔(클릭한) 원자에 붙는다. 3D 화면도 그 원자를 표시한다.
  const followUp = useViewStore((s) => s.composeMode === 'follow')
  const setComposeMode = useViewStore((s) => s.setComposeMode)
  const setFollowUp = (on: boolean) => setComposeMode(on ? 'follow' : 'new')
  const areaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    // 데모는 방문자가 먼저 화면을 보게 둔다 (모바일에서 키보드가 튀어나오지 않게)
    if (!demo) areaRef.current?.focus()
  }, [demo])

  if (!config && !demo) return null
  const running = state === 'running'
  const canSend = connected && !running && text.trim().length > 0
  const follow = sent && followUp

  const resize = (el: HTMLTextAreaElement) => {
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }

  const send = async () => {
    if (!canSend) return
    const ok = await askClaude(text, follow)
    if (!ok) return
    setText('')
    if (areaRef.current) areaRef.current.style.height = 'auto'
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void send()
    }
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    void send()
  }

  const pickExample = (example: string) => {
    setText(example)
    areaRef.current?.focus()
  }

  const perms = demo ? [t('ask.demoPerm')] : [
    config?.allowEdits || config?.allowBash ? null : t('ask.permRead'),
    config?.allowEdits ? t('ask.permEdit') : null,
    config?.allowBash ? t('ask.permBash') : null,
  ].filter(Boolean)

  return (
    <form className="prompt" onSubmit={onSubmit}>
      <div className="prompt__inner">
        {demo && !sent && (
          <div className="prompt__examples">
            <span className="prompt__examples-label">{t('ask.demoExamples')}</span>
            {DEMO_EXAMPLES[lang].map((example) => (
              <button key={example} type="button" className="prompt__example" onClick={() => pickExample(example)}>
                {example}
              </button>
            ))}
          </div>
        )}
        {sent && (
          <div className="prompt__mode" role="group">
            <button type="button" data-active={followUp || undefined} onClick={() => setFollowUp(true)}>
              {t('ask.follow')}
            </button>
            <button type="button" data-active={!followUp || undefined} onClick={() => setFollowUp(false)}>
              {t('ask.new')}
            </button>
          </div>
        )}

        <div className="prompt__field">
          <textarea
            ref={areaRef}
            className="prompt__input"
            rows={2}
            value={text}
            placeholder={running ? t('ask.running') : follow ? t('ask.placeholderFollow') : t('ask.placeholder')}
            onChange={(e) => {
              setText(e.target.value)
              resize(e.target)
            }}
            onKeyDown={onKeyDown}
          />
          <div className="prompt__actions">
            <span className="prompt__keys">
              <span className="prompt__perm" title={t('ask.permHint')}>
                {perms.join(' · ')}
              </span>{' '}
              {t('ask.keys')}
            </span>
            {running ? (
              <button className="prompt__send prompt__send--stop" type="button" onClick={stopClaude}>
                ■ {t('ask.stop')}
              </button>
            ) : (
              <button className="prompt__send" type="submit" disabled={!canSend}>
                {t('ask.send')} <span aria-hidden>↵</span>
              </button>
            )}
          </div>
        </div>

        {state === 'error' && error && <p className="prompt__alert">{error}</p>}
        {demo && (
          <p className="prompt__mock">
            <strong>▶ DEMO</strong> · {t('ask.demoNote')} <code>npx agentom-3d init</code> {t('bar.sampleThen')}{' '}
            <code>npx agentom-3d</code>
            {t('bar.sampleEnd')} ·{' '}
            <a href="https://github.com/9bfish8/agentom" target="_blank" rel="noreferrer">
              GitHub
            </a>
          </p>
        )}
        {!demo && sent && state === 'done' && turnCount === 0 && (
          <p className="prompt__mock">{t('ask.noHooks')}</p>
        )}
      </div>
    </form>
  )
}
