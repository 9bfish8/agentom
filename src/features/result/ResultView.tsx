import { useState } from 'react'
import { rootAgent, runTotals, type RunState } from '../../entities/run'
import { arrangeTurns, runStateOf, useRunStore, type Turn } from '../../stores/runStore'
import { isLiveBackend } from '../../transport'
import { useViewStore } from '../../stores/viewStore'
import { tr, useLang, useT } from '../../i18n'

/**
 * 대화 뷰 — 턴이 쌓인다.
 *
 * 후속 질문은 이전 턴을 지우지 않는다. 각 턴은 요청↔답변 한 쌍이고,
 * 클릭하면 캔버스(2D·3D 모두)가 그 턴으로 옮겨간다.
 *
 * 활성 턴만 펼쳐 보여주고 나머지는 접는다 — 안 그러면 패널이 답변으로 가득 찬다.
 */
export function ResultView({ expanded = false }: { expanded?: boolean }) {
  const t = useT()
  const turns = useRunStore((s) => s.turns)
  const activeId = useRunStore((s) => s.activeId)
  const selectTurn = useRunStore((s) => s.selectTurn)
  const submitting = useRunStore((s) => s.submitting)
  const live = useRunStore((s) => s.live)
  const setResultExpanded = useViewStore((s) => s.setResultExpanded)

  // 펼침은 여기서 관리한다. 카드를 누르면 접히고 펼쳐질 뿐,
  // 캔버스가 다른 대화로 튀지 않는다 — 화면이 흔들리는 게 제일 거슬리는 동작이라
  // "보러 가기"는 별도 버튼으로 뗐다.
  const select = useViewStore((s) => s.select)
  const [query, setQuery] = useState('')
  const [openIds, setOpenIds] = useState<string[]>(() => (activeId ? [activeId] : []))

  /**
   * 캔버스를 그 턴으로 옮기면서 **원자도 함께 고른다.**
   *
   * 루트 에이전트의 id가 곧 그 실행의 id라서 (discussionId / runId)
   * turn.id 를 그대로 넘기면 3D의 핵이 선택된다 — 목록과 원자가 같은 것을 가리킨다.
   */
  const goTo = (id: string) => {
    selectTurn(id)
    select(id, 'result')
  }
  // 만들어진 순서가 아니라 트리 순서 — 후속 질문은 부모 바로 아래 온다
  const arranged = arrangeTurns(turns)
  const toggle = (id: string) =>
    setOpenIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]))

  if (turns.length === 0) {
    return (
      <div className="result">
        <p className="result__idle">
          {submitting ? t('result.starting') : live ? t('result.liveIdle') : t('result.idle')}
        </p>
      </div>
    )
  }

  // 확대 보기에서는 활성 턴 하나만 크게
  const all = expanded ? arranged.filter((a) => a.turn.id === activeId) : arranged
  const list = query.trim() ? all.filter((a) => matches(a.turn, query)) : all

  return (
    <div className={`result${expanded ? ' result--expanded' : ''}`}>
      {!expanded && turns.length > 1 && (
        <div className="result__search">
          <input
            type="search"
            value={query}
            placeholder={t('result.search')}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query.trim() && (
            <span className="result__hits">
              {t('result.count', { n: list.length })}
              <button onClick={() => setQuery('')}>{t('result.clear')}</button>
            </span>
          )}
        </div>
      )}

      {list.length === 0 && (
        <p className="result__idle">{t('result.noMatch', { q: query })}</p>
      )}

      {list.map(({ turn, number, depth }) => (
        <TurnCard
          key={turn.id}
          turn={turn}
          number={number}
          depth={expanded ? 0 : depth}
          active={turn.id === activeId}
          expanded={expanded}
          open={expanded || openIds.includes(turn.id)}
          onToggle={() => toggle(turn.id)}
          onSelect={() => goTo(turn.id)}
          onExpand={() => setResultExpanded(true)}
        />
      ))}
    </div>
  )
}

function TurnCard({
  turn,
  number,
  depth,
  active,
  expanded,
  open,
  onToggle,
  onSelect,
  onExpand,
}: {
  turn: Turn
  /** 1, 2, 2-1 … 번호가 대화 구조를 말한다 */
  number: string
  /** 들여쓰기 단계 */
  depth: number
  active: boolean
  expanded: boolean
  open: boolean
  onToggle: () => void
  onSelect: () => void
  onExpand: () => void
}) {
  const t = useT()
  const run = runStateOf(turn)
  const root = rootAgent(run)
  const done = root?.status === 'done' || root?.status === 'error'
  const failed = root?.status === 'error'

  return (
    <section
      className={`turn${active ? ' is-active' : ''}${depth > 0 ? ' turn--child' : ''}`}
      style={{ marginLeft: depth * 12 }}
    >
      <div className="turn__row">
        <button className="turn__ask" onClick={onToggle} aria-expanded={open}>
          <span className="turn__caret">{open ? '▾' : '▸'}</span>
          <span className="turn__index">{number}</span>
          <span className="turn__prompt">
            {turn.titleSummary || turn.prompt}
            {turn.titleSummary && <em className="turn__full">{turn.prompt}</em>}
          </span>
        </button>

        {turn.createdAt > 0 && (
          <time className="turn__time" dateTime={new Date(turn.createdAt).toISOString()}>
            {formatTime(turn.createdAt)}
          </time>
        )}
        {!expanded && !active && (
          <button className="turn__goto" onClick={onSelect} title={t('result.gotoTitle')}>
            {t('result.goto')}
          </button>
        )}
        {!expanded && active && <span className="turn__here">{t('result.viewing')}</span>}
      </div>

      {open && <TurnId id={turn.id} />}

      {/* 접힌 턴은 한 줄 요약만. 펼치면 패널이 답변으로 가득 찬다. */}
      {!open ? (
        <p className="turn__folded" onClick={onToggle}>
          {done ? summarize(root?.result) : t('result.inProgress')}
        </p>
      ) : (
        <>
          {done && root ? (
            <div className={`answer${failed ? ' answer--error' : ''}`}>
              <header className="answer__head">
                <span className="answer__badge">{failed ? t('result.partial') : t('result.complete')}</span>
                <h3>{t('result.answer')}</h3>
                <button
                  className="answer__copy"
                  onClick={() => void navigator.clipboard.writeText(root.result ?? '')}
                >
                  {t('result.copy')}
                </button>
              </header>
              {turn.resultSummary && (
                <p className="answer__digest">
                  <span className="answer__digest-key">{t('result.digest')}</span>
                  {turn.resultSummary}
                </p>
              )}
              <p className={`answer__text${expanded ? ' answer__text--lg' : ''}`}>
                {root.result ?? t('result.none')}
              </p>
            </div>
          ) : (
            <Progress run={run} conn={turn.conn} />
          )}

          <Stats run={run} />

          {!expanded && done && (
            <button className="result__expand" onClick={onExpand}>
              {t('result.expand')}
            </button>
          )}
        </>
      )}
    </section>
  )
}

