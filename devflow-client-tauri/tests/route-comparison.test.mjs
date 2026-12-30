import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareRoutes, filterRoutes, routeText } from '../src/lib/route-comparison.mjs';

// 全部为内存夹具。摘要只用于版本分支测试，不是实际请求头或成功调用。
const hash = 'a'.repeat(64), old = 'b'.repeat(64);
const route = { executor: 'dsh', provider: 'demo', model: 'local', reasoning: 'high' };
const scene = label => ({ label, description: '测试夹具' });
function fixture() {
  const disk = { version: 1, active_preset: 'main',
    scenarios: { review: scene('复核'), simple_execution: scene('简单执行'), implementation: scene('开发'), planning: scene('规划') },
    stage_scenarios: { P2: 'implementation', P3: 'review' },
    models: { base: { label: '相同标签', enabled: true, ...route },
      small: { label: '相同标签', enabled: true, executor: 'dsh', provider: 'alternate', model: 'local', reasoning: 'low', supported_reasoning: ['low'] } },
    presets: { main: { label: '默认', description: '示例', default: { tier: 'base', reasoning: 'high' }, scenarios: { simple_execution: { tier: 'small' } } } } };
  const report = { state: 'loaded', preset: 'main', configHash: hash, routes: [
    { stage: 'P2', scenario: 'implementation', source: 'stage', tier: 'base', ...route },
    { stage: 'P3', scenario: 'review', source: 'stage', tier: 'base', ...route },
  ] };
  return { disk, candidate: structuredClone(disk), diskHash: hash, report };
}
const task = { id: 'fixture', stage: 'P2', source: 'unit', scene: 'simple_execution', status: 'running', preset: 'main', configHash: hash,
  expectedRoute: { ...route, provider: 'alternate', reasoning: 'low' }, actualRoute: { ...route, provider: 'alternate', reasoning: 'low' } };
const row = (result, id = 'implementation') => result.rows.find(item => item.id === id);

test('只读并集沿用开发顺序；按标识区分同名模型，保留解析器的强度继承规则', () => {
  const input = fixture();
  input.disk.scenarios.old = scene('项目独有');
  input.candidate.scenarios.intake = scene('登记');
  input.candidate.presets.main.scenarios.implementation = { tier: 'small' };
  const original = structuredClone(input);
  const result = compareRoutes(input);
  assert.deepEqual(result.rows.map(r => r.id), ['intake', 'planning', 'implementation', 'simple_execution', 'review', 'old']);
  assert.deepEqual(filterRoutes(result.rows, 'changes').map(r => r.id), ['intake', 'implementation', 'old']);
  assert.deepEqual(filterRoutes(result.rows, 'changes', 'ALTERNATE').map(r => r.id), ['implementation']);
  assert.deepEqual(row(result).changes, ['模型档位', '分配来源', '供应商', '推理强度']);
  assert.equal(row(result).candidate.route.reasoning, 'low');
  assert.equal(row(result).disk.route.reasoning, 'high');
  assert.equal(row(result).loaded[0].stage, 'P2');
  assert.deepEqual(input, original);
});

test('候选缺失不等于删除所有场景，未加载和版本不明不能绑定核验结果', () => {
  const input = fixture();
  input.candidate = null;
  input.report.task = task;
  for (const state of ['disabled', 'error', 'uninitialized', 'unlinked', 'unknown']) {
    const result = compareRoutes({ ...input, report: { ...input.report, state } });
    assert.ok(result.gap);
    assert.ok(result.rows.every(r => !r.changes.length && !r.loaded.length && !r.task));
  }
  for (const overrides of [{ report: null }, { diskHash: '' }, { diskHash: old }, { report: { ...input.report, preset: 'other' } },
    { report: { ...input.report, routes: [] } }, { diskHash: 'a', report: { ...input.report, configHash: 'a' } }]) {
    const result = compareRoutes({ ...input, ...overrides });
    assert.ok(result.gap);
    assert.ok(result.rows.every(r => !r.task && !r.loaded.length));
  }
});

test('禁用、缺失和多余的模型单列；全表不能编译时不替换出错场景', () => {
  const input = fixture();
  input.candidate.models.small.enabled = false;
  input.candidate.models.extra = { ...input.disk.models.base };
  input.disk.models.spare = { ...input.disk.models.base };
  const result = compareRoutes(input);
  assert.equal(result.invalidCandidate, true);
  assert.deepEqual(result.models.map(r => r.changes), [['候选已禁用'], ['仅项目有'], ['仅候选有']]);
  assert.deepEqual(filterRoutes(result.rows, 'issues').map(r => r.id), ['simple_execution']);
  assert.equal(row(result, 'simple_execution').candidate.route, null);
  delete input.candidate.models.small;
  assert.deepEqual(row(compareRoutes(input), 'simple_execution').candidate.issues, ['缺少模型']);
});

test('浏览器三种专用方式与普通调度分离；不回显固定流程名或把视觉声明当实证', () => {
  const input = fixture();
  const browser = mode => ({ ...scene('浏览器'), browser: { mode } });
  input.disk.scenarios.browser_operation = browser('direct');
  input.candidate.scenarios.browser_operation = browser('workflow');
  input.candidate.scenarios.browser_operation.browser.workflow = 'not-for-display';
  const find = () => row(compareRoutes(input), 'browser_operation');
  assert.deepEqual(find().changes, ['浏览器方式']);
  assert.equal(find().disk.browserModel, null);
  assert.equal(find().candidate.browserModel, null);
  assert.doesNotMatch(JSON.stringify(find()), /not-for-display/);
  input.disk.scenarios.browser_operation = browser('workflow');
  input.disk.scenarios.browser_operation.browser.workflow = 'other';
  assert.deepEqual(find().changes, ['固定流程']);
  input.candidate.scenarios.browser_operation = browser('subagent');
  assert.deepEqual(find().candidate.browserModel, route);
  assert.ok(find().candidate.issues.includes('视觉能力未知'));
  input.candidate.models.base.executor = 'codex';
  assert.equal(find().candidate.browserModel, null);
  assert.match(find().candidate.issues.join(), /需启用原生模型/);
});

