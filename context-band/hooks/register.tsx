import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderChildren } from 'claude-code'

import type { AgentRow, BrainSnapshot, CtxRow, FileRow, McpRow, TodoRow } from '../types'
import {
  LILAC,
  MAUVE,
  PLUM,
  STACK,
  agentProgress,
  basename,
  charBar,
  contextColor,
  extOf,
  formatClock,
  formatLeft,
  formatTokens,
  shortPath,
  limitColor,
  pickWarnings,
  lineDelta,
  stackSvg,
  topExts,
  trendSvg,
} from './logic'

const trend = atom({ plugin: 'context-band', key: 'trend' } as const, [], { shape: 'trend-1' })
const agents = atom({ plugin: 'context-band', key: 'agents' } as const, [], { shape: 'agents-1' })
const files = atom({ plugin: 'context-band', key: 'files' } as const, [], { shape: 'files-1' })
const todos = atom({ plugin: 'context-band', key: 'todos' } as const, [], { shape: 'todos-1' })
const brain = atom({ plugin: 'context-band', key: 'brain' } as const, null, { shape: 'brain-1' })
const breakdown = atom({ plugin: 'context-band', key: 'breakdown' } as const, null, { shape: 'breakdown-3' })
const warned = atom({ plugin: 'context-band', key: 'warned' } as const, [], { shape: 'warned-1' })
const view = atom({ plugin: 'context-band', key: 'view' } as const, 'main', { shape: 'view-2' })
const effort = atom({ plugin: 'context-band', key: 'effort' } as const, null, { shape: 'effort-1' })
const picker_ = atom({ plugin: 'context-band', key: 'picker' } as const, null, { shape: 'picker-1' })

// 글자·테두리·태그·체크박스는 테마 키만 쓴다 (라이트/다크는 앱·/theme이 정함)
const TEXT = 'text'
const DIM = 'inactive'
const BORDER = 'subtle'

const PANE = 'context-band'
const PANE_TITLE = '세션 패널'
const LIMIT_KO: Record<string, string> = { five_hour: '5시간', seven_day: '1주', spend_limit: '지출 한도' }
const SOURCE_KO: Record<string, string> = {
  plugin: '플러그인',
  userSettings: '사용자',
  projectSettings: '프로젝트',
  policySettings: '조직',
  'built-in': '내장',
  mcp: 'MCP',
  syncedSkills: '동기화',
}
const STATUS_KO = { done: '완료', running: '실행 중', waiting: '대기' } as const
const MODEL_OPTIONS = [
  { value: 'fable', label: 'Fable' },
  { value: 'opus', label: 'Opus' },
  { value: 'sonnet', label: 'Sonnet' },
  { value: 'haiku', label: 'Haiku' },
] as const
const EFFORT_OPTIONS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

/** 모델 id(claude-opus-5-5 등)를 /model 별칭으로. 모르는 모델은 null */
function modelAlias(model: string): string | null {
  const m = model.toLowerCase()
  return MODEL_OPTIONS.find(o => m.includes(o.value))?.value ?? null
}

async function addFile(
  $: EngineInterface,
  path: string,
  d: { added: number; removed: number },
) {
  const cwd = await $.session.cwd()
  const shown = path.startsWith(cwd + '/') ? path.slice(cwd.length + 1) : path
  await update($, files, list => {
    const has = list.find(f => f.path === shown)
    const row: FileRow = {
      path: shown,
      added: (has?.added ?? 0) + d.added,
      removed: (has?.removed ?? 0) + d.removed,
    }
    return [...list.filter(f => f.path !== shown), row].slice(-60)
  })
}


// 세컨드브레인 폴더를 훑어 문서 수, 확장자 비율, 최근 파일 2개를 구한다
async function scanBrain($: EngineInterface, brainPath: string) {
  if (brainPath === '') return
  let root = brainPath.replace(/[\\/]+$/, '')
  if (root === '~' || root.startsWith('~/')) {
    root = ((await $.env.get('HOME')) ?? '~') + root.slice(1)
  }
  const counts = new Map<string, number>()
  let total = 0
  let recent: BrainSnapshot['recent'] = []
  const queue = [root]
  let dirs = 0
  while (queue.length > 0 && dirs < 3000) {
    const dir = queue.shift()!
    dirs++
    let entries
    try {
      entries = await $.fs.list(dir)
    } catch (err) {
      if (dir === root) {
        const why = err instanceof Error ? err.message : String(err)
        await update($, brain, () => ({ total: 0, byExt: [], recent: [], error: why }))
        return
      }
      continue
    }
    for (const en of entries) {
      if (en.name.startsWith('.')) continue
      if (en.kind === 'dir') queue.push(`${dir}/${en.name}`)
      else if (en.kind === 'file') {
        total++
        const ext = extOf(en.name)
        counts.set(ext, (counts.get(ext) ?? 0) + 1)
        recent = [...recent, { name: en.name, mtimeMs: en.mtimeMs }]
          .sort((a, b) => b.mtimeMs - a.mtimeMs)
          .slice(0, 2)
      }
    }
  }
  const snap: BrainSnapshot = { total, byExt: topExts(counts), recent }
  await update($, brain, () => snap)
}


