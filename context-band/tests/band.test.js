import { expect, test } from 'claude-code/testing';
const SURFACES = ['terminal', 'desktop'];
const NOW = 1000000000000;
const BAND = {
    plugin: 'context-band',
    component: 'AbovePrompt',
    props: {
        hasSurvey: false,
        isCollapsed: false,
        isWorking: false,
        maxRows: 10,
        bodyColumns: 100,
        scroll: { offset: 0, bodyRows: 10 },
        view: {},
    },
};
const PANE = {
    plugin: 'context-band',
    component: 'Pane',
    requestId: 'context-band',
    props: {
        title: '세션 패널',
        isFocused: false,
        bodyColumns: 40,
        placement: 'dock',
        scroll: { offset: 0, bodyRows: 60 },
        view: {},
    },
};
const engine = (on, panes = [], breakdown) => {
    on('session.measure', (_, e) => ({ changed: e.changed }));
    on('session.usage', (_, e) => ({
        value: {
            startedAt: NOW - 125000,
            context: {
                tokens: 70000,
                window: 200000,
                percent: 35,
                ...(e.breakdown && breakdown ? { breakdown } : {}),
            },
            rateLimits: [
                { kind: 'five_hour', percentUsed: 23.5, resetsAt: new Date(NOW + 2 * 3600000 + 5 * 60000).toISOString() },
                { kind: 'seven_day', percentUsed: 41, resetsAt: new Date(NOW + 3 * 86400000 + 4 * 3600000).toISOString() },
            ],
            cost: { usd: 1.234 },
        },
    }));
    on('session.model', () => ({ value: 'claude-opus-5-5' }));
    on('session.cwd', () => ({ value: '/home/me/proj/sub' }));
    on('session.repo', () => ({ value: { root: '/home/me/proj', remote: null, internal: false, name: 'proj' } }));
    on('env.get', () => ({ value: '/home/me' }));
    on('clock.now', () => ({ value: NOW }));
    on('ui.open', () => ({ value: { isPlaced: true } }));
    on('ui.panes', () => ({ value: panes }));
    on('fs.read', () => ({ value: 'a\nb\n' }));
};
test('띠: 패널이 없으면 컨텍스트와 패널 요약 한 줄, 비용·캐시는 없다', async ($, on) => {
    engine(on);
    for (const surface of SURFACES) {
        const ui = await $.ui.mount({ ...BAND, surface, props: { ...BAND.props, bodyColumns: 75 } });
        expect(await ui.find({ text: /컨텍스트 35%/ })).toBeDefined();
        expect(await ui.find({ text: /에이전트 0\/0/ })).toBeDefined();
        expect(await ui.find({ text: /\/context-panel/ })).toBeDefined();
        expect(await ui.find({ text: /\$1\.23/ })).toBeUndefined();
        expect(await ui.find({ text: /캐시/ })).toBeUndefined();
        await ui.unmount();
    }
});
test('띠: 패널이 화면에 있으면 띠를 그리지 않는다', async ($, on) => {
    engine(on, [{ id: 'context-band', title: '세션 패널', isPlaced: true }]);
    const ui = await $.ui.mount({ ...BAND, surface: 'terminal' });
    expect(await ui.find({ text: /컨텍스트/ })).toBeUndefined();
    await ui.unmount();
});
test('패널: 세션 카드에 컨텍스트 윈도우가 보인다', async ($, on) => {
    engine(on);
    for (const surface of SURFACES) {
        const ui = await $.ui.mount({ ...PANE, surface });
        expect(await ui.find({ text: /35%/ })).toBeDefined();
        expect(await ui.find({ text: /70k \/ 200k/ })).toBeDefined();
        await ui.unmount();
    }
});
test('패널: 5시간·1주 사용률과 초기화까지 남은 시간', async ($, on) => {
    engine(on);
    for (const surface of SURFACES) {
        const ui = await $.ui.mount({ ...PANE, surface });
        expect(await ui.find({ text: /23\.5%/ })).toBeDefined();
        expect(await ui.find({ text: /2시간 5분 후 초기화/ })).toBeDefined();
        expect(await ui.find({ text: /41%/ })).toBeDefined();
        expect(await ui.find({ text: /3일 4시간 후 초기화/ })).toBeDefined();
        await ui.unmount();
    }
});
test('띠: 요약 줄에 5시간·1주 사용률', async ($, on) => {
    engine(on);
    const ui = await $.ui.mount({ ...BAND, surface: 'terminal' });
    expect(await ui.find({ text: /5시간 23\.5% · 1주 41%/ })).toBeDefined();
    await ui.unmount();
});
test('패널: 경로가 비어 있으면 세컨드브레인에 "경로 설정 필요"만', async ($, on) => {
    engine(on);
    for (const surface of SURFACES) {
        const ui = await $.ui.mount({ ...PANE, surface });
        expect((await ui.find({ type: 'Text', text: /경로 설정 필요/ }))?.text).toBe('경로 설정 필요');
        expect((await ui.find({ type: 'Text', text: /claude-opus-5-5/ }))?.text).toBe('claude-opus-5-5');
        expect((await ui.find({ type: 'Text', text: /^2:05$/ }))?.text).toBe('2:05');
        expect(await ui.find({ text: /^~\/proj\/sub$/ })).toBeDefined();
        expect(await ui.find({ text: /루트 ~\/proj/ })).toBeDefined();
        await ui.unmount();
    }
});
test('패널: 수정한 파일, 줄 수, 할 일, 에이전트가 쌓인다', async ($, on) => {
    engine(on);
    on('tool.call', () => ({ result: {} }));
    on('agent.spawn', () => ({ model: 'claude-haiku-5-5', agentId: 'ag1' }));
    on('agent.report', () => ({ text: 'ok' }));
    await $.tool.call({
        tool: 'Edit',
        file_path: '/proj/src/a.ts',
        old_string: 'x\ny',
        new_string: 'x\nz\nw',
    });
    await $.tool.call({
        tool: 'TodoWrite',
        todos: [
            { content: '설계', status: 'completed', activeForm: '설계 중' },
            { content: '구현', status: 'in_progress', activeForm: '구현 중' },
        ],
    });
    await $.agent.spawn({
        tool_use_id: 't1',
        prompt: 'p',
        description: '코드 탐색',
        subagentType: 'Explore',
        provider: { plugin: 'engine', tier: 'core' },
        parentModel: 'claude-opus-5-5',
        background: false,
    });
    for (const surface of SURFACES) {
        const ui = await $.ui.mount({ ...PANE, surface });
        expect(await ui.find({ text: /a\.ts/ })).toBeDefined();
        expect(await ui.find({ text: /\+2/ })).toBeDefined();
        expect(await ui.find({ text: /−1/ })).toBeDefined();
        expect((await ui.find({ type: 'Text', text: /^1 \/ 2$/ }))?.text).toBe('1 / 2');
        expect(await ui.find({ text: /코드 탐색/ })).toBeDefined();
        expect((await ui.find({ type: 'Text', text: /^0 \/ 1$/ }))?.text).toBe('0 / 1');
        await ui.unmount();
    }
    await $.agent.report({
        agentId: 'ag1',
        subagentType: 'Explore',
        provider: { plugin: 'engine', tier: 'core' },
        status: 'completed',
    });
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' });
    expect((await ui.find({ type: 'Text', text: /^1 \/ 1$/ }))?.text).toBe('1 / 1');
    expect(await ui.find({ text: /완료/ })).toBeDefined();
    await ui.unmount();
    // 에이전트 전체 보기 → 목록 → 돌아가기
    for (const surface of SURFACES) {
        const ui = await $.ui.mount({ ...PANE, surface });
        await ui.press({ key: 'agents-open' });
        expect(await ui.find({ text: /^에이전트 1개 · 완료 1$/ })).toBeDefined();
        expect(await ui.find({ text: /^완료 · .+ · 요청 \d+$/ })).toBeDefined();
        expect(await ui.find({ text: /a\.ts/ })).toBeUndefined();
        await ui.press({ key: 'list-back' });
        expect(await ui.find({ text: /a\.ts/ })).toBeDefined();
        await ui.unmount();
    }
});
test('패널: 세컨드브레인 폴더의 문서 수·확장자·최근 파일', { options: { secondBrainPath: '/vault' } }, async ($, on) => {
    engine(on);
    on('command.register', () => ({ value: { command: 'context-panel' } }));
    on('session.start', (_, e) => ({ cwd: e.cwd }));
    on('fs.list', (_, e) => e.path === '/vault'
        ? {
            value: [
                { name: 'a.md', kind: 'file', size: 1, mtimeMs: 3, isLink: false },
                { name: 'b.md', kind: 'file', size: 1, mtimeMs: 9, isLink: false },
                { name: 'c.pdf', kind: 'file', size: 1, mtimeMs: 1, isLink: false },
                { name: '.obsidian', kind: 'dir', size: 0, mtimeMs: 0, isLink: false },
            ],
        }
        : { value: [] });
    await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true });
    for (const surface of SURFACES) {
        const ui = await $.ui.mount({ ...PANE, surface });
        expect((await ui.find({ type: 'Text', text: /^3개$/ }))?.text).toBe('3개');
        expect(await ui.find({ text: /md 67%/ })).toBeDefined();
        expect((await ui.find({ type: 'Text', text: /^b\.md$/ }))?.text).toBe('b.md');
        await ui.unmount();
    }
});
test('패널: 턴이 끝나면 컨텍스트 항목별 내역이 보인다', async ($, on) => {
    engine(on, [], {
        categories: [
            { name: 'System prompt', tokens: 3000, color: 'promptBorder', isDeferred: false, kind: 'used' },
            { name: 'Messages', tokens: 60000, color: 'permission', isDeferred: false, kind: 'used' },
            { name: 'MCP tools', tokens: 9000, color: 'inactive', isDeferred: true, kind: 'deferred' },
            { name: 'Free space', tokens: 100000, color: 'inactive', isDeferred: false, kind: 'free' },
            { name: 'Autocompact buffer', tokens: 33000, color: 'inactive', isDeferred: false, kind: 'buffer' },
        ],
        rawMaxTokens: 200000,
        mcpTools: [
            { name: 'search', serverName: 'github', tokens: 500 },
            { name: 'read', serverName: 'github', tokens: 700 },
            { name: 'fetch', serverName: 'Notion', tokens: 300 },
        ],
        skills: {
            totalSkills: 3,
            includedSkills: 3,
            tokens: 900,
            skillFrontmatter: [
                { name: 'hwpx', source: 'userSettings', tokens: 300 },
                { name: 'dataviz', source: 'plugin', tokens: 400 },
                { name: 'init', source: 'built-in', tokens: 200 },
            ],
        },
    });
    await $.session.measure({
        context: { tokens: 70000, window: 200000, percent: 35 },
        rateLimits: [],
        changed: ['context'],
    });
    for (const surface of SURFACES) {
        const ui = await $.ui.mount({ ...PANE, surface });
        expect(await ui.find({ text: /Messages/ })).toBeDefined();
        expect(await ui.find({ text: /^60k$/ })).toBeDefined();
        expect(await ui.find({ text: /Autocompact buffer/ })).toBeDefined();
        expect(await ui.find({ text: /MCP tools/ })).toBeUndefined();
        expect(await ui.find({ text: /^스킬 3$/ })).toBeDefined();
        expect(await ui.find({ text: /dataviz/ })).toBeDefined();
        expect(await ui.find({ text: /^MCP 서버 2$/ })).toBeDefined();
        expect(await ui.find({ text: /^2개 · 1k$/ })).toBeDefined();
        await ui.unmount();
    }
});
test('경고: 기준선을 처음 넘을 때 한 번만, 90을 넘으면 80은 건너뛴다', async ($, on) => {
    engine(on);
    const sent = [];
    on('ui.notify', (_, e) => (sent.push(e.text), { value: { isSent: true } }));
    on('ui.toast', (_, e) => (sent.push(e.text), { value: undefined }));
    const measure = (pct, five) => $.session.measure({
        context: { tokens: 1, window: 200000, percent: pct },
        rateLimits: [{ kind: 'five_hour', percentUsed: five, resetsAt: '2026-12-14T10:00:00Z' }],
        changed: ['rateLimits'],
    });
    await measure(50, 50);
    expect(sent).toEqual([]);
    await measure(86, 92);
    expect(sent.length).toBe(2);
    expect(sent.some(t => /컨텍스트 86%/.test(t))).toBe(true);
    expect(sent.some(t => /5시간 사용량 92%/.test(t))).toBe(true);
    await measure(88, 95);
    expect(sent.length).toBe(2);
    await measure(20, 95); // 컴팩트로 내려감
    await measure(90, 95);
    expect(sent.length).toBe(3);
});
test('패널: 스킬 링크를 누르면 전체 목록, 돌아가기로 카드 화면', async ($, on) => {
    const skillFrontmatter = Array.from({ length: 14 }, (_, i) => ({
        name: `skill-${String(i + 1).padStart(2, '0')}`,
        source: i % 2 === 0 ? 'plugin' : 'userSettings',
        tokens: 100 + i * 10,
    }));
    engine(on, [], {
        categories: [{ name: 'Messages', tokens: 60000, color: 'permission', isDeferred: false, kind: 'used' }],
        rawMaxTokens: 200000,
        mcpTools: [],
        skills: { totalSkills: 14, includedSkills: 14, tokens: 2310, skillFrontmatter },
    });
    await $.session.measure({
        context: { tokens: 70000, window: 200000, percent: 35 },
        rateLimits: [],
        changed: ['context'],
    });
    for (const surface of SURFACES) {
        const ui = await $.ui.mount({ ...PANE, surface });
        expect(await ui.find({ text: /^skill-01$/ })).toBeUndefined();
        await ui.press({ key: 'skills-open' });
        expect(await ui.find({ text: /^skill-01$/ })).toBeDefined();
        expect(await ui.find({ text: /^skill-14$/ })).toBeDefined();
        expect(await ui.find({ text: /^스킬 14개 · 2k 토큰$/ })).toBeDefined();
        expect(await ui.find({ text: /^MCP 서버/ })).toBeUndefined();
        await ui.press({ key: 'list-back' });
        expect(await ui.find({ text: /^MCP 서버 0$/ })).toBeDefined();
        expect(await ui.find({ text: /^skill-01$/ })).toBeUndefined();
        await ui.unmount();
    }
});
test('패널: MCP 서버 링크를 누르면 서버별 도구 목록', async ($, on) => {
    engine(on, [], {
        categories: [{ name: 'Messages', tokens: 60000, color: 'permission', isDeferred: false, kind: 'used' }],
        rawMaxTokens: 200000,
        mcpTools: [
            { name: 'search', serverName: 'github', tokens: 500 },
            { name: 'read', serverName: 'github', tokens: 700 },
            { name: 'fetch', serverName: 'Notion', tokens: 300 },
        ],
    });
    await $.session.measure({
        context: { tokens: 70000, window: 200000, percent: 35 },
        rateLimits: [],
        changed: ['context'],
    });
    for (const surface of SURFACES) {
        const ui = await $.ui.mount({ ...PANE, surface });
        expect(await ui.find({ text: /^\s*search$/ })).toBeUndefined();
        await ui.press({ key: 'mcp-open' });
        expect(await ui.find({ text: /^서버 2개 · 도구 3개$/ })).toBeDefined();
        expect(await ui.find({ text: /^github$/ })).toBeDefined();
        expect(await ui.find({ text: /^\s*search$/ })).toBeDefined();
        expect(await ui.find({ text: /^\s*fetch$/ })).toBeDefined();
        await ui.press({ key: 'list-back' });
        expect(await ui.find({ text: /^MCP 서버 2$/ })).toBeDefined();
        await ui.unmount();
    }
});
test('패널: 모델·Effort 드롭다운이 현재 값을 보이고, 고르면 /model·/effort를 실행한다', async ($, on) => {
    engine(on);
    on('settings.read', () => ({ effortLevel: 'high' }));
    const ran = [];
    on('command.run', (_, e) => {
        const c = e;
        ran.push(`/${c.command} ${c.args}`);
        return { text: '' };
    });
    await $.session.start({}).catch(() => undefined);
    for (const surface of SURFACES) {
        const ui = await $.ui.mount({ ...PANE, surface });
        expect((await ui.find({ type: 'Select', key: 'model-pick' }))?.props.value).toBe('opus');
        expect((await ui.find({ type: 'Select', key: 'effort-pick' }))?.props.value).toBe('high');
        await ui.unmount();
    }
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' });
    await ui.select({ key: 'model-pick', value: 'sonnet' });
    await ui.select({ key: 'effort-pick', value: 'max' });
    expect(ran).toContain('/model sonnet');
    expect(ran).toContain('/effort max');
    expect((await ui.find({ type: 'Select', key: 'effort-pick' }))?.props.value).toBe('max');
    await ui.unmount();
});
