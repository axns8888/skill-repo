import test from 'node:test';
import assert from 'node:assert/strict';
import { compareProjectPlans, mergeProjectPlans, ProjectMergeError } from '../src/lib/project-merge.mjs';

// 仅合成内存夹具；不读取真实项目、路由表或主机设置。
function fixture() {
  const model = { label: '测试模型', enabled: true, executor: 'dsh', provider: 'test', model: 'fixture' };
  return { config: { version: 1, active_preset: 'main',
    models: { main: model, spare: { ...model, model: 'spare' } },
    scenarios: Object.fromEntries(['planning', 'implementation', 'simple_execution', 'custom'].map(key => [key, { label: key, description: '说明' }])),
    stage_scenarios: { P1: 'planning' }, presets: { main: { label: '测试', description: '原始', default: { tier: 'main' } } },
    dsh: { child_preset: 'main', scenarios: ['planning', 'implementation'] }
  } };
}
function environment() {
  return { version: 1, dsh: { defaultEnabled: false, maxRounds: 12 }, browser: {
    version: 1, enabled: true, defaultPreset: 'phone', matrix: ['phone'], overrides: [],
    presets: [{ id: 'phone', name: '手机', width: 390, height: 844 }, { id: 'wide', name: '桌面', width: 1366, height: 768 }]
  } };
}
function plans(withEnvironment = false) {
  const base = fixture();
  if (withEnvironment) base.environment = environment();
  return [base, structuredClone(base), structuredClone(base)];
}
function all(rows, side) {
  return Object.fromEntries(rows.filter(row => row.kind === 'conflict').map(row => [row.id, side]));
}

test('三方逐项保留本地和项目自定义增删改，不改原对象或共用结果引用', () => {
  const [base, draft, current] = plans(true);
  draft.config.description = '本地说明';
  draft.config.models.main.label = '本地名称';
  delete draft.config.models.spare;
  current.config.models.main.description = '项目说明';
  current.config.scenarios.team = { label: '自定义场景', description: '保留' };
  current.config.stage_scenarios.P1 = 'team';
  delete current.config.scenarios.custom;
  draft.environment.dsh.defaultEnabled = true;
  current.environment.dsh.maxRounds = 99;
  const inputs = [base, draft, current], before = structuredClone(inputs);
  const rows = compareProjectPlans(...inputs);
  assert.equal(rows.filter(row => row.kind === 'draft').length, 4);
  assert.equal(rows.filter(row => row.kind === 'current').length, 5);
  assert.ok(rows.some(row => row.field.includes('场景 · team') && row.current.includes('新增')));
  const result = mergeProjectPlans(...inputs);
  assert.deepEqual(result.config.models, { main: { ...draft.config.models.main, description: '项目说明' } });
  assert.deepEqual(result.config.scenarios, current.config.scenarios);
  assert.equal(result.config.description, '本地说明');
  assert.equal(result.config.stage_scenarios.P1, 'team');
  assert.deepEqual(result.environment.dsh, { defaultEnabled: true, maxRounds: 99 });
  result.config.models.main.enabled = false;
  result.environment.browser.presets.pop();
  assert.deepEqual(inputs, before);
});

test('键序无关、同改同删无冲突；空便携环境不等于清空项目环境', () => {
  const [base, draft, current] = plans(true);
  current.config.models = Object.fromEntries(Object.entries(current.config.models).reverse());
  current.environment.browser.presets[0] = { width: 390, height: 844, id: 'phone', name: '手机' };
  assert.deepEqual(compareProjectPlans(base, draft, current), []);
  for (const item of [draft, current]) {
    delete item.config.models.spare;
    item.config.notes = ['同改'];
  }
  assert.deepEqual(compareProjectPlans(base, draft, current).map(row => row.kind), ['both', 'both']);
  assert.deepEqual(mergeProjectPlans(base, draft, current), current);
  const empty = fixture();
  assert.deepEqual(mergeProjectPlans(empty, { ...empty, environment: { version: 1 } }, { ...empty, environment: undefined }), empty);
});

test('清空编辑器可选字段按删除处理，拒绝过期行号和伪造的裁决键', () => {
  const [base, draft, current] = plans();
  base.config.models.main.reasoning = current.config.models.main.reasoning = 'high';
  draft.config.models.main.reasoning = undefined;
  draft.config.presets.main.use_case = undefined;
  const rows = compareProjectPlans(base, draft, current);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].draft, '删除');
  assert.deepEqual(mergeProjectPlans(base, draft, current), fixture());
  for (const choices of [{ 999: 'draft' }, JSON.parse('{"__proto__":"draft"}')]) {
    assert.throws(() => mergeProjectPlans(base, draft, current, choices), /失效/);
  }
});