// /context와 같은 내역: 항목, 스킬, MCP 서버별 도구. 턴이 끝날 때와 세션 시작 때만 잰다
async function refreshBreakdown($: EngineInterface) {
  const b = (await $.session.usage({ breakdown: 'summary' }).catch(() => null))?.context.breakdown
  if (!b) return
  const rows: CtxRow[] = b.categories
    .filter(c => c.kind !== 'deferred' && c.tokens > 0)
    .map(c => ({ name: c.name, tokens: c.tokens, color: c.color, kind: c.kind as CtxRow['kind'] }))
  const byServer = new Map<string, McpRow>()
  for (const t of b.mcpTools ?? []) {
    const row = byServer.get(t.serverName) ?? { server: t.serverName, tools: 0, tokens: 0, toolList: [] }
    byServer.set(t.serverName, {
      ...row,
      tools: row.tools + 1,
      tokens: row.tokens + t.tokens,
      toolList: [...row.toolList, { name: t.name, tokens: t.tokens }],
    })
  }
  const sk = b.skills
  await update($, breakdown, () => ({
    rows,
    max: b.rawMaxTokens,
    skills: sk
      ? {
          total: sk.totalSkills,
          included: sk.includedSkills,
          tokens: sk.tokens,
          list: sk.skillFrontmatter.map(x => ({ name: x.name, source: x.source, tokens: x.tokens })),
        }
      : null,
    mcp: [...byServer.values()].sort((x, y) => y.tokens - x.tokens),
  }))
}

