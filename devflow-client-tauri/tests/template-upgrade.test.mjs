import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { preview, apply } from '../src/lib/template-engine.js';
import { reviewTemplate, templateBlock } from '../src/lib/template-upgrade.mjs';

// 只用内存中的示例、旧引擎及模拟回执，不启动客户端、不读取或写入数据目录。
const key = path => JSON.stringify(path.split('.'));
function fixture(source = 'personal') {
  const base = { version: 1, active_preset: 'main', description: '旧说明', notes: ['旧备注'],
    models: { local: { enabled: true, executor: 'dsh', provider: 'test', model: 'model', label: '旧模型' } },
    scenarios: Object.fromEntries(['planning', 'implementation', 'simple_execution', 'browser_operation']
      .map(id => [id, { label: id, description: '旧场景' }])),
    presets: { main: { label: '主方案', description: '默认', default: { tier: 'local' }, scenarios: {} } },
    stage_scenarios: { P0: 'planning' } };
  const state = { doc: structuredClone(base), base, next: structuredClone(base), editor: {}, calls: [],
    meta: { revision: 'a'.repeat(64), stateRevision: 'b'.repeat(64), version: '1.2.3' } };
  state.doc.description = '草稿说明';
  state.doc.scenarios.planning.label = '草稿场景';
  state.next.description = '新说明';
  state.next.models.local.label = '新模型';
  state.next.models.local.description = '补充说明';
  delete state.next.notes;
  const original = state.doc;
  function read(doc, requested) {
    assert.equal(requested, source);
    assert.notEqual(doc, original);
    return structuredClone(preview(doc, state.next, source, state.base, state.meta));
  }
  const api = {
    async templatePreview(doc, requested) {
      state.calls.push('preview');
      const result = read(doc, requested);
      state.onPreview?.(result);
      return result;
    },
    async templateApply(doc, requested, keys, revision) {
      state.calls.push('apply');
      assert.equal(revision, state.meta.revision);
      const merged = apply(doc, read(doc, requested), keys);
      const result = { doc: Object.fromEntries(Object.entries(merged).reverse()),
        templateUpdate: { source, revision, state_revision: state.meta.stateRevision } };
      state.onApply?.(result);
      return result;
    }
  };
  state.check = () => reviewTemplate({ api, source, currentDraft: () => templateBlock(state, state.editor) ? null : state.doc,
    replaceDraft: doc => { state.calls.push('draft'); state.doc = doc; } });
  return state;
}

test('三方检查只预选新增项；跳过移除、自定义、更新和冲突，保留草稿顺序', async () => {
  const state = fixture();
  const before = structuredClone(state.doc);
  const plan = await state.check();
  assert.deepEqual(state.calls, ['preview']);
  assert.deepEqual(state.doc, before);
  assert.deepEqual(new Set(plan.rows.map(row => row.kind)), new Set(['added', 'removed', 'customized', 'updated', 'conflict']));
  const row = plan.rows.find(r => r.kind === 'conflict');
  assert.deepEqual([row.previous, row.current, row.incoming], ['旧说明', '草稿说明', '新说明']);
  const selected = plan.rows.filter(r => r.missing).map(r => r.key);
  assert.deepEqual(selected, [key('models.local.description')]);
  assert.equal(await plan.apply(selected, () => assert.fail('补缺不需要确认')), true);
  before.models.local.description = '补充说明';
  assert.deepEqual(state.doc, before);
  assert.deepEqual(Object.keys(state.doc), Object.keys(before));
  assert.deepEqual(state.calls, ['preview', 'preview', 'apply', 'draft']);
});

test('手选冲突、更新、自定义必须二次确认，取消保留草稿和选择', async () => {
  const state = fixture('generic');
  const plan = await state.check();
  const selected = ['description', 'models.local.label', 'scenarios.planning.label'].map(key);
  assert.equal(await plan.apply(selected, (rows, count) => {
    assert.equal(count, 3); assert.equal(rows.length, 3); return false;
  }), false);
  assert.deepEqual(state.calls, ['preview']);
  assert.equal(state.doc.description, '草稿说明');
  assert.equal(await plan.apply(selected, async () => true), true);
  assert.equal(state.doc.description, '新说明');
  assert.equal(state.doc.models.local.description, undefined);
  assert.deepEqual(state.doc.notes, ['旧备注']);
});

test('受保护字段、继承路由、团队和浏览器策略即使标成可选也不写入', async () => {
  const state = fixture();
  Object.assign(state.next, { version: 2, active_preset: 'other', dsh: { child_preset: 'main', scenarios: ['planning'] } });
  Object.assign(state.next.models.local, { enabled: false, provider: 'other', reasoning: 'high' });
  state.next.stage_scenarios.P0 = 'implementation';
  state.next.presets.main.scenarios.planning = { tier: 'local', reasoning: 'high' };
  state.next.presets.main.default.team = { enabled: true };
  state.next.scenarios.browser_operation.browser = { mode: 'subagent' };
  state.onPreview = p => p.entries.forEach(e => { e.selectable = true; });
  const plan = await state.check();
  for (const path of ['version', 'active_preset', 'notes', 'dsh', 'models.local.enabled', 'models.local.provider',
    'models.local.reasoning', 'stage_scenarios.P0', 'presets.main.scenarios.planning', 'presets.main.default.team', 'scenarios.browser_operation.browser']) {
    assert.ok(plan.rows.find(r => r.key === key(path))?.reason, path);
    await assert.rejects(plan.apply([key(path)], () => true), /受保护/);
  }
  assert.deepEqual(state.calls, ['preview']);
});