test('同路径冲突逐项显式裁决，批量只处理冲突，不接受继承或无效选择', () => {
  const [base, draft, current] = plans();
  draft.config.models.main.model = '本地';
  current.config.models.main.model = '项目';
  draft.config.notes = ['本地']; current.config.notes = ['项目'];
  current.config.description = '保留项目说明';
  draft.config.stage_scenarios.P2 = 'custom';
  const rows = compareProjectPlans(base, draft, current);
  const conflicts = rows.filter(row => row.kind === 'conflict');
  assert.equal(conflicts.length, 2);
  const model = conflicts.find(row => row.field.includes('模型编号')), notes = conflicts.find(row => row.field.includes('备注'));
  for (const choices of [undefined, { [model.id]: 'draft' }, all(rows, 'fallback'), Object.create(all(rows, 'current'))]) {
    assert.throws(() => mergeProjectPlans(base, draft, current, choices), /冲突/);
  }
  const mixed = mergeProjectPlans(base, draft, current, { [model.id]: 'draft', [notes.id]: 'current' });
  assert.equal(mixed.config.models.main.model, '本地');
  assert.deepEqual(mixed.config.notes, ['项目']);
  for (const [side, source] of [['draft', draft], ['current', current]]) {
    const result = mergeProjectPlans(base, draft, current, all(rows, side));
    assert.equal(result.config.models.main.model, source.config.models.main.model);
    assert.deepEqual(result.config.notes, source.config.notes);
    assert.equal(result.config.description, '保留项目说明');
    assert.equal(result.config.stage_scenarios.P2, 'custom');
  }
});

test('删除父项与对侧修改子项只形成一个整组冲突，不复活或拼出半条记录', () => {
  const [base, draft, current] = plans(true);
  delete draft.config.models.spare;
  current.config.models.spare.model = '新版本';
  current.config.models.spare.label = '新名称';
  delete current.environment;
  draft.environment.dsh.maxRounds = 26;
  const rows = compareProjectPlans(base, draft, current);
  assert.deepEqual(rows.map(row => row.kind), ['conflict', 'conflict']);
  assert.ok(rows.some(row => row.field.endsWith('spare') && row.draft === '删除'));
  assert.ok(rows.some(row => row.current === '不附带环境'));
  assert.deepEqual(mergeProjectPlans(base, draft, current, all(rows, 'draft')), draft);
  assert.deepEqual(mergeProjectPlans(base, draft, current, all(rows, 'current')), current);
});

test('双方新增同一父对象时保留不同子键、裁决重名子键，列表作为整体采用', () => {
  const [base, draft, current] = plans();
  draft.config.presets.main.scenarios = { planning: { tier: 'spare', reasoning: 'high' } };
  current.config.presets.main.scenarios = { planning: { tier: 'main', team: { enabled: true } } };
  draft.environment = { version: 1, dsh: { maxRounds: 5 } };
  current.environment = { version: 1, dsh: { defaultEnabled: true } };
  draft.config.dsh.scenarios.reverse();
  current.config.dsh.scenarios.push('custom');
  const rows = compareProjectPlans(base, draft, current);
  assert.equal(rows.filter(row => row.kind === 'conflict').length, 2);
  const result = mergeProjectPlans(base, draft, current, all(rows, 'draft'));
  assert.deepEqual(result.config.presets.main.scenarios.planning, { tier: 'spare', reasoning: 'high', team: { enabled: true } });
  assert.deepEqual(result.config.dsh.scenarios, ['implementation', 'planning']);
  assert.deepEqual(result.environment, { version: 1, dsh: { maxRounds: 5, defaultEnabled: true } });
});

test('变更超过一页或 120 项时不能遗漏最后的未裁决冲突', () => {
  const base = fixture();
  for (let i = 0; i < 41; i++) base.config.models['m' + i] = { ...base.config.models.main };
  const draft = structuredClone(base), current = structuredClone(base);
  for (let i = 0; i < 41; i++) {
    for (const key of ['model', 'provider', 'label']) {
      draft.config.models['m' + i][key] = 'local';
      current.config.models['m' + i][key] = 'disk';
    }
  }
  const rows = compareProjectPlans(base, draft, current);
  assert.equal(rows.length, 123);
  assert.throws(() => mergeProjectPlans(base, draft, current, all(rows.slice(0, -1), 'current')), /冲突/);
  assert.deepEqual(mergeProjectPlans(base, draft, current, all(rows, 'current')), current);
});

test('独立合法的编辑合并后若引用悬空或活动路由失效必须阻断，可改选单方变更修复', () => {
  const [base, draft, current] = plans();
  draft.config.presets.main.default.tier = 'spare';
  delete current.config.models.spare;
  const rows = compareProjectPlans(base, draft, current);
  assert.ok(rows.every(row => row.kind !== 'conflict'));
  assert.throws(() => mergeProjectPlans(base, draft, current), /合并草稿.*引用/);
  const removed = rows.find(row => row.current === '删除');
  assert.deepEqual(mergeProjectPlans(base, draft, current, { [removed.id]: 'draft' }), draft);
  current.config.models.spare = { ...base.config.models.spare, enabled: false };
  assert.throws(() => mergeProjectPlans(base, draft, current), /合并草稿.*引用/);
});

