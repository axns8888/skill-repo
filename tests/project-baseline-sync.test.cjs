'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const projects = require('../skills/axns-devflow/scripts/lib/model-project.cjs');
const { sync } = require('../skills/axns-devflow-ext-autopilot/scripts/sync-project-baseline.cjs');
const { resolveBrowser } = require('../skills/dsh-browser-execution/resolve.cjs');
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'devflow-baseline-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
test('preview does not write; creating a model table copies the verified baseline independently', t => {
  const root = fixture(t), preview = sync(root);
  assert.equal(preview.written, false);
  assert.deepEqual(fs.readdirSync(root), []);
  assert.equal(sync(root, true).written, true);
  const doc = projects.read(preview.file);
  assert.deepEqual(doc, projects.read(projects.PERSONAL_TEMPLATE));
  assert.equal(resolveBrowser(root).tier, 'magpie_wb');
  assert.equal(sync(root, true).written, false);
  assert.deepEqual(fs.readdirSync(root), ['_plan']);
});
test('existing project adopts compatible additions while retaining its choices and settings', t => {
  const root = fixture(t), doc = projects.read(projects.PERSONAL_TEMPLATE);
  const file = path.join(root, 'model-routing.json');
  delete doc.scenarios.browser_operation;
  delete doc.presets[doc.active_preset].scenarios.browser_operation;
  doc.models.magpie_wb.label = '项目自定义';
  fs.writeFileSync(file, JSON.stringify(doc));
  const before = fs.readFileSync(file);
  const settingsDir = path.join(root, '.devflow'); fs.mkdirSync(settingsDir);
  const settings = path.join(settingsDir, 'settings.json'); fs.writeFileSync(settings, '{"version":1,"model_association":null}');
  const settingsBefore = fs.readFileSync(settings);
  assert.ok(sync(root).changes.includes('新增浏览器操作场景'));
  assert.deepEqual(fs.readFileSync(file), before);
  assert.equal(sync(root, true).written, true);
  const after = projects.read(file);
  assert.deepEqual(after.models, doc.models);
  assert.deepEqual(after.presets, doc.presets);
  assert.equal(after.active_preset, doc.active_preset);
  assert.deepEqual(fs.readFileSync(settings), settingsBefore);
  assert.equal(resolveBrowser(root).inherited, true);
  assert.equal(sync(root, true).written, false);
});
test('incompatible browser defaults are skipped and user modes are never replaced', t => {
  const root = fixture(t), doc = projects.read(projects.TEMPLATE), file = path.join(root, 'model-routing.json');
  delete doc.scenarios.browser_operation;
  fs.writeFileSync(file, JSON.stringify(doc));
  assert.ok(sync(root, true).skipped.some(x => x.field === 'browser_operation'));
  assert.equal(projects.read(file).scenarios.browser_operation, undefined);
  const customized = projects.read(file);
  customized.scenarios.browser_operation = {label:'自定义',description:'本项目流程',browser:{mode:'workflow',workflow:'报表'}};
  fs.writeFileSync(file, JSON.stringify(customized));
  assert.equal(sync(root, true).written, false);
  assert.equal(resolveBrowser(root).workflow, '报表');
});
