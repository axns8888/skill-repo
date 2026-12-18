#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const projects = require('../axns-devflow/scripts/lib/model-project.cjs');
const catalog = require('../axns-devflow-ext-autopilot/scripts/lib/model-config.cjs');
function resolveBrowser(project) {
  const root = path.resolve(project);
  const file = path.join(root, '.devflow', 'settings.json');
  if (!fs.existsSync(file)) return { source: 'project', mode: 'inherit' };
  const settings = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
  if (settings.version !== 1) throw Error('不支持的项目设置版本');
  const browser = settings.browser_execution;
  if (browser === undefined) return { source: 'project', mode: 'inherit' };
  if (!browser || typeof browser !== 'object' || Array.isArray(browser) || !['inherit', 'direct', 'subagent', 'workflow'].includes(browser.mode))
    throw Error('项目浏览器执行方式无效');
  if (browser.mode !== 'subagent') return { source: 'project', mode: browser.mode };
  const found = projects.discover(root);
  const doc = projects.read(found.file);
  catalog.validate(doc);
  const tier = doc.presets[doc.active_preset]?.scenarios?.browser_operation?.tier;
  const model = tier && doc.models[tier];
  if (!doc.scenarios.browser_operation || !model?.enabled || model.executor !== 'dsh' || !model.provider?.trim() || !model.model?.trim())
    throw Error('browser_operation 需要明确分配已启用的 DSH 模型');
  return { source: 'project', mode: 'subagent', preset: doc.active_preset, tier,
    executor: { provider: model.provider, model: model.model, ...(model.reasoning ? { reasoning_effort: model.reasoning } : {}) },
    supports_vision: model.supports_vision === true };
}
if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    if (args.length !== 0 && (args.length !== 2 || args[0] !== '--project' || !args[1])) throw Error('用法：node resolve.cjs [--project 项目根目录]');
    process.stdout.write(JSON.stringify(resolveBrowser(args[1] || process.cwd())) + String.fromCharCode(10));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { resolveBrowser };
