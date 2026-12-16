/** 하위 에이전트 한 개. status는 waiting(시작 전) → running(요청 1회 이상) → done. */
export type AgentRow = {
  id: string
  name: string
  startedAt: number
  endedAt?: number
  steps: number
  status: 'waiting' | 'running' | 'done'
}

/** 이번 세션에 수정한 파일과 추가·삭제 줄 수(근사). */
export type FileRow = { path: string; added: number; removed: number }

/** 할 일 하나. TodoWrite 또는 TaskCreate/TaskUpdate에서 온다. */
export type TodoRow = { id: string; text: string; isDone: boolean }

/** 세컨드브레인 폴더 스냅샷. */
export type BrainSnapshot = {
  total: number
  byExt: { ext: string; count: number }[]
  recent: { name: string; mtimeMs: number }[]
  error?: string
}

/** 컨텍스트 항목 하나(/context의 한 줄). color는 테마 키. kind는 used·free·buffer. */
export type CtxRow = { name: string; tokens: number; color: string; kind: 'used' | 'free' | 'buffer' }

/** 스킬 하나: 이름, 출처(plugin·userSettings·built-in…), 토큰. */
export type SkillRow = { name: string; source: string; tokens: number }

/** MCP 서버 하나: 컨텍스트에 올라간 도구 수와 토큰, 도구별 목록. */
export type McpRow = { server: string; tools: number; tokens: number; toolList: { name: string; tokens: number }[] }

/** 턴마다 잰 컨텍스트 항목별 내역과 그 아래 목록(스킬·MCP). */
export type CtxBreakdown = {
  rows: CtxRow[]
  max: number
  skills: { total: number; included: number; tokens: number; list: SkillRow[] } | null
  mcp: McpRow[]
}

declare module 'claude-code' {
  interface PluginState {
    'context-band': {
      trend: Shaped<number[]>
      agents: Shaped<AgentRow[]>
      files: Shaped<FileRow[]>
      todos: Shaped<TodoRow[]>
      brain: Shaped<BrainSnapshot | null>
      breakdown: Shaped<CtxBreakdown | null>
      /** 이미 띄운 경고 키(같은 경고를 두 번 띄우지 않도록) */
      warned: Shaped<string[]>
      /** 패널 화면: 카드 모음(main) 또는 전체 목록(skills·agents·mcp) */
      view: Shaped<'main' | 'skills' | 'agents' | 'mcp'>
      /** 메인 루프의 현재 Effort(low~max 또는 숫자 문자열). 모르면 null */
      effort: Shaped<string | null>
      /** 펼쳐진 드롭다운(model·effort), 없으면 null */
      picker: Shaped<'model' | 'effort' | null>
    }
  }
}