test('子任务方案、外部原生强度和继承工作树单独对照，不改主任务模型', () => {
  const input = fixture();
  for (const doc of [input.disk, input.candidate]) {
    doc.presets.main.default.team = { enabled: true, worktree: true };
    doc.presets.main.scenarios.implementation = { team: { enabled: true, mode: 'subagent' } };
    doc.presets.child = { ...scene('子任务'), default: { tier: 'small' } };
    doc.dsh = { child_preset: 'child', scenarios: ['implementation'] };
  }
  input.candidate.presets.main.scenarios.implementation.team = { enabled: true, max_members: 3 };
  input.candidate.models.small.executor = 'claude';
  const result = row(compareRoutes(input));
  assert.deepEqual(result.changes, ['团队策略', '子任务方案或路由']);
  assert.deepEqual(result.candidate.route, result.disk.route);
  assert.equal(result.candidate.child.route.executor, 'claude');
  assert.match(result.candidate.team, /上限 3 人，独立工作树/);
  assert.match(result.candidate.issues.join(), /外部子任务/);
});

test('只绑定明确场景的任务或短工单，不按同模型或阶段复制；仅结构化请求头作为证据', () => {
  const input = fixture();
  for (const source of ['task', 'unit']) {
    input.report.task = { ...task, source, actualRoute: { ...task.actualRoute, provider: 'different' } };
    const result = compareRoutes(input);
    assert.deepEqual(filterRoutes(result.rows, 'task').map(r => r.id), ['simple_execution']);
    assert.equal(row(result).task, null);
    assert.match(row(result, 'simple_execution').changes.join(), /覆盖,请求头：供应商/);
    assert.equal(result.task.historical, false);
  }
  input.report.task = { ...task, actualRoute: undefined, effective: 'legacy-text', evidence: 'not-for-display' };
  assert.equal(compareRoutes(input).task.actual, null);
  assert.doesNotMatch(JSON.stringify(compareRoutes(input)), /legacy-text|not-for-display/);
  input.report.task = { ...task, status: 'ready' };
  assert.equal(compareRoutes(input).task.actual, null);
  input.report.task = { ...task, status: 'completed', expectedRoute: undefined };
  const result = compareRoutes(input);
  assert.equal(result.task.historical, true);
  assert.equal(result.task.expected, null);
  assert.equal(result.task.actual.model, 'local');
  assert.equal(routeText(null), '未知');
});

test('只有旧回执、缺少场景或不同版本时单列，禁止按阶段或标签推断', () => {
  const input = fixture();
  for (const patch of [{ configHash: old }, { configHash: '' }, { preset: '' }, { preset: 'other' }, { scene: '' }, { scene: 'missing' },
    { scene: 'review', source: 'stage' }, { source: 'unknown' }, { stage: '' }, { id: '' }]) {
    input.report.task = { ...task, ...patch, status: 'failed' };
    const result = compareRoutes(input);
    assert.ok(result.task.gap);
    assert.equal(filterRoutes(result.rows, 'task').length, 0);
    assert.equal(result.task.historical, true);
  }
});

test('多阶段同场景分别核对；默认回退无场景、重复阶段、错误绑定不计入加载', () => {
  const input = fixture();
  input.report.routes.push({ ...input.report.routes[0], stage: 'P1', source: 'default', reasoning: 'low' },
    { ...input.report.routes[0], stage: 'P0', source: 'default', scenario: '' }, { ...input.report.routes[0], stage: 'P4' });
  const result = compareRoutes(input);
  assert.equal(result.unbound.length, 2);
  assert.equal(row(result).loaded.length, 2);
  assert.deepEqual(row(result).changes, ['P1 加载：推理强度']);
  input.report.routes.push({ ...input.report.routes[0] });
  assert.deepEqual(row(compareRoutes(input)).loaded.map(item => item.stage), ['P1']);
});

test('当前会话不借用调度模型的视觉能力，子任务禁用与主任务分开提示', () => {
  const input = fixture();
  input.disk.scenarios.browser_operation = { ...scene('浏览器'), browser: { mode: 'direct' }, required_capabilities: ['vision'] };
  input.disk.models.base.supports_vision = true;
  input.disk.dsh = { child_preset: 'child', scenarios: ['implementation'] };
  input.disk.presets.child = { ...scene('子任务'), default: { tier: 'small' } };
  input.disk.models.small.enabled = false;
  const result = compareRoutes(input);
  assert.ok(row(result, 'browser_operation').disk.issues.includes('视觉能力未知'));
  assert.deepEqual(row(result).disk.issues, ['子任务模型已禁用']);
  assert.equal(row(result).disk.route.model, 'local');
  assert.equal(result.invalidDisk, true);
  assert.match(result.gap, /无法完整解析/);
});

test('阶段证据不跨来源，错误报告与不完整请求头不能作为实证', () => {
  const input = fixture();
  input.report.task = { ...task, source: 'stage', scene: 'implementation', expectedRoute: route, actualRoute: { ...route, provider: 12 } };
  const read = () => compareRoutes(input);
  assert.equal(row(read()).task.actual, null);
  input.report.routes[0].source = 'default';
  assert.equal(row(read()).loaded.length, 0);
  assert.ok(read().task.gap);
  input.report.state = 'error';
  assert.equal(read().task, null);
});