test('无同源基线时降级为两方对照，版本未标记时只认内容摘要，未知分类只读', async () => {
  const state = fixture();
  state.base = null; state.meta.stateRevision = 'missing'; state.meta.version = '未标记';
  state.onPreview = p => { p.entries.find(e => e.key === key('description')).kind = 'unknown-kind'; };
  const plan = await state.check();
  assert.match(plan.baselineLabel, /两方/);
  assert.equal(plan.version, '未标记');
  assert.ok(plan.rows.find(r => r.kind === 'unknown').reason);
  assert.equal(await plan.apply([key('models.local.description')]), true);
  for (const field of ['revision', 'stateRevision']) {
    const legacy = fixture(); legacy.meta[field] = '';
    const readOnly = await legacy.check();
    assert.ok(readOnly.readOnly); assert.ok(readOnly.rows.every(r => r.reason && !r.missing));
  }
});

test('原生旧服务缺少模板返回空值摘要时不能报告成无差异，读取失败不泄露路径', async () => {
  const state = fixture();
  state.onPreview = result => {
    result.entries = []; result.template.revision = createHash('sha256').update('null').digest('hex');
  };
  await assert.rejects(state.check(), /模板文件缺失/);
  state.onPreview = () => { throw Error('fixture/private'); };
  await assert.rejects(state.check(), e => !e.message.includes('private') && /无法读取/.test(e.message));
  assert.deepEqual(state.calls, ['preview', 'preview']);
});

test('源码未保存、独立缓冲、配置冲突及忙碌均阻断模板请求', async () => {
  for (const [target, field] of [['editor', 'unsaved'], ['editor', 'hasBuffer'], ['store', 'conflict'], ['store', 'busy']]) {
    const state = fixture(); (target === 'editor' ? state.editor : state)[field] = true;
    await assert.rejects(state.check(), /重新检查/);
    assert.deepEqual(state.calls, []);
  }
});

test('检查、确认与应用等待期间，草稿重载、原地编辑或新增源码都不得回填旧结果', async () => {
  const checking = fixture();
  checking.onPreview = () => { checking.doc = structuredClone(checking.doc); };
  await assert.rejects(checking.check(), /重新检查/);
  const confirming = fixture();
  const plan = await confirming.check();
  await assert.rejects(plan.apply([key('description')], () => { confirming.doc.description = '后续编辑'; return true; }), /重新检查/);
  assert.equal(confirming.doc.description, '后续编辑');
  assert.deepEqual(confirming.calls, ['preview']);
  const applying = fixture();
  applying.onApply = () => { applying.editor.unsaved = true; };
  await assert.rejects((await applying.check()).apply([key('models.local.description')]), /重新检查/);
  assert.equal(applying.doc.models.local.description, undefined);
  assert.ok(!applying.calls.includes('draft'));
});

test('模板版本、内容、同步基线或差异已改变时不再申请合并', async () => {
  for (const field of ['revision', 'version', 'stateRevision', 'content']) {
    const state = fixture(), plan = await state.check();
    if (field === 'content') state.next.models.local.description = '新内容';
    else state.meta[field] = 'c'.repeat(64);
    await assert.rejects(plan.apply([key('models.local.description')]), /重新检查/);
    assert.deepEqual(state.calls, ['preview', 'preview']);
  }
});

test('回执修订错误、额外字段变更、不明结果及请求异常均不替换草稿，不泄漏服务错误', async () => {
  for (const damage of [r => { delete r.templateUpdate; }, r => { r.templateUpdate.state_revision = 'missing'; },
    r => { r.templateUpdate.revision = 'x'; }, r => { r.templateUpdate.source = 'generic'; },
    r => { r.doc.models.local.enabled = false; }, r => { throw Error('token=fixture'); }]) {
    const state = fixture(); state.onApply = damage;
    const before = structuredClone(state.doc);
    await assert.rejects((await state.check()).apply([key('models.local.description')]), e => !e.message.includes('fixture') && /草稿未改动/.test(e.message));
    assert.deepEqual(state.doc, before);
    assert.deepEqual(state.calls, ['preview', 'preview', 'apply']);
  }
});

test('拒绝未知来源、重放选择、污染路径及不对应的当前值，敏感内容不显示', async () => {
  await assert.rejects(fixture('other').check(), /模板差异/);
  for (const tamper of [p => { p.template.source = 'generic'; }, p => { p.entries.push(p.entries[0]); },
    p => { p.entries[0].current = '另一份数据'; }, p => { const path = ['models', '__proto__']; p.entries.push({ path, key: JSON.stringify(path) }); }]) {
    const state = fixture(); state.onPreview = tamper;
    await assert.rejects(state.check(), /模板差异|重新检查/);
  }
  const state = fixture(); state.next.description = 'token=fixture';
  const plan = await state.check();
  assert.doesNotMatch(JSON.stringify(plan.rows), /token=fixture/);
  const item = key('models.local.description');
  for (const keys of [[], [item, item], [key('description')], [key('unknown')]]) await assert.rejects(plan.apply(keys, () => true), /受保护/);
  assert.deepEqual(state.calls, ['preview']);
});

test('候选引用失效、内容过大时可修改选择重试，无需丢弃草稿', async () => {
  const state = fixture();
  state.next.presets.new = { label: '新方案', description: '示例', default: { tier: 'missing' } };
  state.next.notes = Array(16).fill('字'.repeat(2000));
  for (let i = 0; i < 10; i++) state.doc.scenarios['item' + i] = { label: '示例', description: '字'.repeat(1800) };
  const plan = await state.check();
  for (const path of ['presets.new', 'notes']) await assert.rejects(plan.apply([key(path)], () => true), { canEditSelection: true });
  assert.deepEqual(state.calls, ['preview']);
  assert.equal(await plan.apply([key('models.local.description')]), true);
});
