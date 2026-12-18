#!/usr/bin/env node
'use strict';
// Reuse the config-center save path and never change existing project choices.
const fs = require('node:fs');
const projects = require('../../axns-devflow/scripts/lib/model-project.cjs');
const page = require('./model-page.cjs');
const catalog = require('./lib/model-config.cjs');

function sync(root, apply = false) {
  const found = projects.discover(root);
  if (found.shared) throw Error('模型表位于项目外，自动同步不会修改共享模型表');
  projects.safeParents(found.file);
  if (fs.existsSync(found.file) && !fs.lstatSync(found.file).isFile()) throw Error('自动同步只接受项目内的普通模型文件');
  const current = page.load(found.file);
  const template = catalog.validate(projects.read(projects.PERSONAL_TEMPLATE));
  const doc = current.doc ?? structuredClone(template);
  const changes = [], skipped = [];
  if (!current.doc) changes.push('创建独立模型表（使用常用模板）');
  else {
    changes.push(...projects.baseline(doc).map(id => '补齐必备场景 ' + id));
    for (const [id, scene] of Object.entries(template.scenarios)) {
      if (id === 'browser_operation') continue;
      if (!Object.hasOwn(doc.scenarios, id)) {
        doc.scenarios[id] = structuredClone(scene); changes.push('新增场景 ' + id);
      } else if (doc.scenarios[id].required_capabilities === undefined && scene.required_capabilities !== undefined) {
        doc.scenarios[id].required_capabilities = structuredClone(scene.required_capabilities); changes.push('补齐场景能力 ' + id);
      }
    }
    const old = doc.scenarios.browser_operation;
    if (!old || old.browser === undefined) {
      doc.scenarios.browser_operation = { ...structuredClone(template.scenarios.browser_operation), ...old };
      try {
        if (doc.scenarios.browser_operation.browser.mode === 'subagent') catalog.browserRoute(doc);
        changes.push(old ? '补齐浏览器执行方式' : '新增浏览器操作场景');
      } catch (error) {
        if (old) doc.scenarios.browser_operation = old; else delete doc.scenarios.browser_operation;
        skipped.push({ field: 'browser_operation', reason: error.message });
      }
    }
  }
  if (changes.length) {
    catalog.compile(doc);
    if (doc.scenarios.browser_operation?.browser?.mode === 'subagent') catalog.browserRoute(doc);
    if (Buffer.byteLength(JSON.stringify(doc, null, 2) + '\n') > catalog.MAX_BYTES) throw Error('模型文件超过128 KiB');
    if (apply) page.saveWorkspace(found.root, found.file, { doc, revision: current.revision });
  }
  return { file: found.file, preset: doc.active_preset, dry_run: !apply, written: apply && changes.length > 0, changes, skipped };
}
if (require.main === module) {
  try {
    const [flag, root, apply, ...extra] = process.argv.slice(2);
    if (flag !== '--project-root' || !root || root.startsWith('--') || (apply !== undefined && apply !== '--apply') || extra.length)
      throw Error('用法：sync-project-baseline.cjs --project-root <项目> [--apply]');
    console.log(JSON.stringify(sync(root, apply === '--apply'), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { sync };