test('新增浏览器尺寸与覆盖规则交叉引用、期望参数及环境白名单同步复核', () => {
  const [base, draft, current] = plans(true);
  draft.environment.browser.presets.pop();
  current.environment.browser.defaultPreset = 'wide';
  assert.throws(() => mergeProjectPlans(base, draft, current), /合并草稿.*环境/);
  for (const change of [env => { env.browser.matrix = ['phone', 'phone']; },
    env => { env.browser.overrides = [{ scope: 'scene', key: 'planning', preset: 'missing' }]; },
    env => { env.browser.presets[0].width = 319; }, env => { env.dsh.maxRounds = 0; },
    env => { env.dsh.defaultEnabled = 1; }, env => { env.dsh.extra = true; }, env => { env.path = 'private'; }]) {
    const invalid = structuredClone(base); change(invalid.environment);
    assert.throws(() => compareProjectPlans(base, invalid, base), /客户端.*环境/);
  }
});

test('阻断原型污染、隐式类型转换、访问器和非法结构，异常不回显原始内容', () => {
  const base = fixture();
  let read = false;
  for (const change of [
    doc => { doc.models = JSON.parse('{"__proto__":{"polluted":true}}'); },
    doc => { doc.models.prototype = { ...doc.models.main }; },
    doc => { doc.models.constructor = { ...doc.models.main }; },
    doc => { Object.setPrototypeOf(doc.models, { polluted: true }); },
    doc => { Object.defineProperty(doc.models, 'bad', { enumerable: true, get() { read = true; return {}; } }); },
    doc => { doc.models.main.label = doc; }, doc => { doc.notes = Array(1); },
    doc => { doc.presets.main.default.tier = ['main']; }, doc => { doc.dsh.child_preset = ['main']; },
    doc => { doc.stage_scenarios.P1 = ['planning']; }, doc => { doc.dsh.scenarios = [['planning']]; },
    doc => { doc.dsh.scenarios = ['missing']; }, doc => { doc.presets.main.scenarios = null; },
    doc => { doc.models.main['never-export'] = 'never-export'; }
  ]) {
    const invalid = fixture(); change(invalid.config);
    const safeError = error => error instanceof ProjectMergeError && !error.message.includes('never-export');
    assert.throws(() => compareProjectPlans(invalid, base, base), safeError);
    assert.throws(() => mergeProjectPlans(base, invalid, base), safeError);
  }
  assert.equal(read, false); assert.equal(Object.hasOwn(Object.prototype, 'polluted'), false);
});

test('摘要只给安全差异，不返回自由文本、疑似凭据、路径或可回填的字段内容', () => {
  const [base, draft, current] = plans(true);
  draft.config.models.main.label = 'never-export';
  draft.config.models.main.provider = 'https://never-export.invalid';
  draft.config.models.main.model = 'sk-never-export';
  draft.config.models.ghp_private = { ...draft.config.models.main };
  current.config.presets.main.description = '私有描述';
  current.config.notes = ['私有备注'];
  current.environment.browser.presets[0].name = '私有名称';
  const rows = compareProjectPlans(base, draft, current);
  assert.equal(rows.length, 7);
  assert.doesNotMatch(JSON.stringify(rows), /never-export|私有|ghp_private|测试模型|fixture|https:/);
  for (const row of rows) assert.deepEqual(Object.keys(row), ['id', 'kind', 'field', 'base', 'draft', 'current']);
});

test('复核合并后的模型表与环境字节上限，不能仅检查单侧大小', () => {
  const [base, draft, current] = plans();
  for (let i = 0; i < 12; i++) {
    const entry = { ...base.config.models.main, description: '大'.repeat(2000) };
    draft.config.models['d' + i] = entry; current.config.models['c' + i] = entry;
  }
  assert.equal(compareProjectPlans(base, draft, current).length, 24);
  assert.throws(() => mergeProjectPlans(base, draft, current), /128 KiB/);
  const [a, b, c] = plans(true);
  for (let i = 0; i < 40; i++) b.environment.browser.presets.push({ id: 'p' + i, name: '宽'.repeat(60), width: 1024, height: 768 });
  c.environment.browser.overrides = Array.from({ length: 256 }, (_, i) => ({ scope: 'scene', key: ('s' + i).padEnd(64, 'x'), preset: 'phone' }));
  assert.equal(compareProjectPlans(a, b, c).length, 2);
  assert.throws(() => mergeProjectPlans(a, b, c), /32 KiB/);
});
