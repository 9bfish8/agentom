import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/**
 * Korean and English UI.
 *
 * The language follows the browser the first time (Korean for ko-*, English
 * otherwise) and the toolbar toggle remembers a choice. Strings live here in
 * one table so both languages stay side by side and nothing is left
 * half-translated.
 *
 * Content (prompts, Claude's replies, file names) is never translated.
 * The `?mock` demo's generated discussion stays Korean.
 */

export type Lang = 'ko' | 'en'

const browserLang = (): Lang =>
  typeof navigator !== 'undefined' && /^ko\b/i.test(navigator.language) ? 'ko' : 'en'

export const useLang = create<{ lang: Lang; setLang: (lang: Lang) => void }>()(
  persist((set) => ({ lang: browserLang(), setLang: (lang) => set({ lang }) }), { name: 'agentom-lang' }),
)

type Vars = Record<string, string | number>
type Entry = string | ((v: Vars) => string)

const ko = {
  // 3D view
  'legend.label': '도구 색 구분',
  'kind.read': '읽기',
  'kind.edit': '수정',
  'kind.run': '실행',
  'kind.search': '검색',
  'kind.web': '웹',
  'kind.agent': '위임',
  'kind.error': '실패',
  'hud.hint': '드래그: 회전 · 휠: 확대 · 클릭: 선택 · 원자를 끌면 자리 이동',
  'hud.spin': '자동 회전',
  'hand.button': '손으로 조작',
  'hand.loading': '카메라와 손 인식을 켜는 중…',
  'hand.denied': '카메라 권한이 거부됐어요',
  'hand.nocamera': '카메라를 찾지 못했어요',
  'hand.failed': '손 인식을 불러오지 못했어요',
  'hand.help': '손바닥 움직이기: 회전 · 손가락 모았다 벌리기: 확대 (모으면 축소) · 검지: 가리키기 · 집기: 선택 · 주먹 1초: 자동 회전',
  'hand.g.none': '카메라에 손을 보여 주세요',
  'hand.g.open': '✋ 회전',
  'hand.g.bunch': '🤌 모은 손 (벌리면 확대)',
  'hand.g.point': '☝️ 가리키는 중',
  'hand.g.pinch': '🤏 선택',
  'hand.g.fist': '✊ 주먹 (1초 쥐면 자동 회전)',
  'atom.followHere': '↳ 여기에 이어서',
  'scene.loading': '3D 엔진을 불러오는 중…',

  // result card
  'card.running': '● 작업 중',
  'card.done': '✓ 턴 완료',
  'card.stopped': '✕ 중단됨',
  'card.tools': (v) => `도구 ${v.n}번`,
  'card.subagents': (v) => `서브에이전트 ${v.n}`,
  'card.failed': (v) => `실패 ${v.n}`,
  'card.more': (v) => ` 외 ${v.n}개`,
  'duration.min': (v) => `${v.m}분 ${v.s}초`,
  'duration.sec': (v) => `${v.s}초`,

  // bottom bar (live / replay / sample)
  'bar.sample': '예시 세션을 반복 재생하고 있어요. 내 Claude Code 세션을 보려면',
  'bar.sampleThen': '후',
  'bar.sampleEnd': '를 실행해 보세요',
  'bar.offline': 'agentom 서버와 연결이 끊겼습니다. 터미널에서 npx agentom-3d가 켜져 있는지 확인해 주세요.',
  'bar.replayPreparing': '지난 세션 재생을 준비하는 중입니다.',
  'bar.waitingFirst': 'Claude Code에서 질문을 보내면 여기에 원자가 생깁니다.',
  'bar.replaying': (v) => `지난 세션을 다시 재생하는 중입니다 (${v.n}번째 턴).`,
  'bar.working': 'Claude가 작업 중입니다.',
  'bar.waitingNext': '다음 질문을 기다리는 중입니다.',
  'ask.placeholder': 'Claude Code에게 질문하세요',
  'ask.placeholderFollow': '이어서 질문하세요. 같은 세션에서 이어집니다',
  'ask.send': '보내기',
  'ask.stop': '멈추기',
  'ask.follow': '이어서 질문',
  'ask.new': '새 세션',
  'ask.keys': 'Enter 보내기 · Shift+Enter 줄바꿈',
  'ask.running': 'Claude가 작업 중이에요. 끝나면 다음 질문을 보낼 수 있어요.',
  'ask.permRead': '읽기 전용',
  'ask.permEdit': '파일 수정 허용',
  'ask.permBash': '명령 실행 허용',
  'ask.permHint': '권한은 agentom을 켤 때 --allow-edits, --allow-bash로 바꿀 수 있어요.',
  'ask.noHooks': '질문은 보냈는데 원자가 안 생기면 npx agentom-3d init으로 hooks를 설치해 주세요.',
  'ask.stopped': '멈췄어요.',
  'ask.demoPerm': 'DEMO',
  'ask.demoNote': '데모예요. 실제 Claude는 돌지 않고, 미리 짜 둔 장면을 이 브라우저에서 재생해요. 내 Claude Code로 보려면',
  'ask.demoExamples': '예시',

  // empty canvas
  'empty.liveTitle': 'Claude Code를 기다리는 중',
  'empty.live1': 'Claude Code에서 질문을 보내면 질문이 원자핵이 되고,',
  'empty.live2': '서브에이전트와 도구 호출이 그 주위에 실시간으로 그려집니다.',
  'empty.live3a': '아무것도 안 나타나면',
  'empty.live3b': '후 Claude Code를 다시 시작해 주세요.',
  'empty.starting': '실행을 준비하는 중…',
  'empty.mockTitle': '아래에 요청을 입력해 보세요',
  'empty.mock1': '요청을 보내면 에이전트들이 생성되고, 서로 메시지를 주고받으며',
  'empty.mock2': '도구를 호출하는 과정이 이 자리에 실시간으로 그려집니다.',

  // toolbar
  'toolbar.fold': '툴바 접기',
  'toolbar.unfold': '툴바 펼치기',
  'toolbar.turns': (v) => `${v.n}개 턴`,
  'toolbar.waiting': 'Claude Code를 기다리는 중',
  'toolbar.idle': '요청을 입력하면 실행이 시작됩니다',
  'toolbar.lang': 'Language',

  // side panel
  'panel.resize': '사이드바 너비 조절',
  'panel.result': '결과',
  'panel.agent': '에이전트',
  'panel.close': '닫기 (Esc)',

  // result view
  'result.starting': '실행을 시작하는 중…',
  'result.idle': '아래 입력창에 요청을 입력하세요.',
  'result.liveIdle': 'Claude Code에서 질문을 보내면 여기에 대화가 쌓입니다.',
  'result.search': '질문·답변 검색',
  'result.count': (v) => `${v.n}건`,
  'result.clear': '지우기',
  'result.noMatch': (v) => `"${v.q}" 와 맞는 대화가 없습니다.`,
  'result.gotoTitle': '이 대화를 캔버스에서 보기',
  'result.goto': '보기',
  'result.viewing': '보는 중',
  'result.inProgress': '진행 중…',
  'result.partial': '부분 실패',
  'result.complete': '완료',
  'result.answer': '답변',
  'result.copy': '복사',
  'result.copied': '복사됨',
  'result.digest': '요약',
  'result.none': '결과 없음',
  'result.expand': '크게 보기 ⤢',
  'result.copyId': '(클릭하면 복사)',
  'result.elapsed': '경과',
  'result.agents': '에이전트',
  'result.tools': '도구',
  'result.toolsFailed': (v) => `${v.n} (실패 ${v.f})`,
  'result.tokens': '토큰',
  'result.noAgents': '아직 실행된 에이전트가 없습니다.',
  'result.progress': '진행 중',
  'result.wrapping': '하위 작업은 끝났고 최종 정리를 기다리는 중입니다.',
  'result.working': '작업 중',

  // inspector
  'insp.speech': '발언',
  'insp.empty': '캔버스에서 노드를 클릭하면 해당 에이전트의 입출력과 로그를 볼 수 있습니다.',
  'insp.role': '역할',
  'insp.took': '소요',
  'insp.calls': '도구 호출',
  'insp.callCount': (v) => `${v.n}회`,
  'insp.tokens': '토큰',
  'insp.result': '결과',
  'insp.speeches': (v) => `발언 ${v.n}건`,
  'insp.running': '진행 중',
  'insp.log': '로그',

  // agent log lines
  'log.started': (v) => `${v.name} 시작`,
  'log.thinking': '사고 중',
  'log.called': (v) => `${v.name} 호출`,
  'log.failed': (v) => `${v.name} 실패: ${v.error}`,
  'log.ok': (v) => `${v.name} 완료`,
  'log.agentFailed': (v) => `실패: ${v.result}`,
  'log.agentDone': '완료',
} satisfies Record<string, Entry>

