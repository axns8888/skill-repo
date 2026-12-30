import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addSceneTemplate, listSceneTemplates, sceneTemplates } from '../src/lib/scene-templates.js';
import { compile, MAX_BYTES, parse, removeScenario, REQUIRED_SCENARIOS, scenarioSelection } from '../src/lib/config-engine.js';
import { healthReport } from '../src/lib/model-health.js';
import catalog from '../../skills/axns-devflow-ext-autopilot/scripts/lib/model-config.cjs';

const baseline = readFileSync(new URL('../data/baseline.json', import.meta.url), 'utf8');
const optional = {
  requirements_analysis: '需求分析与业务建模', architecture_design: '系统架构设计', database_design: '数据库设计',
  backend_implementation: '后端实现', data_access_implementation: '数据访问实现', performance_optimization: '性能优化',
  automated_regression: '自动化回归', user_acceptance: '用户验收', release_deployment: '发布部署', incident_response: '线上故障处理',
};
const original = ['frontend_implementation', 'database_migration', 'api_integration', 'browser_operation', 'security_review', 'deployment'];

test('打开模板库只展示七组候选，不补齐场景、不改已有路由和诊断', () => {
  const doc = parse(baseline);
  const before = JSON.stringify(doc), routes = compile(doc), report = healthReport(doc);
  const groups = listSceneTemplates(doc.scenarios);
  assert.deepEqual(groups.map(group => group.label), ['需求调研', '方案规划', '开发实现', '联调修复', '测试复核', '验收交付', '交接与升级']);
  const options = groups.flatMap(group => group.options);
  assert.deepEqual(options.map(item => item.id).sort(), [...original, ...Object.keys(optional)].sort());
  assert.deepEqual(options.filter(item => item.added).map(item => item.id), ['frontend_implementation', 'api_integration', 'browser_operation']);
  assert.equal(Object.keys(routes.scenarios).length, 19);
  assert.deepEqual(REQUIRED_SCENARIOS, ['planning', 'implementation', 'simple_execution']);
  assert.equal(JSON.stringify(doc), before);
  assert.deepEqual(compile(doc), routes);
  assert.deepEqual(healthReport(doc), report);
});

test('逐一添加十个场景，仅增加所选定义，各方案继续继承原默认配置，前后端均可往返解析', () => {
  const doc = parse(baseline), before = JSON.stringify(doc);
  const routes = compile(doc);
  for (const [id, label] of Object.entries(optional)) {
    const next = addSceneTemplate(doc, id);
    assert.equal(next.scenarios[id].label, label);
    assert.deepEqual(next, { ...doc, scenarios: { ...doc.scenarios, [id]: sceneTemplates[id] } });
    assert.deepEqual(compile(next), { ...routes, scenarios: { ...routes.scenarios, [id]: routes.catalog_default } });
    for (const preset of Object.values(next.presets)) {
      assert.deepEqual(scenarioSelection(next, preset, id), preset.default);
    }
    const text = JSON.stringify(next);
    assert.deepEqual(parse(text), next);
    assert.deepEqual(catalog.parse(text), next);
    assert.deepEqual(removeScenario(next, id), doc);
    assert.equal(JSON.stringify(doc), before);
  }
});

test('保留六个原模板，支持最小配置逐项添加，编辑草稿不污染模板', () => {
  const base = parse(baseline);
  const minimal = {
    version: 1, models: base.models, active_preset: base.active_preset, stage_scenarios: {},
    scenarios: Object.fromEntries(REQUIRED_SCENARIOS.map(id => [id, base.scenarios[id]])),
    presets: { [base.active_preset]: { ...base.presets[base.active_preset], scenarios: {} } },
  };
  let draft = parse(JSON.stringify(minimal));
  for (const id of [...original, ...Object.keys(optional)]) draft = addSceneTemplate(draft, id);
  assert.deepEqual(Object.keys(draft.scenarios), [...REQUIRED_SCENARIOS, ...original, ...Object.keys(optional)]);
  assert.ok(listSceneTemplates(draft.scenarios).every(group => group.options.every(option => option.added)));
  assert.deepEqual(parse(JSON.stringify(draft)), draft);
  draft.scenarios.browser_operation.browser.mode = 'subagent';
  draft.scenarios.browser_operation.required_capabilities.push('vision');
  const fresh = addSceneTemplate(minimal, 'browser_operation').scenarios.browser_operation;
  assert.deepEqual(fresh.browser, { mode: 'direct' });
  assert.deepEqual(fresh.required_capabilities, ['reasoning']);
});

test('重复提交、与自定义标识冲突、未知模板及满额时均不覆盖草稿', () => {
  const doc = addSceneTemplate(parse(baseline), 'backend_implementation');
  doc.scenarios.backend_implementation.label = '保留项目原名';
  const preset = doc.presets[doc.active_preset];
  preset.scenarios.backend_implementation = { ...preset.default };
  const before = JSON.stringify(doc);
  assert.throws(() => addSceneTemplate(doc, 'backend_implementation'), /不能覆盖/);
  assert.throws(() => addSceneTemplate(doc, 'browser_operation'), /不能覆盖/);
  for (const id of ['', 'unknown', '__proto__', 'constructor', ['user_acceptance']]) {
    assert.throws(() => addSceneTemplate(doc, id), /有效的场景模板/);
  }
  assert.equal(JSON.stringify(doc), before);
  for (let i = Object.keys(doc.scenarios).length; i < 64; i++) doc.scenarios['custom_' + i] = { label: '已有场景', description: '项目自定义' };
  const full = JSON.stringify(doc);
  assert.throws(() => addSceneTemplate(doc, 'database_design'), /64/);
  assert.equal(JSON.stringify(doc), full);
});

test('添加后超过模型表字节上限时，原有可回读草稿仍保持不变', () => {
  const doc = parse(baseline);
  const serialize = () => JSON.stringify(doc, null, 2) + '\n';
  const remaining = () => MAX_BYTES - Buffer.byteLength(serialize());
  for (let i = 0; remaining() > 200; i++) {
    const entry = { label: '样例', description: '' };
    doc.scenarios['sample_' + i] = entry;
    entry.description = '测'.repeat(Math.min(2000, Math.floor(remaining() / 3)));
  }
  const before = serialize();
  assert.deepEqual(catalog.parse(before), doc);
  assert.throws(() => addSceneTemplate(doc, 'incident_response'), /128 千字节/);
  assert.equal(serialize(), before);
});