export const register: Register = (on, options) => {
  const brainPath = String(options.secondBrainPath ?? '').trim()

  // 모듈 변수는 리로드 때 초기화돼도 괜찮은 것만 (패널 열기 요청 중복 방지용)
  let isPaneRequested = false
  let isClosedByPerson = false
  // 모델을 골랐지만 /model이 아직 실행되지 않은 동안(세션이 바쁠 때) 보여 줄 값
  let pendingModel: string | null = null

  // ── 데이터 수집 ────────────────────────────────────────────────

  on('turn.step', async function* ($, e, next) {
    const result = yield* next(e)
    if (e.agentId === undefined && e.effort !== undefined) {
      const level = String(e.effort)
      if ((await read($, effort)) !== level) await update($, effort, () => level)
    }
    if (e.agentId !== undefined) {
      const id = e.agentId
      await update($, agents, list =>
        list.map(a =>
          a.id === id && a.status !== 'done'
            ? { ...a, status: 'running' as const, steps: a.steps + 1 }
            : a,
        ),
      )
    }
    return result
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    const pct = (await $.session.usage()).context.percent
    if (pct !== undefined && pct !== null) {
      await update($, trend, list => [...list, pct].slice(-40))
    }
    return done
  })

  // 턴마다(그리고 사용량 창이 1%p 움직일 때) 엔진이 잰 값: 항목별 내역 갱신, 경고
  on('session.measure', async ($, e, next) => {
    const r = await next(e)
    const prev = await read($, warned)
    const picked = pickWarnings(e.context.percent, e.rateLimits, prev, k => LIMIT_KO[k] ?? k)
    if (picked.warned.join('|') !== prev.join('|')) await update($, warned, () => picked.warned)
    for (const f of picked.fresh) {
      const sent = await $.ui.notify(f.text).catch(() => ({ isSent: false }))
      if (!sent.isSent) $.ui.toast(f.text, { timeoutMs: 8000 })
    }
    if (e.changed.includes('context')) await refreshBreakdown($)
    return r
  })

  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    if (r.deny === undefined && r.agentId) {
      const row: AgentRow = {
        id: r.agentId,
        name: e.description || e.subagentType,
        startedAt: await $.clock.now(),
        steps: 0,
        status: 'waiting',
      }
      await update($, agents, list => [...list.filter(a => a.id !== row.id), row].slice(-30))
    }
    return r
  })

  on('agent.report', async ($, e, next) => {
    const endedAt = await $.clock.now()
    await update($, agents, list =>
      list.map(a => (a.id === e.agentId ? { ...a, status: 'done' as const, endedAt } : a)),
    )
    return next(e)
  })

  on('tool.call', { tool: 'Edit' }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny === undefined && !ran.isError) {
      await addFile($, e.file_path, lineDelta(e.old_string, e.new_string))
    }
    return ran
  })

  on('tool.call', { tool: 'Write' }, async ($, e, next) => {
    const before = await $.fs.read(e.file_path).catch(() => '')
    const ran = await next(e)
    if (ran.deny === undefined && !ran.isError) {
      await addFile($, e.file_path, lineDelta(typeof before === 'string' ? before : '', e.content))
    }
    return ran
  })

  on('tool.call', { tool: 'NotebookEdit' }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny === undefined && !ran.isError) {
      await addFile($, e.notebook_path, lineDelta('', e.new_source))
    }
    return ran
  })

  on('tool.call', { tool: 'TodoWrite' }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny === undefined && !ran.isError) {
      const list: TodoRow[] = e.todos.map((t, i) => ({
        id: `todo-${i}`,
        text: t.content,
        isDone: t.status === 'completed',
      }))
      await update($, todos, () => list)
    }
    return ran
  })

  on('tool.call', { tool: 'TaskCreate' }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny === undefined && !ran.isError) {
      const task = ran.result?.task
      const id = task?.id ?? `task-${await $.clock.now()}`
      const row: TodoRow = { id, text: task?.subject ?? e.subject, isDone: false }
      await update($, todos, list => [...list.filter(t => t.id !== id), row])
    }
    return ran
  })

  on('tool.call', { tool: 'TaskUpdate' }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny === undefined && !ran.isError) {
      await update($, todos, list =>
        e.status === 'deleted'
          ? list.filter(t => t.id !== e.taskId)
          : list.map(t =>
              t.id === e.taskId
                ? {
                    ...t,
                    text: e.subject ?? t.text,
                    isDone: e.status === undefined ? t.isDone : e.status === 'completed',
                  }
                : t,
            ),
      )
    }
    return ran
  })

  // ── 세션 시작: 명령, 타이머 ─────────────────────────────────────

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'context-panel',
      description: '세션·에이전트·작업·세컨드브레인 패널을 열거나 닫는다',
    })
    // 패널의 경과 시간이 매초 늘어나도록
    $.clock.every(1000, () => $.ui.invalidate('ui.render'))
    $.clock.every(60_000, () => scanBrain($, brainPath))
    void scanBrain($, brainPath)
    void refreshBreakdown($)
    if ((await read($, effort)) === null) {
      const set = (await $.settings.read().catch(() => ({}))) as { effortLevel?: unknown }
      if (typeof set.effortLevel === 'string') await update($, effort, () => set.effortLevel as string)
    }
    return next(e)
  })

  on('command.run', { command: 'context-panel' }, async $ => {
    // 좁은 창에서 자동으로 연 패널은 '대기(isPlaced false)'로 남는다. 그건 연 것으로 치지 않는다
    const open = (await $.ui.panes()).some(p => p.id === PANE && p.isPlaced)
    if (open) {
      isClosedByPerson = true
      await $.ui.close({ id: PANE })
      return { text: '패널을 닫았습니다.' }
    }
    isClosedByPerson = false
    isPaneRequested = true
    const r = await $.ui.open({ id: PANE, title: PANE_TITLE })
    return { text: r.isPlaced ? '패널을 열었습니다.' : '창이 좁아 패널을 둘 수 없습니다. 띠만 표시합니다.' }
  })

  on('ui.close', async ($, e, next) => {
    if (e.id === PANE) {
      isPaneRequested = false
      if (e.origin.kind === 'person') isClosedByPerson = true
    }
    return next(e)
  })

  // ── 입력창 위 띠: 패널이 화면에 없을 때만 요약 한 줄 ────────────

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    // 패널 자동 열기: 터미널은 전체화면에서만, Desktop은 바로
    if (!isPaneRequested && !isClosedByPerson) {
      const canDock =
        e.surface === 'terminal' ? e.viewport?.isFullscreen === true : e.surface === 'desktop'
      if (canDock) {
        isPaneRequested = true
        void $.ui.open({ id: PANE, title: PANE_TITLE })
      }
    }

    if (e.props.hasSurvey) return next(e)
    const isPanePlaced = (await $.ui.panes()).some(p => p.id === PANE && p.isPlaced)
    if (isPanePlaced) return next(e)

    const { Text } = $.ui.resolve(e)
    const [usage, agentList, fileList, todoList, snap] = await Promise.all([
      $.session.usage(),
      read($, agents),
      read($, files),
      read($, todos),
      read($, brain),
    ])
    const pct = usage.context.percent
    const added = fileList.reduce((n, f) => n + f.added, 0)
    const removed = fileList.reduce((n, f) => n + f.removed, 0)
    const running = agentList.filter(a => a.status === 'running').length
    const parts = [
      `컨텍스트 ${pct === undefined ? '—' : `${pct}%`}`,
      ...usage.rateLimits.map(l => `${LIMIT_KO[l.kind] ?? l.kind} ${l.percentUsed}%`),
      `에이전트 ${agentList.filter(a => a.status === 'done').length}/${agentList.length}${running > 0 ? ` (실행 ${running})` : ''}`,
      `파일 ${fileList.length} +${added} −${removed}`,
      `할 일 ${todoList.filter(t => t.isDone).length}/${todoList.length}`,
    ]
    if (brainPath !== '') {
      parts.push(snap === null ? '브레인 …' : snap.error !== undefined ? '브레인 읽기 실패' : `브레인 ${snap.total}개`)
    }
    return (
      <Text color={DIM} wrap="truncate-end">
        {`${parts.join(' · ')} · /context-panel 패널`}
      </Text>
    )
  })

  // ── 오른쪽 패널 ────────────────────────────────────────────────

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Progress, Button } = $.ui.resolve(e)
    const isTerm = e.surface === 'terminal'

    const [cwd, repo, home, model, usage, now, points, ctxRows, agentList, fileList, todoList, snap, screen] = await Promise.all([
      $.session.cwd(),
      $.session.repo().catch(() => null),
      $.env.get('HOME'),
      $.session.model(),
      $.session.usage(),
      $.clock.now(),
      read($, trend),
      read($, breakdown),
      read($, agents),
      read($, files),
      read($, todos),
      read($, brain),
      read($, view),
    ])
    const level = await read($, effort)
    const inner = Math.max(10, e.props.bodyColumns - 4)
    const isWidget = e.props.placement === 'widget'

    const bar = (parts: { value: number; color: string }[], total: number, width: number) => (
      <Text>
        {charBar(parts, total, width).map(s => (
          <Text color={s.isTrack ? BORDER : s.color}>{s.text}</Text>
        ))}
      </Text>
    )

    // 값 막대 하나: 터미널은 문자, 그 밖은 Progress(얇고 둥근 네이티브 막대)
    const meter = (label: string, value: number, max: number, valueText: string, color: string) =>
      isTerm ? (
        <Box columnGap={1}>
          <Box width={Math.min(14, Math.floor(inner / 3))}>
            <Text color={DIM} wrap="truncate-end">
              {label}
            </Text>
          </Box>
          {bar([{ value, color }], max, Math.max(6, inner - Math.min(14, Math.floor(inner / 3)) - valueText.length - 2))}
          <Text color={TEXT}>{valueText}</Text>
        </Box>
      ) : (
        <Progress label={label} value={value} max={max > 0 ? max : 1} valueText={valueText} color={color} />
      )

    const card = (title: string, right: string | null, body: unknown) => (
      <Box
        flexDirection="column"
        borderStyle={isTerm ? 'single' : 'round'}
        borderColor={BORDER}
        paddingX={1}
        rowGap={isTerm ? 0 : 1}
      >
        <Box justifyContent="space-between">
          <Text color={TEXT} bold>
            {title}
          </Text>
          {right !== null && <Text color={DIM}>{right}</Text>}
        </Box>
        {body as never}
      </Box>
    )

    // a. 세션 (컨텍스트 윈도우 포함)
    const ctx = usage.context
    const pct = ctx.percent ?? 0
    const ctxText =
      ctx.percent === undefined
        ? '—'
        : isTerm
          ? `${pct}%`
          : `${pct}% · ${formatTokens(ctx.tokens ?? 0)} / ${formatTokens(ctx.window)}`
    const trendNode =
      e.surface === 'desktop' && points.length > 0
        ? (() => {
            const { Svg } = $.ui.resolve(e)
            const px = Math.max(80, Math.round(inner * 7.5))
            return (
              <Svg
                source={trendSvg(points, px, 20)}
                alt={`턴별 컨텍스트 추이, 최근 ${points.length}턴, 마지막 ${points[points.length - 1]}%`}
                width={px}
                height={20}
              />
            )
          })()
        : null
    // 항목별 내역: 쓰는 항목은 테마 색, 버퍼는 흐리게, 빈 칸은 트랙
    let breakdownNode = null
    if (ctxRows !== null && ctxRows.rows.length > 0) {
      const used = ctxRows.rows.filter(r => r.kind === 'used').sort((a, b) => b.tokens - a.tokens)
      const buffer = ctxRows.rows.filter(r => r.kind === 'buffer')
      const parts = [
        ...used.map(r => ({ value: r.tokens, color: r.color })),
        ...buffer.map(r => ({ value: r.tokens, color: DIM })),
      ]
      breakdownNode = (
        <Box flexDirection="column">
          {bar(parts, ctxRows.max, inner)}
          {[...used, ...buffer].map(r => (
            <Box justifyContent="space-between" columnGap={1}>
              <Text wrap="truncate-end">
                <Text color={r.kind === 'buffer' ? DIM : r.color}>{r.kind === 'buffer' ? '○' : '●'}</Text>
                <Text color={r.kind === 'buffer' ? DIM : TEXT}>{` ${r.name}`}</Text>
              </Text>
              <Text color={DIM}>{formatTokens(r.tokens)}</Text>
            </Box>
          ))}
        </Box>
      )
    }
    // 드롭다운: 머리 버튼을 누르면 목록이 펼쳐지고, 고르거나 다시 누르면 접힌다
    const openPicker = await read($, picker_)
    const curModel = modelAlias(model) ?? model
    if (pendingModel !== null && pendingModel === curModel) pendingModel = null
    const shownModel = pendingModel ?? curModel
    const modelOptions = [
      ...MODEL_OPTIONS,
      ...(modelAlias(model) === null ? [{ value: model, label: model }] : []),
    ]
    const modelNote = pendingModel !== null ? '적용 대기' : model
    const effortOptions = [
      ...EFFORT_OPTIONS.map(v => ({ value: v, label: v })),
      ...(level !== null && !(EFFORT_OPTIONS as readonly string[]).includes(level) ? [{ value: level, label: level }] : []),
    ]
    const picker = (
      id: 'model' | 'effort',
      label: string,
      options: readonly { value: string; label: string }[],
      value: string | null,
      note: string | null,
      onPick: (v: string) => void,
    ) => {
      const isOpen = openPicker === id
      const current = options.find(o => o.value === value)?.label ?? value ?? '—'
      return (
        <Box flexDirection="column">
          <Button
            key={`${id}-pick`}
            plain
            onPress={() => update($, picker_, p => (p === id ? null : id))}
          >
            <Text color={DIM}>{`${label} `}</Text>
            <Text color={TEXT} bold>{current}</Text>
            <Text color={DIM}>{` ${isOpen ? '▴' : '▾'}`}</Text>
            {note !== null && <Text color={DIM}>{`  ${note}`}</Text>}
          </Button>
          {isOpen && (
            <Box flexDirection="column" paddingLeft={2}>
              {options.map(o => (
                <Button
                  key={`${id}-opt-${o.value}`}
                  plain
                  onPress={async () => {
                    await update($, picker_, () => null)
                    onPick(o.value)
                  }}
                >
                  <Text color={o.value === value ? TEXT : DIM}>{`${o.value === value ? '●' : '○'} ${o.label}`}</Text>
                </Button>
              ))}
            </Box>
          )}
        </Box>
      )
    }
    const sessionCard = card(
      '세션',
      null,
      <Box flexDirection="column" rowGap={isTerm ? 0 : 1}>
        {picker('model', '모델', modelOptions, shownModel, modelNote, v => {
          if (v === curModel) return
          pendingModel = v
          void $.command.run({ command: 'model', args: v })
        })}
        {picker('effort', 'Effort', effortOptions, level, null, v => {
          if (v === level) return
          void update($, effort, () => v)
          void $.command.run({ command: 'effort', args: v })
        })}
        <Box columnGap={1}>
          <Text color={DIM}>폴더</Text>
          <Text color={TEXT} wrap="truncate-start">
            {shortPath(cwd, home)}
          </Text>
        </Box>
        {repo !== null && (
          <Box columnGap={1}>
            <Text color={DIM}>저장소</Text>
            <Text color={TEXT} wrap="truncate-end">
              {repo.name ?? basename(repo.root)}
              {repo.root !== cwd && <Text color={DIM}>{` · 루트 ${shortPath(repo.root, home)}`}</Text>}
            </Text>
          </Box>
        )}
        <Box columnGap={1}>
          <Text color={DIM}>경과</Text>
          <Text color={TEXT}>{formatClock(now - usage.startedAt)}</Text>
        </Box>
        {meter('컨텍스트', pct, 100, ctxText, contextColor(pct))}
        {isTerm && ctx.tokens !== undefined && (
          <Text color={DIM}>{`${formatTokens(ctx.tokens)} / ${formatTokens(ctx.window)} 토큰`}</Text>
        )}
        {trendNode}
        {breakdownNode}
      </Box>,
    )
    if (isWidget) return sessionCard

    // a2. 사용량 (5시간·1주 한도, 초기화까지)
    const limitCard =
      usage.rateLimits.length === 0
        ? null
        : card(
            '사용량',
            null,
            <Box flexDirection="column" rowGap={isTerm ? 0 : 1}>
              {usage.rateLimits.map(l => {
                const label = LIMIT_KO[l.kind] ?? l.kind
                const resetMs = l.resetsAt === undefined ? NaN : Date.parse(l.resetsAt)
                const reset = Number.isNaN(resetMs) ? null : `${formatLeft(resetMs - now)} 후 초기화`
                return (
                  <Box flexDirection="column">
                    {meter(label, Math.min(100, l.percentUsed), 100, `${l.percentUsed}%`, limitColor(l.percentUsed))}
                    {reset !== null && (
                      <Box justifyContent="flex-end">
                        <Text color={DIM}>{reset}</Text>
                      </Box>
                    )}
                  </Box>
                )
              })}
            </Box>,
          )

    // a3. 확장: 스킬·MCP (컨텍스트 내역에서 온 목록)
    const skills = ctxRows?.skills ?? null
    const mcpList = ctxRows?.mcp ?? []
    let extCard = null
    if (skills !== null || mcpList.length > 0) {
      const bySource = new Map<string, number>()
      for (const k of skills?.list ?? []) bySource.set(k.source, (bySource.get(k.source) ?? 0) + 1)
      const chips = (skills?.list ?? []).slice().sort((x, y) => y.tokens - x.tokens).slice(0, 10)
      const more = (skills?.list.length ?? 0) - chips.length
      extCard = card(
        '확장',
        null,
        <Box flexDirection="column" rowGap={isTerm ? 0 : 1}>
          {skills !== null && (
            <Box flexDirection="column">
              <Box justifyContent="space-between" columnGap={1}>
                <Button key="skills-open" plain onPress={() => update($, view, () => 'skills')}>
                  <Text color={TEXT} underline>{`스킬 ${skills.included}${skills.included !== skills.total ? ` / ${skills.total}` : ''}`}</Text>
                  <Text color={DIM}>{' 전체 보기 ›'}</Text>
                </Button>
                <Text color={DIM}>{`${formatTokens(skills.tokens)} 토큰`}</Text>
              </Box>
              <Text color={DIM} wrap="truncate-end">
                {[...bySource].sort((x, y) => y[1] - x[1]).map(([src, n]) => `${SOURCE_KO[src] ?? src} ${n}`).join(' · ')}
              </Text>
              <Box flexWrap="wrap" columnGap={1}>
                {chips.map(k =>
                  isTerm ? (
                    <Text color={TEXT} backgroundColor={BORDER}>{` ${k.name} `}</Text>
                  ) : (
                    <Box borderStyle="round" borderColor={BORDER} paddingX={1}>
                      <Text color={TEXT} size="footnote">
                        {k.name}
                      </Text>
                    </Box>
                  ),
                )}
                {more > 0 && <Text color={DIM}>{`외 ${more}개`}</Text>}
              </Box>
            </Box>
          )}
          <Box flexDirection="column">
            <Box justifyContent="space-between" columnGap={1}>
              {mcpList.length === 0 ? (
                <Text color={TEXT}>{`MCP 서버 ${mcpList.length}`}</Text>
              ) : (
                <Button key="mcp-open" plain onPress={() => update($, view, () => 'mcp')}>
                  <Text color={TEXT} underline>{`MCP 서버 ${mcpList.length}`}</Text>
                  <Text color={DIM}>{' 전체 보기 ›'}</Text>
                </Button>
              )}
              <Text color={DIM}>{`도구 ${mcpList.reduce((n, m) => n + m.tools, 0)}`}</Text>
            </Box>
            {mcpList.length === 0 ? (
              <Text color={DIM}>컨텍스트에 올라간 MCP 도구 없음</Text>
            ) : (
              mcpList.slice(0, 8).map(m => (
                <Box justifyContent="space-between" columnGap={1}>
                  <Text color={TEXT} wrap="truncate-end">
                    {m.server}
                  </Text>
                  <Text color={DIM}>{`${m.tools}개 · ${formatTokens(m.tokens)}`}</Text>
                </Box>
              ))
            )}
          </Box>
        </Box>,
      )
    }

    // 전체 목록 화면(스킬·에이전트·MCP): 링크로 들어오고 ‹ 돌아가기로 나간다. 목록 부분만 스크롤
    const listScreen = (summary: string, empty: string, rows: RenderChildren[]) => (
      <Box flexDirection="column" rowGap={isTerm ? 0 : 1}>
        <Box justifyContent="space-between" columnGap={1}>
          <Button key="list-back" plain hotkey="b" onPress={() => update($, view, () => 'main')}>
            ‹ 돌아가기
          </Button>
          <Text color={DIM}>{summary}</Text>
        </Box>
        {rows.length === 0 ? (
          <Text color={DIM}>{empty}</Text>
        ) : (
          <Box flexDirection="column" overflowY="scroll" paddingRight={isTerm ? 3 : 0}>
            {rows}
          </Box>
        )}
      </Box>
    )
    const row = (left: string, right: string, isDim = false) => (
      <Box justifyContent="space-between" columnGap={1}>
        <Text color={isDim ? DIM : TEXT} wrap="truncate-end">
          {left}
        </Text>
        <Text color={DIM}>{right}</Text>
      </Box>
    )
    if (screen === 'skills') {
      const list = (skills?.list ?? []).slice().sort((x, y) => y.tokens - x.tokens || x.name.localeCompare(y.name))
      return listScreen(
        skills === null ? '' : `스킬 ${list.length}개 · ${formatTokens(skills.tokens)} 토큰`,
        '스킬 목록은 첫 턴이 끝난 뒤에 나옵니다',
        list.map(k => row(k.name, `${SOURCE_KO[k.source] ?? k.source} · ${formatTokens(k.tokens)}`)),
      )
    }
    if (screen === 'mcp') {
      const tools = mcpList.reduce((n, m) => n + m.tools, 0)
      return listScreen(
        `서버 ${mcpList.length}개 · 도구 ${tools}개`,
        '컨텍스트에 올라간 MCP 도구 없음',
        mcpList.flatMap(m => [
          row(m.server, `${m.tools}개 · ${formatTokens(m.tokens)}`),
          ...(m.toolList ?? [])
            .slice()
            .sort((x, y) => y.tokens - x.tokens || x.name.localeCompare(y.name))
            .map(t => row(`  ${t.name}`, formatTokens(t.tokens), true)),
        ]),
      )
    }
    if (screen === 'agents') {
      const done = agentList.filter(a => a.status === 'done').length
      return listScreen(
        `에이전트 ${agentList.length}개 · 완료 ${done}`,
        '아직 없음',
        agentList
          .slice()
          .reverse()
          .map(a =>
            row(
              a.name,
              `${STATUS_KO[a.status]} · ${formatClock((a.endedAt ?? now) - a.startedAt)} · 요청 ${a.steps}`,
              a.status === 'done',
            ),
          ),
      )
    }

    // b. 에이전트
    const doneCount = agentList.filter(a => a.status === 'done').length
    const shownAgents = agentList.slice(-8)
    const agentCard = card(
      '에이전트',
      `${doneCount} / ${agentList.length}`,
      agentList.length === 0 ? (
        <Text color={DIM}>아직 없음</Text>
      ) : (
        <Box flexDirection="column" rowGap={isTerm ? 0 : 1}>
          {shownAgents.map(a => {
            const elapsed = formatClock((a.endedAt ?? now) - a.startedAt)
            const status = STATUS_KO[a.status]
            const progress = agentProgress(a.status, a.steps)
            const color = a.status === 'done' ? DIM : a.status === 'running' ? MAUVE : LILAC
            return isTerm ? (
              <Box flexDirection="column">
                <Box justifyContent="space-between" columnGap={1}>
                  <Text color={a.status === 'done' ? DIM : TEXT} wrap="truncate-end">
                    {a.name}
                  </Text>
                  <Text color={DIM}>{status}</Text>
                </Box>
                <Box columnGap={1}>
                  {bar([{ value: progress, color }], 1, Math.max(6, inner - elapsed.length - 1))}
                  <Text color={DIM}>{elapsed}</Text>
                </Box>
              </Box>
            ) : (
              <Progress
                label={a.name}
                value={progress}
                valueText={`${status} · ${elapsed}`}
                color={color}
              />
            )
          })}
          <Button key="agents-open" plain onPress={() => update($, view, () => 'agents')}>
            <Text color={DIM} underline>
              {agentList.length > shownAgents.length ? `전체 ${agentList.length}개 보기 ›` : '전체 보기 ›'}
            </Text>
          </Button>
        </Box>
      ),
    )

    // c. 작업
    const added = fileList.reduce((n, f) => n + f.added, 0)
    const removed = fileList.reduce((n, f) => n + f.removed, 0)
    const most = Math.max(added, removed, 1)
    const todoDone = todoList.filter(t => t.isDone).length
    const workCard = card(
      '작업',
      `파일 ${fileList.length}`,
      <Box flexDirection="column" rowGap={isTerm ? 0 : 1}>
        {fileList.length === 0 ? (
          <Text color={DIM}>수정한 파일 없음</Text>
        ) : (
          <Box flexWrap="wrap" columnGap={1} rowGap={isTerm ? 0 : 1}>
            {fileList.slice(-12).map(f =>
              isTerm ? (
                <Text color={TEXT} backgroundColor={BORDER}>{` ${basename(f.path)} `}</Text>
              ) : (
                <Box borderStyle="round" borderColor={BORDER} paddingX={1}>
                  <Text color={TEXT} size="footnote">
                    {basename(f.path)}
                  </Text>
                </Box>
              ),
            )}
          </Box>
        )}
        {meter('추가', added, most, `+${added}`, PLUM)}
        {meter('삭제', removed, most, `−${removed}`, MAUVE)}
        <Box justifyContent="space-between">
          <Text color={DIM}>할 일</Text>
          <Text color={DIM}>{`${todoDone} / ${todoList.length}`}</Text>
        </Box>
        {todoList.length === 0 ? (
          <Text color={DIM}>없음</Text>
        ) : (
          <Box flexDirection="column">
            {todoList.slice(0, 10).map(t => (
              <Box columnGap={1}>
                <Text color={t.isDone ? DIM : TEXT}>{isTerm ? (t.isDone ? '[x]' : '[ ]') : t.isDone ? '☑' : '☐'}</Text>
                <Text color={t.isDone ? DIM : TEXT} strikethrough={t.isDone} wrap="truncate-end">
                  {t.text}
                </Text>
              </Box>
            ))}
          </Box>
        )}
      </Box>,
    )

    // d. 세컨드브레인
    let brainBody
    if (brainPath === '') {
      brainBody = <Text color={DIM}>경로 설정 필요</Text>
    } else if (snap === null) {
      brainBody = <Text color={DIM}>읽는 중…</Text>
    } else if (snap.error !== undefined) {
      brainBody = (
        <Text color={DIM} wrap="truncate-end">
          {`읽을 수 없음: ${snap.error}`}
        </Text>
      )
    } else {
      const total = snap.byExt.reduce((n, x) => n + x.count, 0)
      const stack = isTerm ? (
        bar(snap.byExt.map((x, i) => ({ value: x.count, color: STACK[i % 4]! })), total, inner)
      ) : e.surface === 'desktop' ? (
        (() => {
          const { Svg } = $.ui.resolve(e)
          const px = Math.max(80, Math.round(inner * 7.5))
          return (
            <Svg
              source={stackSvg(snap.byExt.map(x => x.count), px)}
              alt={snap.byExt.map(x => `${x.ext} ${x.count}`).join(', ')}
              width={px}
              height={6}
            />
          )
        })()
      ) : (
        <Text color={DIM}>{snap.byExt.map(x => `${x.ext} ${x.count}`).join(' · ')}</Text>
      )
      brainBody = (
        <Box flexDirection="column" rowGap={isTerm ? 0 : 1}>
          <Box columnGap={1}>
            <Text color={DIM}>문서</Text>
            <Text color={TEXT}>{`${snap.total}개`}</Text>
          </Box>
          {stack}
          <Box flexWrap="wrap" columnGap={2}>
            {snap.byExt.map((x, i) => (
              <Text>
                <Text color={STACK[i % 4]}>●</Text>
                <Text color={DIM}>{` ${x.ext} ${total > 0 ? Math.round((x.count / total) * 100) : 0}%`}</Text>
              </Text>
            ))}
          </Box>
          <Text color={DIM}>최근 추가</Text>
          {snap.recent.length === 0 ? (
            <Text color={DIM}>없음</Text>
          ) : (
            snap.recent.map(r => (
              <Box justifyContent="space-between" columnGap={1}>
                <Text color={TEXT} wrap="truncate-end">
                  {r.name}
                </Text>
                <Text color={DIM}>{new Date(r.mtimeMs).toISOString().slice(5, 10)}</Text>
              </Box>
            ))
          )}
        </Box>
      )
    }
    const brainCard = card('세컨드브레인', null, brainBody)

    return (
      <Box flexDirection="column" rowGap={isTerm ? 0 : 1}>
        {sessionCard}
        {limitCard}
        {extCard}
        {agentCard}
        {workCard}
        {brainCard}
      </Box>
    )
  })
}
