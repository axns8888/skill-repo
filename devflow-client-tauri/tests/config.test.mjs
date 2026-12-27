import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as E from '../src/lib/config-engine.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baseline = fs.readFileSync(path.join(root, 'data', 'baseline.json'), 'utf8');

test('baseline seed matches live 19321 configuration shape', () => {
  const doc = E.parse(baseline);
  assert.equal(doc.version, 1);
  assert.equal(Object.keys(doc.models).length, 10);
  assert.equal(Object.keys(doc.scenarios).length, 19);
  assert.equal(Object.keys(doc.presets).length, 9);
  assert.equal(doc.active_preset, 'mixed');
  assert.deepEqual(Object.keys(doc.stage_scenarios).sort(), [...E.STAGES].sort());
  assert.equal(E.REQUIRED_SCENARIOS.every(id => !!doc.scenarios[id]), true);
});

test('validate rejects malformed configuration', () => {
  const doc = E.parse(baseline);
  assert.throws(() => E.validate({ ...doc, version: 2 }), /version/);
  assert.throws(() => E.validate({ ...doc, unknown: 1 }), /未知字段/);
  assert.throws(() => E.validate({ ...doc, active_preset: 'missing' }), /active_preset/);
  assert.throws(() => E.validate({ ...doc, models: { 'Bad-ID': doc.models.codex_main } }), /名称无效/);
  const noReq = structuredClone(doc); delete noReq.scenarios.planning;
  assert.throws(() => E.validate(noReq), /必备场景/);
  assert.throws(() => E.parse('{bad'), /有效 JSON/);
});

test('inspect and compile report preset readiness and effective routes', () => {
  const doc = E.parse(baseline);
  const report = E.inspect(doc);
  assert.equal(report.ready, true);
  assert.equal(report.presets.find(p => p.id === 'claude_only').ready, false);
  const compiled = E.compile(doc, 'mixed');
  assert.equal(compiled.scenarios.planning.tier, 'plan_astra');
  assert.equal(compiled.scenarios.implementation.tier, 'codex_main');
  assert.equal(compiled.tiers.P0, 'magpie_wb');
  const p = E.preview(doc, 'mixed', 'implementation');
  assert.equal(p.route.executor, 'codex');
  assert.equal(E.browserRoute(doc).tier, 'magpie_wb');
});

test('model CRUD is flexible and protects references', () => {
  let doc = E.parse(baseline);
  doc = E.upsertModel(doc, 'custom_fast', { label: '自定义', enabled: false, executor: 'dsh', provider: 'local', model: 'fast' });
  assert.equal(doc.models.custom_fast.label, '自定义');
  const before = Object.keys(doc.models).length;
  doc = E.duplicateModel(doc, 'custom_fast', 'custom_fast_copy', '副本');
  assert.equal(Object.keys(doc.models).length, before + 1);
  assert.equal(doc.models.custom_fast_copy.enabled, false);
  doc = E.removeModel(doc, 'custom_fast_copy');
  assert.equal(Object.keys(doc.models).length, before);
  assert.throws(() => E.removeModel(doc, 'magpie_wb'), /默认分配/);
  assert.throws(() => E.duplicateModel(doc, 'custom_fast', 'Bad', 'x'), /模型 ID/);
});

test('scenario CRUD protects required scenarios and cascades cleanup', () => {
  let doc = E.parse(baseline);
  assert.throws(() => E.removeScenario(doc, 'planning'), /必备场景/);
  doc = E.upsertScenario(doc, 'data_review', { label: '数据复核', description: '核对数据口径', required_capabilities: ['review'] });
  doc = E.setScenarioSelection(doc, 'mixed', 'data_review', { tier: 'plan_astra' });
  assert.equal(doc.presets.mixed.scenarios.data_review.tier, 'plan_astra');
  doc = E.setScenarioSelection(doc, 'mixed', 'data_review', {});
  assert.equal(doc.presets.mixed.scenarios.data_review, undefined);
  doc = E.removeScenario(doc, 'data_review');
  assert.equal(doc.scenarios.data_review, undefined);
});

