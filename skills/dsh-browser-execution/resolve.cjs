#!/usr/bin/env node
'use strict';
const path = require('node:path');
const projects = require('../axns-devflow/scripts/lib/model-project.cjs');
const catalog = require('../axns-devflow-ext-autopilot/scripts/lib/model-config.cjs');
function resolveBrowser(project) {
  const found = projects.discover(path.resolve(project));
  const doc = projects.read(found.file);
  catalog.validate(doc);
  const scenario = doc.scenarios.browser_operation;
  if (!scenario) return { source: 'scene', scenario: 'browser_operation', mode: 'unconfigured' };
  const config = scenario.browser ?? { mode: 'direct' };
  if (!['direct', 'subagent', 'workflow'].includes(config.mode))
    throw Error('browser_operation.browser.mode 无效');
  const base = { source: 'scene', scenario: 'browser_operation', preset: doc.active_preset, mode: config.mode };
  if (config.mode === 'direct') return base;
  if (config.mode === 'workflow') {
    if (typeof config.workflow !== 'string' || !config.workflow.trim())
      throw Error('固定工作流需要在 browser_operation.browser.workflow 填写名称');
    return { ...base, workflow: config.workflow.trim() };
  }
  const tier = doc.presets[doc.active_preset]?.scenarios?.browser_operation?.tier;
  const model = tier && doc.models[tier];
  if (!tier || !model || !model.enabled || model.executor !== 'dsh' || !model.provider?.trim() || !model.model?.trim())
    throw Error('browser_operation 需要显式分配已启用的 DSH 模型');
  return { ...base, tier,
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