export type MessageKey = keyof typeof ko

const en: Record<MessageKey, Entry> = {
  'legend.label': 'Tool colors',
  'kind.read': 'Read',
  'kind.edit': 'Edit',
  'kind.run': 'Run',
  'kind.search': 'Search',
  'kind.web': 'Web',
  'kind.agent': 'Delegate',
  'kind.error': 'Failed',
  'hud.hint': 'Drag: rotate · Wheel: zoom · Click: select · Drag an atom to move it',
  'hud.spin': 'Auto-rotate',
  'hand.button': 'Hand control',
  'hand.loading': 'Starting the camera and hand tracking…',
  'hand.denied': 'Camera permission was denied',
  'hand.nocamera': 'No camera found',
  'hand.failed': "Couldn't load hand tracking",
  'hand.help': 'Move an open palm: rotate · Bunch your fingertips, then spread them: zoom in (bunch again to zoom out) · Index finger: point · Pinch: select · Fist for 1s: auto-rotate',
  'hand.g.none': 'Show your hand to the camera',
  'hand.g.open': '✋ Rotate',
  'hand.g.bunch': '🤌 Fingertips together (spread to zoom in)',
  'hand.g.point': '☝️ Pointing',
  'hand.g.pinch': '🤏 Select',
  'hand.g.fist': '✊ Fist (hold 1s for auto-rotate)',
  'atom.followHere': '↳ Follow-up goes here',
  'scene.loading': 'Loading the 3D engine…',

  'card.running': '● Working',
  'card.done': '✓ Turn done',
  'card.stopped': '✕ Stopped',
  'card.tools': (v) => `${v.n} tool calls`,
  'card.subagents': (v) => `${v.n} subagent${v.n === 1 ? '' : 's'}`,
  'card.failed': (v) => `${v.n} failed`,
  'card.more': (v) => ` +${v.n} more`,
  'duration.min': (v) => `${v.m}m ${v.s}s`,
  'duration.sec': (v) => `${v.s}s`,


  'bar.sample': 'Playing a sample session on repeat. To watch your own Claude Code session, run',
  'bar.sampleThen': 'then',
  'bar.sampleEnd': '',
  'bar.offline': 'Lost the agentom server. Check that npx agentom-3d is still running in your terminal.',
  'bar.replayPreparing': 'Getting the replay ready.',
  'bar.waitingFirst': 'Send a prompt in Claude Code and an atom appears here.',
  'bar.replaying': (v) => `Replaying a past session (turn ${v.n}).`,
  'bar.working': 'Claude is working.',
  'bar.waitingNext': 'Waiting for the next prompt.',
  'ask.placeholder': 'Ask Claude Code',
  'ask.placeholderFollow': 'Ask a follow-up. It continues the same session',
  'ask.send': 'Send',
  'ask.stop': 'Stop',
  'ask.follow': 'Follow-up',
  'ask.new': 'New session',
  'ask.keys': 'Enter to send · Shift+Enter for a new line',
  'ask.running': 'Claude is working. You can send the next prompt when it finishes.',
  'ask.permRead': 'Read-only',
  'ask.permEdit': 'Can edit files',
  'ask.permBash': 'Can run commands',
  'ask.permHint': 'Start agentom with --allow-edits or --allow-bash to allow more.',
  'ask.noHooks': 'If no atom appears after you send, install the hooks with npx agentom-3d init.',
  'ask.stopped': 'Stopped.',
  'ask.demoPerm': 'DEMO',
  'ask.demoNote': 'This is a demo. No real Claude runs: a scene written in advance plays in your browser. To watch your own Claude Code, run',
  'ask.demoExamples': 'Try',

  'empty.liveTitle': 'Waiting for Claude Code',
  'empty.live1': 'Send a prompt in Claude Code: it becomes the nucleus,',
  'empty.live2': 'and subagents and tool calls light up around it as they happen.',
  'empty.live3a': 'Nothing showing up? Run',
  'empty.live3b': 'and restart Claude Code.',
  'empty.starting': 'Getting the run ready…',
  'empty.mockTitle': 'Type a request below',
  'empty.mock1': 'Send a request and agents appear, message each other',
  'empty.mock2': 'and call tools, drawn here as it happens.',

  'toolbar.fold': 'Collapse toolbar',
  'toolbar.unfold': 'Expand toolbar',
  'toolbar.turns': (v) => `${v.n} turn${v.n === 1 ? '' : 's'}`,
  'toolbar.waiting': 'Waiting for Claude Code',
  'toolbar.idle': 'Type a request to start a run',
  'toolbar.lang': 'Language',

  'panel.resize': 'Resize sidebar',
  'panel.result': 'Results',
  'panel.agent': 'Agent',
  'panel.close': 'Close (Esc)',

  'result.starting': 'Starting the run…',
  'result.idle': 'Type a request in the box below.',
  'result.liveIdle': 'Prompts you send in Claude Code collect here.',
  'result.search': 'Search prompts and answers',
  'result.count': (v) => `${v.n} found`,
  'result.clear': 'Clear',
  'result.noMatch': (v) => `Nothing matches "${v.q}".`,
  'result.gotoTitle': 'Show this turn on the canvas',
  'result.goto': 'Show',
  'result.viewing': 'Viewing',
  'result.inProgress': 'In progress…',
  'result.partial': 'Partly failed',
  'result.complete': 'Done',
  'result.answer': 'Answer',
  'result.copy': 'Copy',
  'result.copied': 'Copied',
  'result.digest': 'Summary',
  'result.none': 'No result',
  'result.expand': 'Expand ⤢',
  'result.copyId': '(click to copy)',
  'result.elapsed': 'Time',
  'result.agents': 'Agents',
  'result.tools': 'Tools',
  'result.toolsFailed': (v) => `${v.n} (${v.f} failed)`,
  'result.tokens': 'Tokens',
  'result.noAgents': 'No agents have run yet.',
  'result.progress': 'In progress',
  'result.wrapping': 'The subtasks are done; waiting for the final wrap-up.',
  'result.working': 'Working',

  'insp.speech': 'Message',
  'insp.empty': "Click a node on the canvas to see that agent's input, output and log.",
  'insp.role': 'Role',
  'insp.took': 'Took',
  'insp.calls': 'Tool calls',
  'insp.callCount': (v) => `${v.n}`,
  'insp.tokens': 'Tokens',
  'insp.result': 'Result',
  'insp.speeches': (v) => `${v.n} message${v.n === 1 ? '' : 's'}`,
  'insp.running': 'Running',
  'insp.log': 'Log',

  'log.started': (v) => `${v.name} started`,
  'log.thinking': 'Thinking',
  'log.called': (v) => `Called ${v.name}`,
  'log.failed': (v) => `${v.name} failed: ${v.error}`,
  'log.ok': (v) => `${v.name} done`,
  'log.agentFailed': (v) => `Failed: ${v.result}`,
  'log.agentDone': 'Done',
}

const tables: Record<Lang, Record<MessageKey, Entry>> = { ko, en }

function format(lang: Lang, key: MessageKey, vars: Vars = {}): string {
  const entry = tables[lang][key] ?? tables.ko[key]
  return typeof entry === 'function' ? entry(vars) : entry
}

/** Outside React (reducers, helpers): uses the current language. */
export const tr = (key: MessageKey, vars?: Vars) => format(useLang.getState().lang, key, vars)

/** In components: re-renders when the language changes. */
export function useT() {
  const lang = useLang((s) => s.lang)
  return (key: MessageKey, vars?: Vars) => format(lang, key, vars)
}