/**
 * 실행 id. 실제 백엔드에서는 이게 discussionId라서, 서버 로그를 대조하거나
 * API를 직접 찔러볼 때 필요하다. 클릭하면 복사된다.
 */
function TurnId({ id }: { id: string }) {
  const t = useT()
  const [copied, setCopied] = useState(false)

  return (
    <button
      className={`turn__id${copied ? ' is-copied' : ''}`}
      title={`${id}\n${t('result.copyId')}`}
      onClick={(e) => {
        e.stopPropagation()
        void navigator.clipboard.writeText(id).then(() => {
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1400)
        })
      }}
    >
      <span className="turn__id-key">{isLiveBackend ? 'discussionId' : 'runId'}</span>
      <code>{id}</code>
      <span className="turn__id-copy">{copied ? t('result.copied') : '⧉'}</span>
    </button>
  )
}

function Stats({ run }: { run: RunState }) {
  const t = useT()
  const totals = runTotals(run)
  if (totals.agents === 0) return null

  return (
    <dl className="result__stats">
      <Stat label={t('result.elapsed')} value={`${totals.elapsed.toFixed(1)}s`} />
      <Stat label={t('result.agents')} value={String(totals.agents)} />
      <Stat
        label={t('result.tools')}
        value={
          totals.failedCalls > 0
            ? t('result.toolsFailed', { n: totals.toolCalls, f: totals.failedCalls })
            : String(totals.toolCalls)
        }
        warn={totals.failedCalls > 0}
      />
      <Stat label={t('result.tokens')} value={totals.tokens > 0 ? totals.tokens.toLocaleString() : '—'} />
    </dl>
  )
}

function Progress({ run, conn }: { run: RunState; conn: string }) {
  const t = useT()
  if (conn === 'connecting') return <p className="result__idle">{t('result.starting')}</p>
  if (run.agentOrder.length === 0) {
    return <p className="result__idle">{t('result.noAgents')}</p>
  }

  const active = run.agentOrder
    .map((id) => run.agents[id])
    .filter((a) => a && a.status !== 'done' && a.status !== 'error')

  return (
    <section className="progress">
      <h3>{t('result.progress')}</h3>
      {active.length === 0 ? (
        <p className="result__idle">{t('result.wrapping')}</p>
      ) : (
        <ul>
          {active.map((agent) => (
            <li key={agent.id} className={`progress__row status-${agent.status}`}>
              <i className="pulse" aria-hidden />
              <strong>{agent.label}</strong>
              <span>
                {agent.calls.find((c) => c.status === 'running')?.toolName ??
                  agent.thought ??
                  t('result.working')}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className={warn ? 'is-warn' : undefined}>{value}</dd>
    </div>
  )
}

/** 질문·요약·답변 어디에 걸려도 찾는다 */
function matches(turn: Turn, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  const answer = runStateOf(turn)
  const haystack = [
    turn.prompt,
    turn.titleSummary ?? '',
    turn.resultSummary ?? '',
    turn.id,
    ...Object.values(answer.agents).map((a) => `${a.label} ${a.result ?? ''}`),
  ]
  return haystack.join('\n').toLowerCase().includes(q)
}

/** 오늘이면 시각만, 아니면 날짜까지 */
function formatTime(ms: number): string {
  const d = new Date(ms)
  const today = new Date()
  const sameDay =
    d.getFullYear() === today.getFullYear() &&
    d.getMonth() === today.getMonth() &&
    d.getDate() === today.getDate()

  const locale = useLang.getState().lang === 'ko' ? 'ko-KR' : 'en-US'
  const time = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  if (sameDay) return time
  return `${d.toLocaleDateString(locale, { month: 'numeric', day: 'numeric' })} ${time}`
}

/** 접힌 턴에 보여줄 한 줄. 목업 머리말은 떼고 본문 첫 줄만. */
function summarize(result?: string): string {
  if (!result) return tr('result.none')
  const line = result
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0 && !l.startsWith('[목업 응답]') && !l.startsWith('요청:'))
  const text = line ?? result.split('\n')[0]
  return text.length > 70 ? `${text.slice(0, 70)}…` : text
}
