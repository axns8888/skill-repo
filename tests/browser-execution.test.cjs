'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { resolveBrowser } = require('../skills/dsh-browser-execution/resolve.cjs');
const projects = require('../skills/axns-devflow/scripts/lib/model-project.cjs');
function temp(t, prefix) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
function write(root, doc, name = 'model-routing.json') {
  const file = path.join(root, name);
  fs.writeFileSync(file, JSON.stringify(doc, null, 2) + '\n');
  return file;
}
test('browser resolver reads mode, workflow and subagent route from the browser scenario', t => {
  const root = temp(t, 'browser-scene-');
  const doc = projects.read(projects.TEMPLATE);
  const file = write(root, doc);
  assert.deepEqual(resolveBrowser(root), { source: 'scene', scenario: 'browser_operation', preset: doc.active_preset, mode: 'direct' });
  doc.scenarios.browser_operation.browser = { mode: 'workflow', workflow: '报表查询' };
  write(root, doc);
  assert.deepEqual(resolveBrowser(root), { source: 'scene', scenario: 'browser_operation', preset: doc.active_preset, mode: 'workflow', workflow: '报表查询' });
  doc.scenarios.browser_operation.browser = { mode: 'subagent' };
  doc.models.browser_fixture = { label: 'Browser', enabled: true, executor: 'dsh', provider: 'fixture', model: 'fixture/browser', reasoning: 'low', supports_vision: true };
  doc.presets[doc.active_preset].scenarios.browser_operation = { tier: 'browser_fixture' };
  write(root, doc);
  const before = fs.readFileSync(file);
  const resolved = resolveBrowser(root);
  assert.equal(resolved.executor.provider, 'fixture'); assert.equal(resolved.executor.model, 'fixture/browser'); assert.equal(resolved.executor.modelId, 'fixture/browser'); assert.equal(resolved.executor.reasoning_effort, 'low');
  assert.equal(resolved.supports_vision, true);
  assert.equal(resolved.tier, 'browser_fixture');
  assert.equal(resolved.inherited, false);
  assert.deepEqual(fs.readFileSync(file), before);
  assert.equal(fs.existsSync(path.join(root, '.devflow', 'settings.json')), false);
  delete doc.presets[doc.active_preset].scenarios.browser_operation;
  doc.presets[doc.active_preset].default.tier = 'browser_fixture';
  write(root, doc);
  const inherited = resolveBrowser(root);
  assert.equal(inherited.inherited, true);
  assert.equal(inherited.tier, 'browser_fixture');
  assert.equal(inherited.executor.provider, 'fixture'); assert.equal(inherited.executor.model, 'fixture/browser'); assert.equal(inherited.executor.modelId, 'fixture/browser'); assert.equal(inherited.executor.reasoning_effort, 'low');
});

test('browser resolver explains executor mismatch instead of a missing assignment', t => {
  const root = temp(t, 'browser-executor-');
  const doc = projects.read(projects.TEMPLATE);
  doc.scenarios.browser_operation.browser = { mode: 'subagent' };
  write(root, doc);
  assert.throws(() => resolveBrowser(root), /执行器/);
  doc.presets[doc.active_preset].scenarios = { browser_operation: { tier: 'codex_main' } };
  write(root, doc);
  assert.throws(() => resolveBrowser(root), /代码执行器/);
  doc.presets[doc.active_preset].scenarios.browser_operation.tier = 'deepseek_main';
  write(root, doc);
  const resolved = resolveBrowser(root);
  assert.equal(resolved.tier, 'deepseek_main');
  assert.equal(resolved.inherited, false);
});
test('browser resolver reports unconfigured and rejects invalid scene configurations', t => {
  const root = temp(t, 'browser-invalid-');
  const doc = projects.read(projects.TEMPLATE);
  delete doc.scenarios.browser_operation;
  write(root, doc);
  assert.equal(resolveBrowser(root).mode, 'unconfigured');
  doc.scenarios.browser_operation = { label: '浏览器操作', description: '测试场景', required_capabilities: ['reasoning'], browser: { mode: 'invalid' } };
  write(root, doc);
  assert.throws(() => resolveBrowser(root), /mode/);
  doc.scenarios.browser_operation.browser = { mode: 'workflow' };
  write(root, doc);
  assert.throws(() => resolveBrowser(root), /workflow/);
  doc.scenarios.browser_operation.browser = { mode: 'subagent' };
  write(root, doc);
  assert.throws(() => resolveBrowser(root), /browser_operation/);
});
test('browser resolver respects the registered model file and rejects ambiguous defaults', t => {
  const root = temp(t, 'browser-path-');
  const doc = projects.read(projects.TEMPLATE);
  doc.scenarios.browser_operation.browser = { mode: 'subagent' };
  doc.models.browser_fixture = { label: 'Browser', enabled: true, executor: 'dsh', provider: 'fixture', model: 'fixture/browser' };
  doc.presets[doc.active_preset].scenarios.browser_operation = { tier: 'browser_fixture' };
  write(root, doc);
  fs.mkdirSync(path.join(root, '_plan'));
  write(root, doc, path.join('_plan', 'model-routing.json'));
  assert.throws(() => resolveBrowser(root), /两份模型表/);
  fs.writeFileSync(path.join(root, 'AGENTS.md'), 'autopilot_config: _plan/autopilot.json' + String.fromCharCode(10));
  fs.writeFileSync(path.join(root, '_plan', 'autopilot.json'), JSON.stringify({ version: 1, model_config_file: 'model-routing.json' }));
  assert.equal(resolveBrowser(root).executor.provider, 'fixture');
});

test('browser resolver uses scenario reasoning depth instead of model default', t => {
  const root = temp(t, 'browser-depth-');
  const doc = projects.read(projects.TEMPLATE);
  doc.scenarios.browser_operation.browser = { mode: 'subagent' };
  doc.models.deepseek_main.supported_reasoning = ['low', 'high'];
  doc.models.deepseek_main.reasoning = 'low';
  doc.presets[doc.active_preset].scenarios = { browser_operation: { tier: 'deepseek_main', reasoning: 'high' } };
  write(root, doc);
  assert.equal(resolveBrowser(root).executor.reasoning_effort, 'high');
});