test('preset CRUD and stage mapping preserve invariants', () => {
  let doc = E.parse(baseline);
  doc = E.duplicatePreset(doc, 'mixed', 'mixed_v2', '按场景 v2');
  doc = E.setActivePreset(doc, 'mixed_v2');
  assert.equal(doc.active_preset, 'mixed_v2');
  doc = E.setStageScenario(doc, 'P0', 'research');
  assert.equal(doc.stage_scenarios.P0, 'research');
  assert.equal(E.compile(doc).tiers.P0, 'magpie_wb');
  doc = E.setDefaultSelection(doc, 'mixed_v2', { tier: 'deepseek_main' });
  assert.equal(doc.presets.mixed_v2.default.tier, 'deepseek_main');
  doc = E.removePreset(doc, 'mixed_v2');
  assert.ok(Object.hasOwn(doc.presets, doc.active_preset));
  assert.throws(() => E.setStageScenario(doc, 'P9', 'research'), /未知阶段/);
});

test('DSH and metadata mutations, diff and JSON round-trip', () => {
  let doc = E.parse(baseline);
  doc = E.updateDsh(doc, { child_preset: 'dsh_native', scenarios: ['implementation', 'testing'], native_reasoning_models: ['codex_main'] });
  doc = E.updateMeta(doc, { description: doc.description, notes: [...doc.notes, '客户端新增说明'] });
  assert.equal(doc.dsh.native_reasoning_models.length, 1);
  assert.equal(doc.notes.length, 11);
  const changes = E.summarizeDiff(E.parse(baseline), doc);
  assert.ok(changes.includes('dsh'));
  assert.ok(changes.includes('notes'));
  const roundtrip = E.parse(JSON.stringify(doc, null, 2));
  assert.deepEqual(roundtrip, doc);
});

test('scenario reasoning depth overrides model default and rejects unsupported levels', () => {
  let doc = E.parse(baseline);
  const tier = doc.presets[doc.active_preset].default.tier;
  doc.models[tier].supported_reasoning = ['low', 'medium', 'high'];
  doc = E.setScenarioSelection(doc, doc.active_preset, 'planning', { tier, reasoning: 'low' });
  assert.equal(E.preview(doc, doc.active_preset, 'planning').route.reasoning, 'low');
  assert.throws(() => E.setScenarioSelection(doc, doc.active_preset, 'review', { tier, reasoning: 'xhigh' }), /可选推理深度/);
});
test('model options keep custom levels, honor declared choices and store vision separately', () => {
  assert.deepEqual(E.reasoningChoices({supported_reasoning:['medium','custom']}), ['medium','custom']);
  assert.deepEqual(E.reasoningChoices({supported_reasoning:[]}), []);
  assert.ok(E.reasoningChoices({reasoning:'legacy'}).includes('legacy'));
  const model = E.withCapabilities({label:'Sample'}, ['coding','vision']);
  assert.deepEqual(model.strengths,['coding']); assert.equal(model.supports_vision,true);
  assert.deepEqual(E.capabilitySelection(model),['coding','vision']);
  assert.equal(E.withCapabilities(model,['coding']).supports_vision,false);
});

test('all scenes follow future default changes without altering other presets or losing teams', () => {
  const input=E.parse(baseline), key=input.active_preset, current=input.presets[key];
  const first=current.default.tier; input.models[first].supported_reasoning=['low','medium','high'];
  current.scenarios.planning={tier:'plan_astra',reasoning:'medium',team:{enabled:true,mode:'subagent'}};
  current.scenarios.implementation={tier:'codex_main',reasoning:'xhigh'};
  const result=E.changeScenarioModel(input,key,Object.keys(input.scenarios),'');
  assert.deepEqual(result.cleared,['implementation']);
  assert.equal(input.presets[key].scenarios.planning.tier,'plan_astra');
  assert.deepEqual(result.doc.presets[key].scenarios.planning,{reasoning:'medium',team:{enabled:true,mode:'subagent'}});
  assert.deepEqual(result.doc.presets.codex_only,input.presets.codex_only);
  const doc=E.setDefaultSelection(result.doc,key,{tier:'plan_astra'});
  for (const id of Object.keys(doc.scenarios)) {
    assert.equal(doc.presets[key].scenarios?.[id]?.tier,undefined);
    assert.equal(E.scenarioSelection(doc,doc.presets[key],id).tier,'plan_astra');
  }
  assert.throws(()=>E.changeScenarioModel(input,key,['planning'],'codex_main'),/团队策略/);
});
