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
  const route = catalog.browserRoute(doc);
  return { ...base, tier: route.tier, inherited: route.inherited,
    executor: { provider: route.model.provider, model: route.model.model, modelId: route.model.model,
      // DSH 子智能体 provider 标识可能与模型表不同；按 modelId 从 list_subagent_models() 解析同模型路由。
      resolution: 'prefer provider+modelId; if provider is not allowed, match by modelId among allowed subagent routes; never fall back silently',
      ...((route.reasoning ?? route.model.reasoning) ? { reasoning_effort: route.reasoning ?? route.model.reasoning } : {}) },
    supports_vision: route.model.supports_vision === true };
}
if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    if (args.length !== 0 && (args.length !== 2 || args[0] !== '--project' || !args[1])) throw Error('用法：node resolve.cjs [--project 项目根目录]');
    const project = args[1] || process.cwd();
    const route = resolveBrowser(project);
    // Viewport sizing is owned by the installed dsh-control-windows plugin; no project-side override.
    process.stdout.write(JSON.stringify(route) + String.fromCharCode(10));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { resolveBrowser };
