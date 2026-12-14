// 그리기와 무관한 계산들 (테스트하기 쉽게 분리)

/** 값 막대에만 쓰는 4색. 다크·라이트 공통. */
export const NAVY = '#2F6DB5'
export const MAUVE = '#A7568F'
export const PLUM = '#8E6A9E'
export const LILAC = '#8F7E96'
export const STACK = [NAVY, MAUVE, PLUM, LILAC] as const

export const contextColor = (pct: number) => (pct > 80 ? MAUVE : NAVY)

const lines = (s: string) => (s === '' ? [] : s.replace(/\n$/, '').split('\n'))

/** 앞뒤 공통 줄을 걷어낸 나머지로 추가·삭제 줄 수를 어림한다. */
export const lineDelta = (before: string, after: string) => {
  const a = lines(before)
  const b = lines(after)
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  )
    tail++
  return { added: b.length - head - tail, removed: a.length - head - tail }
}

/** 토큰 수를 짧게: 70000 → 70k, 1200000 → 1.2M. */
export const formatTokens = (n: number) =>
  n >= 1_000_000
    ? `${+(n / 1_000_000).toFixed(1)}M`
    : n >= 1000
      ? `${Math.round(n / 1000)}k`
      : String(n)

/** 초기화까지 남은 시간: 2일 3시간 / 3시간 12분 / 12분. */
export const formatLeft = (ms: number) => {
  const m = Math.max(0, Math.floor(ms / 60_000))
  const d = Math.floor(m / 1440)
  const h = Math.floor((m % 1440) / 60)
  const mm = m % 60
  return d > 0 ? `${d}일 ${h}시간` : h > 0 ? `${h}시간 ${mm}분` : `${mm}분`
}

/** 사용량 막대 색: 80% 넘으면 경고색. */
export const limitColor = (pct: number) => (pct > 80 ? MAUVE : PLUM)

export const formatClock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/** 진행률: 끝난 것 1, 대기 0, 실행 중은 요청 횟수로 어림(끝을 알 수 없어 0.95 미만). */
export const agentProgress = (status: string, steps: number) =>
  status === 'done' ? 1 : status === 'waiting' ? 0 : Math.min(0.95, steps / (steps + 6))

/** 홈 폴더를 ~로 줄인 경로. */
export const shortPath = (p: string, home: string | undefined) =>
  home && (p === home || p.startsWith(home + '/')) ? '~' + p.slice(home.length) : p

export const basename = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p

export const extOf = (name: string) => {
  const i = name.lastIndexOf('.')
  return i > 0 ? name.slice(i + 1).toLowerCase() : '(없음)'
}

/** 확장자 개수 → 상위 3개 + 기타 (최대 4칸, STACK 순서와 맞춤). */
export const topExts = (counts: Map<string, number>) => {
  const sorted = [...counts].sort((x, y) => y[1] - x[1])
  const top = sorted.slice(0, 3).map(([ext, count]) => ({ ext, count }))
  const rest = sorted.slice(3).reduce((n, [, c]) => n + c, 0)
  return rest > 0 ? [...top, { ext: '기타', count: rest }] : top
}

/** 터미널용 얇은 문자 막대: [글자, 색] 조각 목록. 양 끝은 반칸 글자로 둥글게. */
export type Seg = { text: string; color: string; isTrack: boolean }
export const charBar = (
  parts: { value: number; color: string }[],
  total: number,
  width: number,
): Seg[] => {
  const w = Math.max(2, Math.floor(width))
  const cells: (string | null)[] = []
  const sum = parts.reduce((s, q) => s + q.value, 0)
  parts.forEach((p, i) => {
    let n = total > 0 ? Math.round((p.value / total) * w) : 0
    if (p.value > 0 && n === 0) n = 1
    if (i === parts.length - 1 && total > 0 && sum >= total) n = w - cells.length
    n = Math.max(0, Math.min(n, w - cells.length))
    for (let k = 0; k < n; k++) cells.push(p.color)
  })
  while (cells.length < w) cells.push(null)
  const segs: Seg[] = []
  cells.forEach((color, i) => {
    const isFill = color !== null
    const ch =
      i === 0 ? (isFill ? '╺' : '╶') : i === w - 1 ? (isFill ? '╸' : '╴') : isFill ? '━' : '─'
    const last = segs[segs.length - 1]
    const key = color ?? ''
    if (last && last.color === key) last.text += ch
    else segs.push({ text: ch, color: key, isTrack: !isFill })
  })
  return segs
}

/** Desktop 패널의 턴별 컨텍스트 추이선(SVG). 선 하나뿐: 채움·그림자 없음. */
export const trendSvg = (points: number[], w: number, h: number) => {
  const pts = points.length === 1 ? [points[0]!, points[0]!] : points
  const step = pts.length > 1 ? (w - 4) / (pts.length - 1) : 0
  const xy = pts
    .map(
      (p, i) =>
        `${(2 + i * step).toFixed(1)},${(h - 2 - (Math.min(100, Math.max(0, p)) / 100) * (h - 4)).toFixed(1)}`,
    )
    .join(' ')
  const color = contextColor(pts[pts.length - 1] ?? 0)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><polyline points="${xy}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`
}

/** Desktop 세컨드브레인 누적 막대(SVG). 양 끝 둥근 얇은 막대, 4색 순서 고정. */
export const stackSvg = (counts: number[], w: number, h = 6) => {
  const total = counts.reduce((a, b) => a + b, 0)
  let x = 0
  const rects = counts
    .map((c, i) => {
      const width = total > 0 ? (c / total) * w : 0
      const r = `<rect x="${x.toFixed(2)}" y="0" width="${width.toFixed(2)}" height="${h}" fill="${STACK[i % 4]}"/>`
      x += width
      return r
    })
    .join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><clipPath id="r"><rect width="${w}" height="${h}" rx="${h / 2}"/></clipPath><g clip-path="url(#r)">${rects}</g></svg>`
}

/** 경고 기준선 */
export const LIMIT_STEPS = [80, 90] as const
export const CONTEXT_STEP = 85

/**
 * 이번 측정에서 새로 넘은 기준선의 경고를 고른다.
 * 사용량 키는 초기화 시각을 품어 창이 바뀌면 다시 울리고,
 * 컨텍스트 키는 기준 아래로 내려가면(컴팩트 등) 풀려서 다시 울린다.
 */
export const pickWarnings = (
  pct: number | undefined,
  limits: { kind: string; percentUsed: number; resetsAt?: string }[],
  warned: string[],
  label: (kind: string) => string,
) => {
  const keep = warned.filter(k => !(k === 'ctx' && (pct ?? 0) < CONTEXT_STEP))
  const fresh: { key: string; text: string }[] = []
  if (pct !== undefined && pct >= CONTEXT_STEP && !keep.includes('ctx')) {
    fresh.push({ key: 'ctx', text: `컨텍스트 ${pct}% — /compact를 고려하세요` })
  }
  for (const l of limits) {
    const top = [...LIMIT_STEPS].reverse().find(t => l.percentUsed >= t)
    if (top === undefined) continue
    const key = `${l.kind}:${l.resetsAt ?? ''}:${top}`
    if (keep.includes(key)) continue
    // 90을 이미 넘었으면 80 경고는 건너뛰도록 둘 다 기록
    fresh.push({ key, text: `${label(l.kind)} 사용량 ${l.percentUsed}% (${top}% 넘음)` })
    for (const t of LIMIT_STEPS) if (t < top) keep.push(`${l.kind}:${l.resetsAt ?? ''}:${t}`)
  }
  return { warned: [...keep, ...fresh.map(f => f.key)].slice(-40), fresh }
}
